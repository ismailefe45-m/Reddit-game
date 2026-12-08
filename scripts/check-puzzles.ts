// Generate and verify a range of daily puzzles:
//   node --experimental-strip-types scripts/check-puzzles.ts [days]
import { generate, replay, solve, boardOf } from '../src/shared/puzzle.ts';

const days = Number(process.argv[2] ?? 14);
const start = Date.UTC(2026, 11, 7);
let fail = 0;
for (let i = 0; i < days; i++) {
  const day = new Date(start + i * 86400000).toISOString().slice(0, 10);
  const t0 = performance.now();
  const p = generate(day);
  const t1 = performance.now();
  const s = solve(boardOf(p), p.rots, p.start, p.goal, 14, 2_000_000, undefined, p.bug ?? null);
  const rep = s ? replay(p, s.solution) : null;
  const ok = !!s && s.par === p.par && !!rep?.ok && rep.rotations === p.par;
  if (!ok) fail++;
  console.log(
    `${day} ${p.difficulty.padEnd(7)} size=${p.size} pivots=${p.pivots.length}${p.bug ? " bug" : "    "} par=${p.par} gen=${(t1 - t0).toFixed(0)}ms ${ok ? "OK" : "FAIL"}`
  );
}
if (fail) {
  console.error(`${fail} failures`);
  process.exit(1);
}
