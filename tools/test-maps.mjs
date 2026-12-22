// Map variants: generation, nav entry, roster, short bot sim per map.
import { Match, getMap } from '../server/match.js';
import { MAP_IDS } from '../shared/map.js';
import { ST } from '../shared/config.js';
const fakeHub = { matches: new Set(), join() {} };
const fakeClient = (name) => ({ name, ws: { readyState: 1, send() {} }, out: [], actor: null, match: null });
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };
for (const mapId of MAP_IDS) {
  const { map, nav } = getMap(mapId);
  check(`${mapId} pois named`, map.pois.length === 9 && map.pois.every((p) => p.name.length > 2), map.pois[1].name);
  check(`${mapId} loot/cars/interiors`, map.lootSpots.length > 300 && map.vehicles.length >= 15 && map.interiors.length >= 50,
    `loot=${map.lootSpots.length} cars=${map.vehicles.length} interiors=${map.interiors.length} boxes=${map.boxes.length} decor=${map.decor.length} trees=${map.trees.length}`);
  // nav entry: path from outside each of 12 sampled interiors to centre
  let entered = 0, sampled = 0;
  for (const b of map.interiors.filter((x) => x.stairs?.length).slice(0, 12)) {
    sampled++;
    const path = nav.path(b.x, b.z - (b.z1 - b.z0) / 2 - 6, b.x, b.z);
    if (path?.length) entered++;
  }
  check(`${mapId} nav building entry`, entered >= sampled - 1, `${entered}/${sampled}`);
  check(`${mapId} adventure POIs`, map.adventure?.length === 6 && map.ziplines?.length >= 5 && map.trees.length >= 200,
    `adv=${map.adventure?.map((a) => a.id).join(',')} trees=${map.trees.length} bushes=${map.bushes.length}`);
  const m = new Match(fakeHub, 'test', 'quads', 'regular', 'br', mapId);
  const c = fakeClient('Tester'); m.addClient(c); m.start();
  check(`${mapId} roster 100`, m.actors.length === 100 && m.mapId === mapId);
  for (let t = 0; t < 45 * 30; t++) m.tick(1 / 30);
  const nan = m.actors.some((a) => ![a.x, a.y, a.z].every(Number.isFinite));
  const enteredBots = m.actors.filter((a) => a.bot && map.interiors.some((b) => a.x > b.x0 && a.x < b.x1 && a.z > b.z0 && a.z < b.z1)).length;
  check(`${mapId} 45s bot sim`, !nan, `kills=${m.actors.reduce((s, a) => s + a.kills, 0)} botsInBuildingsNow=${enteredBots}`);
}
console.log(fails ? `${fails} FAILURES` : 'ALL PASS');
process.exit(fails ? 1 : 0);
