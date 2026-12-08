# Turnstill

**A daily rotating-maze puzzle for Reddit. Turn the walls, shove the gears, reach the ★.**

▶ **Play it on Reddit: [r/turnwall_game](https://www.reddit.com/r/turnwall_game)** · built
with **Devvit Web** for Reddit's Game of the Day Hackathon

![How Turnstill works: tap a hub, gears shove, don't get jammed, Bug Days](docs/how-it-works.svg)

Every day a new maze appears. Its walls hang off spinning hubs at the corners of the
grid. Tap a hub and its walls turn 90°. If a turning wall lands on a neighbour's wall,
it **shoves that hub the other way**, like meshing gears, and the shove can ripple
through the whole board. Walk to the ★ using as few turns as possible.

### Why it's fun

- **One clever idea, deep consequences.** Every tap can set off a chain reaction, so
  the best route is never the obvious one.
- **Fair by construction.** Everyone gets the same maze. Its **par** is the true
  optimum, found by a BFS solver, and every submitted solution is replayed on the
  server, so the leaderboard can't be faked.
- **A daily ritual with variety.** Difficulty ramps from Monday to Sunday. Courses
  rotate through five themes, a 7×7 **Expert** board runs alongside the daily one,
  and a **Gear Bug** 🐞 crawls the board on Thursdays and Saturdays.
- **Built for the comments.** One tap posts a spoiler-free emoji grid of your run
  (⚙️ turn · 🔗 chain · 💥 big chain), so threads become "how did anyone hit par?"
- **Learn by playing.** Four tiny tutorial boards, each of which can only be solved
  with the mechanic it teaches.
- **Feels good.** Hand-made synthesised sound (an alien Bohlen–Pierce scale, no audio
  files), haptics, touch ripples, and a colour for every hub.

## How to play

1. Tap a corner hub to rotate its walls clockwise.
2. Overlapping walls push the neighbouring hub counter-clockwise, and that can chain.
3. Tap any lit cell to walk there (walking is free).
4. Reach the star. Hitting par earns ⭐⭐⭐.
5. A wall can't swing through you: if you stand in its path, the hub jams.

Difficulty ramps through the week: Monday is gentle (5×5, par 3), Sunday is brutal
(6×6, 10 hubs, par 7+). Each day's course also gets a theme (Open Field, The Spine,
Four Rooms, Pillars, The Vault) with its own wall layout and colours.

New players get a playable tutorial: four tiny boards, each of which can only be
solved by using the mechanic it teaches (found with `scripts/find-tutorial.ts`).

## Bug Days 🐞

On Thursdays and Saturdays a **Gear Bug** roams the board. Every time you turn a hub
it takes one step, turning clockwise when it meets a wall. Nobody can walk into its
cell, and no wall can swing through it, so it jams hubs just like you do. It can crawl
over you, though. Its route is fully deterministic, so the solver still finds the true
par, and the generator only keeps boards where the bug actually changes the best
route.

## Expert mode 🔥

Every day there's also an **Expert** board: 7×7, 11 hubs, par 9+. It has its own
leaderboard. Solutions this deep take too long to search for on a serverless request,
so Expert puzzles come from a bank that is built offline
(`scripts/build-expert-bank.ts`), where each puzzle is re-solved and replayed before it
is accepted. Every bank puzzle is served in all four rotations before any board
repeats.

## What makes it Reddit-native

- **Daily ritual**: a scheduler task posts the new puzzle at 00:05 UTC and pre-builds
  tomorrow's, so the subreddit gets a fresh post every day with no moderator work.
- **Shared board**: one deterministic puzzle per day, so the comments become a place to
  compare routes ("I got 6, how did anyone hit 5?").
- **Post result to comments**: a spoiler-free emoji grid (⚙️ turn · 🔗 chain · 💥 big
  chain) posted from the player's own account, at most once per day per mode.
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
src/shared/share.ts    spoiler-free result text
src/server/            /api/init, /api/complete, /api/share, mod menu, install trigger, daily cron
src/server/data/expertBank.ts  generated Expert puzzle bank
src/client/board.ts    canvas renderer + gear-chain animations
src/client/game.tsx    expanded game view
src/client/splash.tsx  inline feed preview
src/client/sfx.ts      synthesised sound effects + haptics
src/client/tutorial.tsx  playable four-lesson tutorial
scripts/check-puzzles.ts  generate + verify N days of puzzles
scripts/build-expert-bank.ts  build the Expert bank in parallel
scripts/check-expert-bank.ts  verify every bank puzzle in all four rotations
scripts/find-tutorial.ts  search the tutorial boards
scripts/render-readme-art.ts  draw docs/how-it-works.svg from the real rules (PNG: rsvg-convert -w 2048)
```

## Develop

```bash
npm install
npm run login        # devvit login
npm run dev          # devvit playtest
node --experimental-strip-types scripts/check-puzzles.ts 30   # sanity-check upcoming puzzles
node --experimental-strip-types scripts/build-expert-bank.ts 60 11   # rebuild Expert bank (~15 min)
npm run deploy       # upload
```

After installing on a subreddit, use the subreddit menu item
**"Turnstill: post today's puzzle"**. The daily scheduler takes over from there.
