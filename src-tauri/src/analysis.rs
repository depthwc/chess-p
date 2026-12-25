//! Turns the engine's raw lines into what the analysis panel shows.

use serde::Serialize;
use shakmaty::{Chess, Position};

use crate::chess::classify::{Classification, ONLY_MOVE_GAP, classify_candidate};
use crate::chess::eval::{Score, win_pct};
use crate::chess::util::{gives_check, parse_uci, pv_to_san};
use crate::engine::{EngineLine, RawResult};

pub const PV_MAX: usize = 14;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisLine {
    pub multipv: u32,
    pub depth: u32,
    pub uci: String,
    pub san: String,
    pub pv_uci: Vec<String>,
    pub pv_san: Vec<String>,
    pub score: Score,
    pub score_white: Score,
    pub win_pct: f64,
    pub classification: Classification,
    pub only_move: bool,
    pub is_check: bool,
    pub is_capture: bool,
    pub mate_in: Option<i32>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisUpdate {
    pub fen: String,
    pub depth: u32,
    pub target_depth: u32,
    pub done: bool,
    pub nps: u64,
    pub lines: Vec<AnalysisLine>,
}

impl AnalysisUpdate {
    /// For a position the engine is not asked about (the game is over).
    pub fn finished(fen: String, target_depth: u32) -> AnalysisUpdate {
        AnalysisUpdate { fen, depth: 0, target_depth, done: true, nps: 0, lines: Vec::new() }
    }
}

/// Lines in multipv order with SAN, scores and classifications filled in.
/// Lines whose first move is not legal here are dropped.
pub fn build_lines(pos: &Chess, raw: &[EngineLine]) -> Vec<AnalysisLine> {
    let turn = pos.turn();
    let mut lines: Vec<AnalysisLine> = raw
        .iter()
        .filter_map(|l| {
            let first = l.pv.first()?;
            let m = parse_uci(pos, first)?;
            let (pv_uci, pv_san) = pv_to_san(pos, &l.pv, PV_MAX);
            Some(AnalysisLine {
                multipv: l.multipv,
                depth: l.depth,
                uci: pv_uci.first().cloned()?,
                san: pv_san.first().cloned()?,
                pv_uci,
                pv_san,
                score: l.score,
                score_white: l.score.to_white(turn),
                win_pct: win_pct(l.score),
                classification: Classification::Best,
                only_move: false,
                is_check: gives_check(pos, m),
                is_capture: m.is_capture(),
                mate_in: l.score.mate_in(),
            })
        })
        .collect();
    lines.sort_by_key(|l| l.multipv);

    let Some(best_win) = lines.first().map(|l| l.win_pct) else { return lines };
    let only_move = lines.get(1).is_some_and(|second| best_win - second.win_pct >= ONLY_MOVE_GAP);
    for (i, line) in lines.iter_mut().enumerate() {
        let is_first = i == 0;
        line.only_move = is_first && only_move;
        line.classification = classify_candidate(is_first, best_win, line.win_pct, line.only_move);
    }
    lines
}

pub fn build_update(pos: &Chess, raw: &RawResult, target_depth: u32, done: bool) -> AnalysisUpdate {
    AnalysisUpdate {
        fen: raw.fen.clone(),
        depth: raw.depth,
        target_depth,
        done,
        nps: raw.nps,
        lines: build_lines(pos, &raw.lines),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chess::util::{START_FEN, parse_fen};

    fn line(multipv: u32, cp: i32, pv: &[&str]) -> EngineLine {
        EngineLine { multipv, depth: 12, score: Score::cp(cp), pv: pv.iter().map(|s| s.to_string()).collect() }
    }

    #[test]
    fn grades_lines_against_the_first() {
        let pos = parse_fen(START_FEN).unwrap();
        let raw = vec![
            line(2, 15, &["d2d4", "d7d5"]),
            line(1, 30, &["e2e4", "e7e5", "g1f3"]),
            line(3, -250, &["g1h3"]),
            line(4, 0, &["e2e5"]), // illegal: dropped
        ];
        let lines = build_lines(&pos, &raw);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].san, "e4");
        assert_eq!(lines[0].pv_san, vec!["e4", "e5", "Nf3"]);
        assert_eq!(lines[0].classification, Classification::Best);
        assert!(!lines[0].only_move);
        assert_eq!(lines[1].classification, Classification::Excellent);
        assert_eq!(lines[2].classification, Classification::Blunder);
    }

    #[test]
    fn white_pov_for_black_to_move() {
        let pos = parse_fen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1").unwrap();
        let lines = build_lines(&pos, &[line(1, -20, &["e7e5"])]);
        assert_eq!(lines[0].score_white, Score::cp(20));
    }

    #[test]
    fn only_move_is_great() {
        let pos = parse_fen(START_FEN).unwrap();
        let lines = build_lines(&pos, &[line(1, 200, &["e2e4"]), line(2, -100, &["d2d4"])]);
        assert!(lines[0].only_move);
        assert_eq!(lines[0].classification, Classification::Great);
    }
}
