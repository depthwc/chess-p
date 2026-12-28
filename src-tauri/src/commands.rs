//! The Tauri commands the frontend calls (contract: src/backend/api.ts).

use serde::Serialize;
use shakmaty::Position;
use tauri::State;
use tauri::ipc::Channel;

use crate::chess::openings;
use crate::chess::util::parse_fen;
use crate::engine::{EngineHub, Role, SearchRequest};
use crate::moves::{self, MovesUpdate};
use crate::review::{ReviewEvent, ReviewState, ReviewSummary, run_review};

#[derive(Default)]
pub struct AppState {
    pub hub: EngineHub,
    pub review: ReviewState,
    /// Explanation-tree searches run one after another rather than replacing each other.
    pub explore_lock: tokio::sync::Mutex<()>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    pub name: String,
    pub path: String,
    pub logical_cpus: u32,
    pub analysis_threads: u32,
    pub analysis_hash_mb: u32,
}

#[tauri::command]
pub async fn engine_info(state: State<'_, AppState>) -> Result<EngineInfo, String> {
    let engine = state.hub.get(Role::Moves).await?;
    let (threads, hash_mb) = state.hub.main_config();
    Ok(EngineInfo {
        name: engine.name().to_string(),
        path: state.hub.engine_path()?.display().to_string(),
        logical_cpus: state.hub.logical_cpus(),
        analysis_threads: threads,
        analysis_hash_mb: hash_mb,
    })
}

#[tauri::command]
pub async fn set_engine_config(state: State<'_, AppState>, analysis_threads: u32, analysis_hash_mb: u32) -> Result<(), String> {
    state.hub.set_main_config(analysis_threads, analysis_hash_mb).await;
    Ok(())
}

#[tauri::command]
pub async fn review_game(
    state: State<'_, AppState>,
    start_fen: String,
    moves: Vec<String>,
    depth: u32,
    on_event: Channel<ReviewEvent>,
) -> Result<Option<ReviewSummary>, String> {
    let generation = state.review.next_generation();
    run_review(&state.hub, &state.review, generation, &start_fen, &moves, depth, |event| {
        let _ = on_event.send(event);
    })
    .await
}

#[tauri::command]
pub async fn cancel_review(state: State<'_, AppState>) -> Result<(), String> {
    state.review.next_generation();
    if let Some(engine) = state.hub.running(Role::Review).await {
        engine.stop();
    }
    Ok(())
}

/// Every legal move of a position, searched together and graded like a move played.
/// Streams as the search deepens; resolves `None` when a newer call replaces it.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn rate_moves(
    state: State<'_, AppState>,
    fen: String,
    depth: u32,
    allow_book: bool,
    opponent_erred: bool,
    recapture_square: Option<String>,
    on_update: Channel<MovesUpdate>,
) -> Result<Option<MovesUpdate>, String> {
    let pos = parse_fen(&fen)?;
    let depth = depth.clamp(1, 30);
    if pos.is_game_over() {
        let update = MovesUpdate::finished(fen, depth);
        let _ = on_update.send(update.clone());
        // A search still running for an earlier position is now stale.
        if let Some(engine) = state.hub.running(Role::Moves).await {
            engine.stop();
        }
        return Ok(Some(update));
    }

    let infos = moves::move_infos(&pos);
    let ctx = moves::Context {
        allow_book,
        opponent_erred,
        recapture: recapture_square.and_then(|s| s.parse().ok()),
    };
    let engine = state.hub.get(Role::Moves).await?;

    // First a quick pass over every move: every grade is on screen in a fraction of a second.
    let quick_depth = depth.min(moves::QUICK_DEPTH);
    let Some(quick) = engine.search(SearchRequest::depth(fen.clone(), quick_depth, infos.len() as u32), None).await? else {
        return Ok(None);
    };
    let first = moves::build_update(&pos, &infos, &quick, &ctx, depth, quick_depth >= depth);
    let _ = on_update.send(first.clone());
    if quick_depth >= depth {
        return Ok(Some(first));
    }

    // Then full depth for the moves whose grade depth can change.
    let deep_moves = moves::deep_candidates(&infos, &quick);
    let mut req = SearchRequest::depth(fen, depth, deep_moves.len() as u32);
    req.searchmoves = deep_moves;
    let (stream_pos, stream_infos, stream_ctx, stream_quick, channel) =
        (pos.clone(), infos.clone(), ctx.clone(), quick.clone(), on_update.clone());
    let on_raw = Box::new(move |raw: &crate::engine::RawResult| {
        // Shallower than the quick pass would only make the grades worse for a moment.
        if raw.depth > quick_depth {
            let merged = moves::merge(raw, &stream_quick);
            let _ = channel.send(moves::build_update(&stream_pos, &stream_infos, &merged, &stream_ctx, depth, false));
        }
    });
    match engine.search(req, Some(on_raw)).await? {
        None => Ok(None),
        Some(deep) => {
            let update = moves::build_update(&pos, &infos, &moves::merge(&deep, &quick), &ctx, depth, true);
            let _ = on_update.send(update.clone());
            Ok(Some(update))
        }
    }
}

/// One step of a move-explanation tree: the best few moves from a position, graded.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExploreResult {
    pub fen: String,
    pub depth: u32,
    /// False while the search is still deepening; the last message has it true.
    pub done: bool,
    pub moves: Vec<moves::RatedMove>,
    /// Set when the game is over in this position: "checkmate", "stalemate" or "draw".
    pub outcome: Option<String>,
}

/// The best `multipv` moves from a position, graded exactly like moves by type, plus the moves
/// in `also` (natural replies such as taking a sacrificed piece) even when they are bad.
/// Streams as Stockfish deepens. Searches run in the order they are asked for, on their own
/// engine, so building a tree never cancels itself.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn explore_position(
    state: State<'_, AppState>,
    fen: String,
    depth: u32,
    multipv: u32,
    recapture_square: Option<String>,
    also: Vec<String>,
    allow_book: bool,
    opponent_erred: bool,
    on_update: Channel<ExploreResult>,
) -> Result<ExploreResult, String> {
    let pos = parse_fen(&fen)?;
    let depth = depth.clamp(1, 30);
    if pos.is_game_over() {
        let outcome = if pos.is_checkmate() {
            "checkmate"
        } else if pos.is_stalemate() {
            "stalemate"
        } else {
            "draw"
        };
        let result = ExploreResult { fen, depth: 0, done: true, moves: Vec::new(), outcome: Some(outcome.to_string()) };
        let _ = on_update.send(result.clone());
        return Ok(result);
    }
    let infos = moves::move_infos(&pos);
    let ctx = moves::Context { allow_book, opponent_erred, recapture: recapture_square.and_then(|s| s.parse().ok()) };
    let _turn = state.explore_lock.lock().await;
    let engine = state.hub.get(Role::Explore).await?;
    let lines = multipv.clamp(1, infos.len() as u32);

    let send = |raw: &crate::engine::RawResult, done: bool| {
        let u = moves::build_update(&pos, &infos, raw, &ctx, depth, done);
        let result = ExploreResult { fen: fen.clone(), depth: u.depth, done, moves: u.moves, outcome: None };
        let _ = on_update.send(result.clone());
        result
    };

    // Every move from the position: the same two passes as moves by type, so a position is
    // ready in about a second. A quick look at every move, then full depth where it matters.
    if lines == infos.len() as u32 && depth > moves::QUICK_DEPTH {
        let Some(quick) = engine.search(SearchRequest::depth(fen.clone(), moves::QUICK_DEPTH, lines), None).await? else {
            return Err("The search was interrupted.".to_string());
        };
        send(&quick, false);
        let deep_moves = moves::deep_candidates(&infos, &quick);
        let mut req = SearchRequest::depth(fen.clone(), depth, deep_moves.len() as u32);
        req.searchmoves = deep_moves;
        let Some(deep) = engine.search(req, None).await? else {
            return Err("The search was interrupted.".to_string());
        };
        return Ok(send(&moves::merge(&deep, &quick), true));
    }

    let (stream_pos, stream_infos, stream_ctx, stream_fen, channel) =
        (pos.clone(), infos.clone(), ctx.clone(), fen.clone(), on_update.clone());
    let on_raw = Box::new(move |raw: &crate::engine::RawResult| {
        let u = moves::build_update(&stream_pos, &stream_infos, raw, &stream_ctx, depth, false);
        let _ = channel.send(ExploreResult { fen: stream_fen.clone(), depth: u.depth, done: false, moves: u.moves, outcome: None });
    });
    let Some(mut raw) = engine.search(SearchRequest::depth(fen.clone(), depth, lines), Some(on_raw)).await? else {
        return Err("The search was interrupted.".to_string());
    };
    // Natural replies the engine does not rank among its best: searched on their own and listed after.
    let missing: Vec<String> = also
        .into_iter()
        .filter(|u| infos.iter().any(|i| &i.uci == u) && !raw.lines.iter().any(|l| l.pv.first() == Some(u)))
        .collect();
    if !missing.is_empty() {
        let mut req = SearchRequest::depth(fen.clone(), depth, missing.len() as u32);
        req.searchmoves = missing;
        if let Some(extra) = engine.search(req, None).await? {
            let offset = raw.lines.len() as u32;
            raw.lines.extend(extra.lines.into_iter().map(|mut l| {
                l.multipv += offset;
                l
            }));
        }
    }
    Ok(send(&raw, true))
}

/// The opening book's view of a position: its name and ECO code, and the book moves from it.
#[tauri::command]
pub async fn opening_explorer(fen: String) -> Result<openings::OpeningInfo, String> {
    let pos = parse_fen(&fen)?;
    Ok(openings::explore(&pos))
}

/// Every named opening line, for the openings library.
#[tauri::command]
pub async fn list_openings() -> Result<Vec<openings::Opening>, String> {
    Ok(openings::entries().to_vec())
}
