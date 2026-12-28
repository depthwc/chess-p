//! Integration tests against the real Stockfish binary. Each test prints a note and
//! passes when the engine is missing (run `npm run fetch-engine` to enable them).

use std::sync::{Arc, Mutex};

use chess_p_lib::chess::classify::Classification;
use chess_p_lib::chess::util::{START_FEN, parse_fen, parse_uci};
use chess_p_lib::engine::{Engine, EngineHub, SearchRequest, resolve_engine_path};
use chess_p_lib::moves::{Context, QUICK_DEPTH, build_update as rate_update, deep_candidates, merge, move_infos};
use chess_p_lib::review::{ReviewEvent, ReviewState, run_review};

async fn engine() -> Option<(Engine, tokio::process::Child)> {
    let Some(path) = resolve_engine_path() else {
        eprintln!("note: Stockfish binary not found, skipping engine integration test");
        return None;
    };
    Some(Engine::spawn(&path, 2, 32).await.expect("spawn stockfish"))
}

#[tokio::test(flavor = "multi_thread")]
async fn searches_the_start_position_and_grades_its_lines() {
    let Some((engine, _child)) = engine().await else { return };
    assert!(engine.name().starts_with("Stockfish"), "{}", engine.name());

    let updates = Arc::new(Mutex::new(0usize));
    let counter = updates.clone();
    let on_update = Box::new(move |_: &chess_p_lib::engine::RawResult| *counter.lock().unwrap() += 1);
    let raw = engine
        .search(SearchRequest::depth(START_FEN, 10, 3), Some(on_update))
        .await
        .expect("search")
        .expect("not superseded");
    assert_eq!(raw.lines.len(), 3);
    assert!(raw.depth >= 10);
    assert!(raw.bestmove.is_some());

    let pos = parse_fen(START_FEN).unwrap();
    let rated = rate_update(&pos, &move_infos(&pos), &raw, &Context::default(), 10, true);
    assert_eq!(rated.moves.len(), 3);
    for m in &rated.moves {
        assert!(!m.san.is_empty());
        assert!(parse_uci(&pos, &m.uci).is_some(), "{} is legal", m.uci);
        assert!(m.pv_san.len() > 1);
    }
    assert!(matches!(rated.moves[0].classification, Classification::Best | Classification::Great));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_search_supersedes_the_running_one() {
    let Some((engine, _child)) = engine().await else { return };
    let slow = {
        let e = engine.clone();
        tokio::spawn(async move { e.search(SearchRequest::depth(START_FEN, 60, 1), None).await })
    };
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    let fast = engine
        .search(SearchRequest::depth("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", 8, 1), None)
        .await
        .expect("search");
    assert!(slow.await.unwrap().expect("no error").is_none(), "the first search resolves as superseded");
    let fast = fast.expect("the second search completes");
    assert_eq!(fast.fen, "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");

    // stop() resolves the running search as None too.
    let stopped = {
        let e = engine.clone();
        tokio::spawn(async move { e.search(SearchRequest::depth(START_FEN, 60, 1), None).await })
    };
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    engine.stop();
    assert!(stopped.await.unwrap().expect("no error").is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn searchmoves_limits_the_lines_and_every_move_can_be_rated() {
    let Some((engine, _child)) = engine().await else { return };
    let mut req = SearchRequest::depth(START_FEN, 8, 5);
    req.searchmoves = vec!["a2a3".into(), "h2h4".into()];
    let raw = engine.search(req, None).await.unwrap().unwrap();
    let firsts: Vec<&str> = raw.lines.iter().map(|l| l.pv[0].as_str()).collect();
    assert_eq!(raw.lines.len(), 2, "{firsts:?}");
    assert!(firsts.iter().all(|m| *m == "a2a3" || *m == "h2h4"));

    // MultiPV set to every legal move: all twenty openings come back, graded.
    let pos = parse_fen(START_FEN).unwrap();
    let infos = move_infos(&pos);
    let raw = engine.search(SearchRequest::depth(START_FEN, 8, infos.len() as u32), None).await.unwrap().unwrap();
    assert_eq!(raw.lines.len(), 20);
    let rated = rate_update(&pos, &infos, &raw, &Context { allow_book: true, ..Context::default() }, 8, true);
    assert_eq!(rated.moves.len(), 20);
    assert!(rated.moves.iter().any(|m| m.classification == Classification::Book && m.san == "e4"));
    assert!(rated.moves.iter().all(|m| parse_uci(&pos, &m.uci).is_some()));
}

#[tokio::test(flavor = "multi_thread")]
async fn reviews_a_short_game_with_book_moves_and_mate() {
    if resolve_engine_path().is_none() {
        eprintln!("note: Stockfish binary not found, skipping review integration test");
        return;
    }
    let hub = EngineHub::new();
    let state = ReviewState::default();
    // Legal's mate pattern: 1.e4 e5 2.Nf3 d6 3.Bc4 Bg4 4.Nc3 g6? 5.Nxe5 Bxd1?? 6.Bxf7+ Ke7 7.Nd5#
    let moves: Vec<String> = ["e2e4", "e7e5", "g1f3", "d7d6", "f1c4", "c8g4", "b1c3", "g7g6", "f3e5", "g4d1", "c4f7", "e8e7", "c3d5"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink = events.clone();
    let generation = state.next_generation();
    let summary = run_review(&hub, &state, generation, START_FEN, &moves, 10, |e| sink.lock().unwrap().push(e))
        .await
        .expect("review")
        .expect("not superseded");
    hub.kill_all();

    let events = events.lock().unwrap();
    let verdicts: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            ReviewEvent::Verdict { verdict } => Some(verdict.as_ref().clone()),
            _ => None,
        })
        .collect();
    assert_eq!(verdicts.len(), moves.len());
    for (i, v) in verdicts.iter().enumerate() {
        assert_eq!(v.index, i);
        assert_eq!(v.uci, moves[i]);
    }
    assert_eq!(verdicts[0].classification, Classification::Book, "1.e4 is book");
    assert_eq!(verdicts[3].classification, Classification::Book, "2...d6 is book (Philidor)");
    assert_eq!(verdicts[3].opening.as_deref(), Some("Philidor Defense"));
    assert_eq!(summary.opening.as_deref(), Some("Philidor Defense"));
    let bxd1 = &verdicts[9];
    assert!(
        matches!(bxd1.classification, Classification::Blunder | Classification::Mistake),
        "5...Bxd1 walks into mate: {:?}",
        bxd1.classification
    );
    assert_eq!(verdicts[12].win_after, 100.0, "7.Nd5 is mate");
    let positions = events.iter().filter(|e| matches!(e, ReviewEvent::Position { .. })).count();
    assert_eq!(positions, moves.len() + 1);
    assert!(summary.accuracy_white.is_some() && summary.accuracy_black.is_some());
    assert!(summary.complete);
}

#[tokio::test(flavor = "multi_thread")]
async fn legall_knight_takes_e5_is_brilliant_at_depth_18() {
    let Some((engine, _child)) = engine().await else { return };
    // 1.e4 e5 2.Nf3 d6 3.Bc4 Bg4 4.Nc3 g6: 5.Nxe5 offers the queen and wins.
    let fen = "rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5";
    let pos = parse_fen(fen).unwrap();
    let infos = move_infos(&pos);
    let raw = engine.search(SearchRequest::depth(fen, 18, infos.len() as u32), None).await.unwrap().unwrap();
    let rated = rate_update(&pos, &infos, &raw, &Context::default(), 18, true);
    let nxe5 = rated.moves.iter().find(|m| m.san == "Nxe5").expect("Nxe5 is rated");
    assert_eq!(nxe5.classification, Classification::Brilliant, "{:?}", rated.moves.iter().map(|m| (&m.san, m.classification)).collect::<Vec<_>>());
}

#[tokio::test(flavor = "multi_thread")]
async fn two_stage_rating_keeps_the_brilliant_move() {
    let Some((engine, _child)) = engine().await else { return };
    let fen = "rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5";
    let pos = parse_fen(fen).unwrap();
    let infos = move_infos(&pos);
    let started = std::time::Instant::now();
    let quick = engine.search(SearchRequest::depth(fen, QUICK_DEPTH, infos.len() as u32), None).await.unwrap().unwrap();
    let quick_ms = started.elapsed().as_millis();
    let deep_moves = deep_candidates(&infos, &quick);
    let mut req = SearchRequest::depth(fen, 18, deep_moves.len() as u32);
    req.searchmoves = deep_moves.clone();
    let deep = engine.search(req, None).await.unwrap().unwrap();
    let total_ms = started.elapsed().as_millis();
    eprintln!("quick pass {quick_ms} ms, deep pass on {} of {} moves, total {total_ms} ms", deep_moves.len(), infos.len());

    let rated = rate_update(&pos, &infos, &merge(&deep, &quick), &Context::default(), 18, true);
    assert_eq!(rated.moves.len(), infos.len(), "every legal move is graded");
    let nxe5 = rated.moves.iter().find(|m| m.san == "Nxe5").unwrap();
    assert_eq!(nxe5.classification, Classification::Brilliant);
}
