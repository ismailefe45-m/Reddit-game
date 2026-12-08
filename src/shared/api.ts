import type { Action, Mode, Puzzle } from './puzzle';

export type LeaderboardRow = { rank: number; username: string; rotations: number; seconds: number };

export type MyResult = { rotations: number; seconds: number; rank: number };

export type Stats = {
  players: number; // finished today
  top: LeaderboardRow[];
  parCount: number; // players who matched par
};

export type InitResponse = {
  type: 'init';
  mode: Mode;
  postId: string;
  username: string | null;
  day: string;
  number: number;
  isToday: boolean;
  puzzle: Puzzle;
  me: MyResult | null;
  streak: number;
  stats: Stats;
};

export type CompleteRequest = { day: string; mode?: Mode; actions: Action[]; seconds: number };

export type CompleteResponse = {
  type: 'complete';
  rotations: number;
  par: number;
  me: MyResult | null;
  improved: boolean;
  streak: number;
  stats: Stats;
};

export type ShareRequest = { day: string; mode?: Mode; actions: Action[] };

export type ShareResponse = {
  type: 'share';
  /** true when this user had already posted a result comment today */
  alreadyShared: boolean;
  commentUrl: string | null;
};

export type ErrorResponse = { status: 'error'; message: string };

/** Pack rotations + time into one sortable score (lower is better). */
export function packScore(rotations: number, seconds: number): number {
  return rotations * 100_000 + Math.min(99_999, Math.max(0, Math.round(seconds)));
}
export function unpackScore(score: number): { rotations: number; seconds: number } {
  return { rotations: Math.floor(score / 100_000), seconds: score % 100_000 };
}

export function isMode(v: unknown): v is Mode {
  return v === 'daily' || v === 'expert';
}
