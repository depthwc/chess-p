//! Parsing of the UCI lines Stockfish writes to stdout.

use crate::chess::eval::Score;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InfoLine {
    pub depth: u32,
    pub multipv: u32,
    pub score: Option<Score>,
    /// A lowerbound/upperbound score from an aspiration-window fail: not a real evaluation.
    pub bound: bool,
    pub nps: Option<u64>,
    pub pv: Vec<String>,
}

impl InfoLine {
    /// A line worth showing: an exact score and a principal variation.
    pub fn usable_score(&self) -> Option<Score> {
        if self.bound || self.pv.is_empty() { None } else { self.score }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UciMessage {
    Info(InfoLine),
    /// `None` for `bestmove (none)`.
    BestMove(Option<String>),
    IdName(String),
    UciOk,
    ReadyOk,
    Other,
}

pub fn parse_line(line: &str) -> UciMessage {
    let mut tokens = line.split_whitespace();
    match tokens.next() {
        Some("info") => parse_info(tokens.collect()),
        Some("bestmove") => match tokens.next() {
            None | Some("(none)") => UciMessage::BestMove(None),
            Some(m) => UciMessage::BestMove(Some(m.to_string())),
        },
        Some("id") => match tokens.next() {
            Some("name") => UciMessage::IdName(tokens.collect::<Vec<_>>().join(" ")),
            _ => UciMessage::Other,
        },
        Some("uciok") => UciMessage::UciOk,
        Some("readyok") => UciMessage::ReadyOk,
        _ => UciMessage::Other,
    }
}

fn parse_info(tokens: Vec<&str>) -> UciMessage {
    let mut info = InfoLine { depth: 0, multipv: 1, score: None, bound: false, nps: None, pv: Vec::new() };
    let mut i = 0;
    while i < tokens.len() {
        match tokens[i] {
            // Free text to the end of the line.
            "string" => return UciMessage::Other,
            "depth" => {
                info.depth = tokens.get(i + 1).and_then(|t| t.parse().ok()).unwrap_or(0);
                i += 1;
            }
            "multipv" => {
                info.multipv = tokens.get(i + 1).and_then(|t| t.parse().ok()).unwrap_or(1);
                i += 1;
            }
            "nps" => {
                info.nps = tokens.get(i + 1).and_then(|t| t.parse().ok());
                i += 1;
            }
            "score" => {
                let kind = tokens.get(i + 1).copied();
                let value = tokens.get(i + 2).and_then(|t| t.parse::<i32>().ok());
                info.score = match (kind, value) {
                    (Some("cp"), Some(v)) => Some(Score::cp(v)),
                    (Some("mate"), Some(v)) => Some(Score::mate(v)),
                    _ => None,
                };
                i += 2;
            }
            "lowerbound" | "upperbound" => info.bound = true,
            "pv" => {
                info.pv = tokens[i + 1..].iter().map(|s| s.to_string()).collect();
                break;
            }
            _ => {}
        }
        i += 1;
    }
    UciMessage::Info(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_multipv_line() {
        let line = "info depth 16 seldepth 23 multipv 2 score cp -31 nodes 719745 nps 2655885 hashfull 215 tbhits 0 time 271 pv c7c5 g1f3 b8c6";
        let UciMessage::Info(info) = parse_line(line) else { panic!("not info") };
        assert_eq!(info.depth, 16);
        assert_eq!(info.multipv, 2);
        assert_eq!(info.score, Some(Score::cp(-31)));
        assert_eq!(info.nps, Some(2_655_885));
        assert_eq!(info.pv, vec!["c7c5", "g1f3", "b8c6"]);
        assert_eq!(info.usable_score(), Some(Score::cp(-31)));
    }

    #[test]
    fn bounds_and_mates() {
        let UciMessage::Info(info) = parse_line("info depth 20 score cp 40 lowerbound nodes 1 pv e2e4") else { panic!() };
        assert!(info.bound);
        assert_eq!(info.usable_score(), None);
        let UciMessage::Info(info) = parse_line("info depth 5 multipv 1 score mate -3 pv h7h8") else { panic!() };
        assert_eq!(info.score, Some(Score::mate(-3)));
        let UciMessage::Info(info) = parse_line("info depth 0 score mate 0") else { panic!() };
        assert_eq!(info.usable_score(), None, "no pv: nothing to show");
    }

    #[test]
    fn other_messages() {
        assert_eq!(parse_line("bestmove e2e4 ponder e7e5"), UciMessage::BestMove(Some("e2e4".into())));
        assert_eq!(parse_line("bestmove (none)"), UciMessage::BestMove(None));
        assert_eq!(parse_line("id name Stockfish 19"), UciMessage::IdName("Stockfish 19".into()));
        assert_eq!(parse_line("uciok"), UciMessage::UciOk);
        assert_eq!(parse_line("readyok"), UciMessage::ReadyOk);
        assert_eq!(parse_line("info string NNUE evaluation using nn-123.nnue"), UciMessage::Other);
        assert_eq!(parse_line("Stockfish 19 by the Stockfish developers"), UciMessage::Other);
    }
}
