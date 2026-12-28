//! The tactics a move carries, for the Chess.com-style grades: a sacrifice (material
//! left for the taking, by static exchange evaluation) and a threat (a fork, or a
//! threat of mate). Brilliant needs a sacrifice; Tricky needs either.

use serde::Serialize;
use shakmaty::attacks::attacks;
use shakmaty::{Chess, Move, Position, Role, Square};

use super::util::role_char;

/// Material a move leaves for the taking, after the exchange it may start.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Sacrifice {
    /// Net material offered, in pawns.
    pub net: i32,
    /// The piece the opponent can win, as a lowercase letter.
    pub piece: String,
    /// Where it can be taken.
    pub square: String,
}

/// A threat a move creates.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Threat {
    /// One piece attacks two or more targets worth winning (the king counts when in check).
    Fork,
    /// Mate next move if the opponent does nothing about it.
    MateThreat,
}

pub const fn value(role: Role) -> i32 {
    match role {
        Role::Pawn => 1,
        Role::Knight | Role::Bishop => 3,
        Role::Rook => 5,
        Role::Queen => 9,
        Role::King => 0,
    }
}

/// Order in which attackers join an exchange: cheapest first, the king last.
const fn attacker_rank(role: Role) -> i32 {
    match role {
        Role::King => 100,
        r => value(r),
    }
}

const MAX_EXCHANGE_DEPTH: u32 = 16;

fn is_plain_capture_onto(m: &Move, sq: Square) -> bool {
    matches!(m, Move::Normal { capture: Some(_), to, .. } if *to == sq)
}

/// What the side to move gains by starting (or not starting) an exchange on `sq`,
/// always capturing with the least valuable piece. Never negative: they can decline.
fn see_recapture(pos: &Chess, sq: Square, depth: u32) -> i32 {
    if depth >= MAX_EXCHANGE_DEPTH {
        return 0;
    }
    let Some(target) = pos.board().piece_at(sq) else { return 0 };
    let moves = pos.legal_moves();
    let cheapest = moves
        .iter()
        .filter(|m| is_plain_capture_onto(m, sq))
        .min_by_key(|m| attacker_rank(m.role()) * 16 - m.promotion().map_or(0, value));
    match cheapest {
        None => 0,
        Some(m) => {
            let mut next = pos.clone();
            next.play_unchecked(*m);
            (value(target.role) - see_recapture(&next, sq, depth + 1)).max(0)
        }
    }
}

/// The side to move's most profitable capture by static exchange: (gain, square).
pub fn best_capture_gain(pos: &Chess) -> (i32, Option<Square>) {
    let mut best = 0;
    let mut square = None;
    for m in pos.legal_moves() {
        let Move::Normal { capture: Some(captured), to, .. } = m else { continue };
        let v = value(captured);
        if v <= best {
            continue;
        }
        let mut next = pos.clone();
        next.play_unchecked(m);
        let gain = v - see_recapture(&next, to, 1);
        if gain > best {
            best = gain;
            square = Some(to);
        }
    }
    (best, square)
}

/// What the opponent could already win if the side to move passed: the threat a
/// move inherits rather than creates. Zero in check, where passing is not a move.
pub fn standing_threat(pos: &Chess) -> i32 {
    if pos.is_check() {
        return 0;
    }
    match pos.clone().swap_turn() {
        Ok(passed) => best_capture_gain(&passed).0,
        Err(_) => 0,
    }
}

/// Whether `m` (legal in `pos`) offers material: what the opponent can then win by
/// exchange, minus what the move itself took. `None` unless at least a pawn is offered,
/// and unless the offer is bigger than what was already hanging: leaving an attacked
/// piece where it stands is not a sacrifice, it is the threat the position already had.
pub fn sacrifice(pos: &Chess, m: Move) -> Option<Sacrifice> {
    let mut after = pos.clone();
    after.play_unchecked(m);
    if after.is_checkmate() {
        return None;
    }
    let immediate = m.capture().map_or(0, value) + m.promotion().map_or(0, |r| value(r) - 1);
    let (gain, square) = best_capture_gain(&after);
    let net = gain - immediate;
    let square = square?;
    if net < 1 || net <= standing_threat(pos) {
        return None;
    }
    let piece = after.board().piece_at(square)?;
    Some(Sacrifice { net, piece: role_char(piece.role), square: square.to_string() })
}

/// The threat `m` (legal in `pos`) creates, if any: a threat of mate, or a fork by the
/// piece that moved. A move that mates already is not a threat, it is the mate.
pub fn threat(pos: &Chess, m: Move) -> Option<Threat> {
    let mut after = pos.clone();
    after.play_unchecked(m);
    if after.is_game_over() {
        return None;
    }

    // Mate threat: if the opponent passed, the mover could mate at once.
    // (Meaningless while giving check: the opponent cannot pass.)
    if !after.is_check()
        && let Ok(passed) = after.clone().swap_turn()
        && passed.legal_moves().iter().any(|reply| {
            let mut p = passed.clone();
            p.play_unchecked(*reply);
            p.is_checkmate()
        })
    {
        return Some(Threat::MateThreat);
    }

    // Fork: the moved piece attacks two or more targets worth winning.
    let to = m.to();
    let board = after.board();
    let mover = board.piece_at(to)?;
    let targets = attacks(to, mover, board.occupied()) & board.by_color(!mover.color);
    let worth = targets
        .into_iter()
        .filter(|&sq| {
            let Some(target) = board.piece_at(sq) else { return false };
            if target.role == Role::King {
                return true;
            }
            let defended = !board.attacks_to(sq, target.color, board.occupied()).is_empty();
            value(target.role) > value(mover.role) || !defended
        })
        .count();
    (worth >= 2).then_some(Threat::Fork)
}

/// A piece stepping back towards its own side without taking anything.
pub fn is_retreat(pos: &Chess, m: Move) -> bool {
    let (Some(from), to) = (m.from(), m.to()) else { return false };
    if m.role() == Role::Pawn || m.is_capture() {
        return false;
    }
    if pos.turn().is_white() { to.rank() < from.rank() } else { to.rank() > from.rank() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chess::util::{parse_fen, parse_uci};

    fn mv(fen: &str, uci: &str) -> (Chess, Move) {
        let pos = parse_fen(fen).unwrap();
        let m = parse_uci(&pos, uci).unwrap_or_else(|| panic!("{uci} not legal in {fen}"));
        (pos, m)
    }

    fn sac(fen: &str, uci: &str) -> Option<Sacrifice> {
        let (pos, m) = mv(fen, uci);
        sacrifice(&pos, m)
    }

    // Legall's Mate: 1.e4 e5 2.Nf3 d6 3.Bc4 Bg4 4.Nc3 g6, then 5.Nxe5.
    const LEGALL_BEFORE: &str = "rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5";
    const LEGALL_AFTER: &str = "rn1qkbnr/ppp2p1p/3p2p1/4N3/2B1P1b1/2N5/PPPP1PPP/R1BQK2R b KQkq - 0 5";

    #[test]
    fn bishop_takes_f7_check_is_a_piece_sacrifice() {
        // 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5, then 4.Bxf7+: a bishop for a pawn.
        let s = sac("r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", "c4f7").expect("a sacrifice");
        assert_eq!(s.net, 2);
        assert_eq!(s.piece, "b");
    }

    #[test]
    fn an_even_trade_is_not_a_sacrifice() {
        // 1.e4 d5 2.exd5 Qxd5: the queen took a pawn and nothing can take her back.
        assert_eq!(sac("rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2", "d8d5"), None);
    }

    #[test]
    fn legall_knight_takes_e5_offers_the_queen() {
        let s = sac(LEGALL_BEFORE, "f3e5").expect("Nxe5 leaves the queen en prise");
        assert_eq!(s.piece, "q");
        // The queen (9) for the e5 pawn (1) and the bishop White takes back on d1 (3).
        assert_eq!(s.net, 5);
    }

    #[test]
    fn leaving_an_already_hanging_piece_is_not_a_sacrifice() {
        // After 5.Nxe5 the g4 bishop is attacked; ...a5 and ...f6 just leave it there.
        assert_eq!(sac(LEGALL_AFTER, "a7a5"), None);
        assert_eq!(sac(LEGALL_AFTER, "f7f6"), None);
    }

    #[test]
    fn a_knight_check_on_king_and_rook_is_a_fork() {
        let (pos, m) = mv("4k3/1r6/8/1N6/8/8/8/4K3 w - - 0 1", "b5d6");
        assert_eq!(threat(&pos, m), Some(Threat::Fork));
        // A quiet knight move that attacks nothing is no threat.
        let (pos, m) = mv("4k3/1r6/8/1N6/8/8/8/4K3 w - - 0 1", "b5a3");
        assert_eq!(threat(&pos, m), None);
    }

    #[test]
    fn a_queen_lining_up_with_the_bishop_threatens_mate() {
        // Qh5 threatens Qxh7#, supported by the d3 bishop.
        let (pos, m) = mv("r4rk1/5ppp/8/8/8/3B4/8/3Q2K1 w - - 0 1", "d1h5");
        assert_eq!(threat(&pos, m), Some(Threat::MateThreat));
    }

    #[test]
    fn retreats_go_back_and_never_take() {
        let (pos, m) = mv("rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 1", "f3g1");
        assert!(is_retreat(&pos, m));
        let (pos, m) = mv("rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 1", "f3e5");
        assert!(!is_retreat(&pos, m));
    }
}
