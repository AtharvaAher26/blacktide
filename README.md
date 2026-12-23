# BLACKTIDE

A first-person multiplayer battle royale that runs in the browser. 100 operators drop onto Kestrel Island; empty slots are filled by bots. Original game, not affiliated with Activision or Call of Duty.

## Run it

Needs Node.js 20 or newer.

```bash
npm install
npm start          # http://localhost:3000   (set PORT to change it)
```

Players who open the same server with the same **room code** land in the same match. Use **Copy invite link** in the lobby. To play over the internet, host the server somewhere your friends can reach.

For full mouse control, open the game in its own browser tab. Embedded preview frames can block mouse lock; the game then falls back to mouse movement and arrow keys.

## What's in the match

- Modes: solo, duos, quads. Bot difficulty: recruit, regular, veteran.
- Drop from the transport plane, freefall, parachute.
- Ten weapon types (AR/burst/SMG/suppressed SMG/LMG/shotgun/auto-shotgun/DMR/sniper/pistol) with rarities and five attachment slots (optic/muzzle/barrel/underbarrel/magazine) that change real stats, armor plates/satchel, frag/stun/smoke, throwing knives, melee, finisher, weapon inspect.
- Combat movement: tactical sprint, slide-cancel, drop-shot accuracy, Q/E lean peek.
- Loadout perks (Shadowstep, Quick Hands, Long Stride, Field Medic), pulse sensor, redeploy token, killstreak wheel (hold 3, Shift+3 cycle).
- Contracts: recon, scavenger, bounty.
- Buy stations: plates, ammo, UAV, airstrike, cluster strike, self-revive, gas mask, loadout drop, squad redeploy, satchel, sensor, token, equipment pack.
- Downed and revive, Gulag 1v1, closing gas, squad list (health/armor/cash/kills/distance/leader), leader orders (U), squad quick chat (5-0), squad-wipe banner, spectate member cycle ([ ]), end-of-match stats.
- 9 named districts on one island; roads route around buildings, and bots loot/clear buildings including upper floors via stairs.
- Training Range (12 respawning targets, unlimited ammo), weather (auto/clear/rain/fog/dust), armored convoy event, killcam details, local career/weapon-mastery leaderboard.
- Daily mutator event, bot personality radio chatter, and talkable NPC brokers at Buy Stations / Abandoned Camp (Y). Design/balance bible: `DESIGN.md`; economy sim: `node tools/sim-economy.mjs`; conflict checker: `node tools/check-design.mjs`.
- Browser-native engine systems: clearance-aware bot navigation with path smoothing, fixed-substep collision, blended soldier animation, chunked/splat-detailed terrain, Meshopt GLBs with LOD/instancing. Agent workflow + skipped Unity/Unreal/Godot MCP rationale: `AGENT_SKILLS.md`; asset audit: `node tools/audit-assets.mjs`.

## Controls

| Key | Action | Key | Action |
|---|---|---|---|
| W A S D | Move | Mouse | Aim / fire / aim down sights |
| Shift | Sprint, tap again tactical | C | Crouch / slide / slide-cancel |
| Space | Jump / mantle / chute | R | Reload |
| F | Loot / use / hold to revive | 1, 2 | Swap weapon |
| 3 | Killstreak, Shift+3 cycle | 4 | Armor plate |
| Q / E | Lean peek | H / J / T | Stun / smoke / throwing knife |
| N | Pulse sensor | I | Inspect weapon |
| U | Squad leader order | 5-0 | Squad quick chat |
| G | Frag grenade | V | Melee |
| Z or middle mouse | Ping | M | Tactical map |
| Tab / B | Bag inventory | Y | Talk to NPC | L | Weapon light (Night Ops) |
| Enter | Chat | Esc | Pause |

## Layout

| Path | Contents |
|---|---|
| `server/` | Authoritative game simulation, bot AI, pathfinding, HTTP + WebSocket server |
| `shared/` | Map generation, physics and balance numbers used by both sides |
| `public/` | Three.js renderer, HUD, input, audio |

Models and sounds are CC0 assets in `public/assets/` (see `public/assets/CREDITS.md`); textures are generated in code. Weapon, pacing and zone numbers are in `shared/config.js`.

## Privacy, credits, QA
No accounts, analytics or ads; settings/progression stay in your browser (`PRIVACY.md`). Assets are CC0 (`public/assets/CREDITS.md`). Version history: `CHANGELOG.md`. Audit roadmap status: `ROADMAP.md`. Pre-deploy checks: `QA_CHECKLIST.md`. Health check: `GET /health`.

## Limits

- Mobile touch controls included; desktop keyboard/mouse is best. No gamepad support.
- Visuals are stylised low-poly, not photorealistic.
- One server process, no accounts/global leaderboard; progression is browser-local. Basic server anti-cheat checks included.
