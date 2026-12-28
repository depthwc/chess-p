//! Move classifications, after Chess.com's Game Review ("How are moves classified?").
//!
//! Best to Blunder come from expected points lost: here the mover's winning chances
//! (0–100) from Stockfish's evaluation, so Chess.com's 0.02 / 0.05 / 0.10 / 0.20 bands
//! are 2 / 5 / 10 / 20 points. Great, Brilliant, Miss and Tricky are rules on top.
//! Chess.com also weighs the player's rating; Chess-P has no rating, so it does not.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Classification {
    Brilliant,
    Great,
    Best,
    Excellent,
    Good,
    Book,
    Tricky,
    Inaccuracy,
    Mistake,
    Miss,
    Blunder,
    Forced,
}

/// Within this many points of the engine's move, a move counts as the best one (rounding).
pub const BEST_TOLERANCE: f64 = 0.5;

/// Points of winning chances the second line must trail by for the first to be the only move.
pub const ONLY_MOVE_GAP: f64 = 12.0;

/// The most a move can give away and still count as book. The opening data names
/// nearly every early move, dubious gambits included; those are graded on their merits.
pub const BOOK_MAX_LOSS: f64 = 5.0;

/// Expected points lost: Excellent up to 0.02, Good to 0.05, Inaccuracy to 0.10,
/// Mistake to 0.20, Blunder beyond.
pub fn by_loss(loss: f64) -> Classification {
    if loss <= 2.0 {
        Classification::Excellent
    } else if loss <= 5.0 {
        Classification::Good
    } else if loss <= 10.0 {
        Classification::Inaccuracy
    } else if loss <= 20.0 {
        Classification::Mistake
    } else {
        Classification::Blunder
    }
}

/// Losing, equal or winning, by winning chances.
fn band(win: f64) -> u8 {
    if win < 30.0 {
        0
    } else if win <= 70.0 {
        1
    } else {
        2
    }
}

/// Great: "critical to the outcome of the game". Finding the only good move, or the
/// move that keeps a result every other move gives up (losing to equal, equal to winning).
pub fn is_critical(best: f64, second: Option<f64>) -> bool {
    let Some(second) = second else { return false };
    let gap = best - second;
    gap >= ONLY_MOVE_GAP || (gap >= 6.0 && band(best) > band(second))
}

/// Brilliant: "a good piece sacrifice". It is the best or nearly best move, the mover is
/// not in a bad position after it, and was not completely winning even without it.
pub fn is_brilliant(sac_net: i32, loss: f64, played_win: f64, alt_win: Option<f64>) -> bool {
    sac_net >= 2 && loss <= 2.0 && played_win >= 40.0 && alt_win.is_none_or(|alt| alt < 90.0)
}

/// Miss: failing to capitalize on the opponent's mistake. The best move would have left
/// the mover winning; this one leaves the game in the balance (not lost, or it is a blunder).
pub fn is_miss(loss: f64, win: f64, best_win: f64) -> bool {
    loss >= 8.0 && best_win >= 70.0 && (30.0..60.0).contains(&win)
}

/// One of the engine's lines, graded against its first line.
///
/// `win` and `best_win` are the side to move's winning chances.
pub fn classify_candidate(is_first: bool, best_win: f64, win: f64, only_move: bool) -> Classification {
    if is_first {
        return if only_move { Classification::Great } else { Classification::Best };
    }
    let loss = (best_win - win).max(0.0);
    if loss < BEST_TOLERANCE { Classification::Best } else { by_loss(loss) }
}

/// Everything needed to grade one move.
#[derive(Clone, Debug)]
pub struct PlayedMove {
    pub legal_count: usize,
    pub is_book: bool,
    /// Net material the move sacrifices, in pawns (0 when none).
    pub sac_net: i32,
    /// Mover's winning chances with the engine's best move.
    pub best_win: f64,
    /// Mover's winning chances after the move played.
    pub played_win: f64,
    /// The move played is the engine's first choice.
    pub is_engine_best: bool,
    /// Winning chances with the engine's second line, when it has one.
    pub second_win: Option<f64>,
    /// The mover's best winning chances without this move (for "not completely winning anyway").
    pub alt_win: Option<f64>,
    /// The move takes back on the square where the opponent just captured.
    pub is_recapture: bool,
    pub in_check: bool,
    /// The opponent's previous move, as graded.
    pub prev_opponent: Option<Classification>,
    /// A sacrifice or tactical threat (a fork, a mate threat) unlike the engine's best move,
    /// and not a retreat or a simple recapture.
    pub tricky: bool,
}

impl PlayedMove {
    pub fn loss(&self) -> f64 {
        (self.best_win - self.played_win).max(0.0)
    }
}

pub fn classify_played(m: &PlayedMove) -> Classification {
    let loss = m.loss();
    if m.legal_count == 1 {
        return Classification::Forced;
    }
    if m.is_book && loss <= BOOK_MAX_LOSS {
        return Classification::Book;
    }
    if is_brilliant(m.sac_net, loss, m.played_win, m.alt_win) {
        return Classification::Brilliant;
    }
    if m.is_engine_best || loss < BEST_TOLERANCE {
        let great = m.is_engine_best
            && is_critical(m.best_win, m.second_win)
            && !m.is_recapture
            && m.played_win >= 20.0
            && !(m.in_check && m.legal_count <= 3);
        return if great { Classification::Great } else { Classification::Best };
    }
    let opponent_erred = matches!(
        m.prev_opponent,
        Some(Classification::Mistake | Classification::Blunder | Classification::Miss)
    );
    if opponent_erred && is_miss(loss, m.played_win, m.best_win) {
        return Classification::Miss;
    }
    // Tricky: "a Good move or an Inaccuracy that puts your opponent in a hard spot".
    match by_loss(loss) {
        Classification::Good | Classification::Inaccuracy if m.tricky => Classification::Tricky,
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn played(best_win: f64, played_win: f64) -> PlayedMove {
        PlayedMove {
            legal_count: 30,
            is_book: false,
            sac_net: 0,
            best_win,
            played_win,
            is_engine_best: false,
            second_win: None,
            alt_win: None,
            is_recapture: false,
            in_check: false,
            prev_opponent: None,
            tricky: false,
        }
    }

    #[test]
    fn expected_points_bands_match_chess_com() {
        assert_eq!(classify_played(&played(60.0, 59.8)), Classification::Best);
        assert_eq!(classify_played(&played(60.0, 58.5)), Classification::Excellent);
        assert_eq!(classify_played(&played(60.0, 56.0)), Classification::Good);
        assert_eq!(classify_played(&played(60.0, 52.0)), Classification::Inaccuracy);
        assert_eq!(classify_played(&played(60.0, 45.0)), Classification::Mistake);
        assert_eq!(classify_played(&played(60.0, 30.0)), Classification::Blunder);
    }

    #[test]
    fn forced_and_book_come_first() {
        let mut m = played(60.0, 10.0);
        m.legal_count = 1;
        assert_eq!(classify_played(&m), Classification::Forced);
        // A sound book move is book even when it is not the engine's first choice.
        let mut m = played(60.0, 57.0);
        m.is_book = true;
        assert_eq!(classify_played(&m), Classification::Book);
        // A named but unsound line is graded on its merits.
        let mut m = played(52.0, 38.0);
        m.is_book = true;
        assert_eq!(classify_played(&m), Classification::Mistake);
    }

    #[test]
    fn brilliant_is_a_good_piece_sacrifice() {
        let mut m = played(70.0, 69.0);
        m.sac_net = 3;
        m.alt_win = Some(60.0);
        assert_eq!(classify_played(&m), Classification::Brilliant);
        // Not if it leaves the mover in a bad position.
        m.played_win = 35.0;
        m.best_win = 36.0;
        assert_ne!(classify_played(&m), Classification::Brilliant);
        // Not if the mover was completely winning without it.
        let mut m = played(98.0, 97.5);
        m.sac_net = 3;
        m.alt_win = Some(95.0);
        assert_ne!(classify_played(&m), Classification::Brilliant);
        // A pawn is not a piece.
        let mut m = played(70.0, 69.0);
        m.sac_net = 1;
        assert_ne!(classify_played(&m), Classification::Brilliant);
    }

    #[test]
    fn great_is_critical_to_the_outcome() {
        // The only good move.
        let mut m = played(60.0, 60.0);
        m.is_engine_best = true;
        m.second_win = Some(45.0);
        assert_eq!(classify_played(&m), Classification::Great);
        // Equal to winning: the best move wins, the next only holds the balance.
        m.best_win = 74.0;
        m.played_win = 74.0;
        m.second_win = Some(66.0);
        assert_eq!(classify_played(&m), Classification::Great);
        // A close second: just the best move.
        m.second_win = Some(71.0);
        assert_eq!(classify_played(&m), Classification::Best);
        // A recapture is never great.
        m.second_win = Some(40.0);
        m.is_recapture = true;
        assert_eq!(classify_played(&m), Classification::Best);
    }

    #[test]
    fn miss_lets_a_winning_chance_go() {
        let mut m = played(80.0, 52.0);
        m.prev_opponent = Some(Classification::Blunder);
        assert_eq!(classify_played(&m), Classification::Miss);
        // The same drop without an opponent error is graded by loss.
        m.prev_opponent = Some(Classification::Good);
        assert_eq!(classify_played(&m), Classification::Blunder);
        // Keeping a winning position is not a miss.
        let mut keeps = played(85.0, 72.0);
        keeps.prev_opponent = Some(Classification::Blunder);
        assert_eq!(classify_played(&keeps), Classification::Mistake);
    }

    #[test]
    fn tricky_is_a_good_move_or_inaccuracy_that_sets_problems() {
        let mut m = played(60.0, 56.0);
        m.tricky = true;
        assert_eq!(classify_played(&m), Classification::Tricky);
        m.played_win = 52.0;
        assert_eq!(classify_played(&m), Classification::Tricky);
        // Excellent and Mistake stay what they are.
        m.played_win = 59.0;
        assert_eq!(classify_played(&m), Classification::Excellent);
        m.played_win = 45.0;
        assert_eq!(classify_played(&m), Classification::Mistake);
    }

    #[test]
    fn candidates() {
        assert_eq!(classify_candidate(true, 60.0, 60.0, false), Classification::Best);
        assert_eq!(classify_candidate(true, 60.0, 60.0, true), Classification::Great);
        assert_eq!(classify_candidate(false, 60.0, 59.9, false), Classification::Best);
        assert_eq!(classify_candidate(false, 60.0, 58.0, false), Classification::Excellent);
        assert_eq!(classify_candidate(false, 60.0, 30.0, false), Classification::Blunder);
    }
}
