import { THEME_NAMES, boardOf, rotate, type Action, type Puzzle } from './puzzle';

/** One emoji per rotation, by how many hubs the gear chain moved. Spoiler-free: no positions. */
const CHAIN_EMOJI = ['⚙️', '🔗', '💥'] as const;

export function stars(rotations: number, par: number): string {
  if (rotations <= par) return '⭐⭐⭐';
  if (rotations <= par + 2) return '⭐⭐';
  return '⭐';
}

/** Chain length of every rotation in a solution, in order. */
export function chainLengths(puzzle: Puzzle, actions: Action[]): number[] {
  const b = boardOf(puzzle);
  const rots = puzzle.rots.slice();
  const out: number[] = [];
  for (const a of actions) {
    if (a.t === 'r') out.push(rotate(b, rots, a.i).length);
  }
  return out;
}

/** Emoji rows, five turns per row. */
export function chainGrid(chains: number[]): string[] {
  const rows: string[] = [];
  for (let i = 0; i < chains.length; i += 5) {
    rows.push(
      chains
        .slice(i, i + 5)
        .map((n) => CHAIN_EMOJI[Math.min(n, 3) - 1])
        .join('')
    );
  }
  return rows;
}

export type ShareInput = {
  puzzle: Puzzle;
  number: number;
  actions: Action[];
  streak: number;
};

/** Result text, as Reddit markdown (two trailing spaces = line break). */
export function shareText({ puzzle, number, actions, streak }: ShareInput): string {
  const chains = chainLengths(puzzle, actions);
  const turns = chains.length;
  const theme = puzzle.theme ? ` · ${THEME_NAMES[puzzle.theme]}` : '';
  const lines = [
    `**Turnstill #${number}** · ${puzzle.difficulty}${theme}${puzzle.bug ? ' · 🐞' : ''}`,
    ...(turns ? chainGrid(chains) : ['🫥']),
    `${turns} turns · par ${puzzle.par} ${stars(turns, puzzle.par)}${streak > 1 ? ` · 🔥${streak}` : ''}`,
  ];
  return lines.join('  \n');
}

/** Plain version for the clipboard (no markdown). */
export function sharePlain(input: ShareInput): string {
  return shareText(input).replace(/\*\*/g, '').replace(/ {2}\n/g, '\n');
}
