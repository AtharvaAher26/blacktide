# BLACKTIDE

A first-person multiplayer battle royale that runs in the browser. 64 operators drop onto Kestrel Island; empty slots are filled by bots. Original game, not affiliated with Activision or Call of Duty.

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
- Six weapon types with rarities, armor plates, frag grenades, melee.
- Contracts: recon, scavenger, bounty.
- Buy stations: plates, ammo, UAV, airstrike, cluster strike, self-revive, gas mask, loadout drop, squad redeploy.
- Downed and revive, Gulag 1v1, closing gas, spectating, end-of-match stats.
- 9 named districts on one island; roads route around buildings, and bots loot/clear buildings including upper floors via stairs.

## Controls

| Key | Action | Key | Action |
|---|---|---|---|
| W A S D | Move | Mouse | Aim / fire / aim down sights |
| Shift | Sprint | C | Crouch / slide |
| Space | Jump / mantle / chute | R | Reload |
| F | Loot / use / hold to revive | 1, 2 | Swap weapon |
| 3 | Killstreak | 4 or Q | Armor plate |
| G | Frag grenade | V | Melee |
| Z or middle mouse | Ping | M or Tab | Tactical map |
| Enter | Chat | Esc | Pause |

## Layout

| Path | Contents |
|---|---|
| `server/` | Authoritative game simulation, bot AI, pathfinding, HTTP + WebSocket server |
| `shared/` | Map generation, physics and balance numbers used by both sides |
| `public/` | Three.js renderer, HUD, input, audio |

Models and sounds are CC0 assets in `public/assets/` (see `public/assets/CREDITS.md`); textures are generated in code. Weapon, pacing and zone numbers are in `shared/config.js`.

## Limits

- Desktop with keyboard and mouse only. No touch or gamepad support.
- Visuals are stylised low-poly, not photorealistic.
- One server process, no accounts, matchmaking, progression or anti-cheat.
