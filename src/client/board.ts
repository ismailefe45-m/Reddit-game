import {
  DIRS,
  boardOf,
  dirDelta,
  opposite,
  rotMask,
  edgeEnds,
  reachable,
  walls,
  type Board,
  type Bug,
  type Pattern,
  type Puzzle,
  type RotationStep,
} from '../shared/puzzle';

type Palette = {
  bg: string;
  cell: string;
  cellReach: string;
  fixed: string;
  border: string;
  arm: string;
  armChain: string;
  hub: string;
  hubRing: string;
  player: string;
  goal: string;
};

const BASE_PALETTE: Palette = {
  bg: '#0e1320',
  cell: '#161e2e',
  cellReach: '#1f2c44',
  fixed: '#6b7690',
  border: '#3a4560',
  arm: '#ff5d1f',
  armChain: '#ffb347',
  hub: '#ffe1d1',
  hubRing: '#ff5d1f',
  player: '#35d0ba',
  goal: '#ffd166',
};

/** Each wall pattern gets its own look so courses feel different at a glance. */
export const PALETTES: Record<Pattern, Palette> = {
  open: BASE_PALETTE,
  spine: {
    ...BASE_PALETTE,
    bg: '#140f22',
    cell: '#1d1630',
    cellReach: '#2d2150',
    fixed: '#8a74c9',
    border: '#4a3b78',
    arm: '#ff3fa4',
    armChain: '#ff9ad5',
    hub: '#ffe0f2',
    hubRing: '#ff3fa4',
  },
  rooms: {
    ...BASE_PALETTE,
    bg: '#0c1712',
    cell: '#13221b',
    cellReach: '#1c3a2b',
    fixed: '#6f9a7f',
    border: '#355a45',
    arm: '#c6f432',
    armChain: '#eaff9a',
    hub: '#f3ffe0',
    hubRing: '#9ac21f',
    player: '#ff9f5a',
  },
  pillars: {
    ...BASE_PALETTE,
    bg: '#1a130b',
    cell: '#261c10',
    cellReach: '#3d2c17',
    fixed: '#b08a5a',
    border: '#6b5131',
    arm: '#ff7a3d',
    armChain: '#ffc08a',
    hub: '#fff0dc',
    hubRing: '#e25b1f',
    player: '#5ad1ff',
  },
  vault: {
    ...BASE_PALETTE,
    bg: '#0a141c',
    cell: '#10202c',
    cellReach: '#173448',
    fixed: '#7fa7c4',
    border: '#3c6684',
    arm: '#3ee0ff',
    armChain: '#b3f4ff',
    hub: '#e6fbff',
    hubRing: '#16a9d4',
    player: '#ffd166',
    goal: '#ff6b9a',
  },
};

/**
 * One colour per hub so you can tell whose arm is whose. Picked to stay clear
 * of the player (teal / orange / gold) and the gold goal star on every theme.
 */
const HUB_COLORS = ['#ff5d5d', '#b8e04a', '#38c8ff', '#c46bff', '#ff8a2a', '#6d7dff', '#ff5fb4'];

/** Greedy colouring: hubs one lattice step apart never share a colour. */
function assignHubColors(pivots: Puzzle['pivots']): string[] {
  const out: number[] = [];
  pivots.forEach((p, i) => {
    const taken = new Set<number>();
    pivots.forEach((q, j) => {
      if (j < i && Math.abs(p.x - q.x) + Math.abs(p.y - q.y) === 1) taken.add(out[j]!);
    });
    let c = (i * 3) % HUB_COLORS.length; // spread colours out, not just in order
    while (taken.has(c)) c = (c + 1) % HUB_COLORS.length;
    out.push(c);
  });
  return out.map((c) => HUB_COLORS[c]!);
}

/** Mix a #rrggbb colour towards white. */
function lighten(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (v: number) => Math.round(v + (255 - v) * t);
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

type Ripple = { x: number; y: number; start: number; color: string; big: boolean };

const DIR_ANGLE: Record<number, number> = { 1: -90, 2: 0, 4: 90, 8: 180 };

type PivotAnim = { from: number; to: number; start: number; dur: number };

const easeOutBack = (t: number) => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export type Hit = { kind: 'pivot'; index: number } | { kind: 'cell'; index: number } | null;

/** Canvas renderer + animator for a Turnstill board. */
export class BoardView {
  private ctx: CanvasRenderingContext2D;
  private puzzle!: Puzzle;
  private board!: Board;
  private rots: number[] = [];
  private cell = 0;
  private angle: number[] = []; // visual angle (deg) per pivot
  private anims: (PivotAnim | null)[] = [];
  private glow: number[] = []; // highlight timestamps
  private walk: { path: number[]; start: number; step: number } | null = null;
  private bug: Bug | null = null;
  /** bug step animation: from cell → to cell, starting after the gear chain */
  private bugAnim: { from: number; to: number; start: number; dur: number } | null = null;
  private raf = 0;
  private cs = 40; // cell size (css px)
  private ox = 0;
  private oy = 0;
  private cssW = 0;
  private wallsCache: Uint8Array | null = null;
  private reachCache: Uint8Array | null = null;
  private won = false;
  private tutorialPulse = true;
  private colors: Palette = BASE_PALETTE;
  private hubColors: string[] = [];
  private ripples: Ripple[] = [];
  private shakeAt = -1e9;
  private flash: { cells: Uint8Array; start: number } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    this.ctx = ctx;
  }

  setPuzzle(p: Puzzle) {
    this.puzzle = p;
    this.board = boardOf(p);
    this.colors = PALETTES[p.theme ?? 'open'];
    this.hubColors = assignHubColors(p.pivots);
    this.anims = p.pivots.map(() => null);
    this.glow = p.pivots.map(() => 0);
    this.setState(p.rots.slice(), p.start, p.bug ?? null);
  }

  setState(rots: number[], cell: number, bug: Bug | null = null) {
    this.rots = rots.slice();
    this.cell = cell;
    this.bug = bug ? { ...bug } : null;
    this.bugAnim = null;
    this.angle = this.rots.map((r) => r * 90);
    this.anims = this.rots.map(() => null);
    this.walk = null;
    this.won = false;
    this.invalidate();
    this.kick();
  }

  setWon(v: boolean) {
    this.won = v;
    this.kick();
  }

  stopTutorialPulse() {
    this.tutorialPulse = false;
  }

  get busy(): boolean {
    const now = performance.now();
    return (
      !!this.walk ||
      this.anims.some((a) => a && now < a.start + a.dur) ||
      (!!this.bugAnim && now < this.bugAnim.start + this.bugAnim.dur)
    );
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent || !this.puzzle) return;
    const w = Math.min(parent.clientWidth, parent.clientHeight || parent.clientWidth, 560);
    const dpr = window.devicePixelRatio || 1;
    this.cssW = w;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${w}px`;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(w * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pad = w * 0.06;
    this.cs = (w - pad * 2) / this.puzzle.size;
    this.ox = pad;
    this.oy = pad;
    this.kick();
  }

  /**
   * Animate a chain rotation (logical state must already be applied via `rots`).
   * If a bug is given, it scuttles to its new cell once the chain has settled.
   * Returns the delay (ms) before the bug starts moving.
   */
  animateRotation(steps: RotationStep[], newRots: number[], newBug: Bug | null = null): number {
    const now = performance.now();
    let end = now;
    for (const s of steps) {
      const from = this.currentAngle(s.pivot, now);
      const base = this.anims[s.pivot]?.to ?? this.angle[s.pivot]!;
      this.anims[s.pivot] = { from, to: base + s.dir * 90, start: now + s.depth * 110, dur: 260 };
      this.glow[s.pivot] = now + s.depth * 110;
      end = Math.max(end, now + s.depth * 110 + 260);
    }
    const delay = end - now;
    if (this.bug && newBug) {
      this.bugAnim = { from: this.bug.cell, to: newBug.cell, start: end, dur: 220 };
      this.bug = { ...newBug };
    }
    this.rots = newRots.slice();
    this.invalidate();
    this.kick();
    return delay;
  }

  animateWalk(path: number[], onDone: () => void) {
    if (!path.length) {
      onDone();
      return;
    }
    this.walk = { path: [this.cell, ...path], start: performance.now(), step: 75 };
    this.cell = path[path.length - 1]!;
    this.invalidate();
    const total = path.length * 75;
    window.setTimeout(onDone, total + 20);
    this.kick();
  }

  /** Expanding ring where the finger landed. */
  ripple(clientX: number, clientY: number, kind: 'pivot' | 'cell' | 'bad') {
    const r = this.canvas.getBoundingClientRect();
    const color = kind === 'bad' ? '#ff4d6d' : kind === 'pivot' ? this.colors.armChain : this.colors.player;
    this.ripples.push({ x: clientX - r.left, y: clientY - r.top, start: performance.now(), color, big: kind === 'pivot' });
    this.kick();
  }

  /** Board shudder + red flash over the cells that caused a refusal. */
  refuse(cells?: Uint8Array) {
    const now = performance.now();
    this.shakeAt = now;
    if (cells) this.flash = { cells, start: now };
    this.kick();
  }

  hitTest(clientX: number, clientY: number): Hit {
    if (!this.puzzle) return null;
    const r = this.canvas.getBoundingClientRect();
    const gx = (clientX - r.left - this.ox) / this.cs;
    const gy = (clientY - r.top - this.oy) / this.cs;
    const { size } = this.puzzle;
    const lx = Math.round(gx);
    const ly = Math.round(gy);
    // Hubs get a finger-sized target (≥24px radius, ~48px across) on small
    // screens, capped so the middle of every cell stays tappable for walking.
    const hubR = Math.min(0.46, Math.max(0.36, 24 / this.cs));
    if (Math.hypot(gx - lx, gy - ly) < hubR && lx > 0 && ly > 0 && lx < size && ly < size) {
      const idx = this.board.pivotAt[ly * (size + 1) + lx]!;
      if (idx >= 0) return { kind: 'pivot', index: idx };
    }
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    if (cx >= 0 && cy >= 0 && cx < size && cy < size) return { kind: 'cell', index: cy * size + cx };
    return null;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
  }

  /* ---------------- internals ---------------- */

  private invalidate() {
    this.wallsCache = walls(this.board, this.rots);
    this.reachCache = reachable(this.puzzle.size, this.wallsCache, this.cell, this.bug ? this.bug.cell : -1);
  }

  private cellCenter(c: number) {
    const size = this.puzzle.size;
    return { x: this.ox + ((c % size) + 0.5) * this.cs, y: this.oy + (Math.floor(c / size) + 0.5) * this.cs };
  }

  private currentAngle(i: number, now: number): number {
    const a = this.anims[i];
    if (!a) return this.angle[i]!;
    if (now <= a.start) return a.from;
    const t = Math.min(1, (now - a.start) / a.dur);
    if (t >= 1) {
      this.angle[i] = a.to;
      this.anims[i] = null;
      return a.to;
    }
    return a.from + (a.to - a.from) * easeOutBack(t);
  }

  /**
   * Drawn length (in cells) of pivot i's base arm `d`, judged on the logical
   * state. Two arms sharing one edge each draw half of it, so they meet in the
   * middle instead of running into each other's hub; an arm pointing at a
   * neighbouring hub stops at its rim.
   */
  private armLength(i: number, d: number): number {
    const { size } = this.puzzle;
    const p = this.puzzle.pivots[i]!;
    const dir = rotMask(d, this.rots[i] ?? 0);
    const [dx, dy] = dirDelta(dir);
    const nx = p.x + dx;
    const ny = p.y + dy;
    if (nx <= 0 || ny <= 0 || nx >= size || ny >= size) return 0.94;
    const j = this.board.pivotAt[ny * (size + 1) + nx]!;
    if (j < 0) return 0.94;
    const q = this.puzzle.pivots[j]!;
    if (rotMask(q.mask, this.rots[j] ?? 0) & opposite(dir)) return 0.47;
    return 0.8;
  }

  private drawBug(now: number) {
    const { ctx, cs } = this;
    const bug = this.bug!;
    let pos = this.cellCenter(bug.cell);
    let moving = false;
    if (this.bugAnim) {
      const a = this.bugAnim;
      const t = (now - a.start) / a.dur;
      if (t >= 1) this.bugAnim = null;
      else {
        const f = Math.max(0, t);
        const e = f * f * (3 - 2 * f);
        const p0 = this.cellCenter(a.from);
        const p1 = this.cellCenter(a.to);
        pos = { x: p0.x + (p1.x - p0.x) * e, y: p0.y + (p1.y - p0.y) * e };
        moving = t >= 0;
      }
    }
    const ang = (DIR_ANGLE[bug.dir]! * Math.PI) / 180;
    const r = cs * 0.17;
    const leg = moving ? Math.sin(now / 25) * 0.5 : Math.sin(now / 400) * 0.12;
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(ang);
    // shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.1, r * 0.25, r * 1.15, r * 0.75, 0, 0, Math.PI * 2);
    ctx.fill();
    // legs (3 per side), wiggling
    ctx.strokeStyle = '#2a2418';
    ctx.lineWidth = Math.max(1, cs * 0.025);
    ctx.lineCap = 'round';
    for (let k = -1; k <= 1; k++) {
      for (const side of [-1, 1]) {
        const w = (k % 2 === 0 ? leg : -leg) * side;
        ctx.beginPath();
        ctx.moveTo(k * r * 0.45, side * r * 0.5);
        ctx.lineTo(k * r * 0.45 + (k + w) * r * 0.35, side * r * 1.15);
        ctx.stroke();
      }
    }
    // antennae
    ctx.beginPath();
    ctx.moveTo(r * 1.15, -r * 0.15);
    ctx.lineTo(r * 1.6, -r * 0.55 - leg * r * 0.2);
    ctx.moveTo(r * 1.15, r * 0.15);
    ctx.lineTo(r * 1.6, r * 0.55 + leg * r * 0.2);
    ctx.stroke();
    // body: ivory shell with a seam and dark spots, so it clashes with no hub colour
    ctx.fillStyle = '#efe6cf';
    ctx.strokeStyle = '#2a2418';
    ctx.lineWidth = Math.max(1, cs * 0.02);
    ctx.beginPath();
    ctx.ellipse(-r * 0.1, 0, r, r * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 1.1, 0);
    ctx.lineTo(r * 0.55, 0);
    ctx.stroke();
    ctx.fillStyle = '#2a2418';
    for (const [sx, sy] of [
      [-0.45, -0.32],
      [-0.45, 0.32],
      [0.1, -0.38],
      [0.1, 0.38],
    ] as const) {
      ctx.beginPath();
      ctx.arc(sx * r, sy * r, r * 0.13, 0, Math.PI * 2);
      ctx.fill();
    }
    // head
    ctx.beginPath();
    ctx.arc(r * 0.95, 0, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private kick() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.frame());
  }

  private frame() {
    const now = performance.now();
    this.draw(now);
    const animating =
      this.anims.some((a) => a !== null) ||
      !!this.walk ||
      this.won ||
      this.tutorialPulse ||
      this.ripples.length > 0 ||
      now - this.shakeAt < 380 ||
      !!this.flash ||
      !!this.bugAnim ||
      !!this.bug ||
      this.glow.some((g) => now - g < 500);
    if (animating) this.raf = requestAnimationFrame(() => this.frame());
  }

  private draw(now: number) {
    const { ctx, puzzle, cs, ox, oy } = this;
    if (!puzzle || !this.cssW) return;
    const size = puzzle.size;
    const COLORS = this.colors;
    ctx.clearRect(0, 0, this.cssW, this.cssW);
    ctx.save();
    const shakeT = (now - this.shakeAt) / 380;
    if (shakeT < 1) {
      const amp = cs * 0.08 * (1 - shakeT);
      ctx.translate(Math.sin(shakeT * 40) * amp, Math.cos(shakeT * 31) * amp * 0.4);
    }

    // board background
    ctx.fillStyle = COLORS.bg;
    roundRect(ctx, ox - cs * 0.18, oy - cs * 0.18, cs * size + cs * 0.36, cs * size + cs * 0.36, cs * 0.3);
    ctx.fill();

    // cells
    const reach = this.reachCache;
    for (let c = 0; c < size * size; c++) {
      const x = ox + (c % size) * cs;
      const y = oy + Math.floor(c / size) * cs;
      ctx.fillStyle = reach && reach[c] ? COLORS.cellReach : COLORS.cell;
      roundRect(ctx, x + 2, y + 2, cs - 4, cs - 4, cs * 0.14);
      ctx.fill();
    }

    // refused-rotation flash
    if (this.flash) {
      const t = (now - this.flash.start) / 650;
      if (t >= 1) this.flash = null;
      else {
        ctx.fillStyle = `rgba(255,77,109,${0.55 * (1 - t) * (0.6 + 0.4 * Math.sin(t * 25))})`;
        for (let c = 0; c < size * size; c++) {
          if (!this.flash.cells[c]) continue;
          roundRect(ctx, ox + (c % size) * cs + 2, oy + Math.floor(c / size) * cs + 2, cs - 4, cs - 4, cs * 0.14);
          ctx.fill();
        }
      }
    }

    // goal
    {
      const g = this.cellCenter(puzzle.goal);
      const pulse = 1 + 0.08 * Math.sin(now / 300);
      drawStar(ctx, g.x, g.y, cs * 0.28 * pulse, COLORS.goal);
      if (reach && reach[puzzle.goal]) {
        ctx.strokeStyle = 'rgba(255,209,102,0.55)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(g.x, g.y, cs * 0.4, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // border + fixed walls
    ctx.lineCap = 'round';
    ctx.strokeStyle = COLORS.border;
    ctx.lineWidth = cs * 0.14;
    ctx.strokeRect(ox, oy, cs * size, cs * size);
    // fixed walls: grey, square-ended and bolted down, so they never read as hub arms
    ctx.lineCap = 'square';
    ctx.strokeStyle = COLORS.fixed;
    ctx.lineWidth = cs * 0.12;
    for (const e of puzzle.fixed) {
      const [x1, y1, x2, y2] = edgeEnds(size, e);
      ctx.beginPath();
      ctx.moveTo(ox + x1 * cs, oy + y1 * cs);
      ctx.lineTo(ox + x2 * cs, oy + y2 * cs);
      ctx.stroke();
    }
    ctx.fillStyle = COLORS.bg;
    for (const e of puzzle.fixed) {
      const [x1, y1, x2, y2] = edgeEnds(size, e);
      for (const f of [0.22, 0.78]) {
        ctx.beginPath();
        ctx.arc(ox + (x1 + (x2 - x1) * f) * cs, oy + (y1 + (y2 - y1) * f) * cs, cs * 0.025, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.lineCap = 'round';

    // player
    let pp: { x: number; y: number };
    if (this.walk) {
      const t = (now - this.walk.start) / this.walk.step;
      const i = Math.floor(t);
      const path = this.walk.path;
      if (i >= path.length - 1) {
        pp = this.cellCenter(path[path.length - 1]!);
        this.walk = null;
      } else {
        const a = this.cellCenter(path[i]!);
        const b = this.cellCenter(path[i + 1]!);
        const f = t - i;
        pp = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      }
    } else {
      pp = this.cellCenter(this.cell);
    }
    const bob = this.won ? Math.abs(Math.sin(now / 160)) * cs * 0.12 : 0;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(pp.x, pp.y + cs * 0.22, cs * 0.2, cs * 0.07, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.player;
    ctx.beginPath();
    ctx.arc(pp.x, pp.y - bob, cs * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0e1320';
    ctx.beginPath();
    ctx.arc(pp.x - cs * 0.07, pp.y - bob - cs * 0.04, cs * 0.035, 0, Math.PI * 2);
    ctx.arc(pp.x + cs * 0.07, pp.y - bob - cs * 0.04, cs * 0.035, 0, Math.PI * 2);
    ctx.fill();

    // the Gear Bug (drawn over the player, since it may crawl across them)
    if (this.bug) this.drawBug(now);

    // pivot arms first, so no arm is ever drawn over another hub
    const hubR = 0.17;
    const angles = puzzle.pivots.map((_, i) => this.currentAngle(i, now));
    puzzle.pivots.forEach((p, i) => {
      const glowT = now - this.glow[i]!;
      const hot = glowT >= 0 && glowT < 500;
      ctx.save();
      ctx.translate(ox + p.x * cs, oy + p.y * cs);
      ctx.rotate((angles[i]! * Math.PI) / 180);
      const color = this.hubColors[i] ?? COLORS.arm;
      ctx.strokeStyle = hot ? lighten(color, 0.45) : color;
      if (hot) {
        ctx.shadowColor = color;
        ctx.shadowBlur = cs * 0.35;
      }
      ctx.lineWidth = cs * 0.15;
      ctx.lineCap = 'round';
      for (const d of DIRS) {
        if (!(p.mask & d)) continue;
        const a = (DIR_ANGLE[d]! * Math.PI) / 180;
        const len = this.armLength(i, d) * cs;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
        ctx.stroke();
      }
      ctx.restore();
    });

    // hubs on top
    puzzle.pivots.forEach((p, i) => {
      const cx = ox + p.x * cs;
      const cy = oy + p.y * cs;
      const glowT = now - this.glow[i]!;
      const press = glowT >= 0 && glowT < 220 ? 0.78 + 0.22 * easeOutBack(glowT / 220) : 1;
      const pulse = (this.tutorialPulse ? 1 + 0.12 * Math.sin(now / 250 + i) : 1) * press;
      const ring = this.hubColors[i] ?? COLORS.hubRing;
      ctx.fillStyle = lighten(ring, 0.82);
      ctx.strokeStyle = ring;
      ctx.lineWidth = cs * 0.05;
      ctx.beginPath();
      ctx.arc(cx, cy, cs * hubR * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // rotate glyph
      ctx.strokeStyle = ring;
      ctx.lineWidth = cs * 0.03;
      ctx.beginPath();
      ctx.arc(cx, cy, cs * 0.08, -Math.PI * 0.9, Math.PI * 0.4);
      ctx.stroke();
    });

    // touch ripples
    this.ripples = this.ripples.filter((r) => now - r.start < 420);
    for (const r of this.ripples) {
      const t = (now - r.start) / 420;
      const e = 1 - Math.pow(1 - t, 3);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = 0.7 * (1 - t);
      ctx.lineWidth = cs * 0.06 * (1 - t) + 1;
      ctx.beginPath();
      ctx.arc(r.x, r.y, cs * (r.big ? 0.75 : 0.5) * e + 4, 0, Math.PI * 2);
      ctx.stroke();
      if (r.big) {
        ctx.beginPath();
        ctx.arc(r.x, r.y, cs * 0.4 * e + 2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
}
