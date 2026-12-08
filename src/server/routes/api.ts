import { Hono } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import { replay, type Action } from '../../shared/puzzle';
import { isDay, puzzleNumber } from '../../shared/day';
import {
  packScore,
  type CompleteRequest,
  type CompleteResponse,
  type ErrorResponse,
  type InitResponse,
} from '../../shared/api';
import {
  bumpStreak,
  dayForPost,
  getMyResult,
  getPuzzle,
  getStats,
  getStreak,
  keys,
  today,
} from '../core/store';

export const api = new Hono();

api.get('/init', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>({ status: 'error', message: 'postId missing' }, 400);
  }
  try {
    const day = await dayForPost(postId);
    const username = (await reddit.getCurrentUsername()) ?? null;
    const [puzzle, me, streak, stats] = await Promise.all([
      getPuzzle(day),
      getMyResult(day, username),
      getStreak(username),
      getStats(day),
    ]);
    return c.json<InitResponse>({
      type: 'init',
      postId,
      username,
      day,
      number: puzzleNumber(day),
      isToday: day === today(),
      puzzle,
      me,
      streak,
      stats,
    });
  } catch (error) {
    console.error('init failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: 'init failed' }, 500);
  }
});

api.post('/complete', async (c) => {
  try {
    const body = await c.req.json<CompleteRequest>();
    if (!isDay(body.day) || !Array.isArray(body.actions)) {
      return c.json<ErrorResponse>({ status: 'error', message: 'bad request' }, 400);
    }
    const puzzle = await getPuzzle(body.day);
    const result = replay(puzzle, body.actions as Action[]);
    if (!result.ok) {
      return c.json<ErrorResponse>(
        { status: 'error', message: `invalid solution: ${result.reason ?? ''}` },
        400
      );
    }
    const username = (await reddit.getCurrentUsername()) ?? null;
    let improved = false;
    let streak = 0;
    if (username) {
      const key = keys.lb(body.day);
      const seconds = Number.isFinite(body.seconds) ? body.seconds : 99_999;
      const score = packScore(result.rotations, seconds);
      const prev = await redis.zScore(key, username);
      const first = prev === undefined || prev === null;
      if (prev === undefined || prev === null || score < prev) {
        await redis.zAdd(key, { member: username, score });
        improved = true;
      }
      const prevRot = prev === undefined || prev === null ? Infinity : Math.floor(prev / 100_000);
      if (result.rotations <= puzzle.par && prevRot > puzzle.par) {
        await redis.incrBy(keys.parCount(body.day), 1);
      }
      streak = first ? await bumpStreak(username, body.day) : await getStreak(username);
    }
    const [me, stats] = await Promise.all([getMyResult(body.day, username), getStats(body.day)]);
    return c.json<CompleteResponse>({
      type: 'complete',
      rotations: result.rotations,
      par: puzzle.par,
      me,
      improved,
      streak,
      stats,
    });
  } catch (error) {
    console.error('complete failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: 'complete failed' }, 500);
  }
});
