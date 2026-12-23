# Changelog

## 1.4.0 — 2026-12-23
- Blueprint UI: dark tactical Operations Center, functional Play/Operators/Loadout/Armory/Missions/Profile/Settings sections, prominent Deploy.
- Lobby squad slots with server-synced Ready/Not Ready status.
- Mobile: button size/opacity, left-handed layout, gyroscope aiming, capped ADS aim assist.
- Graphics Ultra preset; instanced road reflectors/rubble; environmental birds/distant combat/indoor audio state.
- Server per-message-type rate limits in addition to global limit and authoritative validation.
- Blueprint regression test added to npm test.
## 1.3.0 — 2026-12-23
- Audit roadmap pass: exact mode capacities/team sizes, full-room rejection, two-client WebSocket + reconnect regression tests.
- Training Range: solo firing range, 12 respawning targets, unlimited reserve ammo, attachment test loadouts.
- Weapons: burst rifle, suppressed SMG, DMR and auto shotgun added (10 total); five attachment slots with slot replacement and server/client stat effects; visible attachment hardware; long-range bullet drop in hit testing.
- Weather: auto/clear/rain/fog/dust with pooled particles and fog; armored convoy dynamic event.
- UX: real boot progress, reconnect attempt counter, ADS sensitivity, pause-vulnerable warning, two-step leave confirmation, overlay input blocking, career/local leaderboard + weapon mastery, killcam weapon/headshot/distance.
## 1.2.0 — 2026-12-23
- PvP feel overhaul: stronger colour grade (contrast/saturation/split-tone), contrast lighting, head bob, landing dip, slide/vault camera tilt, FOV kick + shake on fire.
- Gunplay: learnable recoil pattern with burst climb, first-shot accuracy, brighter tracers, bigger impact dust, own-gun crack/action audio layers.
- HUD: hitmarker pop, bigger damage numbers, kill banner pop, styled killfeed/prompt; menu depth/glow polish.
- Street dressing: lamp posts at buildings, sandbag lines at buy stations (instanced).
## 1.1.1 — 2026-12-23
- Fixed giant black spheres/capsules and purple monolith over the city: operator hair was authored in metres on a 100x armature bone and rendered ~63x too big; counter-scaled.
- Window traversal: F prompt to break glass / vault through broken windows (Space also vaults), enter and exit both ways; bots smash and vault when stuck at a window.
- Scale sanity test for decor props.
## 1.1.0 — 2026-12-23
- Night Ops visibility: brighter moon/ambient, weapon light (L), camera fill, operator rim emissive, softer damage vignette, clearer markers.
- UI responsiveness: instant pointerdown selection (inner-text clicks fixed), deferred heavy work, gentler idle map preload, debounced settings save, deploy connecting/waking states, /health endpoint.
- Onboarding card, brightness + mute settings, offline message, focus/reduced-motion accessibility, privacy/credits footer.
## 1.0.0
- 100-operator browser BR, 4 maps, Arena/TDM/Fast/Night, bots, bag, NPCs, daily mutators.
