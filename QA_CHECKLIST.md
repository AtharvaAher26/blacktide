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
