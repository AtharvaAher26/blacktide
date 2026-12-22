// What bots do besides shoot: take cover, spend cash, run contracts and call in killstreaks.
import { ST, PLAYER, SHOP, LOADOUTS } from '../shared/config.js';
import { rayCar } from '../shared/vehicle.js';
import { shopPrice } from '../shared/design.js';


const VALUE = { pistol: 0, shotgun: 3, smg: 3.2, lmg: 3.8, ar: 4.2, sniper: 3.5 };
export const value = (w) => (w ? VALUE[w.wid ?? w.id] + w.rarity * 0.6 : -5);
const priceOf = (match, id) => shopPrice(SHOP.find((i) => i.id === id), match.mutator);
const poorGuns = (a) => Math.min(value(a.weapons[0]), value(a.weapons[1])) < 4;

// ---------- squad claims ----------
// One bot per job: mates claim the crate / loot / building / contract / buy
// run they are heading for, so a squad spreads over a POI and clears it
// together instead of four bots chasing the same crate. Claims live on the
// squad object, expire on their own, and die with their owner. Checking is a
// single Map lookup; claiming prunes the (tiny) map only when it grows.
export function claim(match, a, key, ttl = 30) {
  const map = a.squad._claims ?? (a.squad._claims = new Map());
  if (map.size > 24) for (const [k, v] of map) if (v.until <= match.time) map.delete(k);
  const cur = map.get(key);
  if (cur && cur.id !== a.id && cur.until > match.time) {
    const owner = a.squad.members.find((m) => m.id === cur.id);
    if (owner && owner.state !== ST.DEAD) return false;
  }
  map.set(key, { id: a.id, until: match.time + ttl });
  return true;
}
export function claimedByMate(match, a, key) {
  const cur = a.squad._claims?.get(key);
  if (!cur || cur.id === a.id || cur.until <= match.time) return false;
  const owner = a.squad.members.find((m) => m.id === cur.id);
  return !!owner && owner.state !== ST.DEAD;
}
export function releaseClaim(a, key) {
  const map = a.squad._claims;
  if (map?.get(key)?.id === a.id) map.delete(key);
}
export const buildingKey = (b) => `bldg:${Math.round(b.x)},${Math.round(b.z)}`;

// ---------- cover ----------

// can one point be seen from another? cars get in the way too, except the one the target sits in
export function clearLine(match, fx, fy, fz, tx, ty, tz, targetCar) {
  if (!match.world.los(fx, fy, fz, tx, ty, tz)) return false;
  const dx = tx - fx, dy = ty - fy, dz = tz - fz, l = Math.hypot(dx, dy, dz) || 1;
  for (const c of match.cars) if (c !== targetCar && rayCar(c, fx, fy, fz, dx / l, dy / l, dz / l, l) !== null) return false;
  return true;
}

// a spot close by where a crouching soldier is hidden from the threat's eyes;
// `peek` means standing up there gives a shot back
export function findCover(match, a, tx, ty, tz, needPeek) {
  let best = null, bestScore = Infinity;
  const now = Math.hypot(tx - a.x, tz - a.z);
  const phase = match.rand() * 6.28;
  // prefer cover that keeps the squad together: bias towards the nearest mate
  let mate = null, mateD = 45;
  for (const m of a.squad.members) {
    if (m === a || m.state !== ST.GROUND) continue;
    const d = Math.hypot(m.x - a.x, m.z - a.z);
    if (d < mateD) { mateD = d; mate = m; }
  }
  for (const r of [1.6, 3, 4.6, 6.5, 9]) {
    for (let i = 0; i < 12; i++) {
      const angle = phase + (i / 12) * Math.PI * 2 + r;
      const x = a.x + Math.cos(angle) * r, z = a.z + Math.sin(angle) * r;
      if (match.nav.isBlocked(x, z) || !match.nav.lineFree(a.x, a.z, x, z)) continue;
      const y = match.map.height(x, z);
      if (Math.abs(y - a.y) > 1.2) continue;
      // the whole body has to be out of sight: head, waist and both shoulders
      const span = Math.hypot(tx - x, tz - z) || 1, sx = (-(tz - z) / span) * 0.3, sz = ((tx - x) / span) * 0.3;
      if (clearLine(match, tx, ty, tz, x, y + 1.05, z) || clearLine(match, tx, ty, tz, x, y + 0.55, z)
        || clearLine(match, tx, ty, tz, x + sx, y + 0.95, z + sz) || clearLine(match, tx, ty, tz, x - sx, y + 0.95, z - sz)) continue;
      const peek = clearLine(match, x, y + PLAYER.eyeStand, z, tx, ty - 0.45, tz);
      if (needPeek && !peek) continue;
      const closer = Math.hypot(tx - x, tz - z) < now - 4;
      const apart = mate ? Math.max(0, Math.hypot(mate.x - x, mate.z - z) - 16) * 0.09 : 0;
      const score = r - (peek ? 3.5 : 0) + (closer ? 3 : 0) + apart + match.rand();
      if (score < bestScore) { bestScore = score; best = { x, z, peek }; }
    }
  }
  return best;
}

// decide whether this is a moment to get behind something
export function seekCover(match, a) {
  const ai = a.ai;
  if (ai.cover || match.time < ai.coverT) return;
  const hit = match.time - a.lastDamage < 2.5 ? a.lastHurtBy : null;
  const threat = ai.target ?? hit;
  if (!threat || threat === a || threat.state === ST.DEAD || threat.squad === a.squad) return;
  const w = a.weapons[a.cur];
  const dist = Math.hypot(threat.x - a.x, threat.z - a.z);
  if (dist < 6) return; // too close to turn away
  const hurting = !!hit && (a.health + a.armor < 190 || !ai.target);
  const empty = !!ai.target && !!w && (w.ammo === 0 || a.reloadT > 0);
  const ranged = !!ai.target && dist > 22; // a long fight is best fought from behind something
  if (!hurting && !empty && !ranged) return;
  ai.coverT = match.time + 2.5;
  if (match.rand() > 0.25 + ai.skill * 0.75) return; // green troops often just stand there
  const spot = findCover(match, a, threat.x, threat.y + (threat.car ? 1.2 : 1.55), threat.z, !hurting && !empty);
  if (spot) ai.cover = { ...spot, threat: threat.id, until: match.time + (spot.peek ? 9 : 6), t: 0.4, up: false, travel: 3.5 };
}

// ---------- cash, crates and contracts ----------

// what a bot would buy with what it has, most wanted first
export function shoppingList(match, a) {
  const list = [];
  let cash = a.cash;
  const add = (id) => { const price = priceOf(match, id); if (cash >= price) { list.push(id); cash -= price; } };
  if (a.squad.members.some((m) => m.state === ST.DEAD && !m.disconnected)) add('redeploy');
  if (a.plates < 3) add('plates');
  if (!a.satchel && a.cash > 6000) add('satchel');
  if (!a.selfRevive) add('selfrevive');
  if (!a.streak) add(cash >= priceOf(match, 'loadout') && poorGuns(a) ? 'loadout' : ['uav', 'airstrike', 'cluster'][a.id % 3]);
  return list;
}

// somewhere worth going when there is nobody to fight: { x, z, kind, ref } or null
export function errand(match, a, leader) {
  if (a.away !== undefined) return null; // minding a player's soldier: leave their money and contracts alone
  const ai = a.ai, zone = match.zone;
  const safe = (x, z) => zone.stage === 'idle' || Math.hypot(x - zone.x, z - zone.z) < zone.r - 5;
  const away = (x, z) => Math.hypot(x - a.x, z - a.z);
  // squadmates of a human do not wander far from them
  const close = (x, z) => !leader || Math.hypot(x - leader.x, z - leader.z) < 30;

  if (match.time > ai.shopT) {
    const list = shoppingList(match, a);
    if (list.length) {
      // bringing a friend back is worth a long walk, a human most of all
      const urgent = list[0] === 'redeploy' && (!leader || a.squad.members.some((m) => !m.bot && m.state === ST.DEAD));
      // one shopper per squad (a redeploy run is the exception: whoever can, goes)
      if (urgent || !claimedByMate(match, a, 'buy')) {
        let best = null, bd = urgent ? 230 : 70;
        for (const b of match.map.buyStations) {
          const d = away(b[0], b[2]);
          if (d < bd && safe(b[0], b[2]) && (urgent || close(b[0], b[2]))) { bd = d; best = b; }
        }
        if (best) return { x: best[0], z: best[2], kind: 'buy' };
      }
    }
  }

  if (poorGuns(a)) {
    for (const d of match.drops) {
      if (!d.used.has(a.id) && away(d.x, d.z) < 50 && safe(d.x, d.z) && close(d.x, d.z)) return { x: d.x, z: d.z, kind: 'loadout', ref: d.id };
    }
  }

  const k = a.squad.contract;
  if (k) {
    if (k.type === 'scavenger') {
      const cr = match.crates[k.crates[k.step]];
      // the mate who claimed this crate opens it; the rest loot around it
      if (cr && !cr.open && !claimedByMate(match, a, `crate:${cr.id}`) && away(cr.x, cr.z) < 160 && safe(cr.x, cr.z) && close(cr.x, cr.z)) return { x: cr.x, z: cr.z, kind: 'loot', ref: { crate: cr.id } };
    } else if (away(k.x, k.z) < (k.type === 'bounty' ? 110 : 180) && safe(k.x, k.z) && close(k.x, k.z)) {
      // spread around the objective instead of stacking on one spot
      const idx = a.squad.members.indexOf(a), ang = idx * 2.4, r = idx ? 3.5 : 0;
      return { x: k.x + Math.cos(ang) * r, z: k.z + Math.sin(ang) * r, kind: 'objective' };
    }
  } else if (!a.squad.human && match.time > 35) {
    // contracts are left for the humans to pick in their own squads
    let best = null, bd = 90;
    for (const c of match.contracts) {
      const d = away(c.x, c.z);
      if (!c.taken && d < bd && safe(c.x, c.z) && !claimedByMate(match, a, `contract:${c.id}`)) { bd = d; best = c; }
    }
    if (best) return { x: best.x, z: best.z, kind: 'contract', ref: best.id };
  }
  return null;
}

// the end of an errand: use whatever we walked over to
export function doErrand(match, a) {
  const ai = a.ai, ref = ai.goal.ref;
  if (ai.goalKind === 'buy') {
    for (const item of shoppingList(match, a)) match.onBuy(a, { item });
    ai.shopT = match.time + 30;
  } else if (ai.goalKind === 'contract') {
    const c = match.contracts[ref];
    if (c && !c.taken && !a.squad.contract && match.near(a, c.x, c.y, c.z, 3.2)) match.takeContract(a, c);
  } else if (ai.goalKind === 'loadout') {
    match.onLoadout(a, { drop: ref, idx: a.id % LOADOUTS.length });
  }
}

// ---------- killstreaks ----------

export function useStreak(match, a) {
  const ai = a.ai;
  if (!a.streak || a.away !== undefined || match.time < ai.streakT) return;
  ai.streakT = match.time + 1;
  if (match.time < 180 && match.variant !== 'arena' && match.variant !== 'tdm') return; // let everybody land and loot first
  const seen = ai.seen && match.time - ai.seen.t < 5 ? ai.seen : null;
  if (a.streak === 'uav') {
    if (a.squad.uavUntil < match.time && (seen || match.rand() < 0.04)) match.onStreak(a, { p: [0, 0, 0] });
    return;
  }
  if (a.streak === 'loadout') {
    // call it in at our feet when things are quiet
    if (!ai.target && match.time - a.lastDamage > 6) match.onStreak(a, { p: [a.x, a.y, a.z] });
    return;
  }
  if (!seen || match.rand() > 0.15 + ai.skill * 0.35) return;
  const d = Math.hypot(seen.x - a.x, seen.z - a.z);
  if (d < 30 || d > 220) return;
  // never on top of our own, and one of ours at a time
  if (a.squad.members.some((m) => m.state !== ST.DEAD && Math.hypot(m.x - seen.x, m.z - seen.z) < 28)) return;
  if (match.strikes.some((s) => s.owner?.squad === a.squad)) return;
  // and go easy on the humans
  const victim = match.byId.get(seen.id);
  if (victim && (!victim.bot || victim.away !== undefined)) {
    if (match.time < match.nextStrikeOnHuman) return;
    match.nextStrikeOnHuman = match.time + 75 - ai.skill * 35;
  }
  match.onStreak(a, { p: [seen.x, seen.y, seen.z] });
}

// with a UAV up, bots know roughly where the nearest enemy is
export function readUav(match, a) {
  const ai = a.ai;
  if (ai.target || a.squad.uavUntil < match.time || match.time < ai.uavT) return;
  ai.uavT = match.time + 3;
  let best = null, bd = 90;
  for (const t of match.actors) {
    if (t.squad === a.squad || t.state !== ST.GROUND || t.gulag) continue;
    const d = Math.hypot(t.x - a.x, t.z - a.z);
    if (d < bd) { bd = d; best = t; }
  }
  if (best) ai.seen = { x: best.x, y: best.y, z: best.z, t: match.time, id: best.id };
}
