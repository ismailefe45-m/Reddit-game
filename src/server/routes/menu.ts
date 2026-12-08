import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { createDailyPost, ensureDailyPost, today } from '../core/store';

export const menu = new Hono();

/** Moderator menu: post today's puzzle (no-op if it already exists). */
menu.post('/post-today', async (c) => {
  try {
    const { id, created } = await ensureDailyPost(today());
    return c.json<UiResponse>(
      {
        showToast: created ? "Today's Turnstill posted!" : "Today's Turnstill already exists",
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${id}`,
      },
      200
    );
  } catch (error) {
    console.error('post-today failed', error);
    return c.json<UiResponse>({ showToast: 'Failed to create post' }, 400);
  }
});

/** Moderator menu: force a fresh post for today (useful for testing). */
menu.post('/post-new', async (c) => {
  try {
    const post = await createDailyPost(today());
    return c.json<UiResponse>(
      { navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}` },
      200
    );
  } catch (error) {
    console.error('post-new failed', error);
    return c.json<UiResponse>({ showToast: 'Failed to create post' }, 400);
  }
});
