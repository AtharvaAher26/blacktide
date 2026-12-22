# BLACKTIDE — Game-Dev Agent Skills

Reusable workflow for any coding agent working on BLACKTIDE. The game is a
browser Three.js + Node/WebSocket battle royale. Borrow concepts from other
engines/tools; do not migrate engines or add heavy dependencies without a
measured problem, a licence check and a rollback plan.

## Repo/tool concept map

| Source concept | BLACKTIDE application | Status |
|---|---|---|
| GameFactory-3A | Rapid prototype loop: idea → daily mutator → sim/test → promote only if readable | Applied via mutators in `shared/design.js` |
| Unity-MCP | Editor automation for Unity scenes/assets | **Skipped:** no Unity project; browser/Three.js scene is code-generated |
| Scenario Agent Skills | Small reusable skill cards/checklists for repeatable game-dev work | Applied as this document |
| Godot AI | AI assistance inside Godot editor | **Skipped:** no Godot project; equivalent is repo tools + tests |
| Unreal MCP | Editor automation for Unreal levels/assets | **Skipped:** no Unreal project; migrating would lose browser reach |
| Terrain3D | Heightfield splat detail, slope/shore/ridge blending, chunked terrain | Applied in `public/js/scene.js` |
| Jolt Physics | Fixed substeps, swept collision, contact reporting, depenetration | Applied in `shared/physics.js` for AABB/heightfield world |
| Ozz Animation | Normalized clip blending, phase locking, frame-rate-independent damping | Applied in `public/js/anim.js` + `public/js/models.js` |
| Recast Navigation | Clearance field, costed A*, funnel/string-pull path smoothing | Applied in `server/nav.js` |
| Meshoptimizer | Meshopt/quantized GLBs, LOD/instancing audit, transfer-size budget | Applied via GLB decoder, far LOD, instancing, `tools/audit-assets.mjs` |

Design-tool concepts from the earlier pass live in `DESIGN.md`: design bible,
economy simulation, local NPC/radio dialogue, daily mutators and a design
conflict checker. No external AI service is required at runtime.

## Skill card: balance/economy change

1. State the player-facing problem in one line.
2. Change the smallest number in `shared/config.js` or `shared/design.js`.
3. Run:
   ```bash
   node tools/sim-economy.mjs --runs 20000
   node tools/check-design.mjs
   node tools/test-design.mjs
   ```
4. Update `DESIGN.md` if a target/rule changed.
5. Playtest before calling gunfeel/economy “good”; sims only prove pacing bands.

## Skill card: bot navigation

- Nav is a 1 m grid over heightfield + AABB colliders, not a triangle navmesh.
- Keep the clearance cost: bots should prefer corridor centres but still use
  1 m doors. Never make clearance a hard block.
- Path smoothing must use the swept-disc `lineFree(..., radius)` check so
  funnel shortcuts do not clip corners.
- After map/nav changes run `node tools/test-engine.mjs`,
  `node tools/test-maps.mjs` and one full bot match (`tools/test-all.mjs`).
- Watch for: bots stuck on stairs/doors, paths through water, squad members
  taking identical wall-hugging routes.

## Skill card: physics/collision

- World model is AABBs + heightfield. Do not add a rigid-body engine for
  character movement unless vehicles/props become dynamic rigid bodies.
- Preserve invariants: swept floor/ceiling, no snap-up through slabs, mantle
  column-clear check, capped rise velocity, bounded dt/substeps.
- New collision code needs a regression in `tools/test-physics.mjs` or
  `tools/test-engine.mjs` before it ships.
- Contact info (`body.contact`) is for feedback/debug; gameplay authority
  stays server-side.

## Skill card: animation

- Clips are sampled from the soldier GLB; procedural legs and gun IK own final
  foot/hand placement.
- Blend weights must normalize and phase-lock by cycle fraction.
- Use `damp()` from `public/js/anim.js`, not `alpha = rate * dt`, so 30 Hz,
  60 Hz and 144 Hz feel the same.
- Far soldiers use the baked static LOD; do not pose full skeletons at range.
- Check idle→walk→sprint, crouch/slide, ADS/reload, death and parachute after
  rig changes. Headless tests cannot judge pop/skating; screenshot/playtest.

## Skill card: terrain/world detail

- Terrain height, physics and nav read the same generated map. Visual detail
  must not invent walkable-looking ground where collision/nav disagree.
- Prefer baked splat detail + instanced vegetation/grass over new textures.
- Terrain chunks share one material/texture; normals are computed globally
  before chunking to avoid seams.
- Structures/vegetation are chunked/instanced for frustum culling. New props
  should join an existing batch/instanced set, not become one mesh each.

## Skill card: assets/performance

Run before adding models, audio or vendor code:

```bash
node tools/audit-assets.mjs
```

Rules:

- GLBs should carry `EXT_meshopt_compression` + quantization; the client
  already registers `MeshoptDecoder`.
- Keep one skinned mesh per soldier, merged guns/props, instanced vegetation,
  windows, grass and birds.
- Static server uses Brotli/gzip + ETag revalidation; do not add a CDN/build
  step just for compression.
- Any new dependency needs: licence, size, maintenance, browser support,
  removal path, and a before/after audit number.

## Skill card: prototype/event

1. Prototype as a daily mutator or mode flag first.
2. One HUD line must explain it.
3. Economy sim + design checker + targeted test must pass.
4. Promote to permanent only after a real playtest; otherwise rotate it out.

## Ship gate

```bash
for f in server/*.js shared/*.js public/js/*.js tools/*.mjs; do node --check "$f" || exit 1; done
node tools/check-design.mjs
node tools/sim-economy.mjs --runs 20000
node tools/audit-assets.mjs
node tools/test-design.mjs
node tools/test-engine.mjs
node tools/test-physics.mjs
node tools/test-combat.mjs
node tools/test-bag.mjs
node tools/test-maps.mjs
node tools/test-windows.mjs
node tools/test-all.mjs
```

Then commit/push, verify the live Render URL returns HTTP 200 and contains
the new build markers, refresh the Docker-ready zip, and report honest limits
(headless tests do not prove real-GPU/phone feel).
