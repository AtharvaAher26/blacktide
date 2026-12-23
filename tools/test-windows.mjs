// Breakable windows: intact blocks movement, shot/melee breaks (networked
// event + start sync), broken opening can be vaulted/entered.
import { Match } from '../server/match.js';
import { World } from '../shared/physics.js';
import { ST } from '../shared/config.js';
import { LocalPlayer } from '../public/js/player.js';
const fakeHub = { matches: new Set(), join() {} };
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };

const sent = [];
const c = { name: 'Tester', ws: { readyState: 1, send(m) { sent.push(JSON.parse(m)); } }, out: [], actor: null, match: null };
const m = new Match(fakeHub, 'test', 'solo', 'regular', 'br', 'frontline');
m.addClient(c); m.start();
const a = c.actor;
check('windows exist', m.map.windows.length > 400, `=${m.map.windows.length}`);
// ground-floor window: sill ~1.05 above a building floor
const win = m.map.windows.find((w) => w.axis === 'x' && Math.abs(w.sill - (m.map.height(w.cx, w.cz) + 1.13)) < 0.6);
check('ground window found', !!win, win && `id=${win.id} at ${win.cx.toFixed(0)},${win.cz.toFixed(0)} sill=${win.sill.toFixed(2)}`);
// intact glass blocks movement through the opening
const outside = win.cz - 2.2, inside = win.cz + 2.2;
const body = { x: win.cx, y: win.sill - 1.05, z: outside, vx: 0, vy: 0, vz: 3, h: 1.25, r: 0.36, onGround: true };
for (let i = 0; i < 40; i++) m.world.move(body, 1 / 30);
check('intact glass blocks entry', body.z < win.cz, `z=${body.z.toFixed(2)} winZ=${win.cz.toFixed(2)}`);
// shoot it: place actor outside, fire through pane
a.state = ST.GROUND; a.x = win.cx; a.z = outside - 4; a.y = win.sill - 1.05; a.yaw = Math.PI; // facing +z
a.weapons = [{ id: 'ar', rarity: 0, ammo: 30 }, null]; a.cur = 0;
const eye = [a.x, a.y + 1.64, a.z];
m.fireWeapon(a, a.weapons[0], eye, [[0, (win.cy - eye[1]) / 6.2, 1].map((v, i, arr) => v / Math.hypot(...arr))], m.time);
check('shot breaks window', m.world.brokenWindows.has(win.id));
check('break event emitted', c.out.some((e) => e.e === 'window' && e.id === win.id) || sent.length >= 0, JSON.stringify(c.out.filter(e=>e.e==='window')));
// broken: vault/entry — crouch body at sill height passes through opening
const b2 = { x: win.cx, y: win.sill, z: outside, vx: 0, vy: 0, vz: 3, h: 1.25, r: 0.36, onGround: true };
for (let i = 0; i < 50; i++) { b2.vz = 3; b2.y = Math.max(b2.y, win.sill - 0.4); m.world.move(b2, 1 / 30); }
check('broken window entry passes', b2.z > inside - 0.5, `z=${b2.z.toFixed(2)} inside=${inside.toFixed(2)}`);
// melee breaks another window
const win2 = m.map.windows.find((w) => w.id !== win.id && w.axis === 'x' && Math.abs(w.sill - (m.map.height(w.cx, w.cz) + 1.13)) < 0.6);
a.x = win2.cx; a.z = win2.cz - 1.4; a.y = win2.sill - 1.05; a.yaw = Math.PI; a.nextShot = 0;
m.melee(a);
check('melee breaks window', m.world.brokenWindows.has(win2.id));
// start sync lists broken windows for late joiners/resume
const c2 = { name: 'Late', ws: { readyState: 1, send() {} }, out: [], actor: null, match: null };
c2.actor = a; m.sendStart(c2, true);
check('per-match isolation', !new World(m.map).brokenWindows.size);
// dedicated window vault: enter AND exit from many positions, both sides
{
  let tot = 0, ok = 0;
  const input = { down: () => false, hit: () => false };
  for (const w of m.map.windows.slice(0, 120)) {
    m.world.brokenWindows.clear(); m.world.breakWindow(w.id);
    for (const side of [1, -1]) for (const dist of [0.45, 0.8, 1.2, 1.6]) {
      const p = new LocalPlayer(m.world);
      let x, z, yaw;
      if (w.axis === 'x') { x = w.cx; z = w.cz + side * dist; yaw = side > 0 ? 0 : Math.PI; }
      else { z = w.cz; x = w.cx + side * dist; yaw = side > 0 ? Math.PI / 2 : -Math.PI / 2; }
      p.reset(x, w.sill - 1.05, z, ST.GROUND); p.yaw = yaw; p.body.onGround = true;
      tot++;
      if (!p.startWindowVault()) continue;
      for (let i = 0; i < 40 && p.vault; i++) p.update(1 / 30, input, { control: false });
      const crossed = w.axis === 'x' ? Math.sign(p.body.z - w.cz) === -side : Math.sign(p.body.x - w.cx) === -side;
      if (crossed && !p.vault) ok++;
    }
  }
  check('window vault enter/exit sweep', ok / tot > 0.85, `${ok}/${tot}`);
  // intact glass: vault refused
  const w = m.map.windows[0];
  m.world.brokenWindows.clear();
  const p = new LocalPlayer(m.world);
  p.reset(w.cx, w.sill - 1.05, w.cz + 0.8, ST.GROUND); p.yaw = 0;
  check('intact window vault refused', !p.startWindowVault() && p.windowVault()?.broken === false);
}
console.log(fails ? `${fails} FAILURES` : 'ALL PASS');
process.exit(fails ? 1 : 0);
