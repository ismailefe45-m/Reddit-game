/**
 * Synthesised sound + haptics. No audio files: everything is built live with
 * WebAudio so it stays tiny and sounds like nothing players have heard before.
 *
 * Pitches come from the Bohlen–Pierce scale (13 steps over a 3:1 "tritave"
 * instead of the 2:1 octave), which is why the melodies feel alien but not
 * out of tune. Timbres are inharmonic FM "glass gears", formant buzzes and
 * pitch-bent water drops.
 */

const MUTE_KEY = 'turnstill:muted';
const BASE = 196; // G3-ish root

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = readMuted();

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Bohlen–Pierce step → Hz. */
function bp(step: number): number {
  return BASE * Math.pow(3, step / 13);
}

function audio(): { ac: AudioContext; out: GainNode } | null {
  if (muted) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = 0.55;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      master.connect(comp).connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return master ? { ac: ctx, out: master } : null;
}

function buzz(pattern: number | number[]) {
  if (muted) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported (iOS, some iframes) */
  }
}

/** Short envelope helper. */
function env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

/** Inharmonic FM "glass gear" ping. ratio ~3.53 gives a bell that isn't a bell. */
function gearPing(freq: number, when: number, gain = 0.32, bend = 0.82) {
  const a = audio();
  if (!a) return;
  const { ac, out } = a;
  const t = ac.currentTime + when;
  const car = ac.createOscillator();
  const mod = ac.createOscillator();
  const modGain = ac.createGain();
  const g = ac.createGain();
  car.type = 'sine';
  mod.type = 'sine';
  car.frequency.setValueAtTime(freq, t);
  car.frequency.exponentialRampToValueAtTime(freq * bend, t + 0.22);
  mod.frequency.setValueAtTime(freq * 3.53, t);
  modGain.gain.setValueAtTime(freq * 2.2, t);
  modGain.gain.exponentialRampToValueAtTime(1, t + 0.25);
  mod.connect(modGain).connect(car.frequency);
  car.connect(g).connect(out);
  env(g, t, gain, 0.004, 0.32);
  car.start(t);
  mod.start(t);
  car.stop(t + 0.4);
  mod.stop(t + 0.4);
  // tiny wooden "tock" transient
  tock(when, 0.18);
}

/** Filtered noise click, like a wooden ratchet tooth. */
function tock(when: number, gain: number) {
  const a = audio();
  if (!a) return;
  const { ac, out } = a;
  const t = ac.currentTime + when;
  const len = Math.floor(ac.sampleRate * 0.03);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const src = ac.createBufferSource();
  src.buffer = buf;
  const bpf = ac.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.value = 1800 + Math.random() * 600;
  bpf.Q.value = 6;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(bpf).connect(g).connect(out);
  src.start(t);
}

/** Pitch-bent water drop. */
function drop(when: number, from: number, to: number, gain = 0.12) {
  const a = audio();
  if (!a) return;
  const { ac, out } = a;
  const t = ac.currentTime + when;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + 0.05);
  o.connect(g).connect(out);
  env(g, t, gain, 0.003, 0.07);
  o.start(t);
  o.stop(t + 0.1);
}

/** Throat-singing style formant buzz for "nope". */
function throat(when: number) {
  const a = audio();
  if (!a) return;
  const { ac, out } = a;
  const t = ac.currentTime + when;
  const o = ac.createOscillator();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(82, t);
  o.frequency.linearRampToValueAtTime(64, t + 0.28);
  const lfo = ac.createOscillator();
  const lfoGain = ac.createGain();
  lfo.frequency.value = 23;
  lfoGain.gain.value = 9;
  lfo.connect(lfoGain).connect(o.frequency);
  const g = ac.createGain();
  for (const [f, q, lvl] of [
    [420, 9, 0.5],
    [1250, 14, 0.35],
    [2600, 18, 0.2],
  ] as const) {
    const bpf = ac.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.setValueAtTime(f, t);
    bpf.frequency.linearRampToValueAtTime(f * 0.7, t + 0.28);
    bpf.Q.value = q;
    const fg = ac.createGain();
    fg.gain.value = lvl;
    o.connect(bpf).connect(fg).connect(g);
  }
  g.connect(out);
  env(g, t, 0.9, 0.02, 0.3);
  o.start(t);
  lfo.start(t);
  o.stop(t + 0.36);
  lfo.stop(t + 0.36);
}

/** Reverse-swell: noise that breathes in and stops dead (sounds like time rewinding). */
function inhale(when: number, dur = 0.22) {
  const a = audio();
  if (!a) return;
  const { ac, out } = a;
  const t = ac.currentTime + when;
  const len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 3;
  f.frequency.setValueAtTime(400, t);
  f.frequency.exponentialRampToValueAtTime(3200, t + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.3, t + dur * 0.95);
  g.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t);
}

/** Ring-modulated shimmer pad for the win. */
function shimmer(freq: number, when: number, dur: number, gain: number) {
  const a = audio();
  if (!a) return;
  const { ac, out } = a;
  const t = ac.currentTime + when;
  const o = ac.createOscillator();
  const ring = ac.createOscillator();
  const ringGain = ac.createGain();
  const g = ac.createGain();
  o.type = 'triangle';
  o.frequency.value = freq;
  ring.frequency.value = freq * 1.414;
  ringGain.gain.value = 0;
  ring.connect(ringGain.gain);
  o.connect(ringGain).connect(g).connect(out);
  env(g, t, gain, 0.03, dur);
  o.start(t);
  ring.start(t);
  o.stop(t + dur + 0.1);
  ring.stop(t + dur + 0.1);
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export const sfx = {
  /** Call from a user gesture so iOS/Safari let audio start. */
  unlock() {
    audio();
  },
  isMuted: () => muted,
  setMuted(v: boolean) {
    muted = v;
    try {
      localStorage.setItem(MUTE_KEY, v ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (v && ctx) void ctx.suspend();
    if (!v) audio();
  },

  /** A hub turned. depths: chain depth of every pivot that moved. */
  rotate(pivotIndex: number, depths: number[]) {
    const root = pivotIndex % 5;
    for (const d of depths) {
      gearPing(bp(root + d * 3), d * 0.11, d === 0 ? 0.32 : 0.24, d === 0 ? 0.82 : 1.06);
    }
    const chain = depths.length;
    if (chain >= 3) {
      buzz(depths.flatMap(() => [14, 40]));
    } else {
      buzz(chain > 1 ? [12, 30, 12] : 14);
    }
  },

  /** Walking: one droplet per cell, rising along the path. */
  walk(cells: number, stepMs: number) {
    const n = Math.min(cells, 14);
    for (let i = 0; i < n; i++) {
      const f = bp(13 + ((i * 2) % 9));
      drop((i * stepMs) / 1000, f * 0.7, f * 1.6, 0.09);
    }
    buzz(6);
  },

  /** Rotation refused or no path. */
  blocked() {
    throat(0);
    buzz([30, 40, 30]);
  },

  undo() {
    inhale(0, 0.18);
    buzz(8);
  },

  reset() {
    inhale(0, 0.32);
    gearPing(bp(0), 0.32, 0.2, 0.5);
    buzz([10, 20, 10, 20, 10]);
  },

  win(perfect: boolean) {
    const steps = perfect ? [0, 3, 6, 9, 13, 16, 19] : [0, 4, 7, 10, 13];
    steps.forEach((s, i) => gearPing(bp(s + 6), i * 0.09, 0.22, 1.0));
    shimmer(bp(6), steps.length * 0.09, 1.4, 0.16);
    shimmer(bp(10), steps.length * 0.09 + 0.05, 1.4, 0.1);
    buzz(perfect ? [20, 50, 20, 50, 20, 50, 120] : [20, 60, 20, 60, 80]);
  },

  /** The Gear Bug scuttles one cell: three tiny chitinous clicks. */
  bugStep(delaySec: number) {
    for (let k = 0; k < 3; k++) tock(delaySec + k * 0.045, 0.07);
    drop(delaySec + 0.14, bp(26), bp(30), 0.035);
  },

  /** Light tick for UI buttons. */
  tap() {
    tock(0, 0.12);
    buzz(5);
  },
};
