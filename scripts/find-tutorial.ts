// Search tiny boards for the three tutorial lessons and print them as JSON:
//   node --experimental-strip-types scripts/find-tutorial.ts
// Each lesson must *force* its mechanic (checked with the real rules + solver).
import {
  boardOf,
  mulberry32,
  reachable,
  rotate,
  solve,
  sweptCells,
  walls,
  type Puzzle,
} from '../src/shared/puzzle.ts';

const SHAPES = [1, 5, 3, 7]; // single, straight, L, T
const rng = mulberry32(7);
const pick = <T>(xs: T[]) => xs[Math.floor(rng() * xs.length)]!;

function randomPuzzle(size: number, pivots: number, fixed: number): Puzzle {
  const spots: [number, number][] = [];
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) spots.push([x, y]);
  spots.sort(() => rng() - 0.5);
  const ps = spots.slice(0, pivots).map(([x, y]) => ({ x, y, mask: pick(SHAPES) }));
  const inner: number[] = [];
  const total = 2 * (size + 1) * size;
  for (let e = 0; e < total; e++) {
    const hCount = (size + 1) * size;
    const border =
      e < hCount
        ? Math.floor(e / size) === 0 || Math.floor(e / size) === size
        : Math.floor((e - hCount) / size) === 0 || Math.floor((e - hCount) / size) === size;
    if (!border) inner.push(e);
  }
  const fx = new Set<number>();
  while (fx.size < fixed) fx.add(pick(inner));
  return {
    version: 1,
    day: 'tutorial',
    size,
    pivots: ps,
    rots: ps.map(() => Math.floor(rng() * 4)),
    fixed: [...fx],
    start: Math.floor(rng() * size * size),
    goal: Math.floor(rng() * size * size),
    par: 0,
    difficulty: 'Tutorial',
  };
}

const reach = (p: Puzzle, rots: number[], from: number) => reachable(p.size, walls(boardOf(p), rots), from);

/** Pivots whose single tap (from somewhere the player can stand) opens the goal. */
function winningTaps(p: Puzzle): number[] {
  const b = boardOf(p);
  const region = reach(p, p.rots, p.start);
  const out: number[] = [];
  p.pivots.forEach((_, i) => {
    const swept = sweptCells(b, p.rots, i);
    const r2 = p.rots.slice();
    rotate(b, r2, i);
    for (let c = 0; c < p.size * p.size; c++) {
      if (region[c] && !swept[c] && reach(p, r2, c)[p.goal]) {
        out.push(i);
        return;
      }
    }
  });
  return out;
}

function lessonWalk(): Puzzle {
  // no hubs; a short winding path from corner to corner
  for (;;) {
    const p = { ...randomPuzzle(3, 0, 3), start: 6, goal: 2 };
    const r = reach(p, [], p.start);
    if (r[p.goal] && r.every((v) => v)) return p;
  }
}

function lessonChain(): Puzzle {
  for (;;) {
    const p = { ...randomPuzzle(3, 2, 2), start: 6, goal: 2 };
    if (reach(p, p.rots, p.start)[p.goal]) continue;
    const s = solve(boardOf(p), p.rots, p.start, p.goal, 3);
    if (!s || s.par !== 1) continue;
    const wins = winningTaps(p);
    if (wins.length !== 1) continue; // exactly one hub works
    const k = wins[0]!;
    const steps = rotate(boardOf(p), p.rots.slice(), k);
    if (steps.length !== 2) continue; // and it must shove its neighbour
    // the tapped hub alone (without the shove) must not be enough
    const solo = p.rots.slice();
    solo[k] = (solo[k]! + 1) % 4;
    if (reach(p, solo, p.start)[p.goal]) continue;
    // the jam rule must not get in the way of the lesson
    if (sweptCells(boardOf(p), p.rots, k)[p.start]) continue;
    return { ...p, par: 1 };
  }
}

function lessonJam(): Puzzle {
  for (;;) {
    const p = { ...randomPuzzle(3, 1, 1), start: 4, goal: 2 };
    if (reach(p, p.rots, p.start)[p.goal]) continue;
    const s = solve(boardOf(p), p.rots, p.start, p.goal, 3);
    if (!s || s.par !== 1) continue;
    // standing on the start cell jams the only hub...
    if (!sweptCells(boardOf(p), p.rots, 0)[p.start]) continue;
    // ...but there's room to step aside first
    const region = reach(p, p.rots, p.start);
    let cells = 0;
    for (const v of region) cells += v;
    if (cells < 2) continue;
    return { ...p, par: 1 };
  }
}

function lessonBug(): Puzzle {
  for (;;) {
    const base = randomPuzzle(3, 1, 3);
    const p: Puzzle = { ...base, start: 6, goal: 2, bug: { cell: Math.floor(rng() * 9), dir: pick([1, 2, 4, 8]) } };
    const bug = p.bug!;
    if (bug.cell === p.start || bug.cell === p.goal) continue;
    const w = walls(boardOf(p), p.rots);
    // without the bug you could just walk there; the bug plugs the only way
    if (!reach(p, p.rots, p.start)[p.goal]) continue;
    if (reachable(p.size, w, p.start, bug.cell)[p.goal]) continue;
    // one tap (that the bug doesn't jam) moves it aside and opens the way
    if (sweptCells(boardOf(p), p.rots, 0)[bug.cell] || sweptCells(boardOf(p), p.rots, 0)[p.start]) continue;
    const s = solve(boardOf(p), p.rots, p.start, p.goal, 3, 100_000, undefined, bug);
    if (!s || s.par !== 1) continue;
    return { ...p, par: 1 };
  }
}

const lessons = [lessonWalk(), lessonChain(), lessonJam(), lessonBug()].map((p) => ({
  size: p.size,
  pivots: p.pivots,
  rots: p.rots,
  fixed: p.fixed,
  start: p.start,
  goal: p.goal,
  par: p.par,
  ...(p.bug ? { bug: p.bug } : {}),
}));
console.log(JSON.stringify(lessons));
