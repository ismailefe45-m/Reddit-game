import { reddit, redis } from '@devvit/web/server';
import { generate, type Puzzle } from '../../shared/puzzle';
import { addDays, dayOf, puzzleNumber } from '../../shared/day';
import { unpackScore, type LeaderboardRow, type MyResult, type Stats } from '../../shared/api';

export const keys = {
  puzzle: (day: string) => `puzzle:v2:${day}`, // v2: themed courses + sweep-blocking rule
  lb: (day: string) => `lb:${day}`,
  parCount: (day: string) => `par:${day}`,
  postDay: () => 'post-day', // hash postId -> day
  dayPost: () => 'day-post', // hash day -> postId
  streak: (user: string) => `streak:${user}`, // hash { last, cur }
  shared: (day: string) => `shared:${day}`, // hash username -> comment permalink
};

export function today(): string {
  return dayOf(Date.now());
}

/** Puzzle for a day: generated once, then cached in redis. */
export async function getPuzzle(day: string): Promise<Puzzle> {
  const cached = await redis.get(keys.puzzle(day));
  if (cached) return JSON.parse(cached) as Puzzle;
  const puzzle = generate(day);
  await redis.set(keys.puzzle(day), JSON.stringify(puzzle));
  return puzzle;
}

export async function dayForPost(postId: string): Promise<string> {
  const day = await redis.hGet(keys.postDay(), postId);
  return day ?? today();
}

export async function createDailyPost(day: string) {
  await getPuzzle(day); // warm the cache before anyone opens it
  const post = await reddit.submitCustomPost({
    title: `Turnstill #${puzzleNumber(day)} — daily rotating maze (${day})`,
  });
  await redis.hSet(keys.postDay(), { [post.id]: day });
  await redis.hSet(keys.dayPost(), { [day]: post.id });
  return post;
}

/** Create today's post unless one already exists. */
export async function ensureDailyPost(day = today()) {
  const existing = await redis.hGet(keys.dayPost(), day);
  if (existing) return { id: existing, created: false };
  const post = await createDailyPost(day);
  return { id: post.id, created: true };
}

export async function getStats(day: string): Promise<Stats> {
  const key = keys.lb(day);
  const [players, raw, par] = await Promise.all([
    redis.zCard(key),
    redis.zRange(key, 0, 9, { by: 'rank' }),
    redis.get(keys.parCount(day)),
  ]);
  const top: LeaderboardRow[] = raw.map((e, i) => ({
    rank: i + 1,
    username: e.member,
    ...unpackScore(e.score),
  }));
  return { players, top, parCount: par ? parseInt(par, 10) : 0 };
}

export async function getMyResult(day: string, username: string | null): Promise<MyResult | null> {
  if (!username) return null;
  const key = keys.lb(day);
  const score = await redis.zScore(key, username);
  if (score === undefined || score === null) return null;
  const rank = await redis.zRank(key, username);
  return { ...unpackScore(score), rank: (rank ?? 0) + 1 };
}

export async function getStreak(username: string | null): Promise<number> {
  if (!username) return 0;
  const h = await redis.hGetAll(keys.streak(username));
  if (!h || !h.last) return 0;
  const t = today();
  // streak is alive if last solve was today or yesterday
  if (h.last !== t && h.last !== addDays(t, -1)) return 0;
  return parseInt(h.cur ?? '0', 10) || 0;
}

/** Called on a player's first solve of `day`. Only today's puzzle extends streaks. */
export async function bumpStreak(username: string, day: string): Promise<number> {
  const key = keys.streak(username);
  const h = (await redis.hGetAll(key)) ?? {};
  const cur = parseInt(h.cur ?? '0', 10) || 0;
  if (day !== today() || h.last === day) return getStreak(username);
  const next = h.last === addDays(day, -1) ? cur + 1 : 1;
  await redis.hSet(key, { last: day, cur: String(next) });
  return next;
}
