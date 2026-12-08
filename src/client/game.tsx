import './index.css';

import { StrictMode, useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { navigateTo, showToast } from '@devvit/web/client';
import {
  DIRS,
  boardOf,
  generate,
  moveBug,
  rotate,
  stepTarget,
  sweptCells,
  walkPath,
  walls,
  type Action,
  type Bug,
  type Puzzle,
} from '../shared/puzzle';
import { dayOf, puzzleNumber } from '../shared/day';
import type { CompleteResponse, InitResponse, ShareResponse, Stats } from '../shared/api';
import { THEME_NAMES, type Mode } from '../shared/puzzle';
import { chainGrid, chainLengths, sharePlain, stars } from '../shared/share';
import { BoardView } from './board';
import { sfx } from './sfx';
import { BUG_LESSON, Tutorial } from './tutorial';

type Snapshot = {
  rots: number[];
  cell: number;
  bug: Bug | null;
  actions: Action[];
  rotations: number;
};

const TUTORIAL_KEY = 'turnstill:tutorial-v2'; // v2: playable lessons
const BUG_TUTORIAL_KEY = 'turnstill:tutorial-bug';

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
  const [tutorialStart, setTutorialStart] = useState(0);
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
      else if (data.puzzle.bug && !safeGet(BUG_TUTORIAL_KEY)) {
        // seen the basics already: just meet the bug
        setTutorialStart(BUG_LESSON);
        setShowTutorial(true);
      }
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
    const bug = puzzle.bug ? { ...puzzle.bug } : null;
    stateRef.current = { rots: puzzle.rots.slice(), cell: puzzle.start, bug, actions: [], rotations: 0 };
    historyRef.current = [];
    viewRef.current.setState(puzzle.rots, puzzle.start, bug);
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
      const bugCell = st.bug ? st.bug.cell : -1;
      const path = target === bugCell ? null : walkPath(puzzle.size, w, st.cell, target, bugCell);
      if (!path) {
        sfx.blocked();
        view.refuse();
        showToast(
          target === bugCell
            ? 'The Gear Bug is sitting there — turn a hub to make it move!'
            : "Can't get there yet — rotate some walls!"
        );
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
      const bugJam = !!st.bug && swept[st.bug.cell] === 1;
      if (swept[st.cell] || bugJam) {
        // an arm would swing through the player (or the bug) — the gear jams
        sfx.blocked();
        view.refuse(swept);
        showToast(
          swept[st.cell]
            ? "Jammed — you're standing in that wall's path!"
            : 'Jammed — the Gear Bug is in that wall’s path!'
        );
        return false;
      }
      historyRef.current.push(st);
      const rots = st.rots.slice();
      const steps = rotate(board, rots, index);
      const bug = st.bug ? moveBug(puzzle.size, walls(board, rots), st.bug) : null;
      const snap: Snapshot = {
        rots,
        cell: st.cell,
        bug,
        actions: [...st.actions, { t: 'r', i: index }],
        rotations: st.rotations + 1,
      };
      stateRef.current = snap;
      const bugDelay = view.animateRotation(steps, rots, bug);
      if (bug && st.bug && bug.cell !== st.bug.cell) sfx.bugStep(bugDelay / 1000);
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
    view.setState(prev.rots, prev.cell, prev.bug);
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
      if (!st || !puzzle || showTutorial) return;
      const map: Record<string, number> = {
        ArrowUp: DIRS[0],
        ArrowRight: DIRS[1],
        ArrowDown: DIRS[2],
        ArrowLeft: DIRS[3],
      };
      const d = map[e.key];
      if (d !== undefined) {
        const t = stepTarget(puzzle.size, walls(boardOf(puzzle), st.rots), st.cell, d);
        if (t >= 0) moveTo(t); // moveTo refuses the bug's cell
        e.preventDefault();
      } else if (e.key === 'z' || e.key === 'Backspace') undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [puzzle, moveTo, undo, showTutorial]);

  const closeTutorial = () => {
    setShowTutorial(false);
    setTutorialStart(0);
    safeSet(TUTORIAL_KEY, '1');
    safeSet(BUG_TUTORIAL_KEY, '1');
    viewRef.current?.stopTutorialPulse();
    // time spent in the tutorial shouldn't count against the leaderboard time
    if (stateRef.current && stateRef.current.actions.length === 0) startTimeRef.current = Date.now();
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
            {puzzle.bug && ' · 🐞 Bug Day'}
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

      {showTutorial && <Tutorial onDone={closeTutorial} startAt={tutorialStart} />}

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
