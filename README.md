# Turnstill — a daily rotating maze for Reddit

Built on **Devvit Web** for Reddit's Game of the Day Hackathon.

Every day at 00:00 UTC a new maze appears. The walls hang off spinning hubs at the
corners of the grid. Tap a hub and its walls turn 90°. If a turning wall lands on a
neighbour's wall, it **shoves that hub the other way**, like meshing gears, and the
shove can ripple through the whole board.

Walk to the ★ using as few turns as possible. Everyone plays the same maze, every
puzzle has a computed **par** (the true optimum, found by a BFS solver), and the
leaderboard ranks players by turns, then time.

## How to play

1. Tap a corner hub to rotate its walls clockwise.
2. Overlapping walls push the neighbouring hub counter-clockwise, and that can chain.
3. Tap any lit cell to walk there (walking is free).
4. Reach the star. Hitting par earns ⭐⭐⭐.

Difficulty ramps through the week: Monday is gentle (5×5, par 3), Sunday is brutal
(6×6, 10 hubs, par 7+).

## What makes it Reddit-native

- **Daily ritual**: a scheduler task posts the new puzzle at 00:05 UTC, so the subreddit
  gets a fresh post every day.
- **Shared board**: one deterministic puzzle per day, so the comments become a place to
  compare routes ("I got 6, how did anyone hit 5?").
- **Copy result** button: a spoiler-free, Wordle-style line to paste in the comments.
- **Streaks and leaderboards**: these are stored in Redis. Every submitted solution is
  **replayed and validated on the server**, so the leaderboard can't be faked.
- **Inline splash**: the feed shows today's board, its par and the number of players.

## Tech

- Devvit Web (`@devvit/web`), with a Hono server and Redis
- React 19 + a hand-written Canvas 2D renderer (no game engine, small bundle)
- Shared TypeScript engine (`src/shared/puzzle.ts`): rules, a BFS solver (minimum
  rotations over rotation-state × player-region), a hill-climbing daily generator and
  a replay validator

```
src/shared/puzzle.ts   rules, solver, generator, validator
src/shared/day.ts      UTC day helpers
src/server/            /api/init, /api/complete, mod menu, install trigger, daily cron
src/client/board.ts    canvas renderer + gear-chain animations
src/client/game.tsx    expanded game view
src/client/splash.tsx  inline feed preview
scripts/check-puzzles.ts  generate + verify N days of puzzles
```

## Develop

```bash
npm install
npm run login        # devvit login
npm run dev          # devvit playtest
npx tsx scripts/check-puzzles.ts 30   # sanity-check upcoming puzzles
npm run deploy       # upload
```

After installing on a subreddit, use the subreddit menu item
**"Turnstill: post today's puzzle"**. The daily scheduler takes over from there.
