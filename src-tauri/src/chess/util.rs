//! Small conversions between FEN/UCI/SAN strings and shakmaty types.

use shakmaty::fen::Fen;
use shakmaty::san::SanPlus;
use shakmaty::uci::UciMove;
use shakmaty::{CastlingMode, Chess, EnPassantMode, Move, Position, Role};

pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/// Parses a FEN, tolerating the oddities a board editor can produce
/// (stale castling rights, an impossible check, surplus material).
#[allow(
    clippy::result_large_err,
    reason = "shakmaty's PositionError is large by design; it is converted to a String right here"
)]
pub fn parse_fen(fen: &str) -> Result<Chess, String> {
    let parsed: Fen = fen.trim().parse().map_err(|e| format!("Invalid FEN \"{fen}\": {e}"))?;
    parsed
        .into_position::<Chess>(CastlingMode::Standard)
        .or_else(|e| e.ignore_invalid_castling_rights())
        .or_else(|e| e.ignore_invalid_ep_square())
        .or_else(|e| e.ignore_impossible_check())
        .or_else(|e| e.ignore_too_much_material())
        .map_err(|e| format!("Illegal position \"{fen}\": {e}"))
}

pub fn fen_of(pos: &Chess) -> String {
    Fen::from_position(pos, EnPassantMode::Legal).to_string()
}

/// Board, side to move and castling rights: the part of a FEN that identifies a position.
pub fn position_key(pos: &Chess) -> String {
    fen_key(&fen_of(pos))
}

pub fn fen_key(fen: &str) -> String {
    fen.split_whitespace().take(3).collect::<Vec<_>>().join(" ")
}

pub fn is_standard_start(fen: &str) -> bool {
    let a: Vec<&str> = fen.split_whitespace().take(4).collect();
    let b: Vec<&str> = START_FEN.split_whitespace().take(4).collect();
    a == b
}

pub fn parse_uci(pos: &Chess, uci: &str) -> Option<Move> {
    uci.parse::<UciMove>().ok()?.to_move(pos).ok()
}

pub fn uci_of(m: Move) -> String {
    UciMove::from_standard(m).to_string()
}

pub fn san_of(pos: &Chess, m: Move) -> String {
    SanPlus::from_move(pos.clone(), m).to_string()
}

/// Whether playing `m` (legal in `pos`) checks the opponent.
pub fn gives_check(pos: &Chess, m: Move) -> bool {
    let mut after = pos.clone();
    after.play_unchecked(m);
    after.is_check()
}

pub fn role_char(role: Role) -> String {
    role.char().to_string()
}

/// Converts a UCI principal variation to SAN, stopping at the first move that
/// is not legal. Returns the legal prefix in both notations.
pub fn pv_to_san(pos: &Chess, pv: &[String], max: usize) -> (Vec<String>, Vec<String>) {
    let mut ucis = Vec::new();
    let mut sans = Vec::new();
    let mut p = pos.clone();
    for uci in pv.iter().take(max) {
        let Some(m) = parse_uci(&p, uci) else { break };
        sans.push(SanPlus::from_move_and_play_unchecked(&mut p, m).to_string());
        ucis.push(uci_of(m));
    }
    (ucis, sans)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips() {
        let pos = parse_fen(START_FEN).unwrap();
        assert_eq!(fen_of(&pos), START_FEN);
        assert!(is_standard_start(START_FEN));
        let m = parse_uci(&pos, "g1f3").unwrap();
        assert_eq!(san_of(&pos, m), "Nf3");
        assert_eq!(uci_of(m), "g1f3");
        let pv: Vec<String> = ["e2e4", "e7e5", "d1h5", "zzzz", "g1f3"].iter().map(|s| s.to_string()).collect();
        let (u, s) = pv_to_san(&pos, &pv, 14);
        assert_eq!(s, vec!["e4", "e5", "Qh5"]);
        assert_eq!(u.len(), 3);
    }

    #[test]
    fn castling_uses_king_destination() {
        let pos = parse_fen("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1").unwrap();
        let m = parse_uci(&pos, "e1g1").unwrap();
        assert_eq!(san_of(&pos, m), "O-O");
        assert_eq!(uci_of(m), "e1g1");
    }

    #[test]
    fn tolerates_stale_castling_rights() {
        // Rook missing from h1 but K right still claimed.
        assert!(parse_fen("4k3/8/8/8/8/8/8/4K3 w K - 0 1").is_ok());
        assert!(parse_fen("not a fen").is_err());
    }
}
