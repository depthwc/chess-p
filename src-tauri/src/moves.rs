//! "Moves by type": every legal move of a position searched together (MultiPV set to
//! the number of legal moves) and graded the way the review grades a move played,
//! after Chess.com's rules (see `chess::classify`).

use serde::Serialize;
use shakmaty::{Chess, Move, Position, Square};

use crate::chess::classify::{Classification, PlayedMove, classify_played};
use crate::chess::eval::{Score, ScoreKind, win_pct};
use crate::chess::openings;
use crate::chess::tactics::{Sacrifice, Threat, is_retreat, sacrifice, threat};
use crate::chess::util::{gives_check, pv_to_san, san_of, uci_of};
use crate::engine::RawResult;

/// Continuation shown with each rated move: enough to see the idea, short enough to list forty.
const PV_SHORT: usize = 8;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookTag {
    pub eco: String,
    pub name: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RatedMove {
    pub uci: String,
    pub san: String,
    pub pv_san: Vec<String>,
    /// Side-to-move point of view.
    pub score: Score,
    pub score_white: Score,
    /// Winning chances for the side to move after this move, 0–100.
    pub win_pct: f64,
    /// Winning chances given away compared with the best move.
    pub loss: f64,
    pub classification: Classification,
    /// Set when the move leads into a named opening line.
    pub book: Option<BookTag>,
    /// Material the move offers, if any.
    pub sacrifice: Option<Sacrifice>,
    /// The threat the move creates, if any.
    pub threat: Option<Threat>,
    pub is_check: bool,
    pub is_capture: bool,
    pub mate_in: Option<i32>,
    pub depth: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MovesUpdate {
    pub fen: String,
    pub depth: u32,
    pub target_depth: u32,
    pub done: bool,
    /// Legal moves in the position.
    pub total: usize,
    /// Best first.
    pub moves: Vec<RatedMove>,
}

impl MovesUpdate {
    pub fn finished(fen: String, target_depth: u32) -> MovesUpdate {
        MovesUpdate { fen, depth: 0, target_depth, done: true, total: 0, moves: Vec::new() }
    }
}

/// What the grading needs to know about the game around the position.
#[derive(Clone, Debug, Default)]
pub struct Context {
    /// The game started from the initial position and is still in its opening, so book moves count as book.
    pub allow_book: bool,
    /// The opponent's last move was a mistake or worse, so failing to punish it is a miss.
    pub opponent_erred: bool,
    /// Where the opponent just captured: taking back there is never great, nor tricky.
    pub recapture: Option<Square>,
}

/// Facts about a legal move that do not depend on the search.
#[derive(Clone, Debug)]
pub struct MoveInfo {
    pub uci: String,
    pub san: String,
    pub to: Square,
    pub book: Option<BookTag>,
    pub sacrifice: Option<Sacrifice>,
    pub threat: Option<Threat>,
    pub is_retreat: bool,
    pub is_check: bool,
    pub is_capture: bool,
}

impl MoveInfo {
    /// The facts for one move (without the opening book).
    pub fn of(pos: &Chess, m: Move) -> MoveInfo {
        MoveInfo {
            uci: uci_of(m),
            san: san_of(pos, m),
            to: m.to(),
            book: None,
            sacrifice: sacrifice(pos, m),
            threat: threat(pos, m),
            is_retreat: is_retreat(pos, m),
            is_check: gives_check(pos, m),
            is_capture: m.is_capture(),
        }
    }
}

pub fn move_infos(pos: &Chess) -> Vec<MoveInfo> {
    let book = openings::explore(pos).moves;
    pos.legal_moves()
        .into_iter()
        .map(|m: Move| {
            let mut info = MoveInfo::of(pos, m);
            info.book = book.iter().find(|b| b.uci == info.uci).map(|b| BookTag { eco: b.eco.clone(), name: b.name.clone() });
            info
        })
        .collect()
}

/// Net material a sacrifice must offer to count as a piece sacrifice (a piece for a pawn, or the exchange).
pub const PIECE_SACRIFICE: i32 = 2;

/// Tricky, after Chess.com: a sacrifice or a tactical threat (a fork, a mate threat) where
/// "the best move isn't the same kind of threat", and not a retreat or a simple recapture.
/// Whether the move is only Good or an Inaccuracy is decided by the grading.
pub fn is_tricky_kind(mv: &MoveInfo, best: Option<&MoveInfo>, recapture: bool) -> bool {
    if mv.is_retreat || recapture {
        return false;
    }
    let sac = |i: &MoveInfo| i.sacrifice.as_ref().is_some_and(|s| s.net >= PIECE_SACRIFICE);
    let by_sacrifice = sac(mv) && !best.is_some_and(sac);
    let by_threat = mv.threat.is_some() && best.and_then(|b| b.threat) != mv.threat;
    by_sacrifice || by_threat
}

/// Depth of the quick first pass over every legal move.
pub const QUICK_DEPTH: u32 = 10;

/// Moves searched again at full depth: those the quick pass puts within reach of the best,
/// and every sacrifice or threat (a deep sacrifice is exactly what a quick pass misjudges).
pub fn deep_candidates(infos: &[MoveInfo], quick: &RawResult) -> Vec<String> {
    const CLOSE: usize = 6;
    const TOTAL: usize = 10;
    const REACH: f64 = 12.0;
    let Some(best) = quick.lines.first() else { return Vec::new() };
    let best_win = win_pct(best.score);
    let mut out: Vec<String> = Vec::new();
    for line in &quick.lines {
        let Some(uci) = line.pv.first() else { continue };
        if out.len() >= CLOSE || best_win - win_pct(line.score) > REACH {
            break;
        }
        out.push(uci.clone());
    }
    for line in &quick.lines {
        if out.len() >= TOTAL {
            break;
        }
        let Some(uci) = line.pv.first() else { continue };
        let tactical = infos
            .iter()
            .find(|i| &i.uci == uci)
            .is_some_and(|i| i.threat.is_some() || i.sacrifice.as_ref().is_some_and(|s| s.net >= PIECE_SACRIFICE));
        if tactical && !out.contains(uci) {
            out.push(uci.clone());
        }
    }
    out
}

/// The deep pass's lines first, then the quick pass's lines for every other move.
pub fn merge(deep: &RawResult, quick: &RawResult) -> RawResult {
    let mut lines = deep.lines.clone();
    let seen: Vec<String> = lines.iter().filter_map(|l| l.pv.first().cloned()).collect();
    lines.extend(quick.lines.iter().filter(|l| l.pv.first().is_some_and(|u| !seen.contains(u))).cloned());
    for (i, line) in lines.iter_mut().enumerate() {
        line.multipv = i as u32 + 1;
    }
    RawResult { fen: deep.fen.clone(), depth: deep.depth, lines, bestmove: deep.bestmove.clone(), nps: deep.nps }
}

/// Joins the engine's lines (one per legal move) to the move facts and grades each one.
pub fn build_update(pos: &Chess, infos: &[MoveInfo], raw: &RawResult, ctx: &Context, target_depth: u32, done: bool) -> MovesUpdate {
    let turn = pos.turn();
    let Some(best) = raw.lines.first() else {
        return MovesUpdate { fen: raw.fen.clone(), depth: raw.depth, target_depth, done, total: infos.len(), moves: Vec::new() };
    };
    let best_win = win_pct(best.score);
    let second_win = raw.lines.get(1).map(|l| win_pct(l.score));
    let best_info = best.pv.first().and_then(|u| infos.iter().find(|i| &i.uci == u));
    let in_check = pos.is_check();

    let moves = raw
        .lines
        .iter()
        .filter_map(|line| {
            let first_move = line.pv.first()?;
            let info = infos.iter().find(|i| &i.uci == first_move)?;
            let win = win_pct(line.score);
            let is_first = line.multipv == 1;
            let recapture = info.is_capture && ctx.recapture == Some(info.to);
            let graded = PlayedMove {
                legal_count: infos.len(),
                is_book: ctx.allow_book && info.book.is_some(),
                sac_net: info.sacrifice.as_ref().map_or(0, |s| s.net),
                best_win,
                played_win: win,
                is_engine_best: is_first,
                second_win,
                // Without this move: the next best for the engine's choice, the best for any other.
                alt_win: if is_first { second_win } else { Some(best_win) },
                is_recapture: recapture,
                in_check,
                prev_opponent: ctx.opponent_erred.then_some(Classification::Mistake),
                tricky: !is_first && is_tricky_kind(info, best_info, recapture),
            };
            let (_, pv_san) = pv_to_san(pos, &line.pv, PV_SHORT);
            Some(RatedMove {
                uci: info.uci.clone(),
                san: info.san.clone(),
                pv_san,
                score: line.score,
                score_white: line.score.to_white(turn),
                win_pct: win,
                loss: (best_win - win).max(0.0),
                classification: classify_played(&graded),
                book: info.book.clone(),
                sacrifice: info.sacrifice.clone(),
                threat: info.threat,
                is_check: info.is_check,
                is_capture: info.is_capture,
                mate_in: (line.score.kind == ScoreKind::Mate).then_some(line.score.value),
                depth: line.depth,
            })
        })
        .collect();

    MovesUpdate { fen: raw.fen.clone(), depth: raw.depth, target_depth, done, total: infos.len(), moves }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chess::util::parse_fen;
    use crate::engine::EngineLine;

    fn line(multipv: u32, cp: i32, pv: &[&str]) -> EngineLine {
        EngineLine { multipv, depth: 12, score: Score { kind: ScoreKind::Cp, value: cp }, pv: pv.iter().map(|s| s.to_string()).collect() }
    }

    fn raw(lines: Vec<EngineLine>) -> RawResult {
        RawResult { fen: "test".into(), depth: 12, lines, bestmove: None, nps: 0 }
    }

    #[test]
    fn grades_every_move_and_tags_the_book() {
        let pos = Chess::default();
        let infos = move_infos(&pos);
        assert_eq!(infos.len(), 20);
        assert!(infos.iter().find(|i| i.san == "e4").unwrap().book.is_some());

        let r = raw(vec![line(1, 30, &["e2e4", "e7e5"]), line(2, 25, &["d2d4"]), line(3, -300, &["g2g4"])]);
        let with_book = build_update(&pos, &infos, &r, &Context { allow_book: true, ..Context::default() }, 12, false);
        assert_eq!(with_book.moves.len(), 3);
        assert_eq!(with_book.moves[0].classification, Classification::Book);
        assert_eq!(with_book.moves[0].pv_san, vec!["e4", "e5"]);

        let without = build_update(&pos, &infos, &r, &Context::default(), 12, true);
        assert_eq!(without.moves[0].classification, Classification::Best);
        assert_eq!(without.moves[1].classification, Classification::Best, "5 cp behind is still best");
        assert_eq!(without.moves[2].classification, Classification::Blunder);
        assert!(without.moves[2].loss > 20.0);
    }

    #[test]
    fn the_deep_pass_takes_close_moves_and_tactics() {
        // Legall: Nxe5 (a sacrifice) is in the deep pass even if the quick pass ranks it low.
        let pos = parse_fen("rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5").unwrap();
        let infos = move_infos(&pos);
        let quick = raw(vec![line(1, 60, &["h2h3"]), line(2, 50, &["d2d3"]), line(3, -400, &["a2a4"]), line(4, -500, &["f3e5"])]);
        let deep = deep_candidates(&infos, &quick);
        assert_eq!(deep, vec!["h2h3", "d2d3", "f3e5"]);

        let deep_raw = raw(vec![line(1, 250, &["f3e5"]), line(2, 55, &["h2h3"]), line(3, 45, &["d2d3"])]);
        let merged = merge(&deep_raw, &quick);
        let order: Vec<&str> = merged.lines.iter().map(|l| l.pv[0].as_str()).collect();
        assert_eq!(order, vec!["f3e5", "h2h3", "d2d3", "a2a4"]);
        assert_eq!(merged.lines.iter().map(|l| l.multipv).collect::<Vec<_>>(), vec![1, 2, 3, 4]);
    }

    #[test]
    fn a_sound_piece_sacrifice_is_brilliant() {
        // Legall: 5.Nxe5 offers the queen and is the engine's choice; without it White is only slightly better.
        let pos = parse_fen("rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5").unwrap();
        let infos = move_infos(&pos);
        let u = build_update(&pos, &infos, &raw(vec![line(1, 250, &["f3e5"]), line(2, 60, &["h2h3"])]), &Context::default(), 14, true);
        assert_eq!(u.moves[0].san, "Nxe5");
        assert_eq!(u.moves[0].classification, Classification::Brilliant);
        assert_eq!(u.moves[0].sacrifice.as_ref().map(|s| s.piece.as_str()), Some("q"));
    }

    #[test]
    fn a_fork_that_is_not_the_best_move_is_tricky() {
        // The knight check on d6 forks the king and the b7 rook.
        let pos = parse_fen("4k3/1r6/8/1N6/8/8/8/4K3 w - - 0 1").unwrap();
        let infos = move_infos(&pos);
        let fork = infos.iter().find(|i| i.uci == "b5d6").unwrap();
        assert_eq!(fork.threat, Some(Threat::Fork));
        // The engine prefers a quiet king move; the fork is a little worse (Good): Tricky.
        let r = raw(vec![line(1, 200, &["e1d2"]), line(2, 150, &["b5d6"])]);
        let u = build_update(&pos, &infos, &r, &Context::default(), 12, true);
        let d6 = u.moves.iter().find(|m| m.uci == "b5d6").unwrap();
        assert_eq!(d6.classification, Classification::Tricky);
    }
}
