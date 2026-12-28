import { Chess } from 'chess.js';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { inDesktopApp } from '@/backend/api';
import type { OpeningEntry } from '@/backend/api';
import { useTheme } from '@/app/theme';
import {
  START_FEN,
  buildFen,
  capturedSummary,
  castlingFromFen,
  castlingPossible,
  gameResult,
  inCheck,
  kingSquare,
  makeMove,
  movedSquares,
  parseGameText,
  parsePlacement,
  parseUci,
  positionKey,
  positionProblem,
  sideToMove,
  toPgn,
} from '@/chess/board';
import type { CastlingRights } from '@/chess/board';
import { tacticTags, withMiss } from '@/chess/classes';
import type { Arrow, BoardMap, Classification, Color, PieceSymbol, Square } from '@/chess/types';
import { Board } from '@/components/board/Board';
import type { BoardProps, EditTool } from '@/components/board/Board';
import { EvalBar, PlayerStrip } from '@/components/board/BoardFrame';
import { FirstIcon, FlipIcon, LastIcon, NextIcon, PrevIcon, UndoIcon } from '@/components/chess-icons';
import { ScreenshotDialog } from '@/components/dialogs/ScreenshotDialog';
import { SettingsDialog } from '@/components/dialogs/SettingsDialog';
import { WindowControls } from '@/components/WindowControls';
import { VerdictCard } from '@/components/panels/AnalysisCards';
import { EditorTools } from '@/components/panels/EditorTools';
import { MoveExplainer } from '@/components/explain/MoveExplainer';
import type { ExplainStart } from '@/components/explain/tree';
import { MovesByTypePanel } from '@/components/panels/MovesByType';
import type { RatedWithClass } from '@/components/panels/MovesByType';
import { MoveList } from '@/components/panels/MovesCard';
import { MovesPanel } from '@/components/panels/MovesPanel';
import { OpeningCard, OpeningsDialog } from '@/components/panels/Openings';
import { ReviewCard } from '@/components/panels/ReviewPanel';
import { GearIcon, MoonIcon, SunIcon } from '@/components/ui/icons';
import { useToast } from '@/components/ui/Toast';
import { pieceUrl } from '@/chess/pieces';
import { useElementSize } from '@/hooks/useElementSize';
import { useEngineInfo, useOpening, useOpeningList, useRatedMoves, useReview } from '@/hooks/useEngine';
import { playSound } from '@/lib/sound';
import { fenAt, gameReducer, initialGame, positionsUpTo } from '@/state/game';
import { boardTheme, strengthDepth, useSettings } from '@/state/settings';

interface EditorState {
  map: BoardMap;
  turn: Color;
  castling: CastlingRights;
  tool: EditTool;
}

/** Arrow colours: the board keeps its own colours in both themes, so arrows are fixed values too. */
const BEST_ARROW = 'rgb(0 0 0)';
const clsColour = (cls: Classification) => `var(--cls-${cls})`;
const ERRORS: ReadonlySet<Classification> = new Set(['mistake', 'blunder', 'miss']);

export default function App() {
  const { settings, update, reset } = useSettings();
  const { theme, toggle } = useTheme();
  const toast = useToast();
  const [game, dispatch] = useReducer(gameReducer, initialGame);
  const [orientation, setOrientation] = useState<Color>('w');
  const [hoverUci, setHoverUci] = useState<string | null>(null);
  const [pinned, setPinned] = useState<{ fen: string; uci: string } | null>(null);
  const [dialog, setDialog] = useState<'screenshot' | 'settings' | 'openings' | null>(null);
  const [shot, setShot] = useState<Blob | null>(null);
  const [explain, setExplain] = useState<ExplainStart | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);

  const fen = fenAt(game);
  const turn = sideToMove(fen);
  const history = useMemo(() => positionsUpTo(game), [game]);
  const result = useMemo(() => gameResult(fen, history), [fen, history]);
  const lastMove = game.ply > 0 ? game.moves[game.ply - 1] : null;
  const atEnd = game.ply === game.moves.length;
  const standardStart = game.startFen === START_FEN;

  const legalMoves = useMemo(() => {
    try {
      return new Chess(fen).moves({ verbose: true }).map((m) => ({ from: m.from, to: m.to, promotion: m.promotion }));
    } catch {
      return [];
    }
  }, [fen]);

  // ------------------------------------------------------------ editing --

  const editorFen = editor ? buildFen(editor.map, editor.turn, editor.castling) : '';
  const editorProblem = editor ? positionProblem(editor.map, editor.turn, editor.castling) : null;
  const editing = editor !== null;

  // Every legal arrangement becomes the position under analysis as it is made.
  const gameRef = useRef(game);
  gameRef.current = game;
  useEffect(() => {
    if (!editor || editorProblem) return;
    const normalised = new Chess(editorFen).fen();
    if (positionKey(normalised) === positionKey(fenAt(gameRef.current))) return;
    dispatch({ type: 'load', startFen: normalised });
    // Only the arrangement matters here, not the editor's other state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorFen, editorProblem]);

  const startEditing = () => {
    setEditor({ map: parsePlacement(fen), turn, castling: castlingFromFen(fen), tool: 'move' });
    setPinned(null);
  };

  /** Legal moves of the piece on a square in the editor's position, as guidance only. */
  const editGuide = useCallback(
    (from: Square): Square[] => {
      if (!editor) return [];
      const piece = editor.map[from];
      if (!piece) return [];
      try {
        const chess = new Chess(buildFen(editor.map, piece.color, editor.castling), { skipValidation: true });
        return chess.moves({ square: from, verbose: true }).map((m) => m.to);
      } catch {
        return [];
      }
    },
    [editor],
  );

  /** Who is to move: part of the setup while editing, otherwise a fresh position with the other side to play. */
  const changeTurn = (next: Color) => {
    if (editor) {
      setEditor({ ...editor, turn: next });
      return;
    }
    if (next === turn) return;
    const fields = fen.split(' ');
    const problem = positionProblem(position, next, castlingFromFen(fen));
    if (problem) {
      toast.error(problem);
      return;
    }
    const hadMoves = game.moves.length > 0;
    dispatch({ type: 'load', startFen: new Chess([fields[0], next, fields[2], '-', '0', fields[5] ?? '1'].join(' ')).fen() });
    toast.info(`${next === 'w' ? 'White' : 'Black'} to move${hadMoves ? '. The move list starts again from this position.' : '.'}`);
  };

  const loadEditorFen = (text: string): string | null => {
    const fields = text.trim().split(/\s+/);
    if (!fields[0] || fields[0].split('/').length !== 8) return 'A FEN starts with eight ranks separated by slashes.';
    setEditor(
      (e) =>
        e && {
          ...e,
          map: parsePlacement(fields[0]),
          turn: fields[1] === 'b' ? 'b' : 'w',
          castling: castlingFromFen(`x x ${fields[2] ?? '-'}`),
        },
    );
    return null;
  };

  // ------------------------------------------------------------ engine --

  // One search drives everything about the current position: the moves by type, the
  // evaluation bar and the best-move arrow. A second engine would only compete for the CPU.
  const analysable = !result.over && !(editing && editorProblem);
  const rated = useRatedMoves(fen, {
    enabled: analysable,
    depth: strengthDepth(settings.strength),
    allowBook: standardStart && game.ply < 30,
    recaptureSquare: lastMove?.captured ? lastMove.to : null,
  });
  const review = useReview(game.startFen, game.moves, { enabled: !editing, depth: strengthDepth(settings.strength) });
  const opening = useOpening(fen, standardStart && !editing);
  const openingList = useOpeningList(dialog === 'openings');
  const engine = useEngineInfo(settings.analysisThreads, settings.analysisHashMb);

  const verdict = lastMove ? review.verdicts[game.ply - 1] : null;
  const lastOpening = useMemo(() => {
    for (let i = game.ply - 1; i >= 0; i--) {
      const v = review.verdicts[i];
      if (v?.opening) return v.opening;
    }
    return null;
  }, [review.verdicts, game.ply]);
  const openingName = opening?.name ?? lastOpening;

  const ratedMoves: RatedWithClass[] = useMemo(() => {
    const moves = rated.update?.moves ?? [];
    const bestWin = moves[0]?.winPct ?? 0;
    const erred = !!verdict && ERRORS.has(verdict.classification);
    return moves.map((m) => ({ ...m, cls: withMiss(m.classification, m.loss, m.winPct, bestWin, erred) }));
  }, [rated.update, verdict]);

  const bestLine = rated.update?.moves[0] ?? null;
  const evalWhite = useMemo(() => {
    if (editorProblem) return { win: null, score: null };
    if (result.over && result.result !== '½-½') return { win: result.result === '1-0' ? 100 : 0, score: null };
    if (bestLine) return { win: turn === 'w' ? bestLine.winPct : 100 - bestLine.winPct, score: bestLine.scoreWhite };
    const e = review.evals[game.ply];
    return e ? { win: e.winWhite, score: e.scoreWhite } : { win: null, score: null };
  }, [bestLine, review.evals, game.ply, turn, result, editorProblem]);

  // ------------------------------------------------------------- moves --

  const playMove = useCallback(
    (from: Square, to: Square, promotion?: PieceSymbol) => {
      const move = makeMove(fen, { from, to, promotion });
      if (!move) return;
      dispatch({ type: 'play', move });
      setHoverUci(null);
      setPinned(null);
    },
    [fen],
  );


  /** Plays a line of moves from the current position (from the move explainer). */
  const playLine = useCallback(
    (ucis: string[]) => {
      let f = fen;
      for (const u of ucis) {
        const move = makeMove(f, parseUci(u));
        if (!move) break;
        dispatch({ type: 'play', move });
        f = move.fenAfter;
      }
      setExplain(null);
      setHoverUci(null);
      setPinned(null);
    },
    [fen],
  );

  const goto = useCallback((ply: number) => {
    dispatch({ type: 'goto', ply });
    setPinned(null);
  }, []);

  const takeBack = () => dispatch({ type: 'takeback', plies: 1 });

  /** Back to the initial position: the editor's arrangement while editing, a new game otherwise. */
  const startingPosition = () => {
    if (editor) {
      setEditor({ ...editor, map: parsePlacement(START_FEN), turn: 'w', castling: { K: true, Q: true, k: true, q: true } });
      return;
    }
    dispatch({ type: 'load', startFen: START_FEN });
    setPinned(null);
  };
  const flip = () => setOrientation((o) => (o === 'w' ? 'b' : 'w'));

  // Slide pieces when stepping one move at a time; jumps just redraw.
  const anim = useRef<{ gameId: number; ply: number; value: BoardProps['animation'] }>({ gameId: game.gameId, ply: game.ply, value: null });
  if (anim.current.gameId !== game.gameId || anim.current.ply !== game.ply) {
    const prev = anim.current;
    let value: BoardProps['animation'] = null;
    if (prev.gameId === game.gameId && game.ply === prev.ply + 1) {
      value = { key: `${game.gameId}:${game.ply}:f`, moves: movedSquares(game.moves[game.ply - 1]) };
    } else if (prev.gameId === game.gameId && game.ply === prev.ply - 1 && game.moves[game.ply]) {
      value = {
        key: `${game.gameId}:${game.ply}:b`,
        moves: movedSquares(game.moves[game.ply]).map(({ from, to }) => ({ from: to, to: from })),
      };
    }
    anim.current = { gameId: game.gameId, ply: game.ply, value };
  }
  const animation = anim.current.value;

  useEffect(() => {
    if (!settings.sounds || !animation || !animation.key.endsWith(':f') || !lastMove) return;
    if (lastMove.san.includes('#') || gameResult(lastMove.fenAfter, history).over) playSound('end');
    else if (lastMove.san.includes('+')) playSound('check');
    else if (lastMove.captured) playSound('capture');
    else if (lastMove.san.startsWith('O-O')) playSound('castle');
    else playSound('move');
    // Once per animation key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animation?.key]);

  // ---------------------------------------------------------- keyboard --

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (dialog || editing) return;
      if (t && (t.closest('input, textarea, select, [role="slider"]') || t.isContentEditable)) return;
      if (e.key === 'ArrowLeft') goto(game.ply - 1);
      else if (e.key === 'ArrowRight') goto(game.ply + 1);
      else if (e.key === 'Home') goto(0);
      else if (e.key === 'End') goto(game.moves.length);
      else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) flip();
      else if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey)) takeBack();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ------------------------------------------------------ screenshots --

  const openScreenshot = useCallback((blob: Blob | null) => {
    setShot(blob);
    setDialog('screenshot');
  }, []);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (dialog) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea')) return;
      const file = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))?.getAsFile();
      if (!file) return;
      e.preventDefault();
      openScreenshot(file);
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const file = e.dataTransfer?.files[0];
      if (!file || !file.type.startsWith('image/') || dialog) return;
      e.preventDefault();
      openScreenshot(file);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [dialog, openScreenshot]);

  // ------------------------------------------------------- import/export --

  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`${what} copied`),
      () => toast.error(`Could not copy the ${what}. The clipboard is not available.`),
    );

  const loadOpening = (o: OpeningEntry) => {
    try {
      const g = parseGameText(o.moves);
      setEditor(null);
      dispatch({ type: 'load', startFen: g.startFen, moves: g.moves, ply: g.moves.length });
      toast.success(`Loaded ${o.eco} ${o.name}`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  // ------------------------------------------------------------- board --

  const [areaRef, area] = useElementSize<HTMLElement>();
  const evalWidth = settings.showEvalBar ? 40 : 0;
  const boardSize = Math.max(240, Math.floor(Math.min(area.width - evalWidth, area.height - 2 * 40 - 56) / 8) * 8);

  const arrows: Arrow[] = [];
  if (!(editing && editorProblem)) {
    const hoveredClass: Classification | null = hoverUci
      ? (ratedMoves.find((m) => m.uci === hoverUci)?.cls ??
        (opening?.moves.some((m) => m.uci === hoverUci) ? 'book' : null))
      : null;
    if (pinned && pinned.fen === fen) {
      const { from, to } = parseUci(pinned.uci);
      arrows.push({ from, to, color: clsColour('best'), opacity: 0.9 });
    } else if (hoverUci && hoveredClass) {
      const { from, to } = parseUci(hoverUci);
      arrows.push({ from, to, color: clsColour(hoveredClass), opacity: 0.9 });
    } else if (settings.showBestArrow && bestLine && !result.over) {
      const { from, to } = parseUci(bestLine.uci);
      arrows.push({ from, to, color: BEST_ARROW, opacity: 0.5 });
    }
  }

  const startMap = useMemo(() => parsePlacement(game.startFen), [game.startFen]);
  const position = useMemo(() => parsePlacement(fen), [fen]);
  const captured = capturedSummary(startMap, position);
  const strip = (c: Color) => (
    <PlayerStrip
      color={c}
      name={c === 'w' ? 'White' : 'Black'}
      captured={c === 'w' ? captured.lostByBlack : captured.lostByWhite}
      lead={c === 'w' ? captured.whiteLead : -captured.whiteLead}
      toMove={!editing && !result.over && turn === c}
    />
  );
  const top: Color = orientation === 'w' ? 'b' : 'w';

  const board = editor ? (
    <Board
      position={editor.map}
      orientation={orientation}
      size={boardSize}
      theme={boardTheme(settings.boardTheme)}
      showCoordinates={settings.showCoordinates}
      arrows={arrows}
      editMode
      editTool={editor.tool}
      editGuide={editGuide}
      onEditPut={(sq, piece) =>
        setEditor((e) => {
          if (!e) return e;
          const map = { ...e.map };
          if (piece) map[sq] = piece;
          else delete map[sq];
          return { ...e, map };
        })
      }
      onEditMove={(from, to) =>
        setEditor((e) => {
          if (!e) return e;
          const map = { ...e.map };
          const piece = map[from];
          delete map[from];
          if (to && piece) map[to] = piece;
          return { ...e, map };
        })
      }
      label="Chess board, editing"
    />
  ) : (
    <Board
      position={position}
      orientation={orientation}
      size={boardSize}
      theme={boardTheme(settings.boardTheme)}
      showCoordinates={settings.showCoordinates}
      turn={turn}
      movable={result.over ? 'none' : 'both'}
      legalMoves={legalMoves}
      onMove={playMove}
      autoQueen={settings.autoQueen}
      lastMove={lastMove ? { from: lastMove.from, to: lastMove.to } : null}
      checkSquare={inCheck(fen) ? kingSquare(fen, turn) : null}
      arrows={arrows}
      badge={lastMove && verdict ? { square: lastMove.to, cls: verdict.classification } : null}
      animation={animation}
      label={`Chess board, ${turn === 'w' ? 'White' : 'Black'} to move`}
    />
  );

  const subtitle = editing ? 'Editing the board' : result.over ? result.reason : (openingName ?? '');

  // ------------------------------------------------------------ layout --

  return (
    <div className="app">
      <a href="#board" className="skip-link">
        Skip to the board
      </a>
      {/* The window has no frame: this header is its title bar, dragged from anywhere that is not a control. */}
      <header className="app-header" data-tauri-drag-region>
        <span className="app-logo" style={{ backgroundImage: `url("${pieceUrl('w', 'n')}")` }} aria-hidden="true" data-tauri-drag-region />
        <h1 className="display text-[1.75rem]" data-tauri-drag-region>
          Chess-P
        </h1>
        {subtitle && (
          <p className="meta min-w-0 truncate text-[0.8125rem]" data-tauri-drag-region>
            {subtitle}
          </p>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2" data-tauri-drag-region>
          {engine.info && <span className="meta mr-2 hidden xl:inline">{engine.info.name}</span>}
          <button type="button" className="btn-secondary" onClick={() => openScreenshot(null)} title="Load a position from a screenshot (or paste one with Ctrl+V)">
            Board from screenshot
          </button>
          <button type="button" className="btn-ghost" onClick={() => copy(fen, 'FEN')}>
            Copy FEN
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => copy(toPgn(game.startFen, game.moves, result.over ? result.result : undefined), 'PGN')}
          >
            Copy PGN
          </button>
          <button
            type="button"
            className="icon-btn ml-1"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={(e) => toggle(e.currentTarget)}
          >
            {theme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
          </button>
          <button type="button" className="icon-btn" aria-label="Settings" title="Settings" onClick={() => setDialog('settings')}>
            <GearIcon size={16} />
          </button>
          <span className="header-divider" aria-hidden="true" />
          <WindowControls />
        </div>
      </header>

      <main className="workspace">
        <MovesByTypePanel
          fen={fen}
          update={rated.update}
          moves={ratedMoves}
          error={rated.error}
          gameOver={result.over}
          waiting={editing && editorProblem ? 'Waiting for a legal position.' : null}
          onHover={setHoverUci}
          onExplain={(m) =>
            setExplain({
              fen,
              uci: m.uci,
              cls: m.cls,
              scoreWhite: m.scoreWhite,
              loss: m.loss,
              tags: tacticTags(m),
              pvSan: m.pvSan,
              best: ratedMoves[0] && ratedMoves[0].uci !== m.uci ? { san: ratedMoves[0].san, scoreWhite: ratedMoves[0].scoreWhite } : null,
              playable: true,
              bookAllowed: standardStart && game.ply < 30,
              opening: m.book ? `${m.book.eco} ${m.book.name}` : null,
            })
          }
        />
        <section id="board" ref={areaRef} className="board-area" aria-label="Board">
          <div className="board-stack" style={{ width: boardSize + evalWidth }}>
            <div style={{ paddingLeft: evalWidth }}>{strip(top)}</div>
            <div className="flex items-start gap-3.5">
              {evalWidth > 0 && <EvalBar height={boardSize} winWhite={evalWhite.win} scoreWhite={evalWhite.score} orientation={orientation} />}
              {board}
            </div>
            <div style={{ paddingLeft: evalWidth }}>{strip(top === 'w' ? 'b' : 'w')}</div>
            <div className="board-controls" style={{ paddingLeft: evalWidth }}>
              <button type="button" className="icon-btn" onClick={() => goto(0)} disabled={editing || game.ply === 0} aria-label="First move" title="First move (Home)">
                <FirstIcon />
              </button>
              <button type="button" className="icon-btn" onClick={() => goto(game.ply - 1)} disabled={editing || game.ply === 0} aria-label="Previous move" title="Previous move (←)">
                <PrevIcon />
              </button>
              <span className="meta tabular w-16 text-center">
                {game.ply} of {game.moves.length}
              </span>
              <button type="button" className="icon-btn" onClick={() => goto(game.ply + 1)} disabled={editing || atEnd} aria-label="Next move" title="Next move (→)">
                <NextIcon />
              </button>
              <button type="button" className="icon-btn" onClick={() => goto(game.moves.length)} disabled={editing || atEnd} aria-label="Last move" title="Last move (End)">
                <LastIcon />
              </button>
              <span className="flex-1" />
              <button
                type="button"
                className="icon-btn"
                onClick={takeBack}
                disabled={editing || game.moves.length === 0}
                aria-label="Take back the last move"
                title="Take back (Ctrl+Z)"
              >
                <UndoIcon />
              </button>
              <button type="button" className="btn-secondary" onClick={startingPosition}>
                Starting position
              </button>
              <button type="button" className="icon-btn" onClick={flip} aria-label="Flip the board" title="Flip the board (F)">
                <FlipIcon />
              </button>
            </div>
          </div>
        </section>

        <aside className="side" aria-label="Analysis">
          {!inDesktopApp && (
            <p className="notice" role="alert">
              Stockfish runs in the desktop app. Start Chess-P with <code>npm run app:dev</code>, or install it, to analyse.
            </p>
          )}
          <MovesPanel
            mode={editing ? 'edit' : 'moves'}
            onMode={(m) => (m === 'edit' ? (editing ? undefined : startEditing()) : setEditor(null))}
            turn={editor ? editor.turn : turn}
            onTurn={changeTurn}
            turnDisabled={!editing && result.over}
            onClear={() => setEditor((e) => e && { ...e, map: {} })}
          >
            {editor ? (
              <EditorTools
                tool={editor.tool}
                onTool={(tool) => setEditor((e) => e && { ...e, tool })}
                onDropPiece={(sq, piece) => setEditor((e) => e && { ...e, map: { ...e.map, [sq]: piece } })}
                castling={editor.castling}
                possible={castlingPossible(editor.map)}
                onCastling={(castling) => setEditor((e) => e && { ...e, castling })}
                fen={editorFen}
                problem={editorProblem}
                onLoadFen={loadEditorFen}
              />
            ) : (
              <MoveList
                startFen={game.startFen}
                moves={game.moves}
                ply={game.ply}
                verdicts={review.verdicts}
                result={result.over ? result.result : null}
                onGoto={goto}
              />
            )}
          </MovesPanel>
          {!editing && (
            <VerdictCard
              move={lastMove}
              verdict={verdict}
              reviewing
              onShowBest={() => {
                if (!verdict?.bestUci || !lastMove) return;
                goto(game.ply - 1);
                setPinned({ fen: lastMove.fenBefore, uci: verdict.bestUci });
              }}
              onExplain={() => {
                if (!verdict || !lastMove) return;
                setExplain({
                  fen: lastMove.fenBefore,
                  uci: lastMove.uci,
                  cls: verdict.classification,
                  scoreWhite: verdict.playedScoreWhite,
                  loss: verdict.loss,
                  tags: tacticTags(verdict),
                  pvSan: [],
                  best: verdict.bestSan && verdict.bestUci !== verdict.uci ? { san: verdict.bestSan, scoreWhite: verdict.bestScoreWhite } : null,
                  playable: false,
                  bookAllowed: standardStart && game.ply - 1 < 30,
                  opening: verdict.opening,
                });
              }}
            />
          )}
          {standardStart && !editing && (
            <OpeningCard info={opening} lastKnown={lastOpening} onBrowse={() => setDialog('openings')} />
          )}
          {!editing && game.moves.length > 0 && (
            <ReviewCard moves={game.moves} verdicts={review.verdicts} evals={review.evals} progress={review.progress} ply={game.ply} onGoto={goto} />
          )}
        </aside>
      </main>

      <ScreenshotDialog
        open={dialog === 'screenshot'}
        initial={shot}
        theme={boardTheme(settings.boardTheme)}
        onClose={() => setDialog(null)}
        onLoad={(map, t) => {
          const all = { K: true, Q: true, k: true, q: true };
          const problem = positionProblem(map, t, all);
          setDialog(null);
          if (problem) {
            // Not legal as read: open it in the editor to correct; the engine waits for a legal position.
            setEditor({ map, turn: t, castling: all, tool: 'move' });
            toast.info(`Loaded as read. ${problem}`);
            return;
          }
          setEditor(null);
          dispatch({ type: 'load', startFen: new Chess(buildFen(map, t, all)).fen() });
          toast.success('Position loaded from the screenshot');
        }}
      />
      <MoveExplainer
        start={explain}
        theme={boardTheme(settings.boardTheme)}
        orientation={orientation}
        view={settings.treeView}
        onViewChange={(treeView) => update({ treeView })}
        onClose={() => setExplain(null)}
        onPlay={playLine}
      />
      <OpeningsDialog open={dialog === 'openings'} list={openingList} onClose={() => setDialog(null)} onLoad={loadOpening} />
      <SettingsDialog
        open={dialog === 'settings'}
        onClose={() => setDialog(null)}
        settings={settings}
        update={update}
        reset={reset}
        info={engine.info}
        infoError={engine.error}
      />
    </div>
  );
}
