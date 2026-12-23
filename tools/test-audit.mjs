// Audit roadmap regression tests: capacities, attachments, combat actions,
// training range, bullet drop and reconnect identity.
import { Hub, Match, MAP } from '../server/match.js';
import { ST, VARIANTS, weaponStats, attachToWeapon } from '../shared/config.js';

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };
const fakeHub = () => ({ matches: new Set(), join() {} });
const client = (name) => ({ name, ws: { readyState: 1, send() {}, close() {} }, out: [], actor: null, match: null });

// exact variant capacities + team sizes
for (const [variant, def] of Object.entries(VARIANTS)) {
  const m = new Match(fakeHub(), 'audit', variant === 'training' ? 'quads' : 'solo', 'regular', variant);
  const c = client('Tester'); m.addClient(c); m.start();
  check(`${variant} exact capacity`, m.actors.length === def.size, `=${m.actors.length}/${def.size}`);
  if (variant === 'tdm') check('tdm teams 16v16', m.actors.filter((a) => a.team === 0).length === 16 && m.actors.filter((a) => a.team === 1).length === 16);
  if (variant === 'arena') check('arena teams 4v4', m.actors.filter((a) => a.team === 0).length === 4 && m.actors.filter((a) => a.team === 1).length === 4);
  if (variant === 'training') check('training targets + unlimited setup', m.actors.filter((a) => a.bot && a.ai.training).length === 12 && c.actor.state === ST.GROUND && c.actor.weapons[0].ammo === 45);
}
for (const [mode, size] of [['solo', 1], ['duos', 2], ['quads', 4]]) {
  const m = new Match(fakeHub(), 'audit', mode, 'regular', 'fast');
  const c = client('Tester'); m.addClient(c); m.start();
  check(`fast ${mode} squad size`, m.squads.every((s) => s.members.length <= size) && m.actors.length === 24);
}

// five-slot attachments: replacement + real stat changes
{
  const w = { id: 'ar', rarity: 0, ammo: 30, att: [] };
  attachToWeapon(w, 'reddot'); attachToWeapon(w, 'scope4');
  check('one optic per slot', w.att.length === 1 && w.att[0] === 'scope4');
  for (const id of ['compensator', 'barrelLong', 'foregrip', 'magExt']) attachToWeapon(w, id);
  const st = weaponStats(w.id, w.att);
  check('attachment stats apply', w.att.length === 5 && st.mag === 45 && st.zoom > 3.7 && st.recoil[0] < 0.35 && st.range[1] > 110, JSON.stringify({ mag: st.mag, zoom: st.zoom, recoil: st.recoil, range: st.range }));
}

// combat actions on a live match object
{
  const m = new Match(fakeHub(), 'audit', 'quads', 'regular', 'br');
  const c = client('Tester'); m.addClient(c); m.start();
  const a = c.actor;
  a.state = ST.GROUND; a.x = 0; a.z = 0; a.y = Math.max(0, MAP.height(0, 0)) + 0.1; a.yaw = 0;
  a.weapons = [{ id: 'ar', rarity: 0, ammo: 5, att: ['magExt'] }, { id: 'pistol', rarity: 0, ammo: 15 }];
  a.cur = 0; a.res.rifle = 100;
  m.startReload(a);
  check('extended mag reload starts', a.reloadT > 2);
  m.onMessage(c, { t: 'switch', slot: 1 });
  check('weapon switch cancels reload', a.cur === 1 && a.reloadT === 0);
  a.armor = 0; a.plates = 2; m.startPlate(a);
  check('plate action starts', a.plateT > 0);
  for (let i = 0; i < 50; i++) { m.time += 1 / 30; m.updateActor(a, 1 / 30); }
  check('plate consumed into armor', a.armor === 50 && a.plates === 1, `armor=${a.armor} plates=${a.plates}`);
  a.nades = 1; m.onNade(a, { d: [0, 0.25, -1] });
  check('grenade projectile + ammo sync', a.nades === 0 && m.projectiles.length > 0);
  const car = m.cars[0]; a.x = car.x; a.z = car.z; a.y = car.y;
  check('vehicle enter', m.enterCar(a, car) && a.car === car);
  m.leaveCar(a);
  check('vehicle exit', !a.car && car.seats.every((x) => x !== a));
}

// headshot vs body + long-range drop (aimed at head height from 180 m:
// drop should move impact down; compensating up should hit)
{
  const m = new Match(fakeHub(), 'audit', 'solo', 'regular', 'training');
  const c = client('Tester'); m.addClient(c); m.start();
  const a = c.actor;
  const foe = m.actors.find((x) => x.bot);
  a.x = 0; a.z = 0; a.y = 30; a.state = ST.GROUND;
  foe.x = 0; foe.z = -12; foe.y = 30; foe.state = ST.GROUND; foe.health = 150; foe.armor = 0;
  a.weapons = [{ id: 'ar', rarity: 0, ammo: 30, att: [] }, null]; a.cur = 0;
  m.fireWeapon(a, a.weapons[0], [0, 31.62, 0], [[0, 0, -1]], m.time);
  check('headshot damage', foe.health <= 105, `hp=${foe.health}`);
  foe.health = 150; foe.z = -300;
  a.weapons[0] = { id: 'sniper', rarity: 0, ammo: 5, att: [] };
  // Aim just over the head: flat trajectory drops into the body, while the
  // same aim with drop compensation passes over. Different outcomes prove
  // the arc is applied to hit testing, not only to the tracer.
  m.fireWeapon(a, a.weapons[0], [0, 32.15, 0], [[0, 0, -1]], m.time);
  const droppedHp = foe.health;
  foe.health = 150;
  m.fireWeapon(a, a.weapons[0], [0, 32.15, 0], [[0, 0.003, -1]], m.time);
  check('bullet drop affects hit testing', droppedHp < foe.health, `flat=${droppedHp} compensated=${foe.health}`);
}

// reconnect keeps same actor, no duplicate; private full room rejected
{
  const hub = new Hub();
  const mk = (name) => {
    const sent = [];
    const c = { name, ws: { readyState: 1, send: (x) => sent.push(JSON.parse(x)), close() {} }, out: [], actor: null, match: null, sent };
    return c;
  };
  const a = mk('A'), b = mk('B');
  hub.join(a, { name: 'A', room: 'auditroom', mode: 'solo', diff: 'regular', variant: 'arena', mapId: 'kestrel' });
  hub.join(b, { name: 'B', room: 'auditroom', mode: 'solo', diff: 'regular', variant: 'arena', mapId: 'kestrel' });
  const match = a.match;
  check('room code same lobby', match && b.match === match && match.clients.size === 2);
  match.start();
  const actorId = a.actor.id;
  const token = a.actor.resume ??= 'audit-token';
  hub.leave(a, true);
  const a2 = mk('A');
  hub.resume(a2, { token });
  check('reconnect same actor no duplicate', a2.actor?.id === actorId && match.actors.length === 8 && match.clients.size === 2);
  const full = new Match(fakeHub(), 'full', 'solo', 'regular', 'arena');
  for (let i = 0; i < 8; i++) full.addClient(client('P' + i));
  const ninth = client('P9'); let msg = ''; ninth.ws.send = (x) => { msg = x; };
  full.addClient(ninth);
  check('full lobby rejected', full.clients.size === 8 && msg.includes('full'));
}

console.log(fails ? `${fails} FAILURES` : 'ALL PASS');
process.exit(fails ? 1 : 0);
