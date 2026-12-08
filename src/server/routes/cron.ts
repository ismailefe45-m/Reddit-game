import { Hono } from 'hono';
import { ensureDailyPost, getPuzzle, today } from '../core/store';
import { addDays } from '../../shared/day';

export const cron = new Hono();

/** Runs shortly after 00:00 UTC: publish today's puzzle, pre-generate tomorrow's. */
cron.post('/daily', async (c) => {
  try {
    const day = today();
    const post = await ensureDailyPost(day);
    await getPuzzle(addDays(day, 1));
    console.log('[cron/daily]', day, JSON.stringify(post));
    return c.json({ status: 'ok' }, 200);
  } catch (error) {
    console.error('[cron/daily] failed', error);
    return c.json({ status: 'error' }, 500);
  }
});
