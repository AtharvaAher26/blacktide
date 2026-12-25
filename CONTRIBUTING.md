# Contributing to BLACKTIDE

BLACKTIDE is an original browser multiplayer battle royale. It is not affiliated
with Activision or Call of Duty — please keep names, art and assets original or
CC0 (see `public/assets/CREDITS.md`), never copied from another game.

## Run it

Needs Node.js 20 or newer.

```bash
npm install
npm start          # http://localhost:3000   (set PORT to change it)
```

Open the game in its own browser tab for full mouse control; embedded preview
frames can block mouse lock.

## Before you commit

```bash
npm test
```

The suite covers design, engine, physics, combat, bag, maps, windows, scale,
audit, network, blueprint and graphics checks. It can take several minutes —
the full-100-operator match check is the slow part. For a quicker loop while
iterating, run the single check that matches your change, e.g.
`npm run test:design` or `npm run test:network`, then run `npm test` before
opening a pull request.

Balance and design changes should also pass `npm run check:design`; the design
and balance numbers live in `shared/config.js` and `DESIGN.md`.

## Layout

- `server/` — authoritative game simulation, bot AI, pathfinding, HTTP + WebSocket server
- `shared/` — map generation, physics and balance numbers used by both sides
- `public/` — Three.js renderer, HUD, input, audio

## Ground rules

- The server is authoritative: gameplay decisions belong in `server/`/`shared/`,
  not trusted from the client.
- No accounts, analytics or ads; settings and progression stay in the browser
  (`PRIVACY.md`).
- Keep heavy graphics work behind the existing quality settings so lower-end
  and mobile devices still run the game.
- One change per pull request, with a clear description of what you tested
  (mode, map, player/bot count, desktop or mobile).
