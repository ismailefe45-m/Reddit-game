/**
 * Turnstill — core puzzle engine (shared by client and server).
 *
 * Board: N x N cells. Walls live on the lattice lines between cells.
 * Pivots sit on interior lattice points (cell corners). Each pivot has 1–4
 * arms (N/E/S/W), each one full edge long, so an arm blocks one edge.
 *
 * Tapping a pivot rotates it 90° clockwise. If one of its arms now points
 * at a neighbouring pivot whose own arm points back (the two walls overlap),
 * that neighbour is shoved the opposite way, like meshing gears. The shove
 * keeps propagating; every pivot turns at most once per tap.
 *
 * The player walks freely through open cells. Goal: reach the flag using
 * as few rotations as possible. Walking is free.
 */

export const N_DIR = 1;
export const E_DIR = 2;
export const S_DIR = 4;
export const W_DIR = 8;
export const DIRS = [N_DIR, E_DIR, S_DIR, W_DIR] as const;

export type Pivot = {
  x: number; // lattice x (1..size-1)
  y: number; // lattice y (1..size-1)
  mask: number; // base arm mask (rotation 0)
};

export type Puzzle = {
  version: 1;
  day: string;
  size: number; // cells per side
  pivots: Pivot[];
  rots: number[]; // starting rotation (0..3) per pivot
  fixed: number[]; // fixed interior edge ids
  start: number; // cell index
  goal: number; // cell index
  par: number; // optimal rotation count
  difficulty: string;
  /** fixed-wall pattern; missing on puzzles generated before themes existed */
  theme?: Pattern;
  /** missing = 'daily' */
  mode?: Mode;
  /** Gear Bug: takes one step after every turn; missing = no bug */
  bug?: Bug;
};

/**
 * The Gear Bug. After every successful turn it steps one cell in `dir`; if a
 * wall is in the way it turns clockwise and tries again. Nobody can walk into
 * its cell and no arm can swing through it. It may crawl over the player.
 */
export type Bug = { cell: number; dir: number };

/** Pre-built puzzle stored in the Expert bank (day/mode/difficulty are filled in when served). */
export type BankPuzzle = Pick<Puzzle, 'size' | 'pivots' | 'rots' | 'fixed' | 'start' | 'goal' | 'par' | 'theme'>;

export type Action = { t: 'r'; i: number } | { t: 'm'; c: number };

/* ------------------------------------------------------------------ */
/* Random                                                              */
/* ------------------------------------------------------------------ */

export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

export function rotMask(mask: number, rot: number): number {
  let m = mask & 15;
  const r = ((rot % 4) + 4) % 4;
  for (let k = 0; k < r; k++) m = ((m << 1) | (m >> 3)) & 15;
  return m;
}

export function opposite(dir: number): number {
  return rotMask(dir, 2);
}

export function dirDelta(dir: number): [number, number] {
  if (dir === N_DIR) return [0, -1];
  if (dir === E_DIR) return [1, 0];
  if (dir === S_DIR) return [0, 1];
  return [-1, 0];
}

/**
 * Edge ids. Horizontal edge from lattice (x,y) to (x+1,y): y*size + x,
 * for y in 0..size, x in 0..size-1. Vertical edge from (x,y) to (x,y+1):
 * H_COUNT + x*size + y.
 */
export function hEdge(size: number, x: number, y: number): number {
  return y * size + x;
}
export function vEdge(size: number, x: number, y: number): number {
  return (size + 1) * size + x * size + y;
}
export function edgeCount(size: number): number {
  return 2 * (size + 1) * size;
}

/** Edge covered by an arm leaving lattice point (x,y) in direction dir. */
export function armEdge(size: number, x: number, y: number, dir: number): number {
  if (dir === N_DIR) return vEdge(size, x, y - 1);
  if (dir === S_DIR) return vEdge(size, x, y);
  if (dir === W_DIR) return hEdge(size, x - 1, y);
  return hEdge(size, x, y);
}

/** Endpoints of an edge in lattice coords. */
export function edgeEnds(size: number, e: number): [number, number, number, number] {
  const hCount = (size + 1) * size;
  if (e < hCount) {
    const y = Math.floor(e / size);
    const x = e % size;
    return [x, y, x + 1, y];
  }
  const k = e - hCount;
  const x = Math.floor(k / size);
  const y = k % size;
  return [x, y, x, y + 1];
}

/* ------------------------------------------------------------------ */
/* Board state                                                         */
/* ------------------------------------------------------------------ */

export type Board = {
  size: number;
  pivots: Pivot[];
  fixed: number[];
  /** pivot index by lattice point (y*(size+1)+x), -1 if none */
  pivotAt: Int16Array;
};

export function makeBoard(size: number, pivots: Pivot[], fixed: number[]): Board {
  const pivotAt = new Int16Array((size + 1) * (size + 1)).fill(-1);
  pivots.forEach((p, i) => {
    pivotAt[p.y * (size + 1) + p.x] = i;
  });
  return { size, pivots, fixed, pivotAt };
}

export function boardOf(p: Puzzle): Board {
  return makeBoard(p.size, p.pivots, p.fixed);
}

/** Wall bitmap for a rotation state (1 = blocked). */
export function walls(b: Board, rots: ArrayLike<number>): Uint8Array {
  const { size } = b;
  const w = new Uint8Array(edgeCount(size));
  // outer border
  for (let x = 0; x < size; x++) {
    w[hEdge(size, x, 0)] = 1;
    w[hEdge(size, x, size)] = 1;
  }
  for (let y = 0; y < size; y++) {
    w[vEdge(size, 0, y)] = 1;
    w[vEdge(size, size, y)] = 1;
  }
  for (const e of b.fixed) w[e] = 1;
  b.pivots.forEach((p, i) => {
    const m = rotMask(p.mask, rots[i] ?? 0);
    for (const d of DIRS) if (m & d) w[armEdge(size, p.x, p.y, d)] = 1;
  });
  return w;
}

/** Can the player step from cell c in direction dir? */
export function stepTarget(size: number, w: Uint8Array, c: number, dir: number): number {
  const cx = c % size;
  const cy = Math.floor(c / size);
  if (dir === E_DIR) {
    if (cx + 1 >= size || w[vEdge(size, cx + 1, cy)]) return -1;
    return c + 1;
  }
  if (dir === W_DIR) {
    if (cx - 1 < 0 || w[vEdge(size, cx, cy)]) return -1;
    return c - 1;
  }
  if (dir === S_DIR) {
    if (cy + 1 >= size || w[hEdge(size, cx, cy + 1)]) return -1;
    return c + size;
  }
  if (cy - 1 < 0 || w[hEdge(size, cx, cy)]) return -1;
  return c - size;
}

/** Flood fill: reachable cells from c (never entering `blocked`). Returns Uint8Array mask. */
export function reachable(size: number, w: Uint8Array, c: number, blocked = -1): Uint8Array {
  const seen = new Uint8Array(size * size);
  const stack = [c];
  seen[c] = 1;
  while (stack.length) {
    const cur = stack.pop()!;
    for (const d of DIRS) {
      const t = stepTarget(size, w, cur, d);
      if (t >= 0 && t !== blocked && !seen[t]) {
        seen[t] = 1;
        stack.push(t);
      }
    }
  }
  return seen;
}

/** Shortest walking path (list of cells, excluding start), avoiding `blocked`. null if unreachable. */
export function walkPath(
  size: number,
  w: Uint8Array,
  from: number,
  to: number,
  blocked = -1
): number[] | null {
  if (from === to) return [];
  const prev = new Int16Array(size * size).fill(-1);
  prev[from] = from;
  const q = [from];
  for (let qi = 0; qi < q.length; qi++) {
    const cur = q[qi]!;
    for (const d of DIRS) {
      const t = stepTarget(size, w, cur, d);
      if (t >= 0 && t !== blocked && prev[t] === -1) {
        prev[t] = cur;
        if (t === to) {
          const path = [t];
          let p = cur;
          while (p !== from) {
            path.push(p);
            p = prev[p]!;
          }
          return path.reverse();
        }
        q.push(t);
      }
    }
  }
  return null;
}

/** The bug's step after a turn, on the walls as they are after that turn. */
export function moveBug(size: number, w: Uint8Array, bug: Bug): Bug {
  let dir = bug.dir;
  for (let k = 0; k < 4; k++) {
    const t = stepTarget(size, w, bug.cell, dir);
    if (t >= 0) return { cell: t, dir };
    dir = rotMask(dir, 1);
  }
  return bug; // boxed in: it waits
}

export type RotationStep = {
  pivot: number;
  dir: 1 | -1; // 1 = clockwise
  depth: number; // chain depth (0 = tapped pivot)
};

/**
 * Rotate pivot `start` clockwise and propagate the gear chain.
 * Mutates `rots`. Returns the ordered list of rotations performed.
 */
export function rotate(b: Board, rots: number[], start: number): RotationStep[] {
  const { size, pivots, pivotAt } = b;
  const steps: RotationStep[] = [];
  const visited = new Uint8Array(pivots.length);
  const queue: RotationStep[] = [{ pivot: start, dir: 1, depth: 0 }];
  visited[start] = 1;
  for (let qi = 0; qi < queue.length; qi++) {
    const s = queue[qi]!;
    rots[s.pivot] = ((rots[s.pivot] ?? 0) + s.dir + 4) % 4;
    steps.push(s);
    const p = pivots[s.pivot]!;
    const m = rotMask(p.mask, rots[s.pivot]!);
    for (const d of DIRS) {
      if (!(m & d)) continue;
      const [dx, dy] = dirDelta(d);
      const nx = p.x + dx;
      const ny = p.y + dy;
      if (nx < 0 || ny < 0 || nx > size || ny > size) continue;
      const j = pivotAt[ny * (size + 1) + nx]!;
      if (j < 0 || visited[j]) continue;
      const q = pivots[j]!;
      const qm = rotMask(q.mask, rots[j] ?? 0);
      if (qm & opposite(d)) {
        visited[j] = 1;
        queue.push({ pivot: j, dir: s.dir === 1 ? -1 : 1, depth: s.depth + 1 });
      }
    }
  }
  return steps;
}

/** Cell in the quadrant between two adjacent arm directions of lattice (x,y), or -1 off-board. */
function quadrantCell(size: number, x: number, y: number, a: number, b: number): number {
  const m = a | b;
  const cx = m & E_DIR ? x : x - 1;
  const cy = m & S_DIR ? y : y - 1;
  if (cx < 0 || cy < 0 || cx >= size || cy >= size) return -1;
  return cy * size + cx;
}

/**
 * Cells an arm sweeps through while a tap on `start` plays out (the whole
 * gear chain). Uses the pre-tap rotations; does not mutate `rots`.
 */
export function sweptCells(b: Board, rots: ArrayLike<number>, start: number): Uint8Array {
  return sweptByChain(b, rots, rotate(b, Array.from(rots), start));
}

/** Swept cells for an already-computed chain; `rots` are the pre-tap rotations. */
export function sweptByChain(b: Board, rots: ArrayLike<number>, steps: RotationStep[]): Uint8Array {
  const { size, pivots } = b;
  const out = new Uint8Array(size * size);
  for (const s of steps) {
    const p = pivots[s.pivot]!;
    const m = rotMask(p.mask, rots[s.pivot] ?? 0);
    for (const d of DIRS) {
      if (!(m & d)) continue;
      const c = quadrantCell(size, p.x, p.y, d, rotMask(d, s.dir));
      if (c >= 0) out[c] = 1;
    }
  }
  return out;
}

/** A tap is blocked when any turning arm would sweep through the player's (or the bug's) cell. */
export function tapBlocked(
  b: Board,
  rots: ArrayLike<number>,
  start: number,
  cell: number,
  bugCell = -1
): boolean {
  const swept = sweptCells(b, rots, start);
  return swept[cell] === 1 || (bugCell >= 0 && swept[bugCell] === 1);
}

/* ------------------------------------------------------------------ */
/* Solver                                                              */
/* ------------------------------------------------------------------ */

function packRots(rots: ArrayLike<number>): number {
  let k = 0;
  for (let i = rots.length - 1; i >= 0; i--) k = k * 4 + (rots[i]! & 3);
  return k;
}
function unpackRots(k: number, n: number): number[] {
  const r: number[] = [];
  for (let i = 0; i < n; i++) {
    r.push(k % 4);
    k = Math.floor(k / 4);
  }
  return r;
}

/** Precomputed tables that make the solver fast. */
type Fast = {
  base: Uint8Array; // border + fixed
  arms: number[][][]; // arms[pivot][rot] = edge ids
  nb: Int16Array; // nb[c*8 + k*2] = edge, nb[c*8 + k*2 + 1] = target cell (or -1)
};

function makeFast(b: Board): Fast {
  const { size } = b;
  const base = walls(makeBoard(size, [], b.fixed), []);
  const arms = b.pivots.map((p) =>
    [0, 1, 2, 3].map((r) => {
      const m = rotMask(p.mask, r);
      return DIRS.filter((d) => m & d).map((d) => armEdge(size, p.x, p.y, d));
    })
  );
  const nb = new Int16Array(size * size * 8).fill(-1);
  const empty = new Uint8Array(edgeCount(size));
  for (let c = 0; c < size * size; c++) {
    const cx = c % size;
    const cy = Math.floor(c / size);
    DIRS.forEach((d, k) => {
      let e = -1;
      if (d === E_DIR && cx + 1 < size) e = vEdge(size, cx + 1, cy);
      if (d === W_DIR && cx > 0) e = vEdge(size, cx, cy);
      if (d === S_DIR && cy + 1 < size) e = hEdge(size, cx, cy + 1);
      if (d === N_DIR && cy > 0) e = hEdge(size, cx, cy);
      nb[c * 8 + k * 2] = e;
      nb[c * 8 + k * 2 + 1] = e >= 0 ? stepTarget(size, empty, c, d) : -1;
    });
  }
  return { base, arms, nb };
}

function fastWalls(f: Fast, rots: ArrayLike<number>, out: Uint8Array): Uint8Array {
  out.set(f.base);
  for (let i = 0; i < f.arms.length; i++) {
    const list = f.arms[i]![rots[i]! & 3]!;
    for (let k = 0; k < list.length; k++) out[list[k]!] = 1;
  }
  return out;
}

/** Flood fill into `out` (cleared first); returns min cell index (canonical rep). */
function fastFlood(
  f: Fast,
  w: Uint8Array,
  c: number,
  out: Uint8Array,
  stack: Int16Array,
  blocked = -1
): number {
  out.fill(0);
  out[c] = 1;
  let sp = 0;
  stack[sp++] = c;
  let rep = c;
  while (sp > 0) {
    const cur = stack[--sp]!;
    const o = cur * 8;
    for (let k = 0; k < 4; k++) {
      const e = f.nb[o + k * 2]!;
      if (e < 0 || w[e]) continue;
      const t = f.nb[o + k * 2 + 1]!;
      if (t !== blocked && !out[t]) {
        out[t] = 1;
        if (t < rep) rep = t;
        stack[sp++] = t;
      }
    }
  }
  return rep;
}

export type SolveResult = { par: number; solution: Action[] } | null;

/**
 * BFS over (rotation state, player region). Minimises rotations.
 * Returns the optimal action list, or null if not solvable within maxDepth.
 */
export function solve(
  b: Board,
  startRots: number[],
  startCell: number,
  goal: number,
  maxDepth = 12,
  nodeCap = 400_000,
  work?: { nodes: number },
  startBug: Bug | null = null
): SolveResult {
  const { size, pivots } = b;
  const cells = size * size;
  // bug state is encoded as cell*4 + direction index (0 when there is no bug)
  const bugStates = startBug ? cells * 4 : 1;
  const encBug = (g: Bug) => g.cell * 4 + DIRS.indexOf(g.dir as (typeof DIRS)[number]);
  const decBug = (code: number): Bug => ({ cell: Math.floor(code / 4), dir: DIRS[code % 4]! });
  const f = makeFast(b);
  const w = new Uint8Array(edgeCount(size));
  const w2 = new Uint8Array(edgeCount(size));
  const region = new Uint8Array(cells);
  const reg2 = new Uint8Array(cells);
  const covered = new Uint8Array(cells);
  const stack = new Int16Array(cells + 4);

  // node arrays
  const nRk: number[] = [];
  const nCell: number[] = [];
  const nParent: number[] = [];
  const nTap: number[] = [];
  const nBug: number[] = [];
  const seen = new Set<number>();
  // Regions are keyed by their smallest cell. The one exception is a player the
  // bug has crawled onto: from the bug's cell they can step out on any side, so
  // that region overlaps the others and gets its own slot (rep = cells).
  const key = (rk: number, bugCode: number, rep: number) => (rk * bugStates + bugCode) * (cells + 1) + rep;

  fastWalls(f, startRots, w);
  const bug0 = startBug ? encBug(startBug) : 0;
  const rep0 = fastFlood(f, w, startCell, region, stack, startBug ? startBug.cell : -1);
  if (region[goal]) return { par: 0, solution: [{ t: 'm', c: goal }] };
  const rk0 = packRots(startRots);
  nRk.push(rk0);
  nCell.push(startCell);
  nParent.push(-1);
  nTap.push(-1);
  nBug.push(bug0);
  seen.add(key(rk0, bug0, rep0));

  let frontier = [0];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next: number[] = [];
    for (const ni of frontier) {
      const rots = unpackRots(nRk[ni]!, pivots.length);
      const bug = startBug ? decBug(nBug[ni]!) : null;
      fastWalls(f, rots, w);
      fastFlood(f, w, nCell[ni]!, region, stack, bug ? bug.cell : -1);
      for (let i = 0; i < pivots.length; i++) {
        const r2 = rots.slice();
        const swept = sweptByChain(b, rots, rotate(b, r2, i));
        if (bug && swept[bug.cell]) continue; // the bug jams this hub
        fastWalls(f, r2, w2);
        const rk2 = packRots(r2);
        const bug2 = bug ? moveBug(size, w2, bug) : null;
        const bugCode2 = bug2 ? encBug(bug2) : 0;
        covered.fill(0);
        for (let c = 0; c < cells; c++) {
          if (!region[c] || covered[c] || swept[c]) continue;
          const onBug = !!bug2 && c === bug2.cell;
          const rep = onBug ? cells : fastFlood(f, w2, c, reg2, stack, bug2 ? bug2.cell : -1);
          if (onBug) {
            fastFlood(f, w2, c, reg2, stack, c);
            covered[c] = 1;
          } else {
            for (let x = 0; x < cells; x++) if (reg2[x]) covered[x] = 1;
          }
          const k = key(rk2, bugCode2, rep);
          if (seen.has(k)) continue;
          seen.add(k);
          const idx = nRk.length;
          nRk.push(rk2);
          nCell.push(c);
          nParent.push(ni);
          nTap.push(i);
          nBug.push(bugCode2);
          if (reg2[goal]) {
            const actions: Action[] = [{ t: 'm', c: goal }];
            let cur = idx;
            while (nParent[cur]! >= 0) {
              actions.push({ t: 'r', i: nTap[cur]! });
              actions.push({ t: 'm', c: nCell[cur]! });
              cur = nParent[cur]!;
            }
            actions.reverse();
            if (work) work.nodes += nRk.length;
            return { par: depth, solution: actions };
          }
          next.push(idx);
          if (nRk.length > nodeCap) {
            if (work) work.nodes += nRk.length;
            return null;
          }
        }
      }
    }
    if (!next.length) {
      if (work) work.nodes += nRk.length;
      return null;
    }
    frontier = next;
  }
  if (work) work.nodes += nRk.length;
  return null;
}

/* ------------------------------------------------------------------ */
/* Replay / validation                                                 */
/* ------------------------------------------------------------------ */

export type ReplayResult = { ok: boolean; rotations: number; reason?: string };

export function replay(p: Puzzle, actions: Action[]): ReplayResult {
  const b = boardOf(p);
  const rots = p.rots.slice();
  let cell = p.start;
  let bug: Bug | null = p.bug ? { ...p.bug } : null;
  let rotations = 0;
  let w = walls(b, rots);
  if (!Array.isArray(actions) || actions.length > 2000) {
    return { ok: false, rotations: 0, reason: 'bad actions' };
  }
  for (const a of actions) {
    if (a && a.t === 'r' && Number.isInteger(a.i) && a.i >= 0 && a.i < p.pivots.length) {
      if (tapBlocked(b, rots, a.i, cell, bug ? bug.cell : -1)) {
        return { ok: false, rotations, reason: 'rotation jammed' };
      }
      rotate(b, rots, a.i);
      rotations++;
      w = walls(b, rots);
      if (bug) bug = moveBug(p.size, w, bug);
    } else if (a && a.t === 'm' && Number.isInteger(a.c) && a.c >= 0 && a.c < p.size * p.size) {
      if (a.c === cell) continue;
      if (!reachable(p.size, w, cell, bug ? bug.cell : -1)[a.c]) {
        return { ok: false, rotations, reason: 'illegal move' };
      }
      cell = a.c;
    } else {
      return { ok: false, rotations, reason: 'bad action' };
    }
  }
  if (cell !== p.goal) return { ok: false, rotations, reason: 'goal not reached' };
  return { ok: true, rotations };
}

/* ------------------------------------------------------------------ */
/* Symmetry                                                            */
/* ------------------------------------------------------------------ */

/** Edge id from its two lattice endpoints (any order). */
function edgeBetween(size: number, x1: number, y1: number, x2: number, y2: number): number {
  if (y1 === y2) return hEdge(size, Math.min(x1, x2), y1);
  return vEdge(size, x1, Math.min(y1, y2));
}

/**
 * Rotate a whole puzzle 90° clockwise `turns` times. Clockwise stays
 * clockwise, so the gear rules (and therefore par) are unchanged. Mirroring
 * would flip turning direction, so it is deliberately not offered.
 */
export function rotatePuzzle(p: Puzzle, turns: number): Puzzle {
  let q = p;
  for (let t = 0; t < ((turns % 4) + 4) % 4; t++) {
    const n = q.size;
    const pt = (x: number, y: number): [number, number] => [n - y, x];
    const cell = (c: number) => (c % n) * n + (n - 1 - Math.floor(c / n));
    q = {
      ...q,
      pivots: q.pivots.map((v) => {
        const [x, y] = pt(v.x, v.y);
        return { x, y, mask: rotMask(v.mask, 1) };
      }),
      fixed: q.fixed.map((e) => {
        const [x1, y1, x2, y2] = edgeEnds(n, e);
        const [a, b] = pt(x1, y1);
        const [c, d] = pt(x2, y2);
        return edgeBetween(n, a, b, c, d);
      }),
      start: cell(q.start),
      goal: cell(q.goal),
      ...(q.bug ? { bug: { cell: cell(q.bug.cell), dir: rotMask(q.bug.dir, 1) } } : {}),
    };
  }
  return q;
}

/* ------------------------------------------------------------------ */
/* Generator                                                           */
/* ------------------------------------------------------------------ */

const SHAPES: { mask: number; weight: number }[] = [
  { mask: N_DIR, weight: 2 }, // single arm
  { mask: N_DIR | S_DIR, weight: 3 }, // straight
  { mask: N_DIR | E_DIR, weight: 4 }, // L
  { mask: N_DIR | E_DIR | S_DIR, weight: 3 }, // T
  { mask: 15, weight: 1 }, // cross
];

export type Tier = {
  name: string;
  size: number;
  pivots: number;
  par: [number, number];
  fixed: number;
  /** a Gear Bug roams this board */
  bug?: boolean;
};

/** Difficulty ramps through the week (UTC): Mon easiest, Sun hardest. */
export const TIERS: Tier[] = [
  { name: 'Gentle', size: 5, pivots: 6, par: [3, 4], fixed: 2 }, // Mon
  { name: 'Easy', size: 5, pivots: 7, par: [4, 5], fixed: 2 }, // Tue
  { name: 'Medium', size: 6, pivots: 8, par: [4, 5], fixed: 3 }, // Wed
  { name: 'Medium', size: 6, pivots: 8, par: [5, 6], fixed: 3, bug: true }, // Thu: Bug Day
  { name: 'Tricky', size: 6, pivots: 9, par: [5, 7], fixed: 3 }, // Fri
  { name: 'Hard', size: 6, pivots: 9, par: [6, 8], fixed: 4, bug: true }, // Sat: Bug Day
  { name: 'Brutal', size: 6, pivots: 10, par: [7, 9], fixed: 4 }, // Sun
];

export type Mode = 'daily' | 'expert';

/** Optional second puzzle each day: bigger board, deeper solutions. */
export const EXPERT_TIER: Tier = { name: 'Expert', size: 7, pivots: 11, par: [10, 12], fixed: 4 };

export type GenTuning = { iterations: number; nodeCap: number; workCap: number; noBug?: boolean };

const TUNING: Record<Mode, GenTuning> = {
  daily: { iterations: 220, nodeCap: 60_000, workCap: 500_000 },
  expert: { iterations: 220, nodeCap: 150_000, workCap: 1_500_000 },
};

export function tierForDay(day: string): Tier {
  const js = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sun
  return TIERS[js === 0 ? 6 : js - 1]!;
}

function pickShape(rng: () => number): number {
  const total = SHAPES.reduce((s, x) => s + x.weight, 0);
  let r = rng() * total;
  for (const s of SHAPES) {
    r -= s.weight;
    if (r < 0) return s.mask;
  }
  return N_DIR;
}

/* Course variety: where you start/finish (layout) and the fixed wall
 * skeleton (pattern). Both are picked per day from the seed. */

export type Layout = 'cross' | 'climb' | 'diagonal' | 'core';
export type Pattern = 'open' | 'spine' | 'rooms' | 'pillars' | 'vault';

export const THEME_NAMES: Record<Pattern, string> = {
  open: 'Open Field',
  spine: 'The Spine',
  rooms: 'Four Rooms',
  pillars: 'Pillars',
  vault: 'The Vault',
};

type Draft = {
  pivots: Pivot[];
  rots: number[];
  fixed: number[];
  /** first `locked` entries of `fixed` belong to the pattern and never mutate */
  locked: number;
  start: number;
  goal: number;
  bug?: Bug;
};

type Course = { layout: Layout; pattern: Pattern; skeleton: number[]; pickStart: () => number; pickGoal: () => number };

const pickOf = <T>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

function interiorEdges(size: number): number[] {
  const out: number[] = [];
  for (let e = 0; e < edgeCount(size); e++) {
    const [x1, y1, x2, y2] = edgeEnds(size, e);
    const border =
      (y1 === y2 && (y1 === 0 || y1 === size)) || (x1 === x2 && (x1 === 0 || x1 === size));
    if (!border) out.push(e);
  }
  return out;
}

function makeCourse(size: number, rng: () => number): Course {
  const layout = pickOf<Layout>(rng, ['cross', 'climb', 'diagonal', 'core']);
  const pool: Pattern[] =
    layout === 'core'
      ? ['vault', 'vault', 'rooms', 'pillars']
      : ['spine', 'spine', 'rooms', 'pillars', 'open'];
  const pattern = pickOf(rng, pool);
  const m = Math.floor(size / 2);
  const last = size - 1;
  const cell = (x: number, y: number) => y * size + x;
  const flipX = rng() < 0.5;
  const flipY = rng() < 0.5;
  const fx = (x: number) => (flipX ? last - x : x);
  const fy = (y: number) => (flipY ? last - y : y);
  const r = () => Math.floor(rng() * size);

  let pickStart: () => number;
  let pickGoal: () => number;
  if (layout === 'cross') {
    pickStart = () => cell(fx(0), r());
    pickGoal = () => cell(fx(last), r());
  } else if (layout === 'climb') {
    pickStart = () => cell(r(), fy(last));
    pickGoal = () => cell(r(), fy(0));
  } else if (layout === 'diagonal') {
    pickStart = () => cell(fx(0), fy(last));
    pickGoal = () => cell(fx(last), fy(0));
  } else {
    pickStart = () => {
      const side = Math.floor(rng() * 4);
      const k = r();
      return side === 0 ? cell(k, 0) : side === 1 ? cell(k, last) : side === 2 ? cell(0, k) : cell(last, k);
    };
    pickGoal = () => cell(m - (size % 2 === 0 ? Math.floor(rng() * 2) : 0), m - (size % 2 === 0 ? Math.floor(rng() * 2) : 0));
  }

  const skeleton: number[] = [];
  const add = (e: number) => {
    if (!skeleton.includes(e)) skeleton.push(e);
  };
  if (pattern === 'spine') {
    // a wall across the travel direction with a single gap
    const vertical = layout === 'cross' || (layout === 'diagonal' && rng() < 0.5);
    const gap = r();
    for (let k = 0; k < size; k++) {
      if (k === gap) continue;
      add(vertical ? vEdge(size, m, k) : hEdge(size, k, m));
    }
  } else if (pattern === 'rooms') {
    // four rooms joined around the centre
    for (let k = 0; k < size; k++) {
      if (k === m - 1 || k === m) continue;
      add(hEdge(size, k, m));
      add(vEdge(size, m, k));
    }
  } else if (pattern === 'pillars') {
    const count = size >= 6 ? 3 : 2;
    for (let n = 0; n < count; n++) {
      const x = 1 + Math.floor(rng() * (size - 1));
      const y = 1 + Math.floor(rng() * (size - 1));
      const h = rng() < 0.5 ? hEdge(size, x - 1, y) : hEdge(size, x, y);
      const v = rng() < 0.5 ? vEdge(size, x, y - 1) : vEdge(size, x, y);
      add(h);
      add(v);
    }
  } else if (pattern === 'vault') {
    // a ring around the centre cell(s) with one door
    const a = size % 2 === 0 ? m - 1 : m;
    const b = m + 1;
    const ring: number[] = [];
    for (let x = a; x < b; x++) ring.push(hEdge(size, x, a), hEdge(size, x, b));
    for (let y = a; y < b; y++) ring.push(vEdge(size, a, y), vEdge(size, b, y));
    const door = Math.floor(rng() * ring.length);
    ring.forEach((e, i) => i !== door && add(e));
  }
  return { layout, pattern, skeleton, pickStart, pickGoal };
}

function randomDraft(tier: Tier, course: Course, rng: () => number): Draft {
  const { size } = tier;
  const spots: [number, number][] = [];
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) spots.push([x, y]);
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [spots[i], spots[j]] = [spots[j]!, spots[i]!];
  }
  const pivots = spots.slice(0, tier.pivots).map(([x, y]) => ({ x, y, mask: pickShape(rng) }));
  const rots = pivots.map(() => Math.floor(rng() * 4));
  const inner = interiorEdges(size);
  const fixed = course.skeleton.slice();
  const extras = course.skeleton.length ? Math.max(0, tier.fixed - 2) : tier.fixed;
  for (let guard = 0; fixed.length < course.skeleton.length + extras && guard < 200; guard++) {
    const e = inner[Math.floor(rng() * inner.length)]!;
    if (!fixed.includes(e)) fixed.push(e);
  }
  const start = course.pickStart();
  let goal = course.pickGoal();
  for (let guard = 0; goal === start && guard < 20; guard++) goal = course.pickGoal();
  // only bug tiers draw extra numbers, so every other day's board is unchanged
  const bug = tier.bug ? randomBug(size, rng) : undefined;
  return { pivots, rots, fixed, locked: course.skeleton.length, start, goal, ...(bug ? { bug } : {}) };
}

function randomBug(size: number, rng: () => number): Bug {
  return { cell: Math.floor(rng() * size * size), dir: DIRS[Math.floor(rng() * 4)]! };
}

function mutate(d: Draft, tier: Tier, course: Course, rng: () => number): Draft {
  const { size } = tier;
  const n: Draft = {
    pivots: d.pivots.map((p) => ({ ...p })),
    rots: d.rots.slice(),
    fixed: d.fixed.slice(),
    locked: d.locked,
    start: d.start,
    goal: d.goal,
    ...(d.bug ? { bug: { ...d.bug } } : {}),
  };
  if (tier.bug && rng() < 0.15) {
    n.bug = randomBug(size, rng);
    return n;
  }
  const kind = rng();
  const i = Math.floor(rng() * n.pivots.length);
  if (kind < 0.35) {
    n.rots[i] = (n.rots[i]! + 1 + Math.floor(rng() * 3)) % 4;
  } else if (kind < 0.55) {
    n.pivots[i]!.mask = pickShape(rng);
  } else if (kind < 0.75) {
    const taken = new Set(n.pivots.map((p) => p.y * (size + 1) + p.x));
    const x = 1 + Math.floor(rng() * (size - 1));
    const y = 1 + Math.floor(rng() * (size - 1));
    if (!taken.has(y * (size + 1) + x)) n.pivots[i] = { ...n.pivots[i]!, x, y };
  } else if (kind < 0.88) {
    const free = n.fixed.length - n.locked;
    if (free > 0) {
      const inner = interiorEdges(size);
      const k = n.locked + Math.floor(rng() * free);
      const e = inner[Math.floor(rng() * inner.length)]!;
      if (!n.fixed.includes(e)) n.fixed[k] = e;
    }
  } else if (kind < 0.94) {
    const s = course.pickStart();
    if (s !== n.goal) n.start = s;
  } else {
    const g = course.pickGoal();
    if (g !== n.start) n.goal = g;
  }
  return n;
}

function evaluate(d: Draft, tier: Tier, nodeCap: number, work?: { nodes: number }): number {
  const b = makeBoard(tier.size, d.pivots, d.fixed);
  const w = walls(b, d.rots);
  const bug = d.bug ?? null;
  if (bug && (bug.cell === d.start || bug.cell === d.goal)) return -1;
  if (reachable(tier.size, w, d.start, bug ? bug.cell : -1)[d.goal]) return 0;
  const res = solve(b, d.rots, d.start, d.goal, tier.par[1], nodeCap, work, bug);
  if (!res) return -1; // unsolvable / too deep
  // a bug that doesn't change anything costs half a point, so the climb drifts
  // towards boards where it matters without ever leaving a day empty
  if (bug && !bugMatters(d, tier, b, res.par, nodeCap, work)) return res.par - 0.5;
  return res.par;
}

/**
 * A bug must change the puzzle, not just decorate it: the best route that
 * ignores the bug has to fail (or cost more) once the bug is there.
 */
function bugMatters(
  d: Draft,
  tier: Tier,
  b: Board,
  par: number,
  nodeCap: number,
  work?: { nodes: number }
): boolean {
  const plain = solve(b, d.rots, d.start, d.goal, tier.par[1], nodeCap, work);
  if (!plain) return true;
  if (plain.par < par) return true;
  const p: Puzzle = {
    version: 1,
    day: '',
    size: tier.size,
    pivots: d.pivots,
    rots: d.rots,
    fixed: d.fixed,
    start: d.start,
    goal: d.goal,
    par,
    difficulty: tier.name,
    ...(d.bug ? { bug: d.bug } : {}),
  };
  return !replay(p, plain.solution).ok;
}

/**
 * Deterministic daily puzzle. Hill-climbs random boards towards the day's
 * target par (optimal rotation count), so every player gets the same board.
 */
export function generate(day: string, mode: Mode = 'daily', tuning: Partial<GenTuning> = {}): Puzzle {
  // Salt 0 is the day's real seed, so every day that already generates keeps
  // its board. A seed that can't produce a board tries the next salt; a bug
  // day that still fails falls back to a board without the bug.
  const plans: { salt: number; noBug: boolean }[] = [];
  for (let salt = 0; salt < 6; salt++) plans.push({ salt, noBug: !!tuning.noBug });
  if (!tuning.noBug) for (let salt = 0; salt < 6; salt++) plans.push({ salt, noBug: true });
  for (const plan of plans) {
    const p = generateOnce(day, mode, { ...tuning, noBug: plan.noBug }, plan.salt);
    if (p) return p;
  }
  throw new Error(`could not generate puzzle for ${day}`);
}

function generateOnce(day: string, mode: Mode, tuning: Partial<GenTuning>, salt: number): Puzzle | null {
  const t = { ...TUNING[mode], ...tuning };
  const { iterations, nodeCap } = t;
  const dayTier = mode === 'expert' ? EXPERT_TIER : tierForDay(day);
  const tier = tuning.noBug ? { ...dayTier, bug: false } : dayTier;
  const base = mode === 'expert' ? `turnstill:v2:expert:${day}` : `turnstill:v2:${day}`;
  const seed = salt ? `${base}#${salt}` : base;
  const rng = mulberry32(hashString(seed));
  const course = makeCourse(tier.size, rng);
  let best: Draft | null = null;
  let bestPar = -1;
  // deterministic work budget (solver nodes) so the hardest days still generate quickly
  const work = { nodes: 0 };
  // the bug multiplies the search space, so bug days get a bigger budget
  const WORK_CAP = tier.bug && tuning.workCap === undefined ? t.workCap * 3 : t.workCap;
  const hasBudget = () => work.nodes < WORK_CAP;
  const score = (d: Draft) => evaluate(d, tier, nodeCap, work);

  for (let restart = 0; restart < 6 && bestPar < tier.par[0] && hasBudget(); restart++) {
    let cur = randomDraft(tier, course, rng);
    let curPar = score(cur);
    let tries = 0;
    while (curPar < 1 && tries++ < 40 && hasBudget()) {
      cur = randomDraft(tier, course, rng);
      curPar = score(cur);
    }
    if (curPar < 1) continue;
    for (let it = 0; it < iterations && curPar < tier.par[0] && hasBudget(); it++) {
      const cand = mutate(cur, tier, course, rng);
      const p = score(cand);
      if (p >= curPar && p >= 1) {
        cur = cand;
        curPar = p;
      }
    }
    if (curPar > bestPar) {
      best = cur;
      bestPar = curPar;
    }
  }
  if (!best) return null;
  return {
    version: 1,
    day,
    size: tier.size,
    pivots: best.pivots,
    rots: best.rots,
    fixed: best.fixed,
    start: best.start,
    goal: best.goal,
    par: Math.ceil(bestPar), // undo the half-point bug penalty
    difficulty: tier.name,
    theme: course.pattern,
    mode,
    ...(best.bug ? { bug: best.bug } : {}),
  };
}
