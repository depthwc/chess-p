//! Game review: evaluate every position of a game, grade every move, sum up accuracy.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;
use shakmaty::{Chess, Color, Move, Position};

use crate::chess::classify::{BRILLIANT_GAP, Classification, PlayedMove, SHALLOW_DEPTH, classify_played, is_engine_brilliant};
use crate::chess::eval::{Score, game_accuracy, move_accuracy, win_pct};
use crate::chess::openings;
use crate::chess::util::{fen_of, is_standard_start, parse_fen, parse_uci, san_of, uci_of};
use crate::engine::{EngineHub, EngineLine, Role, SearchRequest};

/// Moves after this many plies are never "book", whatever the position.
const BOOK_PLY_LIMIT: usize = 30;
const CACHE_LIMIT: usize = 50_000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MoveVerdict {
    pub index: usize,
    pub uci: String,
    pub fen_before: String,
    pub classification: Classification,
    pub win_before: f64,
    pub win_after: f64,
    pub loss: f64,
    pub accuracy: f64,
    pub best_uci: Option<String>,
    pub best_san: Option<String>,
    pub best_score_white: Option<Score>,
    pub played_score_white: Option<Score>,
    pub opening: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ReviewEvent {
    Progress { evaluated: usize, total: usize },
    Position { index: usize, score_white: Option<Score>, win_white: f64 },
    Verdict { verdict: Box<MoveVerdict> },
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSummary {
    pub accuracy_white: Option<f64>,
    pub accuracy_black: Option<f64>,
    pub complete: bool,
    pub opening: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Terminal {
    Checkmate,
    Draw,
}

/// The engine's view of one position, or the result when the game is over there.
#[derive(Clone, Debug)]
pub struct PositionEval {
    pub lines: Vec<EngineLine>,
    pub terminal: Option<Terminal>,
}

impl PositionEval {
    fn terminal_of(pos: &Chess) -> Option<Terminal> {
        if pos.is_checkmate() {
            Some(Terminal::Checkmate)
        } else if pos.is_stalemate() || pos.is_insufficient_material() {
            Some(Terminal::Draw)
        } else {
            None
        }
    }

    /// White's winning chances in this position.
    fn win_white(&self, pos: &Chess) -> f64 {
        match self.terminal {
            Some(Terminal::Checkmate) => match pos.turn() {
                Color::White => 0.0,
                Color::Black => 100.0,
            },
            Some(Terminal::Draw) => 50.0,
            None => match self.lines.first() {
                Some(l) => win_pct(l.score.to_white(pos.turn())),
                None => 50.0,
            },
        }
    }

    fn score_white(&self, pos: &Chess) -> Option<Score> {
        if self.terminal.is_some() {
            return None;
        }
        self.lines.first().map(|l| l.score.to_white(pos.turn()))
    }
}

/// Evaluations kept across reviews, keyed by (depth, FEN), plus the counter that
/// lets a newer review supersede an older one.
#[derive(Default)]
pub struct ReviewState {
    pub generation: AtomicU64,
    cache: Mutex<HashMap<(u32, String), PositionEval>>,
}

impl ReviewState {
    fn cached(&self, depth: u32, fen: &str) -> Option<PositionEval> {
        self.cache.lock().unwrap_or_else(|e| e.into_inner()).get(&(depth, fen.to_string())).cloned()
    }

    fn store(&self, depth: u32, fen: String, eval: PositionEval) {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        if cache.len() >= CACHE_LIMIT {
            cache.clear();
        }
        cache.insert((depth, fen), eval);
    }

    /// Supersedes any running review. Returns the new generation.
    pub fn next_generation(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn is_current(&self, generation: u64) -> bool {
        self.generation.load(Ordering::SeqCst) == generation
    }
}

struct Replayed {
    positions: Vec<Chess>,
    fens: Vec<String>,
    moves: Vec<Move>,
}

fn replay(start_fen: &str, moves: &[String]) -> Result<Replayed, String> {
    let mut pos = parse_fen(start_fen)?;
    let mut positions = vec![pos.clone()];
    let mut fens = vec![fen_of(&pos)];
    let mut played = Vec::with_capacity(moves.len());
    for (i, uci) in moves.iter().enumerate() {
        let m = parse_uci(&pos, uci).ok_or_else(|| format!("Move {} ({uci}) is not legal in {}", i + 1, fen_of(&pos)))?;
        pos.play_unchecked(m);
        positions.push(pos.clone());
        fens.push(fen_of(&pos));
        played.push(m);
    }
    Ok(Replayed { positions, fens, moves: played })
}

struct GradeInput<'a> {
    index: usize,
    before_pos: &'a Chess,
    after_pos: &'a Chess,
    fen_before: &'a str,
    mv: Move,
    before: &'a PositionEval,
    after: &'a PositionEval,
    is_book: bool,
    prev_move: Option<Move>,
    prev_verdict: Option<Classification>,
    opening: Option<String>,
    /// The engine's quick look at the position before the move, when it was taken:
    /// (its best, the move played), as winning chances.
    shallow: Option<(f64, f64)>,
}

fn grade(input: GradeInput<'_>) -> MoveVerdict {
    let GradeInput { index, before_pos, after_pos, fen_before, mv, before, after, is_book, prev_move, prev_verdict, opening, shallow } =
        input;
    let uci = uci_of(mv);
    let turn = before_pos.turn();
    let best = before.lines.first();

    let played_line = before.lines.iter().find(|l| l.pv.first() == Some(&uci));
    let played_win = match after.terminal {
        Some(Terminal::Checkmate) => 100.0,
        Some(Terminal::Draw) => 50.0,
        None => match (played_line, after.lines.first()) {
            (Some(l), _) => win_pct(l.score),
            (None, Some(a)) => 100.0 - win_pct(a.score),
            (None, None) => 50.0,
        },
    };
    let best_win = best.map_or(played_win, |l| win_pct(l.score));
    let best_uci = best.and_then(|l| l.pv.first().cloned());
    let is_engine_best = best_uci.as_deref() == Some(uci.as_str()) || best.is_none();

    let second_win = before.lines.get(1).map(|l| win_pct(l.score));
    let engine_brilliant = is_engine_best
        && shallow.is_some_and(|(shallow_best, shallow_played)| {
            is_engine_brilliant(best_win, second_win, shallow_best, shallow_played, played_win)
        });
    let is_recapture = matches!(
        (prev_move, mv.capture()),
        (Some(prev), Some(_)) if prev.is_capture() && prev.to() == mv.to()
    );
    let legal_count = before_pos.legal_moves().len();
    let played = PlayedMove {
        legal_count,
        is_book,
        engine_brilliant,
        best_win,
        played_win,
        is_engine_best,
        second_win,
        is_recapture,
        in_check: before_pos.is_check(),
        prev_opponent: prev_verdict,
    };
    let classification = classify_played(&played);

    MoveVerdict {
        index,
        uci,
        fen_before: fen_before.to_string(),
        classification,
        win_before: best_win,
        win_after: played_win,
        loss: played.loss(),
        accuracy: move_accuracy(best_win, played_win),
        best_san: best_uci.as_deref().and_then(|u| parse_uci(before_pos, u)).map(|m| san_of(before_pos, m)),
        best_uci,
        best_score_white: best.map(|l| l.score.to_white(turn)),
        played_score_white: if after.terminal.is_some() {
            None
        } else {
            after.lines.first().map(|l| l.score.to_white(after_pos.turn()))
        },
        opening,
    }
}

/// Reviews a game. `emit` receives progress, per-position evaluations and verdicts in
/// order. Resolves `None` when a newer review (or a cancel) superseded this one.
/// Cache key for the engine's quick looks, kept apart from the review depths (4–30).
const QUICK_LOOK: u32 = 1000 + SHALLOW_DEPTH;

pub async fn run_review(
    hub: &EngineHub,
    state: &ReviewState,
    generation: u64,
    start_fen: &str,
    moves: &[String],
    depth: u32,
    mut emit: impl FnMut(ReviewEvent),
) -> Result<Option<ReviewSummary>, String> {
    let game = replay(start_fen, moves)?;
    let total = game.positions.len();
    let from_start = is_standard_start(start_fen);
    let depth = depth.clamp(4, 30);

    let mut evals: Vec<PositionEval> = Vec::with_capacity(total);
    let mut verdicts: Vec<MoveVerdict> = Vec::with_capacity(moves.len());
    let mut opening: Option<String> = None;
    let mut in_book = from_start;

    for i in 0..total {
        if !state.is_current(generation) {
            return Ok(None);
        }
        let pos = &game.positions[i];
        let fen = &game.fens[i];
        let eval = if let Some(terminal) = PositionEval::terminal_of(pos) {
            PositionEval { lines: Vec::new(), terminal: Some(terminal) }
        } else if let Some(hit) = state.cached(depth, fen) {
            hit
        } else {
            let engine = hub.get(Role::Review).await?;
            let Some(raw) = engine.search(SearchRequest::depth(fen.clone(), depth, 2), None).await? else {
                return Ok(None);
            };
            let eval = PositionEval { lines: raw.lines, terminal: None };
            state.store(depth, fen.clone(), eval.clone());
            eval
        };
        if !state.is_current(generation) {
            return Ok(None);
        }
        emit(ReviewEvent::Position { index: i, score_white: eval.score_white(pos), win_white: eval.win_white(pos) });
        evals.push(eval);
        emit(ReviewEvent::Progress { evaluated: i + 1, total });

        if i == 0 {
            continue;
        }
        let index = i - 1;
        let is_book = in_book
            && index < BOOK_PLY_LIMIT
            && match openings::lookup(pos) {
                Some(name) => {
                    if let Some(name) = name {
                        opening = Some(name.to_string());
                    }
                    true
                }
                None => false,
            };
        in_book = is_book;

        // When the move played is the engine's clear first choice, take the engine's
        // quick look too: a move it only finds by deep search is brilliant.
        let played_uci = uci_of(game.moves[index]);
        let before_eval = &evals[index];
        let clear_choice = before_eval.lines.first().is_some_and(|b| b.pv.first() == Some(&played_uci))
            && matches!((before_eval.lines.first(), before_eval.lines.get(1)),
                (Some(a), Some(b)) if win_pct(a.score) - win_pct(b.score) >= BRILLIANT_GAP);
        let shallow = if clear_choice {
            let fen_before = &game.fens[index];
            let quick = match state.cached(QUICK_LOOK, fen_before) {
                Some(hit) => hit,
                None => {
                    let engine = hub.get(Role::Review).await?;
                    let lines = game.positions[index].legal_moves().len() as u32;
                    let Some(raw) = engine.search(SearchRequest::depth(fen_before.clone(), SHALLOW_DEPTH, lines), None).await? else {
                        return Ok(None);
                    };
                    let quick = PositionEval { lines: raw.lines, terminal: None };
                    state.store(QUICK_LOOK, fen_before.clone(), quick.clone());
                    quick
                }
            };
            let best = quick.lines.first().map(|l| win_pct(l.score));
            let played = quick.lines.iter().find(|l| l.pv.first() == Some(&played_uci)).map(|l| win_pct(l.score));
            best.zip(played)
        } else {
            None
        };

        let verdict = grade(GradeInput {
            index,
            before_pos: &game.positions[index],
            after_pos: pos,
            fen_before: &game.fens[index],
            mv: game.moves[index],
            before: &evals[index],
            after: &evals[i],
            is_book,
            prev_move: index.checked_sub(1).map(|p| game.moves[p]),
            prev_verdict: index.checked_sub(1).map(|p| verdicts[p].classification),
            opening: if is_book { opening.clone() } else { None },
            shallow,
        });
        emit(ReviewEvent::Verdict { verdict: Box::new(verdict.clone()) });
        verdicts.push(verdict);
    }

    let accuracy_of = |color: Color| {
        let accs: Vec<f64> = verdicts
            .iter()
            .filter(|v| game.positions[v.index].turn() == color)
            .filter(|v| !matches!(v.classification, Classification::Book | Classification::Forced))
            .map(|v| v.accuracy)
            .collect();
        game_accuracy(&accs)
    };
    Ok(Some(ReviewSummary {
        accuracy_white: accuracy_of(Color::White),
        accuracy_black: accuracy_of(Color::Black),
        complete: true,
        opening,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chess::util::START_FEN;

    fn line(cp: i32, pv: &str) -> EngineLine {
        EngineLine { multipv: 1, depth: 12, score: Score::cp(cp), pv: vec![pv.to_string()] }
    }

    #[test]
    fn replay_rejects_illegal_moves() {
        assert!(replay(START_FEN, &["e2e4".into(), "e7e5".into()]).is_ok());
        let err = replay(START_FEN, &["e2e4".into(), "e2e4".into()]).err().unwrap();
        assert!(err.contains("Move 2"), "{err}");
    }

    #[test]
    fn grades_a_blunder_and_finds_the_best_move() {
        let before_pos = parse_fen(START_FEN).unwrap();
        let mv = parse_uci(&before_pos, "f2f3").unwrap();
        let mut after_pos = before_pos.clone();
        after_pos.play_unchecked(mv);
        let before = PositionEval { lines: vec![line(30, "e2e4")], terminal: None };
        // After f3 Black (to move) is up 3 pawns.
        let after = PositionEval { lines: vec![line(300, "e7e5")], terminal: None };
        let v = grade(GradeInput {
            index: 0,
            before_pos: &before_pos,
            after_pos: &after_pos,
            fen_before: START_FEN,
            mv,
            before: &before,
            after: &after,
            is_book: false,
            prev_move: None,
            prev_verdict: None,
            opening: None,
            shallow: None,
        });
        assert_eq!(v.classification, Classification::Blunder);
        assert_eq!(v.best_san.as_deref(), Some("e4"));
        assert_eq!(v.best_score_white, Some(Score::cp(30)));
        assert_eq!(v.played_score_white, Some(Score::cp(-300)));
        assert!(v.accuracy < 40.0);
    }

    #[test]
    fn mate_wins_everything() {
        // Fool's mate: 1.f3 e5 2.g4 Qh4#.
        let game = replay(START_FEN, &["f2f3", "e7e5", "g2g4", "d8h4"].map(String::from)).unwrap();
        let mated = &game.positions[4];
        assert_eq!(PositionEval::terminal_of(mated), Some(Terminal::Checkmate));
        let eval = PositionEval { lines: vec![], terminal: Some(Terminal::Checkmate) };
        assert_eq!(eval.win_white(mated), 0.0, "White is mated");
        assert_eq!(eval.score_white(mated), None);
    }

    #[test]
    fn events_serialize_as_contract() {
        let json = serde_json::to_string(&ReviewEvent::Progress { evaluated: 3, total: 9 }).unwrap();
        assert_eq!(json, r#"{"kind":"progress","evaluated":3,"total":9}"#);
        let json =
            serde_json::to_string(&ReviewEvent::Position { index: 2, score_white: Some(Score::cp(5)), win_white: 50.5 })
                .unwrap();
        assert_eq!(json, r#"{"kind":"position","index":2,"scoreWhite":{"type":"cp","value":5},"winWhite":50.5}"#);
    }
}
