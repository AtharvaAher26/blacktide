# BLACKTIDE — Game Design & Balance Bible

Original browser battle royale. This document is the design source of truth;
numbers live in `shared/config.js`, systems in `shared/design.js`, and the
tools below prove the document and the code still agree. No external AI
design service is required to run or tune the game.

## Pillars

1. **100 operators, 10–15 minutes.** BR/Night fill to 100 with bots. Zone
   phases, bot aggression ramps and gulag/buyback pacing protect the length;
   Fast/TDM/Arena are deliberately shorter side modes.
2. **Loot → fight → spend → rotate.** Every minute should offer a choice:
   keep looting, take a contract, spend at a Buy Station, or rotate early.
3. **Comeback is a system, not luck.** Gulag, buyback, redeploy token, NPC
   intel and squad radio all exist so one lost fight is not the whole match.
4. **Readable power.** Rarity, perks, streaks and mutators must be explainable
   in one HUD line. If a player cannot say why they died or got rich, retune.
5. **Own names, own art.** Genre conventions are fair game; copied maps,
   assets, names and trade dress are not.

## Core loop

Drop → loot buildings/crates → first fight → contract or Buy Station →
mid-game spike (loadout/UAV/streak/satchel) → zone rotations with red zone
and supply drops → late safety spend (self-revive/redeploy/token) → final
circle. Bag tiers and attachments reward exploration without replacing guns.

## Economy (Machinations-style, local simulation)

Cash is pacing, not score. Sources: floor cash, crates, contracts, death-loot
recycling. Sinks: plates/ammo/equipment early; UAV/streaks/sensor/satchel
mid; loadout/self-revive/redeploy/token late.

Targets (`shared/design.js: ECONOMY.targets`):

| Checkpoint | Median cash target | Why |
|---|---:|---|
| Minute 3 | $1,200–$3,200 | First buy should already be possible |
| Minute 7 | $3,500–$8,000 | One real choice: force or safety |
| Minute 12 | $6,000–$14,000 | Late spend without buying everything |
| Loadout by minute 8 | 15–55% of players | A spike, not win-more only |

Run before changing prices, loot or contract rewards:

```bash
node tools/sim-economy.mjs --runs 20000
node tools/sim-economy.mjs --json
```

Dec 23, 2026 tuning from the first sim run: plates $1,500→$1,000, ammo
$1,000→$750, equipment $1,500→$1,000, UAV $4,000→$3,500, sensor
$3,000→$2,500, self-revive $4,500→$4,000, token $5,000→$4,500 and loadout
$8,000→$6,500. Before: first-buy median minute 7 and loadout affordable by
minute 8 for only ~7–10% in neutral mutators. After: first-buy median
minute 3 and loadout ~25–29% in neutral mutators.

## Daily event / mutator (rapid-prototype rotation)

One deterministic mutator per UTC day, shown in menu/lobby and announced at
match start. Same date = same event on menu, lobby and server; no database.

| Mutator | Effect | Design intent |
|---|---|---|
| Golden Tide | Cash + contracts +50% | Contract hunting, rich mid-game |
| Black Market | Buy prices −25% | Early UAVs and loud redeploys |
| Crate Fever | Crates roll an extra reward, rarity +0.05 | Hot drops and crate routes |
| Bounty Season | Contracts +75% | Paid aggression |
| Arsenal Day | Weapon rarity boost +0.10 | Gold-gun chase |

New prototype ideas enter as a mutator first. Promote to permanent only if
players understand it from the menu line and the economy sim stays in band.

## NPCs, personalities and radio (Convai-style, local dialogue)

Bots get a personality — Veteran, Scout, Joker, Medic or Hunter — with radio
lines for drop, contact, kill, down, zone, loot and contract triggers. Radio
is squad-only, throttled, and never reveals hidden enemy positions beyond
what the bot already legitimately knows.

Talkable NPCs stand at Buy Stations and the Abandoned Camp. Press **Y**
near one (or tap TALK on mobile) for dialogue choices:

- **Buy intel ($250):** mark nearest unopened supply crate.
- **Buy field supplies ($750):** 2 plates + medkit into the bag.
- **Ask for a rumour (free):** mutator/zone/endgame tip in character.
- **Leave.**

NPCs are brokers/keepers, not quest dispensers: small cash sink, small
information reward, no external API, no free power.

## Progression

Browser-local XP: `kills×100 + damage/10 + contracts×75 + win 500 / play 100`.
Level = `1 + floor(sqrt(xp/500))`. Participation always pays; wins accelerate
but do not gate. No server accounts/global leaderboard on free hosting.

## Conflict checker

Run before shipping balance, UI copy or key-binding changes:

```bash
node tools/check-design.mjs
```

It checks shop/economy bands, weapon TTK sanity, rarity/bag monotonicity,
100-operator and match-length pillars, mutator/NPC/personality completeness,
and cross-file contradictions (for example Pulse Sensor copy saying **B**
when B opens the bag and **N** is the sensor).

## Engine systems (browser-native equivalents)

BLACKTIDE stays Three.js + Node. Concepts from Terrain3D, Jolt, Ozz, Recast
and Meshoptimizer are implemented in the existing stack; Unity/Unreal/Godot
MCP/editor tools are skipped because there is no such project to automate and
migrating would lose instant browser play. Full mapping and agent workflow:
`AGENT_SKILLS.md`.

- **Navigation:** clearance field + costed A* + funnel smoothing (`server/nav.js`).
- **Physics:** bounded dt, 120 Hz max substep, swept AABB/heightfield collision,
  contact reporting and small-overlap depenetration (`shared/physics.js`).
- **Animation:** normalized idle/walk/run blending, phase locking and
  frame-rate-independent damping (`public/js/anim.js`, `public/js/models.js`).
- **Terrain:** baked height/slope/shore/ridge splat detail and 4×4
  frustum-culled terrain chunks with seamless normals (`public/js/scene.js`).
- **Assets:** Meshopt/quantized GLBs, merged geometry, instancing, far soldier
  LOD, Brotli/gzip + ETag static serving, and `tools/audit-assets.mjs`.

## Change protocol

1. State the player-facing problem in one line.
2. Change the smallest number/system that addresses it.
3. Run `tools/sim-economy.mjs`, `tools/check-design.mjs`,
   `tools/audit-assets.mjs`, design/engine/combat/bag/maps tests and one
   full bot match.
4. Update this bible in the same commit when a target or rule changes.
5. Ship, then judge from real playtests — headless sims cannot feel gunplay.
