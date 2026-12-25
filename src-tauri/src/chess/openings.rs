//! The opening book: the Lichess chess-openings data set (public domain, CC0),
//! about 3,400 named lines with ECO codes, kept in `data/openings.tsv`.
//!
//! Every position along a line is "book". A position where a line ends carries
//! that line's name; every book position also knows the shortest line through
//! it, which names the continuations the opening explorer offers.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Serialize;
use shakmaty::san::SanPlus;
use shakmaty::{Chess, Position};

use super::util::{position_key, san_of, uci_of};

const DATA: &str = include_str!("../../data/openings.tsv");

/// One named line of the book.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Opening {
    pub eco: String,
    pub name: String,
    /// SAN moves from the initial position, separated by spaces.
    pub moves: String,
}

/// A book move from a position, named by the line it leads into.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BookMove {
    pub uci: String,
    pub san: String,
    pub eco: String,
    pub name: String,
    /// How many named lines continue through this move: a rough measure of how much theory follows.
    pub lines: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OpeningInfo {
    pub in_book: bool,
    /// The opening this exact position is named for, if any.
    pub eco: Option<String>,
    pub name: Option<String>,
    /// Book moves from here, the most-travelled first.
    pub moves: Vec<BookMove>,
}

struct Node {
    /// The line that ends exactly here (the shortest, if several transpose into it).
    named: Option<usize>,
    /// The shortest line through this position.
    representative: usize,
    lines: u32,
}

struct Book {
    entries: Vec<Opening>,
    nodes: HashMap<String, Node>,
    start_key: String,
}

fn book() -> &'static Book {
    static BOOK: OnceLock<Book> = OnceLock::new();
    BOOK.get_or_init(build)
}

fn build() -> Book {
    let mut entries = Vec::new();
    let mut plies = Vec::new();
    let mut nodes: HashMap<String, Node> = HashMap::new();
    for row in DATA.lines().skip(1) {
        let mut cols = row.split('\t');
        let (Some(eco), Some(name), Some(pgn)) = (cols.next(), cols.next(), cols.next()) else { continue };
        let sans = san_tokens(pgn);
        let keys = match line_positions(&sans) {
            Ok(keys) if !keys.is_empty() => keys,
            Ok(_) => continue,
            Err(e) => {
                log::warn!("opening book: skipping {name} ({pgn}): {e}");
                continue;
            }
        };
        let index = entries.len();
        let len = keys.len();
        entries.push(Opening { eco: eco.to_string(), name: name.to_string(), moves: sans.join(" ") });
        plies.push(len);
        for (i, key) in keys.into_iter().enumerate() {
            let node = nodes.entry(key).or_insert(Node { named: None, representative: index, lines: 0 });
            node.lines += 1;
            if plies[node.representative] > len {
                node.representative = index;
            }
            if i + 1 == len && node.named.is_none_or(|n| plies[n] > len) {
                node.named = Some(index);
            }
        }
    }
    Book { entries, nodes, start_key: position_key(&Chess::default()) }
}

/// SAN tokens of a PGN move list, without move numbers.
fn san_tokens(pgn: &str) -> Vec<&str> {
    pgn.split_whitespace().filter(|t| !t.ends_with('.')).collect()
}

/// Keys of every position after each move of a SAN line, from the initial position.
fn line_positions(sans: &[&str]) -> Result<Vec<String>, String> {
    let mut pos = Chess::default();
    let mut keys = Vec::with_capacity(sans.len());
    for token in sans {
        let san = SanPlus::from_ascii(token.as_bytes()).map_err(|e| format!("{token}: {e}"))?;
        let m = san.san.to_move(&pos).map_err(|e| format!("{token}: {e}"))?;
        pos.play_unchecked(m);
        keys.push(position_key(&pos));
    }
    Ok(keys)
}

/// `Some(name)` when the position is in the book (`name` is `None` for a book position no line ends at).
pub fn lookup(pos: &Chess) -> Option<Option<&'static str>> {
    let b = book();
    b.nodes.get(&position_key(pos)).map(|n| n.named.map(|i| b.entries[i].name.as_str()))
}

/// The book's view of a position: its name, and every book move from it.
pub fn explore(pos: &Chess) -> OpeningInfo {
    let b = book();
    let key = position_key(pos);
    let node = b.nodes.get(&key);
    let named = node.and_then(|n| n.named).map(|i| &b.entries[i]);

    let mut moves: Vec<BookMove> = pos
        .legal_moves()
        .into_iter()
        .filter_map(|m| {
            let mut next = pos.clone();
            next.play_unchecked(m);
            let n = b.nodes.get(&position_key(&next))?;
            let e = &b.entries[n.named.unwrap_or(n.representative)];
            Some(BookMove { uci: uci_of(m), san: san_of(pos, m), eco: e.eco.clone(), name: e.name.clone(), lines: n.lines })
        })
        .collect();
    moves.sort_by(|a, c| c.lines.cmp(&a.lines).then_with(|| a.san.cmp(&c.san)));

    OpeningInfo {
        in_book: node.is_some() || key == b.start_key,
        eco: named.map(|e| e.eco.clone()),
        name: named.map(|e| e.name.clone()),
        moves,
    }
}

/// Every named line, in ECO order.
pub fn entries() -> &'static [Opening] {
    &book().entries
}

/// Length in plies of the longest line, for sanity checks.
#[cfg(test)]
fn longest() -> usize {
    entries().iter().map(|e| e.moves.split_whitespace().count()).max().unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chess::util::parse_fen;

    #[test]
    fn every_line_parses() {
        let rows = DATA.lines().skip(1).filter(|l| !l.trim().is_empty()).count();
        for row in DATA.lines().skip(1) {
            let cols: Vec<&str> = row.split('\t').collect();
            if cols.len() < 3 {
                continue;
            }
            if let Err(e) = line_positions(&san_tokens(cols[2])) {
                panic!("{} ({}) does not parse: {e}", cols[1], cols[2]);
            }
        }
        assert_eq!(entries().len(), rows);
        assert!(rows >= 3000, "book has {rows} lines");
        assert!(longest() >= 20);
    }

    #[test]
    fn lookups() {
        let najdorf = parse_fen("rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6").unwrap();
        assert_eq!(lookup(&najdorf), Some(Some("Sicilian Defense: Najdorf Variation")));
        // Even 1.h3 has a name.
        let h3 = parse_fen("rnbqkbnr/pppppppp/8/8/8/7P/PPPPPPP1/RNBQKBNR b KQkq - 0 1").unwrap();
        assert_eq!(lookup(&h3), Some(Some("Clemenz Opening")));
        // Two White moves in a row is no opening at all.
        let nonsense = parse_fen("rnbqkbnr/pppppppp/8/8/8/P6P/1PPPPPP1/RNBQKBNR b KQkq - 0 1").unwrap();
        assert_eq!(lookup(&nonsense), None);
    }

    #[test]
    fn explorer_from_the_start() {
        let info = explore(&Chess::default());
        assert!(info.in_book);
        assert_eq!(info.name, None);
        let e4 = info.moves.iter().find(|m| m.san == "e4").expect("1.e4 is book");
        assert_eq!(e4.name, "King's Pawn Game");
        assert_eq!(e4.eco, "B00");
        for san in ["d4", "c4", "Nf3"] {
            assert!(info.moves.iter().any(|m| m.san == san), "{san} should be a book move");
        }
        // 1.e4 and 1.d4 carry the most theory.
        assert!(["e4", "d4"].contains(&info.moves[0].san.as_str()));
    }

    #[test]
    fn explorer_names_the_position_and_its_continuations() {
        let sicilian = parse_fen("rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2").unwrap();
        let info = explore(&sicilian);
        assert_eq!(info.name.as_deref(), Some("Sicilian Defense"));
        assert_eq!(info.eco.as_deref(), Some("B20"));
        assert!(info.moves.iter().any(|m| m.san == "Nf3"));
        assert!(info.moves.iter().any(|m| m.san == "c3" && m.name.contains("Alapin")));
    }
}
