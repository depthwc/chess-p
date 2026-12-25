//! "Moves by type": every legal move of a position searched together (MultiPV set to
//! the number of legal moves) and graded the way the review grades a move played.
//! Every grade comes from Stockfish's evaluations; the only outside source is the
//! opening book, which names book moves (and only sound ones count as book).

use std::collections::HashMap;

use serde::Serialize;
use shakmaty::{Chess, Move, Position, Square};

use crate::chess::classify::{Classification, PlayedMove, classify_played, is_engine_brilliant};
use crate::chess::eval::{Score, ScoreKind, win_pct};
use crate::chess::openings;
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

/// The engine's quick look at the position (every move at shallow depth): how good
/// each move seemed before deep calculation. Brilliant moves are the ones it missed.
#[derive(Clone, Debug, Default)]
pub struct Shallow {
    pub best_win: f64,
    /// Winning chances for the side to move after each move, by UCI.
    pub wins: HashMap<String, f64>,
}

impl Shallow {
    pub fn from_raw(raw: &RawResult) -> Shallow {
        let wins: HashMap<String, f64> = raw.lines.iter().filter_map(|l| Some((l.pv.first()?.clone(), win_pct(l.score)))).collect();
        let best_win = raw.lines.first().map_or(0.0, |l| win_pct(l.score));
        Shallow { best_win, wins }
    }
}

/// What the grading needs to know about the game around the position.
#[derive(Clone, Debug, Default)]
pub struct Context {
    /// The game started from the initial position and is still in its opening, so book moves count as book.
    pub allow_book: bool,
    /// The opponent's last move was a mistake or worse, so failing to punish it is a miss.
    pub opponent_erred: bool,
    /// Where the opponent just captured: taking back there is never a "great" only-move.
    pub recapture: Option<Square>,
}

/// Facts about a legal move that do not depend on the search.
#[derive(Clone, Debug)]
pub struct MoveInfo {
    pub uci: String,
    pub san: String,
    pub to: Square,
    pub book: Option<BookTag>,
    pub is_check: bool,
    pub is_capture: bool,
}

pub fn move_infos(pos: &Chess) -> Vec<MoveInfo> {
    let book = openings::explore(pos).moves;
    pos.legal_moves()
        .into_iter()
        .map(|m: Move| {
            let uci = uci_of(m);
            let tag = book.iter().find(|b| b.uci == uci).map(|b| BookTag { eco: b.eco.clone(), name: b.name.clone() });
            MoveInfo {
                san: san_of(pos, m),
                to: m.to(),
                book: tag,
                is_check: gives_check(pos, m),
                is_capture: m.is_capture(),
                uci,
            }
        })
        .collect()
}

/// Joins the engine's lines (one per legal move) to the move facts and grades each one.
pub fn build_update(
    pos: &Chess,
    infos: &[MoveInfo],
    raw: &RawResult,
    shallow: &Shallow,
    ctx: &Context,
    target_depth: u32,
    done: bool,
) -> MovesUpdate {
    let turn = pos.turn();
    let Some(best) = raw.lines.first() else {
        return MovesUpdate { fen: raw.fen.clone(), depth: raw.depth, target_depth, done, total: infos.len(), moves: Vec::new() };
    };
    let best_win = win_pct(best.score);
    let second_win = raw.lines.get(1).map(|l| win_pct(l.score));
    let in_check = pos.is_check();

    let moves = raw
        .lines
        .iter()
        .filter_map(|line| {
            let first = line.pv.first()?;
            let info = infos.iter().find(|i| &i.uci == first)?;
            let win = win_pct(line.score);
            let first = line.multipv == 1;
            // Unknown to the quick look counts as found by it: no brilliance without evidence.
            let shallow_played = shallow.wins.get(&info.uci).copied().unwrap_or(shallow.best_win);
            let graded = PlayedMove {
                legal_count: infos.len(),
                is_book: ctx.allow_book && info.book.is_some(),
                engine_brilliant: first && is_engine_brilliant(best_win, second_win, shallow.best_win, shallow_played, win),
                best_win,
                played_win: win,
                is_engine_best: first,
                second_win,
                is_recapture: info.is_capture && ctx.recapture == Some(info.to),
                in_check,
                prev_opponent: ctx.opponent_erred.then_some(Classification::Mistake),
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

    #[test]
    fn grades_every_move_and_tags_the_book() {
        let pos = Chess::default();
        let infos = move_infos(&pos);
        assert_eq!(infos.len(), 20);
        assert!(infos.iter().find(|i| i.san == "e4").unwrap().book.is_some());

        let raw = RawResult {
            fen: "startpos".into(),
            depth: 12,
            lines: vec![line(1, 30, &["e2e4", "e7e5"]), line(2, 25, &["d2d4"]), line(3, -300, &["g2g4"])],
            bestmove: None,
            nps: 0,
        };
        let with_book = build_update(&pos, &infos, &raw, &Shallow::default(), &Context { allow_book: true, ..Context::default() }, 12, false);
        assert_eq!(with_book.moves.len(), 3);
        assert_eq!(with_book.moves[0].classification, Classification::Book);
        assert_eq!(with_book.moves[0].pv_san, vec!["e4", "e5"]);

        let without = build_update(&pos, &infos, &raw, &Shallow::default(), &Context::default(), 12, true);
        assert_eq!(without.moves[0].classification, Classification::Best);
        assert_eq!(without.moves[1].classification, Classification::Best, "5 cp behind is still best");
        assert_eq!(without.moves[2].classification, Classification::Blunder);
        assert!(without.moves[2].loss > 20.0);
    }

    #[test]
    fn brilliant_is_a_move_the_quick_look_missed() {
        // Legall: 5.Nxe5 is the engine's clear choice at depth, but a shallow search rates it badly.
        let pos = parse_fen("rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5").unwrap();
        let infos = move_infos(&pos);
        let raw = RawResult {
            fen: "legall".into(),
            depth: 14,
            lines: vec![line(1, 250, &["f3e5"]), line(2, 60, &["h2h3"])],
            bestmove: None,
            nps: 0,
        };
        let missed = Shallow {
            best_win: win_pct(Score { kind: ScoreKind::Cp, value: 60 }),
            wins: [("f3e5".to_string(), win_pct(Score { kind: ScoreKind::Cp, value: -250 })), ("h2h3".to_string(), 55.0)].into(),
        };
        let u = build_update(&pos, &infos, &raw, &missed, &Context::default(), 14, true);
        assert_eq!(u.moves[0].san, "Nxe5");
        assert_eq!(u.moves[0].classification, Classification::Brilliant);

        // If the quick look already saw it, the engine finds it at once: great (the only move), not brilliant.
        let seen = Shallow { best_win: 70.0, wins: [("f3e5".to_string(), 70.0)].into() };
        let u = build_update(&pos, &infos, &raw, &seen, &Context::default(), 14, true);
        assert_eq!(u.moves[0].classification, Classification::Great);
    }
}
