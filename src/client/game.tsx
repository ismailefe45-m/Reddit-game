import './index.css';

import { StrictMode, useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { navigateTo, showToast } from '@devvit/web/client';
import {
  DIRS,
  boardOf,
  generate,
  rotate,
  stepTarget,
  sweptCells,
  walkPath,
  walls,
  type Action,
  type Puzzle,
} from '../shared/puzzle';
import { dayOf, puzzleNumber } from '../shared/day';
import type { CompleteResponse, InitResponse, ShareResponse, Stats } from '../shared/api';
import { THEME_NAMES, type Mode } from '../shared/puzzle';
import { chainGrid, chainLengths, sharePlain, stars } from '../shared/share';
import { BoardView } from './board';
import { sfx } from './sfx';

type Snapshot = { rots: number[]; cell: number; actions: Action[]; rotations: number };

const TUTORIAL_KEY = 'turnstill:tutorial-seen';

function safeGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function safeSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}

async function loadInit(mode: Mode): Promise<InitResponse> {
  try {
    const res = await fetch(`/api/init?mode=${mode}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as InitResponse;
  } catch (err) {
    console.warn('init failed, playing offline', err);
    const day = dayOf(Date.now());
    // Expert puzzles live on the server; offline play falls back to the daily board
    return {
      type: 'init',
      mode: 'daily',
      postId: 'offline',
      username: null,
      day,
      number: puzzleNumber(day),
      isToday: true,
      puzzle: generate(day),
      me: null,
      streak: 0,
      stats: { players: 0, top: [], parCount: 0 },
    };
  }
}

export const App = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<BoardView | null>(null);
  const stateRef = useRef<Snapshot | null>(null);
  const historyRef = useRef<Snapshot[]>([]);
  const startTimeRef = useRef(0);

  const [init, setInit] = useState<InitResponse | null>(null);
  const [rotations, setRotations] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [result, setResult] = useState<CompleteResponse | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [showTutorial, setShowTutorial] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [muted, setMuted] = useState(sfx.isMuted());
  const [winActions, setWinActions] = useState<Action[] | null>(null);
  const [posting, setPosting] = useState(false);
  const [postedUrl, setPostedUrl] = useState<string | null | undefined>(undefined);
  const [switching, setSwitching] = useState(false);

  // load
  useEffect(() => {
    void loadInit('daily').then((data) => {
      setInit(data);
      setStats(data.stats);
      if (!safeGet(TUTORIAL_KEY)) setShowTutorial(true);
    });
  }, []);

  const switchMode = (mode: Mode) => {
    if (!init || init.mode === mode || switching || viewRef.current?.busy) return;
    sfx.tap();
    setSwitching(true);
    void loadInit(mode)
      .then((data) => {
        if (data.mode !== mode) showToast('Expert needs a connection — showing the daily board');
        setInit(data);
        setStats(data.stats);
        setResult(null);
        setWinActions(null);
        setPostedUrl(undefined);
      })
      .finally(() => setSwitching(false));
  };

  const puzzle: Puzzle | null = init?.puzzle ?? null;

  const resetState = useCallback(() => {
    if (!puzzle || !viewRef.current) return;
    stateRef.current = { rots: puzzle.rots.slice(), cell: puzzle.start, actions: [], rotations: 0 };
    historyRef.current = [];
    viewRef.current.setState(puzzle.rots, puzzle.start);
    setRotations(0);
    setCanUndo(false);
    startTimeRef.current = Date.now();
  }, [puzzle]);

  // set up board view
  useEffect(() => {
    if (!puzzle || !canvasRef.current) return;
    const view = new BoardView(canvasRef.current);
    viewRef.current = view;
    view.setPuzzle(puzzle);
    resetState();
    view.resize();
    if (safeGet(TUTORIAL_KEY)) view.stopTutorialPulse();
    const onResize = () => view.resize();
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver(onResize);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => {
      window.removeEventListener('resize', onResize);
      ro.disconnect();
      view.destroy();
    };
  }, [puzzle, resetState]);

  const submit = useCallback(
    async (snap: Snapshot) => {
      if (!init || !puzzle) return;
      setWinActions(snap.actions);
      viewRef.current?.setWon(true);
      const seconds = Math.round((Date.now() - startTimeRef.current) / 1000);
      const local: CompleteResponse = {
        type: 'complete',
        rotations: snap.rotations,
        par: puzzle.par,
        me: null,
        improved: false,
        streak: init.streak,
        stats: stats ?? { players: 0, top: [], parCount: 0 },
      };
      if (init.postId === 'offline') {
        sfx.win(snap.rotations <= puzzle.par);
        setResult(local);
        return;
      }
      sfx.win(snap.rotations <= puzzle.par);
      setSubmitting(true);
      try {
        const res = await fetch('/api/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ day: init.day, mode: init.mode, actions: snap.actions, seconds }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as CompleteResponse;
        setResult(data);
        setStats(data.stats);
      } catch (err) {
        console.error(err);
        showToast('Could not save your score — check your connection');
        setResult(local);
      } finally {
        setSubmitting(false);
      }
    },
    [init, puzzle, stats]
  );

  const moveTo = useCallback(
    (target: number) => {
      const view = viewRef.current;
      const st = stateRef.current;
      if (!view || !st || !puzzle || view.busy || result) return;
      const w = walls(boardOf(puzzle), st.rots);
      const path = walkPath(puzzle.size, w, st.cell, target);
      if (!path) {
        sfx.blocked();
        view.refuse();
        showToast("Can't get there yet — rotate some walls!");
        return;
      }
      if (!path.length) return;
      const snap: Snapshot = {
        ...st,
        cell: target,
        actions: [...st.actions, { t: 'm', c: target }],
      };
      stateRef.current = snap;
      sfx.walk(path.length, 75);
      view.animateWalk(path, () => {
        if (target === puzzle.goal) void submit(snap);
      });
    },
    [puzzle, result, submit]
  );

  const rotatePivot = useCallback(
    (index: number) => {
      const view = viewRef.current;
      const st = stateRef.current;
      if (!view || !st || !puzzle || view.busy || result) return null;
      const board = boardOf(puzzle);
      const swept = sweptCells(board, st.rots, index);
      if (swept[st.cell]) {
        // an arm would swing through the player — the gear jams
        sfx.blocked();
        view.refuse(swept);
        showToast("Jammed — you're standing in that wall's path!");
        return false;
      }
      historyRef.current.push(st);
      const rots = st.rots.slice();
      const steps = rotate(board, rots, index);
      const snap: Snapshot = {
        rots,
        cell: st.cell,
        actions: [...st.actions, { t: 'r', i: index }],
        rotations: st.rotations + 1,
      };
      stateRef.current = snap;
      view.animateRotation(steps, rots);
      sfx.rotate(index, steps.map((s) => s.depth));
      setRotations(snap.rotations);
      setCanUndo(true);
      if (steps.length >= 3) showToast(`Chain reaction ×${steps.length}!`);
      return true;
    },
    [puzzle, result]
  );

  const undo = useCallback(() => {
    const view = viewRef.current;
    const prev = historyRef.current.pop();
    if (!view || !prev || view.busy) return;
    sfx.undo();
    stateRef.current = prev;
    view.setState(prev.rots, prev.cell);
    setRotations(prev.rotations);
    setCanUndo(historyRef.current.length > 0);
  }, []);

  // pointer input
  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLCanvasElement>) => {
      sfx.unlock();
      const view = viewRef.current;
      const hit = view?.hitTest(e.clientX, e.clientY);
      if (!view || !hit) return;
      if (hit.kind === 'pivot') {
        const ok = rotatePivot(hit.index);
        if (ok !== null) view.ripple(e.clientX, e.clientY, ok ? 'pivot' : 'bad');
      } else {
        view.ripple(e.clientX, e.clientY, 'cell');
        moveTo(hit.index);
      }
    },
    [moveTo, rotatePivot]
  );

  // keyboard: arrows walk one step
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = stateRef.current;
      if (!st || !puzzle) return;
      const map: Record<string, number> = {
        ArrowUp: DIRS[0],
        ArrowRight: DIRS[1],
        ArrowDown: DIRS[2],
        ArrowLeft: DIRS[3],
      };
      const d = map[e.key];
      if (d !== undefined) {
        const t = stepTarget(puzzle.size, walls(boardOf(puzzle), st.rots), st.cell, d);
        if (t >= 0) moveTo(t);
        e.preventDefault();
      } else if (e.key === 'z' || e.key === 'Backspace') undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [puzzle, moveTo, undo]);

  const closeTutorial = () => {
    setShowTutorial(false);
    safeSet(TUTORIAL_KEY, '1');
    viewRef.current?.stopTutorialPulse();
  };

  const toggleMute = () => {
    const next = !muted;
    sfx.setMuted(next);
    setMuted(next);
    if (!next) sfx.tap();
  };

  const doReset = () => {
    sfx.reset();
    resetState();
  };

  const playAgain = () => {
    setResult(null);
    resetState();
  };

  const shareInput = () =>
    init && winActions && result
      ? { puzzle: init.puzzle, number: init.number, actions: winActions, streak: result.streak }
      : null;

  const copyResult = async () => {
    const input = shareInput();
    if (!input) return;
    sfx.tap();
    const text = sharePlain(input);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Result copied!');
    } catch {
      showToast(text);
    }
  };

  const postComment = async () => {
    if (!init || !winActions || posting) return;
    if (postedUrl !== undefined) {
      if (postedUrl) navigateTo(postedUrl);
      return;
    }
    sfx.tap();
    setPosting(true);
    try {
      const res = await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ day: init.day, mode: init.mode, actions: winActions }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ShareResponse;
      setPostedUrl(data.commentUrl);
      showToast(data.alreadyShared ? 'You already posted today’s result' : 'Posted to the comments! 💬');
    } catch (err) {
      console.error(err);
      sfx.blocked();
      showToast('Could not post — try “Copy” instead');
    } finally {
      setPosting(false);
    }
  };

  if (!init || !puzzle) {
    return (
      <div className="screen center">
        <div className="spinner" />
      </div>
    );
  }

  const overPar = rotations > puzzle.par;
  const canComment = !!init.username && init.postId !== 'offline';

  return (
    <div className="screen">
      <header className="hud">
        <div className="title">
          <span className="logo">TURNSTILL</span>
          <span className="sub">
            #{init.number} · {puzzle.difficulty}
            {puzzle.theme && ` · ${THEME_NAMES[puzzle.theme]}`}
            {!init.isToday && ' · archive'}
          </span>
        </div>
        <div className={`counter ${overPar ? 'over' : ''}`}>
          <span className="big">{rotations}</span>
          <span className="small">turns · par {puzzle.par}</span>
        </div>
      </header>

      {init.postId !== 'offline' && (
        <div className="modes" role="tablist">
          <button
            role="tab"
            aria-selected={init.mode === 'daily'}
            className={init.mode === 'daily' ? 'on' : ''}
            onClick={() => switchMode('daily')}
            disabled={switching}
          >
            Daily
          </button>
          <button
            role="tab"
            aria-selected={init.mode === 'expert'}
            className={`expert ${init.mode === 'expert' ? 'on' : ''}`}
            onClick={() => switchMode('expert')}
            disabled={switching}
          >
            Expert 🔥
          </button>
        </div>
      )}

      <div className="board-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} onPointerDown={onPointerDown} className="board" />
      </div>

      <footer className="controls">
        <button className="btn ghost" onClick={undo} disabled={!canUndo}>
          ↶ Undo
        </button>
        <button className="btn ghost" onClick={() => setShowTutorial(true)}>
          ? How
        </button>
        <button className="btn ghost" onClick={doReset} disabled={rotations === 0}>
          ⟲ Reset
        </button>
        <button className="btn ghost" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>
          {muted ? '🔇' : '🔊'}
        </button>
      </footer>
      {init.me && !result && (
        <div className="best">
          Your best today: {init.me.rotations} turns (#{init.me.rank})
        </div>
      )}

      {showTutorial && (
        <div className="modal" onClick={closeTutorial}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <h2>How to play</h2>
            <ol>
              <li>
                <b>Tap a corner hub</b> to turn its walls 90° clockwise.
              </li>
              <li>
                If a turned wall lands on a <b>neighbour's wall</b>, it shoves that hub the
                <b> other way</b> — and the shove can chain!
              </li>
              <li>
                <b>Tap a lit cell</b> to walk there. Walking is free.
              </li>
              <li>
                A wall <b>can't swing through you</b> — if you stand in its path, the hub jams.
              </li>
              <li>
                Reach the <span className="gold">★</span> in as few turns as possible. Match par
                for ⭐⭐⭐.
              </li>
            </ol>
            <p className="muted">New maze every day at 00:00 UTC. Mondays are gentle, Sundays are brutal.</p>
            <button className="btn primary" onClick={closeTutorial}>
              Let's go
            </button>
          </div>
        </div>
      )}

      {(result || submitting) && (
        <div className="modal">
          <div className="card">
            {submitting && !result ? (
              <div className="spinner" />
            ) : (
              result && (
                <>
                  <div className="stars">{stars(result.rotations, result.par)}</div>
                  <h2>
                    {result.rotations <= result.par
                      ? result.rotations < result.par
                        ? 'Under par?! Genius.'
                        : 'Perfect — par!'
                      : 'Escaped!'}
                  </h2>
                  <p className="score">
                    {result.rotations} turns · par {result.par}
                    {result.streak > 0 && <> · 🔥 {result.streak}-day streak</>}
                  </p>
                  {result.me && (
                    <p className="muted">
                      You're #{result.me.rank} of {result.stats.players}
                      {result.stats.parCount > 0 && ` · ${result.stats.parCount} hit par`}
                    </p>
                  )}
                  {winActions && (
                    <div className="share-grid" aria-label="Your turns">
                      {chainGrid(chainLengths(puzzle, winActions)).map((row, i) => (
                        <div key={i}>{row}</div>
                      ))}
                    </div>
                  )}
                  {result.stats.top.length > 0 && (
                    <table className="lb">
                      <tbody>
                        {result.stats.top.map((r) => (
                          <tr key={r.username} className={r.username === init.username ? 'me' : ''}>
                            <td>{r.rank}</td>
                            <td className="name">u/{r.username}</td>
                            <td>{r.rotations}</td>
                            <td className="muted">{r.seconds}s</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {canComment && (
                    <button className="btn primary wide" onClick={postComment} disabled={posting}>
                      {posting
                        ? 'Posting…'
                        : postedUrl !== undefined
                          ? postedUrl
                            ? '✓ Posted — view comment'
                            : '✓ Posted'
                          : '💬 Post result to comments'}
                    </button>
                  )}
                  <div className="row">
                    <button className={`btn ${canComment ? 'ghost' : 'primary'}`} onClick={copyResult}>
                      Copy
                    </button>
                    <button className="btn ghost" onClick={playAgain}>
                      Try for fewer
                    </button>
                  </div>
                </>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
