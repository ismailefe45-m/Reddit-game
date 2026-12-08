import {
  DIRS,
  boardOf,
  edgeEnds,
  reachable,
  walls,
  type Board,
  type Puzzle,
  type RotationStep,
} from '../shared/puzzle';

const COLORS = {
  bg: '#0e1320',
  cell: '#161e2e',
  cellReach: '#1f2c44',
  grid: '#222c40',
  fixed: '#6b7690',
  border: '#3a4560',
  arm: '#ff5d1f',
  armChain: '#ffb347',
  hub: '#ffe1d1',
  hubRing: '#ff5d1f',
  player: '#35d0ba',
  goal: '#ffd166',
};

const DIR_ANGLE: Record<number, number> = { 1: -90, 2: 0, 4: 90, 8: 180 };

type PivotAnim = { from: number; to: number; start: number; dur: number };

const easeOutBack = (t: number) => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export type Hit = { kind: 'pivot'; index: number } | { kind: 'cell'; index: number } | null;

/** Canvas renderer + animator for a Turnstile board. */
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
  private playerPos = { x: 0, y: 0 };
  private raf = 0;
  private cs = 40; // cell size (css px)
  private ox = 0;
  private oy = 0;
  private cssW = 0;
  private wallsCache: Uint8Array | null = null;
  private reachCache: Uint8Array | null = null;
  private won = false;
  private tutorialPulse = true;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    this.ctx = ctx;
  }

  setPuzzle(p: Puzzle) {
    this.puzzle = p;
    this.board = boardOf(p);
    this.anims = p.pivots.map(() => null);
    this.glow = p.pivots.map(() => 0);
    this.setState(p.rots.slice(), p.start);
  }

  setState(rots: number[], cell: number) {
    this.rots = rots.slice();
    this.cell = cell;
    this.angle = this.rots.map((r) => r * 90);
    this.anims = this.rots.map(() => null);
    this.walk = null;
    this.won = false;
    this.playerPos = this.cellCenter(cell);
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
    return !!this.walk || this.anims.some((a) => a && now < a.start + a.dur);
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
    this.playerPos = this.cellCenter(this.cell);
    this.kick();
  }

  /** Animate a chain rotation (logical state must already be applied via `rots`). */
  animateRotation(steps: RotationStep[], newRots: number[]) {
    const now = performance.now();
    for (const s of steps) {
      const from = this.currentAngle(s.pivot, now);
      const base = this.anims[s.pivot]?.to ?? this.angle[s.pivot]!;
      this.anims[s.pivot] = { from, to: base + s.dir * 90, start: now + s.depth * 110, dur: 260 };
      this.glow[s.pivot] = now + s.depth * 110;
    }
    this.rots = newRots.slice();
    this.invalidate();
    this.kick();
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

  hitTest(clientX: number, clientY: number): Hit {
    if (!this.puzzle) return null;
    const r = this.canvas.getBoundingClientRect();
    const gx = (clientX - r.left - this.ox) / this.cs;
    const gy = (clientY - r.top - this.oy) / this.cs;
    const { size } = this.puzzle;
    const lx = Math.round(gx);
    const ly = Math.round(gy);
    if (Math.hypot(gx - lx, gy - ly) < 0.36 && lx > 0 && ly > 0 && lx < size && ly < size) {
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
    this.reachCache = reachable(this.puzzle.size, this.wallsCache, this.cell);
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
      this.glow.some((g) => now - g < 500);
    if (animating) this.raf = requestAnimationFrame(() => this.frame());
  }

  private draw(now: number) {
    const { ctx, puzzle, cs, ox, oy } = this;
    if (!puzzle || !this.cssW) return;
    const size = puzzle.size;
    ctx.clearRect(0, 0, this.cssW, this.cssW);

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
    ctx.strokeStyle = COLORS.fixed;
    ctx.lineWidth = cs * 0.13;
    for (const e of puzzle.fixed) {
      const [x1, y1, x2, y2] = edgeEnds(size, e);
      ctx.beginPath();
      ctx.moveTo(ox + x1 * cs, oy + y1 * cs);
      ctx.lineTo(ox + x2 * cs, oy + y2 * cs);
      ctx.stroke();
    }

    // player
    let pp = this.playerPos;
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
      this.playerPos = pp;
    } else {
      pp = this.cellCenter(this.cell);
      this.playerPos = pp;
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

    // pivots
    puzzle.pivots.forEach((p, i) => {
      const cx = ox + p.x * cs;
      const cy = oy + p.y * cs;
      const ang = this.currentAngle(i, now);
      const glowT = now - this.glow[i]!;
      const hot = glowT >= 0 && glowT < 500;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((ang * Math.PI) / 180);
      ctx.strokeStyle = hot ? COLORS.armChain : COLORS.arm;
      ctx.lineWidth = cs * 0.15;
      ctx.lineCap = 'round';
      for (const d of DIRS) {
        if (!(p.mask & d)) continue;
        const a = (DIR_ANGLE[d]! * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * cs * 0.94, Math.sin(a) * cs * 0.94);
        ctx.stroke();
      }
      ctx.restore();
      // hub
      const pulse = this.tutorialPulse ? 1 + 0.12 * Math.sin(now / 250 + i) : 1;
      ctx.fillStyle = COLORS.hub;
      ctx.strokeStyle = COLORS.hubRing;
      ctx.lineWidth = cs * 0.05;
      ctx.beginPath();
      ctx.arc(cx, cy, cs * 0.17 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // rotate glyph
      ctx.strokeStyle = COLORS.hubRing;
      ctx.lineWidth = cs * 0.03;
      ctx.beginPath();
      ctx.arc(cx, cy, cs * 0.08, -Math.PI * 0.9, Math.PI * 0.4);
      ctx.stroke();
    });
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
