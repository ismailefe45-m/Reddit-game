import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  boardOf,
  moveBug,
  rotate,
  sweptCells,
  walkPath,
  walls,
  type BankPuzzle,
  type Bug,
  type Puzzle,
} from '../shared/puzzle';
import { BoardView } from './board';
import { sfx } from './sfx';

type Lesson = {
  title: string;
  text: string;
  /** shown after the first jam in a lesson that teaches it */
  jamText?: string;
  done: string;
  board: BankPuzzle & { bug?: Bug };
};

// Boards found and verified by scripts/find-tutorial.ts: each one forces its mechanic.
const LESSONS: Lesson[] = [
  {
    title: '1 · Walk',
    text: 'Tap a lit cell to walk there. Walking is free. Get to the ★.',
    done: 'Easy! Walking never costs anything.',
    board: { size: 3, pivots: [], rots: [], fixed: [7, 8, 5], start: 6, goal: 2, par: 0 },
  },
  {
    title: '2 · Turn & shove',
    text: 'Tap the top hub. Its walls turn 90° clockwise, and if a wall lands on a neighbour’s wall, it shoves that hub the other way.',
    done: 'Chain reaction! One tap moved two hubs.',
    board: {
      size: 3,
      pivots: [
        { x: 2, y: 1, mask: 1 },
        { x: 2, y: 2, mask: 3 },
      ],
      rots: [1, 0],
      fixed: [15, 18],
      start: 6,
      goal: 2,
      par: 1,
    },
  },
  {
    title: '3 · Don’t get jammed',
    text: 'A wall can’t swing through you. Try tapping the hub.',
    jamText: 'Jammed! You’re standing in its path. Step aside first, then tap it.',
    done: 'That’s everything. Reach the ★ in as few turns as you can!',
    board: { size: 3, pivots: [{ x: 2, y: 1, mask: 7 }], rots: [0], fixed: [5], start: 4, goal: 2, par: 1 },
  },
  {
    title: '4 · The Gear Bug 🐞',
    text: 'On Bug Days a Gear Bug blocks its cell. Every time you turn a hub, it takes one step (turning right at walls). Turn the hub to shoo it away!',
    done: 'It scuttled off! It also jams any wall that would swing through it.',
    board: {
      size: 3,
      pivots: [{ x: 1, y: 1, mask: 7 }],
      rots: [0],
      fixed: [6, 18, 4],
      start: 6,
      goal: 2,
      par: 1,
      bug: { cell: 5, dir: 2 },
    },
  },
];

const toPuzzle = (b: Lesson['board']): Puzzle => ({ ...b, version: 1, day: 'tutorial', difficulty: 'Tutorial' });

/** Index of the Gear Bug lesson, for players meeting their first Bug Day. */
export const BUG_LESSON = LESSONS.length - 1;

type Props = { onDone: () => void; startAt?: number };

/** Three tiny playable boards, one per mechanic. */
export const Tutorial = ({ onDone, startAt = 0 }: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<BoardView | null>(null);
  const stateRef = useRef<{ rots: number[]; cell: number; bug: Bug | null }>({
    rots: [],
    cell: 0,
    bug: null,
  });
  const [step, setStep] = useState(startAt);
  const [jammed, setJammed] = useState(false);
  const [cleared, setCleared] = useState(false);

  const lesson = LESSONS[step]!;
  const puzzle = toPuzzle(lesson.board);

  const load = useCallback((i: number) => {
    const p = toPuzzle(LESSONS[i]!.board);
    stateRef.current = { rots: p.rots.slice(), cell: p.start, bug: p.bug ? { ...p.bug } : null };
    viewRef.current?.setPuzzle(p);
    viewRef.current?.resize();
    setJammed(false);
    setCleared(false);
  }, []);

  useEffect(() => {
    if (!canvasRef.current) return;
    const view = new BoardView(canvasRef.current);
    viewRef.current = view;
    load(startAt);
    const onResize = () => view.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      view.destroy();
    };
  }, [load, startAt]);

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    sfx.unlock();
    const view = viewRef.current;
    const st = stateRef.current;
    if (!view || cleared || view.busy) return;
    const hit = view.hitTest(e.clientX, e.clientY);
    if (!hit) return;
    const b = boardOf(puzzle);
    if (hit.kind === 'pivot') {
      const swept = sweptCells(b, st.rots, hit.index);
      if (swept[st.cell] || (st.bug && swept[st.bug.cell])) {
        sfx.blocked();
        view.refuse(swept);
        view.ripple(e.clientX, e.clientY, 'bad');
        setJammed(true);
        return;
      }
      const rots = st.rots.slice();
      const steps = rotate(b, rots, hit.index);
      const bug = st.bug ? moveBug(puzzle.size, walls(b, rots), st.bug) : null;
      st.rots = rots;
      const delay = view.animateRotation(steps, rots, bug);
      if (bug && st.bug && bug.cell !== st.bug.cell) sfx.bugStep(delay / 1000);
      st.bug = bug;
      view.ripple(e.clientX, e.clientY, 'pivot');
      sfx.rotate(hit.index, steps.map((s) => s.depth));
      return;
    }
    view.ripple(e.clientX, e.clientY, 'cell');
    const bugCell = st.bug ? st.bug.cell : -1;
    const path = hit.index === bugCell ? null : walkPath(puzzle.size, walls(b, st.rots), st.cell, hit.index, bugCell);
    if (!path) {
      sfx.blocked();
      view.refuse();
      return;
    }
    if (!path.length) return;
    st.cell = hit.index;
    sfx.walk(path.length, 75);
    view.animateWalk(path, () => {
      if (hit.index !== puzzle.goal) return;
      view.setWon(true);
      sfx.win(true);
      setCleared(true);
    });
  };

  const next = () => {
    sfx.tap();
    if (step + 1 >= LESSONS.length) {
      onDone();
      return;
    }
    setStep(step + 1);
    load(step + 1);
  };

  const message = cleared ? lesson.done : jammed && lesson.jamText ? lesson.jamText : lesson.text;

  return (
    <div className="modal">
      <div className="card tutorial">
        <div className="dots" aria-hidden>
          {LESSONS.slice(startAt).map((_, j) => {
            const i = j + startAt;
            return (
              <span key={i} className={i === step ? 'on' : i < step ? 'past' : ''} />
            );
          })}
        </div>
        <h2>{lesson.title}</h2>
        <p className={`lesson-text ${cleared ? 'good' : jammed && lesson.jamText ? 'bad' : ''}`}>{message}</p>
        <div className="tutorial-board">
          <canvas ref={canvasRef} onPointerDown={onPointerDown} className="board" />
        </div>
        <div className="row">
          <button className="btn ghost" onClick={onDone}>
            Skip
          </button>
          <button className="btn ghost" onClick={() => load(step)} disabled={cleared}>
            ⟲ Retry
          </button>
          <button className={`btn ${cleared ? 'primary' : 'ghost'}`} onClick={next} disabled={!cleared}>
            {step + 1 >= LESSONS.length ? 'Play!' : 'Next →'}
          </button>
        </div>
      </div>
    </div>
  );
};
