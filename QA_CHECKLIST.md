# QA checklist (run before every deploy)
- [ ] npm test (note full-match duration is stochastic near 600s boundary)
- [ ] Menu: every mode/map button incl. clicking inner text; selection paints instantly
- [ ] Night Ops preview brightens; L toggles weapon light in match; interiors readable at low HP
- [ ] Deploy: CONNECTING/WAKING states; offline message; rejoin after refresh
- [ ] Desktop: pointer lock, WASD/mouse, ADS, reload, plate, bag, map, buy, NPC (Y)
- [ ] Mobile: touch stick/aim/fire/ADS/jump/bag/talk; quality auto drops if slow
- [ ] Settings persist: sensitivity, volume/mute, FOV, brightness, colorblind
- [ ] Friends join same room code; invite link opens same mode/map
- [ ] Render live HTTP 200 + /health ok; zip rebuilt from committed tree
- [ ] Training Range: targets respawn, unlimited reload, burst/DMR/attachments feel right
- [ ] Weather auto/rain/fog/dust; overlay open cannot fire/move underneath (touch too)
- [ ] Leave match needs second confirm; pause says still vulnerable
- [ ] Two browsers same room; disconnect/reconnect keeps same soldier

## Blueprint v1.4 checks
- [ ] Main nav sections render real data; Deploy remains prominent
- [ ] Lobby squad slots and Ready state sync between two browsers
- [ ] Mobile button size/opacity, left-handed layout, gyro permission, aim assist slider
- [ ] Ultra preset on desktop; Low remains playable on weak phone
- [ ] Chat/ping/fire spam is rate-limited without breaking normal play
