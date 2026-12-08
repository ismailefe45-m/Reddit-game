import './index.css';

import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { showToast } from '@devvit/web/client';
import {
  DIRS,
  boardOf,
  generate,
  rotate,
  stepTarget,
  walkPath,
  walls,
  type Action,
  type Puzzle,
} from '../shared/puzzle';
import { dayOf, puzzleNumber } from '../shared/day';
import type { CompleteResponse, InitResponse, Stats } from '../shared/api';
import { BoardView } from './board';

type Snapshot = { rots: number[]; cell: number; actions: Action[]; rotations: number };

const TUTORIAL_KEY = 'turnstile:tutorial-seen';

function stars(rotations: number, par: number): string {
  if (rotations <= par) return '⭐⭐⭐';
  if (rotations <= par + 2) return '⭐⭐';
  return '⭐';
}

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

async function loadInit(): Promise<InitResponse> {
  try {
    const res = await fetch('/api/init');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as InitResponse;
  } catch (err) {
    console.warn('init failed, playing offline', err);
    const day = dayOf(Date.now());
    return {
      type: 'init',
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

  // load
  useEffect(() => {
    void loadInit().then((data) => {
      setInit(data);
      setStats(data.stats);
      if (!safeGet(TUTORIAL_KEY)) setShowTutorial(true);
    });
  }, []);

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
        setResult(local);
        return;
      }
      setSubmitting(true);
      try {
        const res = await fetch('/api/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ day: init.day, actions: snap.actions, seconds }),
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
      if (!view || !st || !puzzle || view.busy || result) return;
      historyRef.current.push(st);
      const rots = st.rots.slice();
      const steps = rotate(boardOf(puzzle), rots, index);
      const snap: Snapshot = {
        rots,
        cell: st.cell,
        actions: [...st.actions, { t: 'r', i: index }],
        rotations: st.rotations + 1,
      };
      stateRef.current = snap;
      view.animateRotation(steps, rots);
      setRotations(snap.rotations);
      setCanUndo(true);
      if (steps.length >= 3) showToast(`Chain reaction ×${steps.length}!`);
    },
    [puzzle, result]
  );

  const undo = useCallback(() => {
    const view = viewRef.current;
    const prev = historyRef.current.pop();
    if (!view || !prev || view.busy) return;
    stateRef.current = prev;
    view.setState(prev.rots, prev.cell);
    setRotations(prev.rotations);
    setCanUndo(historyRef.current.length > 0);
  }, []);

  // pointer input
  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const hit = viewRef.current?.hitTest(e.clientX, e.clientY);
      if (!hit) return;
      if (hit.kind === 'pivot') rotatePivot(hit.index);
      else moveTo(hit.index);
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

  const playAgain = () => {
    setResult(null);
    resetState();
  };

  const share = async () => {
    if (!init || !result) return;
    const text = `Turnstile #${init.number} (${init.puzzle.difficulty}) — ${result.rotations} turns, par ${result.par} ${stars(result.rotations, result.par)}${result.streak > 1 ? ` · 🔥${result.streak}` : ''}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Result copied — paste it in the comments!');
    } catch {
      showToast(text);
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

  return (
    <div className="screen">
      <header className="hud">
        <div className="title">
          <span className="logo">TURNSTILE</span>
          <span className="sub">
            #{init.number} · {puzzle.difficulty}
            {!init.isToday && ' · archive'}
          </span>
        </div>
        <div className={`counter ${overPar ? 'over' : ''}`}>
          <span className="big">{rotations}</span>
          <span className="small">turns · par {puzzle.par}</span>
        </div>
      </header>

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
        <button className="btn ghost" onClick={resetState} disabled={rotations === 0}>
          ⟲ Reset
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
                  <div className="row">
                    <button className="btn primary" onClick={share}>
                      Copy result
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
