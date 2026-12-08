// Draw docs/how-it-works.svg for the README from the real tutorial boards,
// using the game's own rules (walls, gear chain, jam sweep, bug step):
//   node --experimental-strip-types scripts/render-readme-art.ts
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DIRS,
  boardOf,
  dirDelta,
  edgeEnds,
  moveBug,
  opposite,
  reachable,
  rotMask,
  rotate,
  sweptCells,
  walkPath,
  walls,
  type Bug,
  type Puzzle,
} from '../src/shared/puzzle.ts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../docs/how-it-works.svg');

const C = {
  page: '#0a0e17',
  bg: '#0e1320',
  cell: '#161e2e',
  reach: '#1f2c44',
  fixed: '#6b7690',
  border: '#3a4560',
  player: '#35d0ba',
  goal: '#ffd166',
  text: '#eef2fa',
  muted: '#8a94ab',
  bad: '#ff4d6d',
};
const HUB = ['#ff5d5d', '#38c8ff', '#b8e04a'];

type Scene = {
  title: string;
  caption: string;
  p: Puzzle;
  rots: number[];
  cell: number;
  bug?: Bug | null;
  glow?: number[]; // hubs that just turned
  tap?: number; // hub with a tap ring
  flash?: Uint8Array; // red cells (jam)
  path?: number[]; // dotted route to the goal
  bugFrom?: number; // ghost of the bug's previous cell
};

const CS = 64; // cell size
const PAD = 22;
const BOARD = CS * 3;
const PANEL_W = BOARD + PAD * 2;
const TOP = 74; // room for the title
const PANEL_H = TOP + BOARD + PAD + 4;

const lesson = (b: Omit<Puzzle, 'version' | 'day' | 'difficulty'>): Puzzle => ({
  ...b,
  version: 1,
  day: 'readme',
  difficulty: 'Tutorial',
});

// the tutorial boards (src/client/tutorial.tsx)
const chain = lesson({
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
});
const jam = lesson({ size: 3, pivots: [{ x: 2, y: 1, mask: 7 }], rots: [0], fixed: [5], start: 4, goal: 2, par: 1 });
const bugBoard = lesson({
  size: 3,
  pivots: [{ x: 1, y: 1, mask: 7 }],
  rots: [0],
  fixed: [6, 18, 4],
  start: 6,
  goal: 2,
  par: 1,
  bug: { cell: 5, dir: 2 },
});

/** Dotted walking route to the goal, via the game's own pathfinder. */
function route(p: Puzzle, rots: number[], from: number, blocked = -1): number[] {
  const path = walkPath(p.size, walls(boardOf(p), rots), from, p.goal, blocked);
  return path ? [from, ...path] : [];
}

const r2 = chain.rots.slice();
rotate(boardOf(chain), r2, 0);
const jamSwept = sweptCells(boardOf(jam), jam.rots, 0);
const bugRots = bugBoard.rots.slice();
rotate(boardOf(bugBoard), bugRots, 0);
const bugAfter = moveBug(3, walls(boardOf(bugBoard), bugRots), bugBoard.bug!);

const scenes: Scene[] = [
  {
    title: '1  Tap a hub',
    caption: 'Its walls turn 90° clockwise.',
    p: chain,
    rots: chain.rots,
    cell: chain.start,
    tap: 0,
  },
  {
    title: '2  Gears shove',
    caption: 'Walls that meet push the next hub back.',
    p: chain,
    rots: r2,
    cell: chain.start,
    glow: [0, 1],
    path: route(chain, r2, chain.start),
  },
  {
    title: '3  Don’t get jammed',
    caption: 'A wall can’t swing through you.',
    p: jam,
    rots: jam.rots,
    cell: jam.start,
    tap: 0,
    flash: jamSwept,
  },
  {
    title: '4  Bug Days',
    caption: 'Every turn, the Gear Bug steps.',
    p: bugBoard,
    rots: bugRots,
    cell: bugBoard.start,
    bug: bugAfter,
    bugFrom: bugBoard.bug!.cell,
    glow: [0],
    path: route(bugBoard, bugRots, bugBoard.start, bugAfter.cell),
  },
];

const f = (n: number) => n.toFixed(1);

function armLen(p: Puzzle, rots: number[], i: number, dir: number): number {
  const pv = p.pivots[i]!;
  const [dx, dy] = dirDelta(dir);
  const nx = pv.x + dx;
  const ny = pv.y + dy;
  if (nx <= 0 || ny <= 0 || nx >= p.size || ny >= p.size) return 0.94;
  const j = p.pivots.findIndex((q) => q.x === nx && q.y === ny);
  if (j < 0) return 0.94;
  return rotMask(p.pivots[j]!.mask, rots[j]!) & opposite(dir) ? 0.47 : 0.8;
}

function beetle(x: number, y: number, dir: number, ghost = false): string {
  const ang = { 1: -90, 2: 0, 4: 90, 8: 180 }[dir] ?? 0;
  const r = CS * 0.17;
  const legs = [-1, 0, 1]
    .flatMap((k) =>
      [-1, 1].map(
        (s) =>
          `<line x1="${f(k * r * 0.45)}" y1="${f(s * r * 0.5)}" x2="${f(k * r * 0.45 + k * r * 0.35)}" y2="${f(s * r * 1.15)}"/>`
      )
    )
    .join('');
  const spots = [
    [-0.45, -0.32],
    [-0.45, 0.32],
    [0.1, -0.38],
    [0.1, 0.38],
  ]
    .map(([sx, sy]) => `<circle cx="${f(sx! * r)}" cy="${f(sy! * r)}" r="${f(r * 0.13)}"/>`)
    .join('');
  return `<g transform="translate(${f(x)} ${f(y)}) rotate(${ang})" opacity="${ghost ? 0.28 : 1}">
    <g stroke="#2a2418" stroke-width="1.6" stroke-linecap="round">${legs}
      <line x1="${f(r * 1.15)}" y1="${f(-r * 0.15)}" x2="${f(r * 1.6)}" y2="${f(-r * 0.55)}"/>
      <line x1="${f(r * 1.15)}" y1="${f(r * 0.15)}" x2="${f(r * 1.6)}" y2="${f(r * 0.55)}"/></g>
    <ellipse cx="${f(-r * 0.1)}" cy="0" rx="${f(r)}" ry="${f(r * 0.72)}" fill="#efe6cf" stroke="#2a2418" stroke-width="1.4"/>
    <line x1="${f(-r * 1.1)}" y1="0" x2="${f(r * 0.55)}" y2="0" stroke="#2a2418" stroke-width="1.4"/>
    <g fill="#2a2418">${spots}<circle cx="${f(r * 0.95)}" cy="0" r="${f(r * 0.38)}"/></g>
  </g>`;
}

function star(x: number, y: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    pts.push(`${f(x + Math.cos(a) * rr)},${f(y + Math.sin(a) * rr)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${C.goal}"/>`;
}

function panel(s: Scene, px: number): string {
  const { p } = s;
  const n = p.size;
  const ox = px + PAD;
  const oy = TOP;
  const cc = (c: number) => ({ x: ox + ((c % n) + 0.5) * CS, y: oy + (Math.floor(c / n) + 0.5) * CS });
  const w = walls(boardOf(p), s.rots);
  const reach = reachable(n, w, s.cell, s.bug ? s.bug.cell : -1);
  const out: string[] = [];
  out.push(`<text x="${f(px + PANEL_W / 2)}" y="34" class="t">${s.title}</text>`);
  out.push(`<text x="${f(px + PANEL_W / 2)}" y="56" class="c">${s.caption}</text>`);
  out.push(
    `<rect x="${f(ox - CS * 0.18)}" y="${f(oy - CS * 0.18)}" width="${f(BOARD + CS * 0.36)}" height="${f(BOARD + CS * 0.36)}" rx="${f(CS * 0.3)}" fill="${C.bg}"/>`
  );
  for (let c = 0; c < n * n; c++) {
    const x = ox + (c % n) * CS;
    const y = oy + Math.floor(c / n) * CS;
    const fill = s.flash?.[c] ? 'rgba(255,77,109,0.45)' : reach[c] ? C.reach : C.cell;
    out.push(
      `<rect x="${f(x + 2)}" y="${f(y + 2)}" width="${CS - 4}" height="${CS - 4}" rx="${f(CS * 0.14)}" fill="${C.cell}"/>`
    );
    out.push(
      `<rect x="${f(x + 2)}" y="${f(y + 2)}" width="${CS - 4}" height="${CS - 4}" rx="${f(CS * 0.14)}" fill="${fill}"/>`
    );
  }
  const g = cc(p.goal);
  out.push(star(g.x, g.y, CS * 0.28));
  if (s.path && s.path.length > 1) {
    const pts = s.path.map((c) => cc(c)).map((q) => `${f(q.x)},${f(q.y)}`);
    out.push(
      `<polyline points="${pts.join(' ')}" fill="none" stroke="${C.player}" stroke-width="3" stroke-dasharray="2 7" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`
    );
  }
  // border + fixed walls
  out.push(
    `<rect x="${ox}" y="${oy}" width="${BOARD}" height="${BOARD}" fill="none" stroke="${C.border}" stroke-width="${f(CS * 0.14)}" stroke-linejoin="round"/>`
  );
  for (const e of p.fixed) {
    const [x1, y1, x2, y2] = edgeEnds(n, e);
    out.push(
      `<line x1="${ox + x1 * CS}" y1="${oy + y1 * CS}" x2="${ox + x2 * CS}" y2="${oy + y2 * CS}" stroke="${C.fixed}" stroke-width="${f(CS * 0.12)}" stroke-linecap="square"/>`
    );
    for (const t of [0.22, 0.78]) {
      out.push(
        `<circle cx="${f(ox + (x1 + (x2 - x1) * t) * CS)}" cy="${f(oy + (y1 + (y2 - y1) * t) * CS)}" r="${f(CS * 0.025)}" fill="${C.bg}"/>`
      );
    }
  }
  // player
  const pc = cc(s.cell);
  out.push(`<ellipse cx="${f(pc.x)}" cy="${f(pc.y + CS * 0.22)}" rx="${f(CS * 0.2)}" ry="${f(CS * 0.07)}" fill="rgba(0,0,0,0.35)"/>`);
  out.push(`<circle cx="${f(pc.x)}" cy="${f(pc.y)}" r="${f(CS * 0.22)}" fill="${C.player}"/>`);
  out.push(
    `<circle cx="${f(pc.x - CS * 0.07)}" cy="${f(pc.y - CS * 0.04)}" r="${f(CS * 0.035)}" fill="${C.bg}"/><circle cx="${f(pc.x + CS * 0.07)}" cy="${f(pc.y - CS * 0.04)}" r="${f(CS * 0.035)}" fill="${C.bg}"/>`
  );
  // bug
  if (s.bugFrom !== undefined && s.bug) {
    const a = cc(s.bugFrom);
    const b = cc(s.bug.cell);
    out.push(beetle(a.x, a.y, s.bug.dir, true));
    out.push(
      `<line x1="${f(a.x)}" y1="${f(a.y + CS * 0.28)}" x2="${f(b.x)}" y2="${f(b.y - CS * 0.28)}" stroke="#efe6cf" stroke-width="2" stroke-dasharray="3 5" opacity="0.6"/>`
    );
  }
  if (s.bug) {
    const b = cc(s.bug.cell);
    out.push(beetle(b.x, b.y, s.bug.dir));
  }
  // arms, then hubs on top
  p.pivots.forEach((pv, i) => {
    const color = HUB[i % HUB.length]!;
    const hot = s.glow?.includes(i);
    const m = rotMask(pv.mask, s.rots[i]!);
    const cx = ox + pv.x * CS;
    const cy = oy + pv.y * CS;
    for (const d of DIRS) {
      if (!(m & d)) continue;
      const [dx, dy] = dirDelta(d);
      const len = armLen(p, s.rots, i, d) * CS;
      out.push(
        `<line x1="${cx}" y1="${cy}" x2="${f(cx + dx * len)}" y2="${f(cy + dy * len)}" stroke="${color}" stroke-width="${f(CS * 0.15)}" stroke-linecap="round"${hot ? ' filter="url(#glow)"' : ''}/>`
      );
    }
  });
  p.pivots.forEach((pv, i) => {
    const color = HUB[i % HUB.length]!;
    const cx = ox + pv.x * CS;
    const cy = oy + pv.y * CS;
    if (s.tap === i) {
      out.push(`<circle cx="${cx}" cy="${cy}" r="${f(CS * 0.42)}" fill="none" stroke="${color}" stroke-width="2.5" opacity="0.55"/>`);
      out.push(`<circle cx="${cx}" cy="${cy}" r="${f(CS * 0.62)}" fill="none" stroke="${color}" stroke-width="1.5" opacity="0.3"/>`);
    }
    out.push(
      `<circle cx="${cx}" cy="${cy}" r="${f(CS * 0.17)}" fill="#fbeee9" stroke="${color}" stroke-width="${f(CS * 0.05)}"/>`
    );
    out.push(
      `<path d="M ${f(cx + Math.cos(-Math.PI * 0.9) * CS * 0.08)} ${f(cy + Math.sin(-Math.PI * 0.9) * CS * 0.08)} A ${f(CS * 0.08)} ${f(CS * 0.08)} 0 1 1 ${f(cx + Math.cos(Math.PI * 0.4) * CS * 0.08)} ${f(cy + Math.sin(Math.PI * 0.4) * CS * 0.08)}" fill="none" stroke="${color}" stroke-width="${f(CS * 0.03)}"/>`
    );
  });
  return out.join('\n');
}

const W = PANEL_W * scenes.length + 16 * (scenes.length - 1) + 32;
const H = PANEL_H;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="ui-rounded, 'SF Pro Rounded', system-ui, -apple-system, 'Segoe UI', sans-serif">
<defs>
  <filter id="glow" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">
    <feGaussianBlur stdDeviation="3" result="b"/>
    <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
  <style>
    .t { fill: ${C.text}; font-size: 19px; font-weight: 800; text-anchor: middle; }
    .c { fill: ${C.muted}; font-size: 13.5px; font-weight: 600; text-anchor: middle; }
  </style>
</defs>
<rect width="${W}" height="${H}" rx="20" fill="${C.page}"/>
${scenes.map((s, i) => panel(s, 16 + i * (PANEL_W + 16))).join('\n')}
</svg>
`;
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, svg);
console.log(`wrote ${OUT} (${W}×${H})`);
