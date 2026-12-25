//! Move classifications: for the engine's candidate lines and for moves played in a game.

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
    Interesting,
    Inaccuracy,
    Mistake,
    Miss,
    Blunder,
    Forced,
}

/// Points of winning chances the second line must trail by for the first to be the only move.
pub const ONLY_MOVE_GAP: f64 = 12.0;

/// The most a move can give away and still count as book. The opening data names
/// nearly every early move, dubious gambits included; those are graded on their merits.
pub const BOOK_MAX_LOSS: f64 = 5.0;

/// After an opponent's error: the best move was winning, and this one hands the
/// advantage back (roughly level afterwards) without losing outright. A move that
/// keeps a clear edge is an inaccuracy or a mistake, not a miss.
pub fn is_miss(loss: f64, win: f64, best_win: f64) -> bool {
    loss >= 8.0 && best_win >= 65.0 && (30.0..=56.0).contains(&win)
}

/// The grade for a move that is not the best, by how much winning chance it gives away.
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

/// The depth of the quick look used to tell a move the engine finds at once from one
/// it only finds by searching deeply.
pub const SHALLOW_DEPTH: u32 = 6;

/// How clearly the engine must prefer a move over its next best for it to be brilliant.
pub const BRILLIANT_GAP: f64 = 8.0;

/// How much worse the quick look must have rated the move than its own best.
pub const BRILLIANT_HIDDEN: f64 = 15.0;

/**
 * Brilliant, by the engine's own judgement: the move is the engine's clear first
 * choice at full depth, yet the quick look at shallow depth rated it far below the
 * best. It is a move the engine itself has to calculate deeply to find. Nothing
 * here counts material; whether a piece is given up plays no part.
 *
 * All values are the mover's winning chances, 0–100.
 */
pub fn is_engine_brilliant(deep_best: f64, deep_second: Option<f64>, shallow_best: f64, shallow_played: f64, played: f64) -> bool {
    deep_second.is_some_and(|second| deep_best - second >= BRILLIANT_GAP)
        && shallow_best - shallow_played >= BRILLIANT_HIDDEN
        && played >= 40.0
}

/// One of the engine's lines, graded against its first line.
///
/// `win` and `best_win` are the side to move's winning chances.
pub fn classify_candidate(is_first: bool, best_win: f64, win: f64, only_move: bool) -> Classification {
    if is_first {
        return if only_move { Classification::Great } else { Classification::Best };
    }
    let loss = (best_win - win).max(0.0);
    if loss < 0.3 {
        Classification::Best
    } else {
        by_loss(loss)
    }
}

/// Everything the review needs to grade one move played in a game.
#[derive(Clone, Debug)]
pub struct PlayedMove {
    pub legal_count: usize,
    pub is_book: bool,
    /// The engine's deep search prefers this move clearly, and its quick look had missed it.
    pub engine_brilliant: bool,
    /// Mover's winning chances with the engine's best move.
    pub best_win: f64,
    /// Mover's winning chances after the move played.
    pub played_win: f64,
    /// The move played is the engine's first choice.
    pub is_engine_best: bool,
    /// Winning chances with the engine's second line, when it has one.
    pub second_win: Option<f64>,
    /// The move takes back on the square where the opponent just captured.
    pub is_recapture: bool,
    pub in_check: bool,
    /// The opponent's previous move, as graded.
    pub prev_opponent: Option<Classification>,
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
    if m.engine_brilliant && m.is_engine_best {
        return Classification::Brilliant;
    }
    if m.is_engine_best || loss < 0.6 {
        let only_move = m.is_engine_best
            && m.second_win.is_some_and(|second| m.best_win - second >= ONLY_MOVE_GAP)
            && !m.is_recapture
            && m.played_win >= 20.0
            && !(m.in_check && m.legal_count <= 3);
        return if only_move { Classification::Great } else { Classification::Best };
    }
    let opponent_erred = matches!(
        m.prev_opponent,
        Some(Classification::Mistake | Classification::Blunder | Classification::Miss)
    );
    if opponent_erred && is_miss(loss, m.played_win, m.best_win) {
        return Classification::Miss;
    }
    by_loss(loss)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn played(best_win: f64, played_win: f64) -> PlayedMove {
        PlayedMove {
            legal_count: 30,
            is_book: false,
            engine_brilliant: false,
            best_win,
            played_win,
            is_engine_best: false,
            second_win: None,
            is_recapture: false,
            in_check: false,
            prev_opponent: None,
        }
    }

    #[test]
    fn loss_thresholds() {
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
    }

    #[test]
    fn brilliant_is_the_engines_judgement() {
        // Clear first choice (12 points ahead of the next), missed by the quick look (20 below): brilliant.
        assert!(is_engine_brilliant(70.0, Some(58.0), 60.0, 40.0, 70.0));
        // The quick look already liked it: just the best move.
        assert!(!is_engine_brilliant(70.0, Some(58.0), 60.0, 59.0, 70.0));
        // Not clearly ahead of the alternatives.
        assert!(!is_engine_brilliant(70.0, Some(66.0), 60.0, 40.0, 70.0));
        // Still losing afterwards.
        assert!(!is_engine_brilliant(30.0, Some(10.0), 20.0, 2.0, 30.0));

        let mut m = played(70.0, 70.0);
        m.is_engine_best = true;
        m.engine_brilliant = true;
        assert_eq!(classify_played(&m), Classification::Brilliant);
        m.engine_brilliant = false;
        assert_eq!(classify_played(&m), Classification::Best);
    }

    #[test]
    fn great_is_the_only_good_move() {
        let mut m = played(55.0, 55.0);
        m.is_engine_best = true;
        m.second_win = Some(30.0);
        assert_eq!(classify_played(&m), Classification::Great);
        m.is_recapture = true;
        assert_eq!(classify_played(&m), Classification::Best, "recaptures are not great");
        m.is_recapture = false;
        m.second_win = Some(50.0);
        assert_eq!(classify_played(&m), Classification::Best, "the alternative was fine");
        m.second_win = Some(30.0);
        m.in_check = true;
        m.legal_count = 2;
        assert_eq!(classify_played(&m), Classification::Best, "escaping a check with two moves is not great");
    }

    #[test]
    fn miss_follows_an_opponent_error() {
        // Winning after the opponent's blunder, and handing it back to level: a miss.
        let mut m = played(80.0, 52.0);
        m.prev_opponent = Some(Classification::Blunder);
        assert_eq!(classify_played(&m), Classification::Miss);
        // The same drop without an opponent error is graded by loss.
        m.prev_opponent = Some(Classification::Good);
        assert_eq!(classify_played(&m), Classification::Blunder);
        // Keeping a clear edge is not a miss, just a weaker move.
        let mut keeps = played(80.0, 65.0);
        keeps.prev_opponent = Some(Classification::Blunder);
        assert_eq!(classify_played(&keeps), Classification::Mistake);
    }

    #[test]
    fn candidates() {
        assert_eq!(classify_candidate(true, 60.0, 60.0, false), Classification::Best);
        assert_eq!(classify_candidate(true, 60.0, 60.0, true), Classification::Great);
        assert_eq!(classify_candidate(false, 60.0, 59.9, false), Classification::Best);
        assert_eq!(classify_candidate(false, 60.0, 58.0, false), Classification::Excellent);
        assert_eq!(classify_candidate(false, 60.0, 30.0, false), Classification::Blunder);
        assert_eq!(serde_json::to_string(&Classification::Inaccuracy).unwrap(), "\"inaccuracy\"");
    }

    #[test]
    fn a_named_but_unsound_opening_is_graded_on_its_merits() {
        let mut sound = played(52.0, 50.0);
        sound.is_book = true;
        assert_eq!(classify_played(&sound), Classification::Book);
        let mut dubious = played(52.0, 38.0);
        dubious.is_book = true;
        assert_eq!(classify_played(&dubious), Classification::Mistake);
    }
}
