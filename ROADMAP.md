# BLACKTIDE audit roadmap status (v1.4.0)

Direction: realistic military, PC + mobile, stability + visuals together.
Engine stays Three.js/WebGL; no paid assets/services, no copied brands.

## Done in v1.3.0
- Exact capacities (BR/Night 100, Fast 24, TDM 32, Arena 8, Training 13 incl. targets), squad/team sizes, full private-room rejection.
- Real two-client WebSocket test: same room, start, snapshot sync, disconnect/resume same actor.
- Training Range with respawning targets and unlimited reserve ammo.
- 10 weapons; five attachment slots with replacement and real stat effects on client + server; visible attachment hardware.
- Long-range bullet drop applied to server hit testing; burst-fire handling.
- Weather auto/clear/rain/fog/dust; armored convoy event.
- Boot progress, reconnect attempts, ADS sensitivity, pause-vulnerable warning, leave confirmation, overlay input blocking.
- Killcam weapon/headshot/distance; local career + weapon mastery; end board already server-ranked.

## Already present before this pass
- Authoritative server damage/ammo/inventory, movement budget anti-cheat, lag-compensated hits.
- Instancing, terrain chunks/LOD, pooled effects/shells/markers, positional audio with indoor echo.
- Operator/weapon/environment detail layers, PBR-ish materials, soft shadows, water, sky/clouds, grass wind.
- Cars/boats, contracts, buy stations, Gulag, spectate/free-cam, daily mutators, NPCs, progression XP.

## Remaining / not honestly claimable yet
- Photoreal AAA assets: current models are stylised low-poly/procedural + CC0; replacing with licensed high-poly GLBs needs asset sourcing and licence checks per model.
- Helicopter/motorcycle vehicles, ranked matchmaking, friends/party system, global leaderboard/accounts: need persistent backend + moderation/anti-cheat beyond one free Render process.
- True recorded killcam replay (current killcam spectates killer with weapon/distance details).
- Real-device mobile FPS and two-human internet playtest still need Atharva/friends on real hardware; headless tests cannot prove feel.
- Render Free sleep/cold start remains a hosting limit; client shows waking/reconnect states.

## Done in v1.4.0
- Operations Center sections, squad ready lobby, mobile HUD customization/gyro/aim assist, Ultra preset, ambience, per-type rate limits.
