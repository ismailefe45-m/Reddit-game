// Verify every Expert bank puzzle in all four rotations:
//   node --experimental-strip-types scripts/check-expert-bank.ts
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardOf, replay, rotatePuzzle, solve, type BankPuzzle, type Puzzle } from '../src/shared/puzzle.ts';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(here, '../src/server/data/expertBank.ts'), 'utf8');
const json = src.slice(src.indexOf('= ') + 2, src.lastIndexOf(';'));
const bank = JSON.parse(json) as BankPuzzle[];

let fail = 0;
bank.forEach((b, i) => {
  const base: Puzzle = { ...b, version: 1, day: `bank-${i}`, difficulty: 'Expert', mode: 'expert' };
  for (let r = 0; r < 4; r++) {
    const q = rotatePuzzle(base, r);
    const s = solve(boardOf(q), q.rots, q.start, q.goal, 14, 3_000_000);
    const rep = s ? replay(q, s.solution) : null;
    if (!s || s.par !== b.par || !rep?.ok || rep.rotations !== b.par) {
      fail++;
      console.log(`FAIL #${i} rotation ${r}: solver ${s?.par ?? 'none'}, expected ${b.par}`);
    }
  }
});
const pars = bank.map((b) => b.par);
console.log(`${bank.length} puzzles × 4 rotations, par ${Math.min(...pars)}–${Math.max(...pars)}, ${fail} failures`);
if (fail) process.exit(1);
