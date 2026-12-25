//! The Tauri commands the frontend calls (contract: src/backend/api.ts).

use serde::Serialize;
use shakmaty::Position;
use tauri::State;
use tauri::ipc::Channel;

use crate::analysis::{self, AnalysisUpdate};
use crate::chess::classify::SHALLOW_DEPTH;
use crate::chess::openings;
use crate::chess::util::parse_fen;
use crate::engine::{EngineHub, Role, SearchRequest};
use crate::moves::{self, MovesUpdate};
use crate::review::{ReviewEvent, ReviewState, ReviewSummary, run_review};

#[derive(Default)]
pub struct AppState {
    pub hub: EngineHub,
    pub review: ReviewState,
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
    let engine = state.hub.get(Role::Analysis).await?;
    let (threads, hash_mb) = state.hub.analysis_config();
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
    state.hub.set_analysis_config(analysis_threads, analysis_hash_mb).await;
    Ok(())
}

#[tauri::command]
pub async fn analyze(
    state: State<'_, AppState>,
    fen: String,
    depth: u32,
    multipv: u32,
    on_update: Channel<AnalysisUpdate>,
) -> Result<Option<AnalysisUpdate>, String> {
    let pos = parse_fen(&fen)?;
    let depth = depth.clamp(1, 60);
    if pos.is_game_over() {
        let update = AnalysisUpdate::finished(fen, depth);
        let _ = on_update.send(update.clone());
        return Ok(Some(update));
    }
    let engine = state.hub.get(Role::Analysis).await?;
    let stream_pos = pos.clone();
    let channel = on_update.clone();
    let on_raw = Box::new(move |raw: &crate::engine::RawResult| {
        let _ = channel.send(analysis::build_update(&stream_pos, raw, depth, false));
    });
    let req = SearchRequest::depth(fen, depth, multipv.clamp(1, 10));
    match engine.search(req, Some(on_raw)).await? {
        None => Ok(None),
        Some(raw) => {
            let update = analysis::build_update(&pos, &raw, depth, true);
            let _ = on_update.send(update.clone());
            Ok(Some(update))
        }
    }
}

#[tauri::command]
pub async fn stop_analysis(state: State<'_, AppState>) -> Result<(), String> {
    if let Some(engine) = state.hub.running(Role::Analysis).await {
        engine.stop();
    }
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
    let lines = infos.len() as u32;

    // The engine's quick look first (milliseconds), so brilliance can be judged by what it missed.
    let Some(quick) = engine.search(SearchRequest::depth(fen.clone(), SHALLOW_DEPTH.min(depth), lines), None).await? else {
        return Ok(None);
    };
    let shallow = moves::Shallow::from_raw(&quick);

    let req = SearchRequest::depth(fen, depth, lines);
    let (stream_pos, stream_infos, stream_shallow, stream_ctx, channel) =
        (pos.clone(), infos.clone(), shallow.clone(), ctx.clone(), on_update.clone());
    let on_raw = Box::new(move |raw: &crate::engine::RawResult| {
        let _ = channel.send(moves::build_update(&stream_pos, &stream_infos, raw, &stream_shallow, &stream_ctx, depth, false));
    });
    match engine.search(req, Some(on_raw)).await? {
        None => Ok(None),
        Some(raw) => {
            let update = moves::build_update(&pos, &infos, &raw, &shallow, &ctx, depth, true);
            let _ = on_update.send(update.clone());
            Ok(Some(update))
        }
    }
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
