//! Chess-P's desktop backend: hosts native Stockfish processes and does the chess
//! work behind the UI (move classification, every move rated, alien moves, game review,
//! the opening book).

pub mod analysis;
pub mod chess;
pub mod commands;
pub mod moves;
pub mod engine;
pub mod review;

use tauri::Manager;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::engine_info,
            commands::set_engine_config,
            commands::analyze,
            commands::stop_analysis,
            commands::review_game,
            commands::cancel_review,
            commands::rate_moves,
            commands::opening_explorer,
            commands::list_openings,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<AppState>().hub.kill_all();
            }
        });
}
