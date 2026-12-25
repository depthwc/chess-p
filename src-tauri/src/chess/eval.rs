//! Scores, winning chances and accuracy. Mirrors `src/chess/evaluation.ts`.

use serde::Serialize;
use shakmaty::Color;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ScoreKind {
    Cp,
    Mate,
}

/// Engine score. Side-to-move point of view unless a field name says otherwise.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Score {
    #[serde(rename = "type")]
    pub kind: ScoreKind,
    pub value: i32,
}

impl Score {
    pub const fn cp(value: i32) -> Score {
        Score { kind: ScoreKind::Cp, value }
    }

    pub const fn mate(value: i32) -> Score {
        Score { kind: ScoreKind::Mate, value }
    }

    pub const fn negate(self) -> Score {
        Score { kind: self.kind, value: -self.value }
    }

    /// Converts a side-to-move score to White's point of view.
    pub const fn to_white(self, turn: Color) -> Score {
        match turn {
            Color::White => self,
            Color::Black => self.negate(),
        }
    }

    /// `Some(n)` for mate scores: positive when the side to move mates.
    pub const fn mate_in(self) -> Option<i32> {
        match self.kind {
            ScoreKind::Mate => Some(self.value),
            ScoreKind::Cp => None,
        }
    }
}

/// Winning chances (0–100) for the side the score belongs to (Lichess model).
pub fn win_pct(score: Score) -> f64 {
    match score.kind {
        ScoreKind::Mate => {
            if score.value > 0 {
                100.0
            } else {
                0.0
            }
        }
        ScoreKind::Cp => {
            let cp = f64::from(score.value.clamp(-1500, 1500));
            50.0 + 50.0 * (2.0 / (1.0 + (-0.00368208 * cp).exp()) - 1.0)
        }
    }
}

/// Per-move accuracy from the drop in winning chances (Lichess formula, clamped 0–100).
pub fn move_accuracy(win_before: f64, win_after: f64) -> f64 {
    let diff = (win_before - win_after).max(0.0);
    let raw = 103.166_810_071_164_9 * (-0.043_544_153_867_539_51 * diff).exp() - 3.166_924_740_191_411 + 1.0;
    raw.clamp(0.0, 100.0)
}

/// Blend of arithmetic and harmonic mean, so a single blunder weighs as it should.
pub fn game_accuracy(accuracies: &[f64]) -> Option<f64> {
    if accuracies.is_empty() {
        return None;
    }
    let n = accuracies.len() as f64;
    let mean = accuracies.iter().sum::<f64>() / n;
    let harmonic = n / accuracies.iter().map(|a| 1.0 / a.max(1.0)).sum::<f64>();
    Some((mean + harmonic) / 2.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn win_pct_is_symmetric_and_bounded() {
        assert!((win_pct(Score::cp(0)) - 50.0).abs() < 1e-9);
        let up = win_pct(Score::cp(300));
        let down = win_pct(Score::cp(-300));
        assert!((up + down - 100.0).abs() < 1e-9);
        assert!(up > 74.0 && up < 76.0, "+3 pawns is about 75%: {up}");
        assert_eq!(win_pct(Score::mate(3)), 100.0);
        assert_eq!(win_pct(Score::mate(-2)), 0.0);
        assert_eq!(win_pct(Score::mate(0)), 0.0);
        // Clamped at ±15 pawns.
        assert_eq!(win_pct(Score::cp(5000)), win_pct(Score::cp(1500)));
    }

    #[test]
    fn accuracy_formula() {
        assert_eq!(move_accuracy(60.0, 60.0), 100.0);
        assert_eq!(move_accuracy(60.0, 70.0), 100.0, "gaining never scores above 100");
        let a = move_accuracy(60.0, 50.0);
        assert!(a > 64.0 && a < 65.5, "a 10-point drop scores about 64.6: {a}");
        assert!(move_accuracy(100.0, 0.0) < 1.0);
    }

    #[test]
    fn game_accuracy_punishes_outliers() {
        assert_eq!(game_accuracy(&[]), None);
        let even = game_accuracy(&[90.0, 90.0]).unwrap();
        assert!((even - 90.0).abs() < 1e-9);
        let spiky = game_accuracy(&[100.0, 10.0]).unwrap();
        assert!(spiky < 55.0, "harmonic part drags it below the mean: {spiky}");
    }

    #[test]
    fn score_serializes_as_contract() {
        let json = serde_json::to_string(&Score::cp(-35)).unwrap();
        assert_eq!(json, r#"{"type":"cp","value":-35}"#);
        let json = serde_json::to_string(&Score::mate(2)).unwrap();
        assert_eq!(json, r#"{"type":"mate","value":2}"#);
        assert_eq!(Score::cp(20).to_white(Color::Black), Score::cp(-20));
    }
}
