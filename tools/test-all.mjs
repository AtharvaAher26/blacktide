// Integration tests: variants, attachments, boats, bot sim, anti-cheat climb.
import { Match, MAP } from '../server/match.js';
import { ST } from '../shared/config.js';

const fakeHub = { matches: new Set(), join() {} };
const fakeClient = (name) => ({ name, ws: { readyState: 1, send() {} }, out: [], actor: null, match: null });
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };

for (const [variant, size] of [['br', 100], ['night', 100], ['fast', 24], ['tdm', 32], ['arena', 8]]) {
  const m = new Match(fakeHub, 'test', 'solo', 'regular', variant);
  const c = fakeClient('Tester'); m.addClient(c); m.start();
  check(`${variant} roster`, m.actors.length === size, `=${m.actors.length}`);
  check(`${variant} boats`, m.cars.some((x) => x.type === 'boat' && x.fuel === 100));
  check(`${variant} attachment loot`, [...m.loot.values()].some((l) => l.type === 'att'));
  if (variant === 'tdm' || variant === 'arena') check(`${variant} ground spawn + teams`, m.actors.every((a) => a.state === ST.GROUND && (a.team === 0 || a.team === 1)));
  // bot sim 20 game-seconds (tdm/fast) — full match for br below
  const secs = variant === 'br' ? 0 : 20;
  for (let t = 0; t < secs * 30; t++) m.tick(1 / 30);
  const nan = m.actors.some((a) => ![a.x, a.y, a.z].every(Number.isFinite));
  check(`${variant} sim no NaN`, !nan, `time=${m.time.toFixed(0)} kills=${m.actors.reduce((s, a) => s + a.kills, 0)}`);
}

for (const [mode, squads] of [['solo', 100], ['duos', 50], ['quads', 25]]) {
  const m = new Match(fakeHub, 'test', mode, 'regular', 'br');
  const c = fakeClient('Tester'); m.addClient(c); m.start();
  check(`100 ${mode} squads`, m.actors.length === 100 && m.squads.length === squads, `squads=${m.squads.length}`);
}

// full 100 bot match (quads = 25 squads)
{
  const m = new Match(fakeHub, 'test', 'quads', 'regular', 'br');
  const c = fakeClient('Tester'); m.addClient(c); m.start();
  let ticks = 0; const t0 = Date.now();
  while (m.state === 'playing' && ticks < 30 * 900) { m.tick(1 / 30); ticks++; }
  const nan = m.actors.some((a) => ![a.x, a.y, a.z].every(Number.isFinite));
  check('full 100 match 10-15min', m.state === 'ended' && m.time >= 600 && m.time <= 900, `time=${m.time.toFixed(0)}s wall=${((Date.now()-t0)/1000).toFixed(1)}s ticks=${ticks}`);
  check('full 100 no NaN', !nan);
  check('100 unique bot names', new Set(m.actors.map((a) => a.name)).size === 100);
  check('100 loot scaled', m.loot.size > 350, `loot=${m.loot.size}`);
  check('100 vehicles scaled', m.cars.length >= 25, `cars=${m.cars.length}`);
  check('leaderboard data', m.actors.some((a) => a.kills > 0));
}

// anti-cheat: teleport-climb rejected
{
  const m = new Match(fakeHub, 'test', 'solo', 'regular', 'br');
  const c = fakeClient('Cheat'); m.addClient(c); m.start();
  const a = c.actor; a.state = ST.GROUND; a.x = 0; a.z = 0; a.y = Math.max(0, MAP.height(0, 0));
  m.time = 10; a.lastMoveT = 9.95;
  m.onMove(a, { seq: a.tpSeq, p: [0, a.y + 5, 0], yaw: 0, pitch: 0, fl: 0 });
  check('anti-cheat climb blocked', a.y < MAP.height(0, 0) + 1, `y=${a.y.toFixed(2)}`);
}
console.log(fails ? `${fails} FAILURES` : 'ALL PASS');
process.exit(fails ? 1 : 0);
