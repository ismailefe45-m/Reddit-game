import { Hono } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import { replay, type Action } from '../../shared/puzzle';
import { isDay, puzzleNumber } from '../../shared/day';
import {
  isMode,
  packScore,
  type CompleteRequest,
  type CompleteResponse,
  type ErrorResponse,
  type InitResponse,
  type ShareRequest,
  type ShareResponse,
} from '../../shared/api';
import { shareText } from '../../shared/share';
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
    const q = c.req.query('mode');
    const mode = isMode(q) ? q : 'daily';
    const username = (await reddit.getCurrentUsername()) ?? null;
    const [puzzle, me, streak, stats] = await Promise.all([
      getPuzzle(day, mode),
      getMyResult(day, username, mode),
      getStreak(username),
      getStats(day, mode),
    ]);
    return c.json<InitResponse>({
      type: 'init',
      mode,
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
    const mode = isMode(body.mode) ? body.mode : 'daily';
    const puzzle = await getPuzzle(body.day, mode);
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
      const key = keys.lb(body.day, mode);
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
        await redis.incrBy(keys.parCount(body.day, mode), 1);
      }
      // only the daily board drives streaks
      streak =
        first && mode === 'daily' ? await bumpStreak(username, body.day) : await getStreak(username);
    }
    const [me, stats] = await Promise.all([
      getMyResult(body.day, username, mode),
      getStats(body.day, mode),
    ]);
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

/** Post the player's result as a spoiler-free comment, from their own account. */
api.post('/share', async (c) => {
  try {
    const { postId } = context;
    const body = await c.req.json<ShareRequest>();
    if (!postId || !isDay(body.day) || !Array.isArray(body.actions)) {
      return c.json<ErrorResponse>({ status: 'error', message: 'bad request' }, 400);
    }
    const username = (await reddit.getCurrentUsername()) ?? null;
    if (!username) {
      return c.json<ErrorResponse>({ status: 'error', message: 'log in to share' }, 401);
    }
    // only share onto the post that holds this day's puzzle
    if ((await dayForPost(postId)) !== body.day) {
      return c.json<ErrorResponse>({ status: 'error', message: 'wrong post for this day' }, 400);
    }
    const mode = isMode(body.mode) ? body.mode : 'daily';
    const existing = await redis.hGet(keys.shared(body.day, mode), username);
    if (existing) {
      return c.json<ShareResponse>({
        type: 'share',
        alreadyShared: true,
        commentUrl: existing.startsWith('http') ? existing : null,
      });
    }
    const puzzle = await getPuzzle(body.day, mode);
    const actions = body.actions as Action[];
    const result = replay(puzzle, actions);
    if (!result.ok) {
      return c.json<ErrorResponse>({ status: 'error', message: 'invalid solution' }, 400);
    }
    const streak = await getStreak(username);
    const text = shareText({ puzzle, number: puzzleNumber(body.day), actions, streak });
    const comment = await reddit.submitComment({ id: postId, text, runAs: 'USER' });
    const url = comment.permalink ? `https://www.reddit.com${comment.permalink}` : '';
    await redis.hSet(keys.shared(body.day, mode), { [username]: url || comment.id });
    return c.json<ShareResponse>({ type: 'share', alreadyShared: false, commentUrl: url || null });
  } catch (error) {
    console.error('share failed', error);
    return c.json<ErrorResponse>({ status: 'error', message: 'share failed' }, 500);
  }
});
