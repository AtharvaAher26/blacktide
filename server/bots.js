// Bot AI: perception, decisions, navigation and gunplay.
import { ST, FL, PLAYER, WEAPONS } from '../shared/config.js';
import { distToCar } from '../shared/vehicle.js';
import { MAP, WORLD, NAV, eyeHeight } from './match.js';
import { value, clearLine, seekCover, errand, doErrand, useStreak, readUav } from './tactics.js';

const PREF = { pistol: 14, shotgun: 7, smg: 13, ar: 30, lmg: 34, sniper: 75 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// the human a bot squadmate sticks with
const ARRIVE = { follow: 4, revive: 1.7, buy: 2.8, contract: 2.5, loadout: 3, objective: 3 };
const leaderOf = (a) => (a.squad.human ? a.squad.members.find((m) => !m.bot && (m.state === ST.GROUND || m.state === ST.DOWNED)) : null);
// enterable buildings (shared/map.js interiors, with stair flights)
const interiorAt = (x, z) => MAP.interiors.find((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) ?? null;
// waypoints that take a bot from the ground to loot at height y in building b
function viaUp(b, y) {
  const via = [];
  for (const f of b.stairs) {
    if (f.exit[1] <= y + 0.4) via.push({ x: f.entry[0], z: f.entry[2] }, { x: f.mid[0], z: f.mid[2], direct: true }, { x: f.end[0], z: f.end[2], direct: true }, { x: f.exit[0], z: f.exit[2], direct: true });
  }
  if (via.length) via.push({ x: b.x, z: b.z }); // slab centre, clear of the stair opening
  return via;
}
// waypoints back down to the ground floor centre
function viaDown(b, y) {
  const via = [];
  for (let i = b.stairs.length - 1; i >= 0; i--) {
    const f = b.stairs[i];
    if (f.exit[1] <= y + 0.4 && f.entry[1] < y - 0.4) via.push({ x: f.exit[0], z: f.exit[2], direct: true }, { x: f.end[0], z: f.end[2], direct: true }, { x: f.mid[0], z: f.mid[2], direct: true }, { x: f.entry[0], z: f.entry[2], direct: true });
  }
  via.push({ x: b.x, z: b.z });
  return via;
}

export function initBot(match, a) {
  const rnd = match.rand;
  a.ai = {
    skill: clamp(match.diff.skill + (rnd() - 0.5) * 0.3, 0.05, 1),
    think: rnd() * 0.3, target: null, onTarget: 0, react: 0, seen: null,
    goal: null, goalKind: null, path: null, pi: 0, repath: 0,
    burst: 0, pause: 0, strafe: rnd() < 0.5 ? -1 : 1, strafeT: 0, crouchT: 0,
    stuckT: 0, lx: a.x, lz: a.z, moving: false, nadeT: 8 + rnd() * 20, drop: [0, 0], jumpAt: 0.4, lead: null, gearT: 0,
    cover: null, coverT: 0, shopT: 0, streakT: 0, uavT: 0,
  };
}

export function botHear(match, shooter) {
  for (const b of match.actors) {
    if (!b.bot || b.squad === shooter.squad || b.state !== ST.GROUND) continue;
    if (b.ai.target || Math.hypot(b.x - shooter.x, b.z - shooter.z) > 65) continue;
    if (match.rand() < 0.12) b.ai.seen = { x: shooter.x, y: shooter.y, z: shooter.z, t: match.time, id: shooter.id };
  }
}

export function thinkBot(match, a, dt) {
  switch (a.state) {
    case ST.PLANE: {
      // squadmates of a human stay aboard until the human jumps, then follow them down
      const waiting = a.squad.human && !a.ai.lead && a.squad.members.some((m) => !m.bot && m.state === ST.PLANE);
      if (match.planeT() >= (waiting ? 0.93 : a.ai.jumpAt)) match.jump(a);
      break;
    }
    case ST.FREEFALL:
    case ST.CHUTE:
      glide(match, a, dt);
      break;
    case ST.GROUND:
      onGround(match, a, dt);
      break;
    case ST.DOWNED:
      crawl(match, a, dt);
      break;
    case ST.GULAG:
      inGulag(match, a, dt);
      break;
    default:
      break;
  }
}

function glide(match, a, dt) {
  const lead = a.ai.lead;
  if (lead && (lead.state === ST.FREEFALL || lead.state === ST.CHUTE || lead.state === ST.GROUND)) {
    a.ai.drop = [lead.x + (a.id % 3) * 4 - 4, lead.z + (a.id % 2) * 6 - 3];
  }
  const [tx, tz] = a.ai.drop;
  const dx = tx - a.x, dz = tz - a.z, d = Math.hypot(dx, dz);
  const chute = a.state === ST.CHUTE;
  const speed = d > 2 ? (chute ? 15 : 24) : 0;
  a.vx = d > 0 ? (dx / d) * speed : 0;
  a.vz = d > 0 ? (dz / d) * speed : 0;
  a.vy = chute ? -10 : -40;
  a.yaw = Math.atan2(-dx, -dz);
  a.onGround = false;
  WORLD.move(a, dt);
  if (!chute && a.y - MAP.height(a.x, a.z) < 55) a.state = ST.CHUTE;
  if (a.onGround) {
    a.state = ST.GROUND;
    a.vx = a.vz = 0;
    a.ai.lead = null;
  }
}

function crawl(match, a, dt) {
  if (a.selfRevive && !a.reviver) a.selfReviving = true;
  a.flags = 0;
  const mate = a.squad.members.find((m) => m !== a && m.state === ST.GROUND);
  a.vx = a.vz = 0;
  if (mate && !a.reviver && !a.selfReviving) {
    const dx = mate.x - a.x, dz = mate.z - a.z, d = Math.hypot(dx, dz);
    if (d > 2) { a.vx = (dx / d) * 0.9; a.vz = (dz / d) * 0.9; a.yaw = Math.atan2(-dx, -dz); }
  }
  a.vy -= PLAYER.gravity * dt;
  WORLD.move(a, dt);
}

function canSee(match, a, t) {
  const ey = a.y + eyeHeight(a);
  const see = (h) => clearLine(match, a.x, ey, a.z, t.x, t.y + h, t.z, t.car);
  return t.state === ST.DOWNED ? see(0.35) : see(t.h * 0.62) || see(t.h - 0.15);
}

function perceive(match, a) {
  const ai = a.ai;
  const sniper = a.weapons[a.cur]?.id === 'sniper';
  const range = (sniper ? 130 : 55) + ai.skill * 40;
  // bots loot first: early on they only pick close fights with each other
  const botRange = match.time < 70 ? 16 : match.time < 140 ? 32 : match.time < 220 ? 55 : range;
  const list = [];
  for (const t of match.actors) {
    if (!match.hittable(a, t) || t.state === ST.FREEFALL || t.state === ST.CHUTE) continue;
    const d = Math.hypot(t.x - a.x, t.z - a.z);
    if (d > (t.bot ? botRange : range)) continue;
    const ang = Math.abs(wrap(Math.atan2(-(t.x - a.x), -(t.z - a.z)) - a.yaw));
    const alert = t === a.lastHurtBy && match.time - a.lastDamage < 3;
    if (ang > 1.25 && d > 9 && !alert && t !== ai.target) continue;
    // standing enemies first, finishing downed ones second
    list.push([d * (t.state === ST.DOWNED ? 2.2 : 1) * (t === ai.target ? 0.7 : 1) * (alert ? 0.5 : 1), t]);
  }
  list.sort((p, q) => p[0] - q[0]);
  let found = null;
  for (let i = 0; i < Math.min(4, list.length); i++) {
    if (canSee(match, a, list[i][1])) { found = list[i][1]; break; }
  }
  if (found) {
    if (found !== ai.target) {
      // popping up from cover, we already know where to look
      ai.react = match.diff.react * (0.7 + match.rand() * 0.7) * (ai.cover?.threat === found.id ? 0.45 : 1);
      ai.onTarget = 0;
    }
    ai.seen = { x: found.x, y: found.y, z: found.z, t: match.time, id: found.id };
  }
  ai.target = found;
}

function setGoal(ai, x, z, kind, ref, via) {
  if (ai.goal && ai.goalKind === kind && Math.hypot(ai.goal.x - x, ai.goal.z - z) < 3) {
    ai.goal.ref = ref;
    if (via && !ai.goal.via?.length) ai.goal.via = via;
    return;
  }
  ai.goal = { x, z, ref, via: via ?? [] };
  ai.goalKind = kind;
  ai.path = null;
}

function decide(match, a) {
  const ai = a.ai;
  const z = match.zone;
  const inGas = z.stage !== 'idle' && Math.hypot(a.x - z.x, a.z - z.z) > z.r - 4;
  const outsideNext = z.stage !== 'idle' && Math.hypot(a.x - z.nx, a.z - z.nz) > z.nr * 0.85;
  const targetDist = ai.target ? Math.hypot(ai.target.x - a.x, ai.target.z - a.z) : Infinity;

  // revive squadmates
  const down = a.squad.members.find((m) => m !== a && m.state === ST.DOWNED && (!m.reviver || m.reviver === a) && Math.hypot(m.x - a.x, m.z - a.z) < 55);
  if (down && targetDist > 28) { setGoal(ai, down.x, down.z, 'revive', down.id); return; }

  // squadmates pile into the leader's car
  const leader = leaderOf(a);
  const ride = leader?.car;
  if (ride && targetDist > 20 && ride.seats.includes(null) && Math.hypot(ride.x - a.x, ride.z - a.z) < 30) { setGoal(ai, ride.x, ride.z, 'board', ride.id); return; }

  const here = interiorAt(a.x, a.z);
  if (here && a.y > here.base + 2.6 && (inGas || outsideNext) && ai.goalKind !== 'exit') {
    setGoal(ai, here.x, here.z, 'exit', null, viaDown(here, a.y));
    return;
  }
  if (inGas || (outsideNext && (z.stage === 'shrink' || z.t < 28))) {
    if (ai.goalKind !== 'zone' || !ai.goal || Math.hypot(ai.goal.x - z.nx, ai.goal.z - z.nz) > z.nr) {
      const ang = match.rand() * 6.28, r = Math.sqrt(match.rand()) * z.nr * 0.65;
      setGoal(ai, z.nx + Math.cos(ang) * r, z.nz + Math.sin(ang) * r, 'zone');
    }
    return;
  }
  if (ai.target) return;

  // Shopping/contracts used to override every loot goal on every think tick,
  // so bots almost never went inside buildings. Early on (or while poorly
  // geared) looting wins; errands take over once geared / after ~100 s.
  const task = errand(match, a, leader);
  const geared = Math.min(value(a.weapons[0]), value(a.weapons[1])) >= 3 && a.plates >= 2;
  if (task && (match.time > 100 || geared)) { setGoal(ai, task.x, task.z, task.kind, task.ref); return; }

  if (leader && Math.hypot(leader.x - a.x, leader.z - a.z) > 16) {
    setGoal(ai, leader.x + (a.id % 3) * 2 - 2, leader.z + (a.id % 2) * 3 - 1.5, 'follow');
    return;
  }
  if (ai.seen && match.time - ai.seen.t < 7 && a.health + a.armor > 120 && Math.hypot(ai.seen.x - a.x, ai.seen.z - a.z) < 80) {
    setGoal(ai, ai.seen.x, ai.seen.z, 'hunt');
    return;
  }

  // scavenge for better gear
  const worst = Math.min(value(a.weapons[0]), value(a.weapons[1]));
  if ((worst < 3 || a.plates < 2) && match.time > ai.gearT) {
    if (ai.goalKind === 'loot' && ai.goal) return;
    let best = null, bd = 60;
    const consider = (x, y, z, ref) => {
      const b = interiorAt(x, z);
      const upper = y - MAP.height(x, z) > 0.6;
      if (upper && !(b && b.stairs.length)) return; // unreachable loot (roofs without stairs)
      const d = Math.hypot(x - a.x, z - a.z) * (b ? 0.55 : 1); // prefer going indoors
      if (d < bd) { bd = d; best = { x, z, ref, via: upper ? viaUp(b, y) : [] }; }
    };
    for (const l of match.lootNear(a.x, a.z, 60)) {
      const useful = (l.type === 'w' && value(l) > worst + 0.4) || (l.type === 'plates' && a.plates < 2);
      if (useful) consider(l.x, l.y, l.z, { loot: l.id });
    }
    for (const cr of match.crates) {
      if (!cr.open) consider(cr.x, cr.y, cr.z, { crate: cr.id });
    }
    if (best) { setGoal(ai, best.x, best.z, 'loot', best.ref, best.via); return; }
  }

  if (task) { setGoal(ai, task.x, task.z, task.kind, task.ref); return; }

  if (!leader && match.time > 150 && match.aliveSquads().length <= 6 && ai.goalKind !== 'hunt') {
    // endgame: close in on the nearest survivors instead of hiding
    let best = null, bd = 1e9;
    for (const t of match.actors) {
      if (t.squad === a.squad || t.state !== ST.GROUND || t.gulag) continue;
      const d = Math.hypot(t.x - a.x, t.z - a.z);
      if (d < bd) { bd = d; best = t; }
    }
    if (best && bd > 12) { setGoal(ai, best.x + (match.rand() - 0.5) * 14, best.z + (match.rand() - 0.5) * 14, 'hunt'); return; }
  }

  if (!ai.goal || ai.goalKind === 'follow') {
    if (leader) { ai.goal = null; return; }
    // clear a nearby building instead of always wandering outdoors
    if (match.rand() < 0.45) {
      const near = MAP.interiors.filter((b) => Math.hypot(b.x - a.x, b.z - a.z) < 85 && b !== here)
        .sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z))[0];
      if (near) {
        const up = near.stairs.length && match.rand() < 0.35;
        const topY = near.base + 0.08 + near.floors * 3.2;
        setGoal(ai, near.x, near.z, 'wander', null, up ? viaUp(near, topY) : []);
        return;
      }
    }
    for (let i = 0; i < 8; i++) {
      const ang = match.rand() * 6.28, r = 20 + match.rand() * 60;
      let x = a.x + Math.cos(ang) * r, zz = a.z + Math.sin(ang) * r;
      if (z.stage !== 'idle' && Math.hypot(x - z.x, zz - z.z) > z.r * 0.8) { x = z.x + Math.cos(ang) * z.r * 0.4; zz = z.z + Math.sin(ang) * z.r * 0.4; }
      if (Math.abs(x) < 275 && Math.abs(zz) < 275 && !NAV.isBlocked(x, zz)) { setGoal(ai, x, zz, 'wander'); break; }
    }
  }
}

function arrive(match, a) {
  const ai = a.ai, ref = ai.goal.ref;
  // wait under a loadout drop until it lands
  if (ai.goalKind === 'loadout' && match.time < (match.drops.find((d) => d.id === ref)?.landAt ?? 0)) return;
  if (ai.goalKind === 'buy' || ai.goalKind === 'contract' || ai.goalKind === 'loadout') doErrand(match, a);
  if (ai.goalKind === 'loot' && ref) {
    if (ref.crate !== undefined) {
      const cr = match.crates[ref.crate];
      if (!cr.open && match.near(a, cr.x, cr.y, cr.z, 2.6)) match.openCrate(a, cr);
    }
    // grab whatever is useful around us
    for (const l of match.lootNear(a.x, a.z, 2.8)) {
      if (l.type === 'w') {
        const slot = !a.weapons[1] ? 1 : value(a.weapons[0]) <= value(a.weapons[1]) ? 0 : 1;
        const other = a.weapons[1 - slot];
        if (value(l) > value(a.weapons[slot]) + 0.4 && (!other || other.id !== l.wid)) {
          a.cur = slot;
          if (!a.weapons[1]) a.cur = 0;
          match.pickup(a, l, true);
        }
      } else match.pickup(a, l, false);
    }
    if (value(a.weapons[1]) > value(a.weapons[a.cur])) a.cur = 1;
    else if (value(a.weapons[0]) >= value(a.weapons[a.cur])) a.cur = 0;
    ai.gearT = match.time + 3;
  }
  if (ai.goalKind === 'hunt') ai.seen = null;
  ai.goal = null;
  ai.path = null;
}

function aimAndFire(match, a, t, dist, dt) {
  const ai = a.ai;
  const w = a.weapons[a.cur];
  if (!w) return;
  const def = WEAPONS[w.id];
  // top up: bots never run completely dry
  if (a.res[def.ammo] < def.mag) a.res[def.ammo] = def.mag * 3;
  if (w.ammo <= 0) { match.startReload(a); return; }
  if (ai.react > 0 || a.reloadT > 0 || a.plateT > 0) return;
  if (ai.pause > 0 || match.time < a.nextShot || dist > def.range[1] * 1.5) return;
  const ey = a.y + eyeHeight(a);
  const aimH = t.state === ST.DOWNED ? 0.35 : t.h * (match.rand() < ai.skill * 0.18 ? 0.9 : 0.6);
  const at = t.car ?? t;
  let dx = at.x - a.x, dy = at.y + (t.car ? 0.85 : aimH) - ey, dz = at.z - a.z;
  const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l; dy /= l; dz /= l;
  const moving = Math.hypot(t.vx, t.vz) > 4 ? 1.55 : 1;
  const settle = 1 - 0.45 * clamp(ai.onTarget / 1.6, 0, 1);
  const vsBot = t.bot ? 1.6 : 1;
  const err = (0.082 - ai.skill * 0.062) * moving * settle * vsBot * (def.scope ? 0.55 : 1) * (dist < 10 ? 1.4 : 1);
  const gauss = () => (match.rand() + match.rand() + match.rand() - 1.5) * 1.3;
  const dirs = [];
  const gx = gauss() * err, gy = gauss() * err * 0.7, gz = gauss() * err;
  for (let i = 0; i < def.pellets; i++) {
    const s = def.pellets > 1 ? (def.adsSpread * Math.PI) / 180 : 0;
    const x = dx + gx + (match.rand() - 0.5) * s * 2, y = dy + gy + (match.rand() - 0.5) * s * 2, z = dz + gz + (match.rand() - 0.5) * s * 2;
    const n = Math.hypot(x, y, z);
    dirs.push([x / n, y / n, z / n]);
  }
  const muzzle = [a.x + dx * 0.5, ey - 0.08, a.z + dz * 0.5];
  if (!WORLD.los(a.x, ey, a.z, muzzle[0], muzzle[1], muzzle[2])) { muzzle[0] = a.x; muzzle[2] = a.z; }
  a.nextShot = match.time + 60 / def.rpm + (def.auto ? 0 : 0.12 + (1 - ai.skill) * 0.3);
  match.fireWeapon(a, w, muzzle, dirs, match.time);
  if (def.auto && --ai.burst <= 0) {
    ai.burst = 3 + Math.floor(match.rand() * 6);
    ai.pause = 0.22 + match.rand() * 0.55 * (1.3 - ai.skill);
  }
}

function follow(match, a, dt, speed) {
  const ai = a.ai;
  if (!ai.goal) return false;
  // stair / landing waypoints first (goal.via), then the goal itself
  while (ai.goal.via?.length && Math.hypot(ai.goal.via[0].x - a.x, ai.goal.via[0].z - a.z) < 0.9) {
    ai.goal.via.shift();
    ai.path = null;
  }
  const dest = ai.goal.via?.[0] ?? ai.goal;
  const gd = Math.hypot(ai.goal.x - a.x, ai.goal.z - a.z);
  if (!ai.goal.via?.length && gd < (ARRIVE[ai.goalKind] ?? 1.3)) {
    if (ai.goalKind !== 'revive') arrive(match, a);
    return false;
  }
  ai.repath -= dt;
  if (!ai.path || ai.pi >= ai.path.length || (ai.repath <= 0 && (ai.goalKind === 'follow' || ai.goalKind === 'hunt'))) {
    if (ai.repath > 0 && ai.path && ai.pi < ai.path.length) return false;
    ai.path = dest.direct ? [[dest.x, dest.z]] : NAV.path(a.x, a.z, dest.x, dest.z); // stair flights: steer direct, ground nav marks them blocked
    ai.pi = 0;
    ai.repath = 2.5 + match.rand() * 1.5;
  }
  const [wx, wz] = ai.path[ai.pi];
  const dx = wx - a.x, dz = wz - a.z, d = Math.hypot(dx, dz);
  if (d < 0.85) { // generous: string-pulled paths cut corners, exact centres stick on wall corners
    ai.pi++;
    if (ai.pi >= ai.path.length) {
      // path ended short of the goal (building interior, blocked cell)
      if (ai.goal.via?.length) { ai.goal.via.shift(); ai.path = null; }
      else if (gd < 3.2) arrive(match, a);
      else {
        if (ai.goalKind === 'buy') ai.shopT = match.time + 15;
        ai.goal = null;
        ai.path = null;
        ai.gearT = match.time + 6;
      }
    }
    return true;
  }
  a.vx = (dx / d) * speed;
  a.vz = (dz / d) * speed;
  return true;
}

function turn(a, yaw, pitch, rate, dt) {
  const d = wrap(yaw - a.yaw);
  a.yaw = wrap(a.yaw + clamp(d, -rate * dt, rate * dt));
  a.pitch += clamp(pitch - a.pitch, -rate * dt, rate * dt);
}

// along for the ride: get out when the leader does
function ride(match, a, dt) {
  const ai = a.ai;
  ai.target = ai.goal = ai.path = null;
  a.flags = 0;
  a.yaw = wrap(a.car.yaw + Math.PI);
  const leader = leaderOf(a);
  ai.leaveT = leader && leader.car === a.car ? 0 : (ai.leaveT ?? 0) + dt;
  if (ai.leaveT > 0.4 + (a.id % 3) * 0.25) match.leaveCar(a);
}

function onGround(match, a, dt) {
  const ai = a.ai;
  if (a.car) { ride(match, a, dt); return; }
  ai.think -= dt;
  if (ai.think <= 0) {
    ai.think = 0.22 + match.rand() * 0.12;
    perceive(match, a);
    readUav(match, a);
    decide(match, a);
    seekCover(match, a);
    useStreak(match, a);
  }
  if (ai.react > 0) ai.react -= dt;
  if (ai.pause > 0) ai.pause -= dt;
  ai.nadeT -= dt;
  a.vx = a.vz = 0;
  let wantsMove = false, crouch = false, sprint = false;
  let t = ai.target;
  if (t && !match.hittable(a, t)) t = ai.target = null;

  // revive
  if (ai.goalKind === 'revive' && ai.goal) {
    const m = match.byId.get(ai.goal.ref);
    if (!m || m.state !== ST.DOWNED) ai.goal = null;
    else {
      ai.goal.x = m.x; ai.goal.z = m.z;
      if (Math.hypot(m.x - a.x, m.z - a.z) < 1.9) {
        m.reviver = a;
        crouch = true;
        turn(a, Math.atan2(-(m.x - a.x), -(m.z - a.z)), -0.5, 6, dt);
        finishMove(match, a, dt, false, crouch, false);
        return;
      }
    }
  }

  if (ai.goalKind === 'board' && ai.goal) {
    const car = match.cars[ai.goal.ref];
    if (leaderOf(a)?.car !== car) ai.goal = null;
    else {
      ai.goal.x = car.x; ai.goal.z = car.z;
      if (distToCar(car, a.x, a.z) < 1.6 && match.enterCar(a, car)) return;
    }
  }

  if (ai.cover) {
    const zone = match.zone;
    const gassed = zone.stage !== 'idle' && Math.hypot(a.x - zone.x, a.z - zone.z) > zone.r;
    if (match.time > ai.cover.until || gassed) ai.cover = null;
    else { takeCover(match, a, dt, t); return; }
  }

  if (t) {
    const dx = t.x - a.x, dz = t.z - a.z, dist = Math.hypot(dx, dz) || 1;
    ai.onTarget += dt;
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(t.y + 1.1 - (a.y + PLAYER.eyeStand), dist);
    turn(a, yaw, pitch, 4 + ai.skill * 6, dt);
    const pref = PREF[a.weapons[a.cur]?.id ?? 'pistol'];
    ai.strafeT -= dt;
    if (ai.strafeT <= 0) {
      ai.strafeT = 0.5 + match.rand() * 1.2;
      ai.strafe = match.rand() < 0.5 ? -1 : 1;
      ai.crouchT = dist > 22 && match.rand() < 0.3 ? 0.9 : 0;
    }
    ai.crouchT -= dt;
    crouch = ai.crouchT > 0;
    const fx = dx / dist, fz = dz / dist;
    // target inside a building and we are not (or the reverse): path through
    // the door instead of strafing into the wall
    if (dist > 3 && interiorAt(a.x, a.z) !== interiorAt(t.x, t.z)) {
      setGoal(ai, t.x, t.z, 'hunt');
      follow(match, a, dt, PLAYER.walk);
      wantsMove = Math.hypot(a.vx, a.vz) > 0.5;
      if (Math.abs(wrap(yaw - a.yaw)) < 0.25) aimAndFire(match, a, t, dist, dt);
      finishMove(match, a, dt, wantsMove, crouch, sprint);
      return;
    }
    let fwd = dist > pref * 1.35 ? 1 : dist < pref * 0.45 ? -0.8 : 0;
    const hurt = a.health + a.armor < 130;
    if (hurt && dist > 12) fwd = -0.9;
    if (ai.goalKind === 'zone' && ai.goal && match.gasDps() && Math.hypot(a.x - match.zone.x, a.z - match.zone.z) > match.zone.r) {
      follow(match, a, dt, PLAYER.walk);
    } else {
      const side = crouch ? 0 : ai.strafe * 0.8;
      a.vx = (fx * fwd - fz * side) * 3.6;
      a.vz = (fz * fwd + fx * side) * 3.6;
    }
    wantsMove = Math.hypot(a.vx, a.vz) > 0.5;
    if (Math.abs(wrap(yaw - a.yaw)) < 0.25) aimAndFire(match, a, t, dist, dt);
    if (hurt && a.plates > 0 && a.plateT <= 0 && match.rand() < dt * 1.2) match.startPlate(a);
    if (a.nades > 0 && ai.nadeT <= 0 && dist > 10 && dist < 30 && match.time > 80) {
      ai.nadeT = 14 + match.rand() * 18;
      if (match.rand() < 0.5) {
        const up = 0.12 + dist * 0.009;
        const n = Math.hypot(fx, up, fz);
        match.throwNade(a, [fx / n, up / n, fz / n]);
      }
    }
  } else {
    if (a.armor < PLAYER.maxArmor - 40 && a.plates > 0 && a.plateT <= 0) match.startPlate(a);
    const w = a.weapons[a.cur];
    if (w && w.ammo < WEAPONS[w.id].mag * 0.5 && a.reloadT <= 0) {
      const def = WEAPONS[w.id];
      if (a.res[def.ammo] < def.mag) a.res[def.ammo] = def.mag * 3;
      match.startReload(a);
    }
    const far = ai.goal && Math.hypot(ai.goal.x - a.x, ai.goal.z - a.z) > 10;
    sprint = far && a.plateT <= 0 && ai.goalKind !== 'wander';
    wantsMove = follow(match, a, dt, sprint ? PLAYER.sprint * 0.9 : PLAYER.walk * 0.85);
    if (Math.hypot(a.vx, a.vz) > 0.3) turn(a, Math.atan2(-a.vx, -a.vz), 0, 7, dt);
    else if (ai.seen && match.time - ai.seen.t < 4) turn(a, Math.atan2(-(ai.seen.x - a.x), -(ai.seen.z - a.z)), 0, 5, dt);
    else if (a.lastHurtBy && match.time - a.lastDamage < 2.5) turn(a, Math.atan2(-(a.lastHurtBy.x - a.x), -(a.lastHurtBy.z - a.z)), 0, 8, dt);
  }
  finishMove(match, a, dt, wantsMove, crouch, sprint);
}

// run to the cover spot, patch up there, and pop up to shoot
function takeCover(match, a, dt, t) {
  const ai = a.ai, c = ai.cover;
  const foe = match.byId.get(c.threat);
  if (!foe || (foe.state !== ST.GROUND && foe.state !== ST.DOWNED)) {
    ai.cover = null;
    finishMove(match, a, dt, false, false, false);
    return;
  }
  if (t) ai.onTarget += dt;
  const dx = c.x - a.x, dz = c.z - a.z, d = Math.hypot(dx, dz);
  const yaw = Math.atan2(-(foe.x - a.x), -(foe.z - a.z));
  const pitch = Math.atan2(foe.y + 1.1 - (a.y + PLAYER.eyeStand), Math.hypot(foe.x - a.x, foe.z - a.z) || 1);
  let crouch = false, sprint = false, moving = false;
  if (d > 0.15) {
    const speed = Math.min(t ? 4.2 : PLAYER.sprint * 0.9, d / dt);
    a.vx = (dx / d) * speed;
    a.vz = (dz / d) * speed;
    moving = true;
    sprint = !t;
    if (t) turn(a, yaw, pitch, 4 + ai.skill * 6, dt);
    else turn(a, Math.atan2(-a.vx, -a.vz), 0, 9, dt);
    c.travel -= dt;
    if (c.travel <= 0) ai.cover = null; // something is in the way
  } else {
    turn(a, yaw, pitch, 4 + ai.skill * 6, dt);
    const w = a.weapons[a.cur];
    const low = !!w && w.ammo < WEAPONS[w.id].mag * 0.6;
    const hurt = a.armor < PLAYER.maxArmor - 40 && a.plates > 0;
    if (hurt) match.startPlate(a);
    else if (low && a.reloadT <= 0 && a.plateT <= 0) {
      const def = WEAPONS[w.id];
      if (a.res[def.ammo] < def.mag) a.res[def.ammo] = def.mag * 3;
      match.startReload(a);
    }
    c.t -= dt;
    if (c.t <= 0) {
      c.up = c.peek && !c.up && a.plateT <= 0 && a.reloadT <= 0;
      c.t = c.up ? 1.1 + match.rand() * 1.3 : 0.6 + match.rand() * 1.1;
    }
    crouch = !c.up;
    c.ducked = crouch ? (c.ducked ?? 0) + dt : 0;
    if (c.ducked > 0.4 && match.time - a.lastDamage < 0.15) {
      // hit while ducked: they have the angle on this spot, find another
      ai.cover = null;
      ai.coverT = match.time + 0.5;
    } else if (!c.peek && !hurt && !low && a.plateT <= 0 && a.reloadT <= 0 && match.time - a.lastDamage > 2.5) ai.cover = null;
  }
  if (t && Math.abs(wrap(Math.atan2(-(t.x - a.x), -(t.z - a.z)) - a.yaw)) < 0.25) aimAndFire(match, a, t, Math.hypot(t.x - a.x, t.z - a.z), dt);
  finishMove(match, a, dt, moving, crouch, sprint);
}

function finishMove(match, a, dt, wantsMove, crouch, sprint) {
  const ai = a.ai;
  a.flags = (crouch ? FL.CROUCH : 0) | (sprint ? FL.SPRINT : 0) | (ai.target ? FL.ADS : 0);
  a.h = crouch ? PLAYER.crouchH : PLAYER.standH;
  a.vy -= PLAYER.gravity * dt;
  WORLD.move(a, dt);
  ai.stuckT += dt;
  if (ai.stuckT >= 1) {
    if (wantsMove && Math.hypot(a.x - ai.lx, a.z - ai.lz) < 0.7) {
      a.vy = PLAYER.jump;
      a.onGround = false;
      if (ai.path && ai.pi < ai.path.length - 1) ai.pi++; // skip the corner we are stuck on
      else ai.path = null;
      if ((ai.stuckCount ?? 0) >= 1) { // corner pocket: step out to the nearest free nav cell
        const cell = NAV.nearestFree(a.x, a.z), fx = (cell % NAV.n) - NAV.half + 0.5, fz = Math.floor(cell / NAV.n) - NAV.half + 0.5;
        if (Math.hypot(fx - a.x, fz - a.z) < 3.5) { a.x = fx; a.z = fz; a.y = Math.max(a.y, MAP.height(fx, fz)); ai.path = null; }
      }
      ai.strafe *= -1;
      ai.stuckCount = (ai.stuckCount ?? 0) + 1;
      if (ai.stuckCount > 3) { ai.goal = null; ai.stuckCount = 0; ai.gearT = match.time + 8; }
    } else ai.stuckCount = 0;
    ai.stuckT = 0;
    ai.lx = a.x;
    ai.lz = a.z;
  }
}

function inGulag(match, a, dt) {
  const ai = a.ai;
  const g = a.gulag;
  if (!g || g.t < 3) return;
  const foe = g.fighters.find((f) => f !== a);
  const dx = foe.x - a.x, dz = foe.z - a.z, dist = Math.hypot(dx, dz) || 1;
  const sees = canSee(match, a, foe);
  if (sees && !ai.target) { ai.react = 0.5 + (1 - ai.skill) * 0.8; ai.onTarget = 0; }
  ai.target = sees ? foe : null;
  if (ai.react > 0) ai.react -= dt;
  if (ai.pause > 0) ai.pause -= dt;
  ai.strafeT -= dt;
  if (ai.strafeT <= 0) { ai.strafeT = 0.5 + match.rand(); ai.strafe = match.rand() < 0.5 ? -1 : 1; }
  let tx = foe.x, tz = foe.z;
  if (g.t > 26) { tx = g.arena.flag[0]; tz = g.arena.flag[2]; }
  const ex = tx - a.x, ez = tz - a.z, ed = Math.hypot(ex, ez) || 1;
  const advance = ed > (g.t > 26 ? 1 : sees ? 10 : 2) ? 1 : 0;
  const side = sees ? ai.strafe : ai.strafe * 0.5;
  a.vx = ((ex / ed) * advance - (dz / dist) * side) * 3;
  a.vz = ((ez / ed) * advance + (dx / dist) * side) * 3;
  turn(a, Math.atan2(-dx, -dz), Math.atan2(foe.y - a.y - 0.4, dist), 5, dt);
  if (sees) { ai.onTarget += dt; aimAndFire(match, a, foe, dist, dt); }
  a.flags = 0;
  a.vy -= PLAYER.gravity * dt;
  WORLD.move(a, dt);
}
