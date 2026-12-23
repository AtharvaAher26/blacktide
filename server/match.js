// Authoritative match simulation: lobby, drop, combat, loot, gas, gulag, contracts.
import { randomUUID } from 'node:crypto';
import {
  ST, FL, PLAYER, RARITY, WEAPONS, AMMO_TYPES, AMMO_MAX, AMMO_PACK, SHOP, LOADOUTS, ZONE_PHASES, ZONE_START_R,
  MODES, DIFFICULTY, LOBBY_SIZE, SNAP_RATE, VARIANTS, ATTACHMENTS, PERKS, BAGS, BAG_STACK, weaponStats, attachToWeapon,
} from '../shared/config.js';
import { generateMap, MAPS } from '../shared/map.js';
import { World, hitActor, stepNade } from '../shared/physics.js';
import { CAR, distToCar, seatPos, stepCar, rayCar, exitSpot, pushOut } from '../shared/vehicle.js';
import { Nav } from './nav.js';
import { dailyMutator, mutatorById, shopPrice, personalityFor, radioLine, NPCS, NPC_CHOICES, npcRumor, ECONOMY } from '../shared/design.js';
import { initBot, thinkBot, botHear } from './bots.js';

export { stepNade };
// Per-map cache: each selectable map gets its own collision/nav once.
const MAP_CACHE = new Map();
export function getMap(mapId = 'kestrel') {
  if (!MAPS[mapId]) mapId = 'kestrel';
  let e = MAP_CACHE.get(mapId);
  if (!e) {
    const map = generateMap(mapId);
    const world = new World(map);
    const nav = new Nav(map);
    nav.blockParked(map.vehicles);
    e = { map, world, nav };
    MAP_CACHE.set(mapId, e);
  }
  return e;
}
export const MAP = getMap('kestrel').map;
export const WORLD = getMap('kestrel').world;
export const NAV = getMap('kestrel').nav;

const BOT_NAMES = ['Viper', 'Ghost', 'Raven', 'Kodiak', 'Falcon', 'Nomad', 'Havoc', 'Wraith', 'Jackal', 'Specter', 'Onyx', 'Riptide', 'Maverick', 'Cobra', 'Sable', 'Bishop', 'Phantom', 'Warden', 'Hunter', 'Talon', 'Ranger', 'Saber', 'Reaper', 'Vandal', 'Grizzly', 'Arrow', 'Blitz', 'Cipher', 'Dagger', 'Echo', 'Frost', 'Gunner', 'Hex', 'Ion', 'Jett', 'Krait', 'Lynx', 'Mako', 'Nyx', 'Orca', 'Puma', 'Quill', 'Rook', 'Shade', 'Tango', 'Ursa', 'Volt', 'Wolf', 'Yeti', 'Zephyr', 'Ash', 'Bolt', 'Comet', 'Drift', 'Ember', 'Flint', 'Garnet', 'Harbor', 'Indigo', 'Jasper', 'Karma', 'Lotus', 'Mercury', 'Nova', 'Opal', 'Pulse', 'Atlas','Banshee','Cinder','Delta','Emberline','Flare','Granite','Halo','Iron','Juno','Kestrel','Lancer','Monsoon','North','Onyxline','Pioneer','Quartz','Ridge','Summit','Tempest','Umbra','Vortex','Willow','Xenon','Yard','Zenith','Anchor','Beacon','Cobalt','Dune','Everest','Fable','Glacier','Harrier','Iris','Javelin','Kindle','Lagoon','Meteor','Nimbus','Outlaw','Pyre','Quasar','Rogue','Sierra','Titan','Valor','Wardenline','Yonder','Zephyrline'];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const r2 = (v) => Math.round(v * 100) / 100;
const finite3 = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const UP_STATES = new Set([ST.PLANE, ST.FREEFALL, ST.CHUTE, ST.GROUND]);
const r3 = (v) => Math.round(v * 1000) / 1000;
const CAR_BULLET = 0.35; // bodywork soaks most of a bullet
const packCar = (c) => [c.id, r2(c.x), r2(c.y), r2(c.z), r3(c.yaw), r2(c.speed), r2(c.steer), Math.ceil(c.hp), c.seats.map((a) => a?.id ?? 0), c.type, Math.round(c.fuel ?? 100)];
const send = (c, msg) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); };
// a soldier a bot is minding for a disconnected player still counts as a person
const isBot = (a) => a.bot && a.away === undefined;
const AWAY_HOLD = 90; // seconds a match with nobody connected is kept, frozen
const cleanName = (s) => String(s ?? '').replace(/[^\p{L}\p{N} _\-.]/gu, '').trim().slice(0, 16) || 'Operator';

export const eyeHeight = (a) => (a.state === ST.DOWNED ? PLAYER.eyeDown : a.flags & FL.SLIDE ? PLAYER.eyeSlide : a.flags & FL.CROUCH ? PLAYER.eyeCrouch : PLAYER.eyeStand);

export class Hub {
  constructor() {
    this.matches = new Set();
    this.nextClient = 1;
  }

  connect(ws) {
    const c = { id: this.nextClient++, ws, match: null, actor: null, name: 'Operator', out: [], rate: 0, rateT: Date.now(), alive: true, ready: false, typeRate: new Map() };
    ws.on('message', (data) => {
      const now = Date.now();
      if (now - c.rateT > 1000) { c.rateT = now; c.rate = 0; c.typeRate.clear(); }
      if (++c.rate > 200) return;
      let m;
      try { m = JSON.parse(data); } catch { return; }
      const typeLimit = { chat: 8, ping: 20, buy: 30, use: 60, fire: 90, mv: 90 }[m?.t];
      if (typeLimit) { const n = (c.typeRate.get(m.t) ?? 0) + 1; c.typeRate.set(m.t, n); if (n > typeLimit) return; }
      if (!m || typeof m.t !== 'string') return;
      try { this.onMessage(c, m); } catch (err) { console.error('message error', m.t, err); }
    });
    ws.on('close', () => this.leave(c, true));
    ws.on('error', () => {});
    ws.on('pong', () => { c.alive = true; });
    send(c, { t: 'hello', id: c.id });
    return c;
  }

  onMessage(c, m) {
    if (m.t === 'join') this.join(c, m);
    else if (m.t === 'resume') this.resume(c, m);
    else if (m.t === 'leave') this.leave(c);
    else if (m.t === 'latency') send(c, { t: 'latency', at: m.at });
    else c.match?.onMessage(c, m);
  }

  join(c, m) {
    this.leave(c);
    c.name = cleanName(m.name);
    const room = String(m.room ?? '').toLowerCase().replace(/[^a-z0-9\-]/g, '').slice(0, 16) || 'public';
    const mode = Object.hasOwn(MODES, m.mode) ? m.mode : 'solo';
    const diff = Object.hasOwn(DIFFICULTY, m.diff) ? m.diff : 'regular';
    const variant = Object.hasOwn(VARIANTS, m.variant) ? m.variant : 'br';
    const mapId = Object.hasOwn(MAPS, m.mapId) ? m.mapId : 'kestrel';
    const look = {
      charType: ['male', 'female', 'other'].includes(m.charType) ? m.charType : 'male',
      palette: [0, 1, 2, 3].includes(m.costume) ? m.costume : 0,
      chute: [0, 1, 2, 3].includes(m.chute) ? m.chute : 0,
    };
    c.look = look;
    c.joinInfo = { name: c.name, room, mode, diff, variant, mapId, ...look };
    let target = null;
    const same = (x) => x.room === room && x.variant === variant && x.mapId === mapId && (room !== 'public' || x.mode === mode);
    for (const x of this.matches) if (same(x) && x.state === 'lobby' && x.clients.size < x.size) target = x;
    if (!target && !m.fresh) {
      for (const x of this.matches) if (same(x) && x.state === 'playing' && x.hasActiveHumans()) target = x;
    }
    if (!target && room !== 'public' && [...this.matches].some((x) => same(x) && x.state === 'lobby')) {
      send(c, { t: 'error', msg: `Room ${room.toUpperCase()} is full (${VARIANTS[variant].size} operators). Pick another room code or mode.` });
      return;
    }
    if (!target) {
      // a frozen match nobody has come back to makes way for a new one
      if (this.matches.size >= 6) this.matches.delete([...this.matches].find((x) => !x.clients.size));
      if (this.matches.size >= 6) { send(c, { t: 'error', msg: 'Server is full. Try again in a few minutes.' }); return; }
      target = new Match(this, room, mode, diff, variant, mapId);
      this.matches.add(target);
    }
    target.addClient(c);
  }

  // `dropped`: the connection went away without the player choosing to leave
  leave(c, dropped = false) {
    const m = c.match;
    if (!m) return;
    m.removeClient(c, dropped);
    c.match = null;
    c.actor = null;
    if (m.clients.size === 0 && !m.awaiting()) this.matches.delete(m);
  }

  resume(c, m) {
    this.leave(c);
    const token = typeof m.token === 'string' ? m.token : '';
    for (const match of this.matches) {
      if (match.state !== 'playing' || !token) continue;
      const a = match.actors.find((x) => x.resume === token);
      // the old connection may not have timed out yet; the same token proves who is asking
      if (a?.client) {
        const old = a.client;
        match.drop(old);
        old.ws.close(4001, 'rejoined elsewhere');
      }
      if (a && a.away !== undefined) { match.resumeClient(c, a); return; }
    }
    send(c, { t: 'resumeFailed' });
  }

  tick(dt) {
    for (const m of this.matches) {
      // nobody connected: hold the match still so they can come back to it as they left it
      if (!m.clients.size && m.state === 'playing') {
        m.emptyFor = (m.emptyFor ?? 0) + dt;
        if (m.emptyFor > AWAY_HOLD) this.matches.delete(m);
        continue;
      }
      try { m.tick(dt); } catch (err) {
        console.error('match tick failed', err);
        this.matches.delete(m);
        for (const c of m.clients) send(c, { t: 'error', msg: 'The match crashed. Please deploy again.' });
      }
    }
  }
}

export class Match {
  constructor(hub, room, mode, diffName, variant = 'br', mapId = 'kestrel', mutatorId = null) {
    this.mutator = mutatorId ? mutatorById(mutatorId) : dailyMutator();
    this.radioAt = 0; this.radioAcc = 0;
    this.mapId = MAPS[mapId] ? mapId : 'kestrel';
    const gm = getMap(this.mapId);
    this.map = gm.map; this.nav = gm.nav;
    this.world = new World(this.map); // per-match: broken-window state must not leak between matches
    this.hub = hub;
    this.room = room;
    this.mode = mode;
    this.squadSize = variant === 'training' ? 1 : MODES[mode];
    this.diffName = diffName;
    this.diff = DIFFICULTY[diffName];
    this.state = 'lobby';
    this.clients = new Set();
    this.countdown = null;
    this.lobbyAcc = 0;
    this.variant = variant;
    this.size = VARIANTS[variant]?.size ?? LOBBY_SIZE;
    this.tdmScore = [0, 0];
    this.time = 0;
    this.rand = Math.random;
  }

  // ---------- lobby ----------
  addClient(c) {
    if (this.state === 'lobby' && this.clients.size >= this.size) { send(c, { t: 'error', msg: 'That lobby is full.' }); return; }
    c.match = this;
    c.actor = null;
    c.out = [];
    this.clients.add(c);
    if (this.state === 'lobby') {
      if (this.countdown === null) this.countdown = 20;
      this.sendLobby();
    } else if (this.state === 'playing' && this.planeT() < 0.25) {
      this.lateJoin(c);
    } else {
      send(c, { t: 'busy', room: this.room });
    }
  }

  removeClient(c, dropped) {
    this.clients.delete(c);
    const a = c.actor;
    if (a && this.state === 'playing' && dropped) this.handOver(a);
    else if (a && this.state === 'playing') {
      a.client = null;
      a.disconnected = true;
      a.gulagUsed = true;
      if (a.state === ST.GULAG) this.endGulag(a.gulag, a.gulag.fighters.find((f) => f !== a));
      else if (a.state === ST.GULAG_WAIT) { a.state = ST.DEAD; this.checkSquad(a.squad); }
      else if (a.state !== ST.DEAD) { a.selfRevive = false; this.kill(a, null, {}); }
    }
    if (this.state === 'lobby') this.sendLobby();
  }

  sendLobby() {
    const msg = {
      t: 'lobby', room: this.room, mode: this.mode, diff: this.diffName, size: this.size, variant: this.variant, mapId: this.mapId,
      countdown: this.countdown === null ? null : Math.ceil(this.countdown), mutator: { id: this.mutator.id, name: this.mutator.name, desc: this.mutator.desc, icon: this.mutator.icon },
      players: [...this.clients].map((c) => ({ name: c.name, ready: !!c.ready })), squadSize: this.squadSize,
    };
    for (const c of this.clients) send(c, msg);
  }

  // is anyone expected back?
  awaiting() { return this.state === 'playing' && this.actors.some((a) => a.away !== undefined); }

  // a connection that is being replaced
  drop(c) {
    this.removeClient(c, true);
    c.match = null;
    c.actor = null;
  }

  // a dropped connection: a bot looks after the soldier until the player is back
  handOver(a) {
    this.leaveCar(a);
    Object.assign(a, { client: null, bot: true, away: this.time, selfReviving: false, flags: 0 });
    initBot(this, a);
    const [x, z] = a.squad.drop ?? [0, 0];
    a.ai.drop = [x, z];
    this.toSquad(a.squad, { e: 'note', text: `${a.name} lost connection. A bot is covering.`, kind: 'warn' });
  }

  resumeClient(c, a) {
    this.leaveCar(a); // the bot may have climbed into a car
    Object.assign(a, { client: c, bot: false, ai: null, away: undefined, flags: 0, h: PLAYER.standH });
    Object.assign(c, { match: this, actor: a, name: a.name, out: [] });
    this.clients.add(c);
    this.emptyFor = 0;
    this.sendStart(c, true);
    this.teleport(a, a.x, a.y, a.z, a.yaw);
    // replay whatever screen they should be on
    if (a.state === ST.DEAD) this.toActor(a, { e: 'died', by: a.killedBy?.id ?? null, byName: a.killedBy?.name ?? null, weapon: a.killedWith ?? null, head: !!a.killedHead, dist: a.killedDist ?? null });
    else if (a.state === ST.GULAG_WAIT) this.toActor(a, { e: 'captured' });
    else if (a.state === ST.GULAG) {
      const g = a.gulag, foe = g.fighters.find((f) => f !== a);
      this.toActor(a, { e: 'gulag', vs: foe.name, w: WEAPONS[g.wid].name, arena: this.map.gulags.indexOf(g.arena) });
    }
    this.toSquad(a.squad, { e: 'note', text: `${a.name} is back`, kind: 'good' });
  }

  hasActiveHumans() {
    return this.actors?.some((a) => a.client && a.state !== ST.DEAD);
  }

  // ---------- setup ----------
  start() {
    this.state = 'playing';
    this.time = 0;
    this.actors = [];
    this.byId = new Map();
    this.squads = [];
    this.nextId = 1;
    this.loot = new Map();
    this.lootGrid = new Map();
    this.nextLoot = 1;
    this.projectiles = [];
    this.strikes = [];
    this.nextStrikeOnHuman = 0;
    this.cars = this.map.vehicles.map((v, id) => ({ id, type: v.type, paint: v.paint, x: v.x, y: v.y, z: v.z, yaw: v.yaw, speed: 0, steer: 0, hp: CAR.hp, fuel: 100, seats: [null, null, null, null], dead: false, changed: -9, lastDriver: null, lastHit: null }));
    // 100-operator lobbies get extra transport so squads are not stranded
    if (this.size >= 100) for (const [type, paint, vx, vz, vyaw] of [['sedan','paint_blue',-178,132,0],['suv','paint_green',150,-118,0],['sedan','paint_red',-108,-148,1.57],['van','paint_blue',190,92,0],['suv','paint_green',34,184,1.57],['sedan','paint_white',212,-4,0],['truck','olive',-208,2,0],['suv_luxury','yellow',2,-202,1.57]]) this.cars.push({ id: this.cars.length, type, paint, x: vx, y: Math.max(0, this.map.height(vx, vz)), z: vz, yaw: vyaw, speed: 0, steer: 0, hp: CAR.hp, fuel: 100, seats: [null, null, null, null], dead: false, changed: -9, lastDriver: null, lastHit: null });
    // harbor boats: drivable on water, same seat/drive protocol as cars
    for (const [bx, bz, byaw] of [[-255, 150, 0.4], [-240, 190, -0.3], [-265, 110, 0.9]]) this.cars.push({ id: this.cars.length, type: 'boat', paint: 'boat', x: bx, y: 0.1, z: bz, yaw: byaw, speed: 0, steer: 0, hp: CAR.hp, fuel: 100, seats: [null, null, null, null], dead: false, changed: -9, lastDriver: null, lastHit: null });
    this.drops = [];
    this.nextDrop = 1;
    this.redZone = null; this.nextRedAt = this.variant === 'fast' ? 120 : 240; this.nextSupplyAt = this.variant === 'fast' ? 150 : 270;
    this.snapAcc = 0; this.snapSeq = 0;
    this.uavAcc = 0;
    this.pickupAcc = 0;
    this.gulags = [];
    this.zone = { x: 0, z: 0, r: ZONE_START_R, fx: 0, fz: 0, fr: ZONE_START_R, nx: 0, nz: 0, nr: ZONE_START_R, phase: 0, stage: 'idle', t: 0 };

    const ang = this.rand() * Math.PI * 2, off = (this.rand() - 0.5) * 140;
    const dx = Math.cos(ang), dz = Math.sin(ang);
    this.plane = { from: [-dx * 330 - dz * off, 210, -dz * 330 + dx * off], to: [dx * 330 - dz * off, 210, dz * 330 + dx * off], dur: 22 };

    const names = [...BOT_NAMES].sort(() => this.rand() - 0.5);
    let nameI = 0;
    const humans = [...this.clients];
    const total = this.size; // capacity is exact; Hub/addClient enforce it
    const newSquad = () => {
      const s = { id: this.squads.length + 1, members: [], contract: null, uavUntil: 0, placement: 0, kills: 0, human: false };
      this.squads.push(s);
      return s;
    };
    let squad = null;
    for (const c of humans) {
      if (!squad || squad.members.length >= this.squadSize) squad = newSquad();
      squad.human = true;
      c.actor = this.makeActor(c.name, c, squad, c.look ?? {});
    }
    while (this.actors.length < total) {
      if (!squad || squad.members.length >= this.squadSize) squad = newSquad();
      this.makeActor(names[nameI % names.length] + (nameI >= names.length ? nameI : ''), null, squad);
      nameI++;
    }
    for (const s of this.squads) {
      const poi = this.map.pois[Math.floor(this.rand() * this.map.pois.length)];
      let lx = poi.x + (this.rand() - 0.5) * poi.r * 1.4, lz = poi.z + (this.rand() - 0.5) * poi.r * 1.4;
      if (this.rand() < 0.4) {
        for (let i = 0; i < 20; i++) {
          lx = (this.rand() - 0.5) * 460; lz = (this.rand() - 0.5) * 460;
          if (this.map.height(lx, lz) > 1.5) break;
        }
      }
      s.drop = [lx, lz];
      const jumpAt = clamp(this.closestPlaneT(lx, lz) + (this.rand() - 0.5) * 0.06, 0.08, 0.9);
      for (const a of s.members) {
        if (!a.bot) continue;
        a.ai.drop = [lx + (this.rand() - 0.5) * 24, lz + (this.rand() - 0.5) * 24];
        a.ai.jumpAt = jumpAt + this.rand() * 0.015;
      }
    }

    this.barrels = [[18, 18], [-8, -14], [30, -6], [-195, 140], [-215, 165], [120, -120], [-60, 90], [70, 60]].map(([x, z], id) => ({ id, x, y: Math.max(0, this.map.height(x, z)), z, dead: false }));
    this.crates = this.map.crateSpots.map((p, i) => ({ id: i, x: p[0], y: p[1], z: p[2], open: false }));
    this.contracts = this.map.contractSpots.map((p, i) => ({ id: i, x: p[0], y: p[1], z: p[2], type: ['recon', 'scavenger', 'bounty'][i % 3], taken: false }));
    const lootChance = this.size >= 100 ? 0.9 : (this.variant === 'arena' || this.variant === 'tdm') ? 0.15 : 0.72;
    for (const s of this.map.lootSpots) {
      if (this.rand() < lootChance) this.spawnRandomLoot(s[0], s[1], s[2], true, true, s[3]);
      // second offset drop at some spots keeps loot-per-player at 100 close to the old 64 balance
      if (this.size >= 100 && this.rand() < 0.25) this.spawnRandomLoot(s[0] + 1.3, s[1], s[2] + 0.8, true, true, s[3]);
    }
    if (this.variant === 'tdm' || this.variant === 'arena') {
      this.actors.forEach((a, i) => {
        a.team = i % 2;
        const bx = this.variant === 'arena' ? (a.team ? 48 : -28) : (a.team ? 55 : -35), bz = this.variant === 'arena' ? -8 + Math.floor(i / 2) * 7 : 5 + (i % 8) * 4 - 14;
        a.x = bx; a.z = bz; a.y = Math.max(0, this.map.height(bx, bz)) + 0.1; a.state = ST.GROUND; a.onGround = true;
        a.weapons = [{ id: 'ar', rarity: 2, ammo: WEAPONS.ar.mag, att: ['grip'] }, { id: 'pistol', rarity: 0, ammo: WEAPONS.pistol.mag }];
        a.res = { light: 120, rifle: 240, shell: 0, sniper: 0 }; a.armor = 100; a.plates = 4;
        if (a.ai) a.ai.drop = [10, 5];
      });
    }
    if (this.variant === 'training') {
      // Firing range downtown: one operator, twelve respawning target
      // operators at varied ranges/heights, unlimited reserve ammo.
      this.actors.forEach((a, i) => {
        a.team = a.bot ? 1 : 0;
        if (!a.bot) {
          a.x = -28; a.z = 5; a.y = Math.max(0, this.map.height(a.x, a.z)) + 0.1; a.yaw = -Math.PI / 2;
          a.weapons = [
            { id: 'ar', rarity: 3, ammo: 45, att: ['scope', 'compensator', 'barrelLong', 'foregrip', 'magExt'] },
            { id: 'dmr', rarity: 3, ammo: 12, att: ['scope4', 'suppressor', 'barrelLong', 'grip', 'magFast'] },
          ];
          a.cur = 0; a.armor = 150; a.plates = 8; a.cash = 20000;
          a.res = { light: 300, rifle: 300, shell: 48, sniper: 35 };
          a.nades = a.stuns = a.smokes = 3; a.knives = 4;
        } else {
          const lane = i - 1, dist = [14, 24, 38, 55, 75, 100][lane % 6];
          a.x = -28 + dist; a.z = -18 + (lane % 4) * 11; a.y = Math.max(0, this.map.height(a.x, a.z)) + 0.1;
          a.yaw = Math.PI / 2; a.armor = lane % 3 === 0 ? 100 : 0; a.health = 150;
          a.ai.training = true; a.ai.home = [a.x, a.y, a.z];
          a.weapons = [{ id: 'pistol', rarity: 0, ammo: 0 }, null];
        }
        a.state = ST.GROUND; a.onGround = true; a.flags = 0;
      });
    }
    for (const c of this.clients) if (c.actor) this.sendStart(c);
    this.emit({ e: 'announce', text: `${this.mutator.icon} ${this.mutator.name}`, sub: this.mutator.desc, voice: `Daily event. ${this.mutator.name}.` });
  }

  closestPlaneT(x, z) {
    const { from, to } = this.plane;
    const dx = to[0] - from[0], dz = to[2] - from[2];
    return clamp(((x - from[0]) * dx + (z - from[2]) * dz) / (dx * dx + dz * dz), 0, 1);
  }

  planeT() { return this.state === 'playing' ? this.time / this.plane.dur : 0; }

  planePos(t = this.planeT()) {
    const { from, to } = this.plane;
    const k = clamp(t, 0, 1);
    return [from[0] + (to[0] - from[0]) * k, from[1], from[2] + (to[2] - from[2]) * k];
  }

  makeActor(name, client, squad, extra) {
    const pistol = { id: 'pistol', rarity: 0, ammo: WEAPONS.pistol.mag };
    const [x, y, z] = this.planePos(0);
    const a = {
      id: this.nextId++, name, client, bot: !client, squad, x, y, z, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
      h: PLAYER.standH, r: PLAYER.radius, onGround: false, state: ST.PLANE, flags: 0,
      health: PLAYER.maxHealth, armor: 50, plates: 2, cash: 0,
      weapons: [pistol, null], cur: 0, res: { light: 60, rifle: 0, shell: 0, sniper: 0 },
      bagTier: 1, bag: [], nades: 1, stuns: 1, smokes: 1, knives: 2, streak: null, streaks: [], perk: null, satchel: false, sensor: false, sensorAt: 0, token: false, stunnedUntil: 0, selfRevive: false, mask: 0, kills: 0, damage: 0,
      reloadT: 0, plateT: 0, nextShot: 0, fireUntil: 0, lastDamage: -99, lastHurtBy: null,
      downHp: 0, downedBy: null, reviveP: 0, reviver: null, selfReviving: false,
      gulagUsed: false, gulag: null, gulagAt: 0, history: [], tpSeq: 0, lastMoveT: 0, budget: 8, diedAt: 0,
      contractsDone: 0, personality: personalityFor(this.nextId), radioAt: 0, palette: Math.floor(this.rand() * 4), charType: ['male', 'female', 'other'][Math.floor(this.rand() * 3)], chute: Math.floor(this.rand() * 4), pingAt: 0, gulagWins: 0, car: null, seat: 0, ranOverAt: -9, ...extra,
    };
    if (a.bot) {
      a.cash = Math.floor(this.rand() * 20) * 100;
      initBot(this, a);
    }
    squad.members.push(a);
    this.actors.push(a);
    this.byId.set(a.id, a);
    return a;
  }

  lateJoin(c) {
    let squad = null;
    if (this.squadSize > 1) squad = this.squads.find((s) => s.human && s.members.some((m) => isBot(m) && m.state === ST.PLANE));
    let bot = squad?.members.find((m) => isBot(m) && m.state === ST.PLANE);
    if (!bot) bot = this.actors.find((m) => isBot(m) && m.state === ST.PLANE && !m.squad.human);
    if (!bot) { send(c, { t: 'busy', room: this.room }); return; }
    bot.name = c.name;
    if (c.look) Object.assign(bot, c.look);
    bot.bot = false;
    bot.client = c;
    bot.ai = null;
    bot.cash = 0;
    bot.squad.human = true;
    c.actor = bot;
    this.sendStart(c);
  }

  sendStart(c, resumed = false) {
    const a = c.actor;
    send(c, {
      t: 'start', resume: (a.resume ??= randomUUID()), resumed,
      drops: this.drops.map((d) => [d.id, r2(d.x), r2(d.y), r2(d.z), r2(Math.max(0, d.landAt - this.time)), d.used.has(a.id) ? 1 : 0]),
      id: a.id, pos: [r2(a.x), r2(a.y), r2(a.z)], state: a.state, yaw: r3(a.yaw), squad: a.squad.id, mode: this.mode, variant: this.variant, mapId: this.mapId, mutator: { id: this.mutator.id, name: this.mutator.name, desc: this.mutator.desc, icon: this.mutator.icon }, plane: this.plane, time: r2(this.time), room: this.room,
      roster: this.actors.map((x) => [x.id, x.name, x.squad.id, x.palette, x.bot ? 1 : 0, x.charType ?? 'male', x.chute ?? 0]),
      loot: [...this.loot.values()].map(packLoot),
      crates: this.crates.map((cr) => [cr.id, r2(cr.x), r2(cr.y), r2(cr.z), cr.open ? 1 : 0]),
      contracts: this.contracts.filter((k) => !k.taken).map((k) => [k.id, r2(k.x), r2(k.y), r2(k.z), k.type]),
      cars: this.cars.map(packCar),
      barrels: this.barrels.filter((b) => !b.dead).map((b) => [b.id, r2(b.x), r2(b.y), r2(b.z)]),
      brokenWindows: [...this.world.brokenWindows],
    });
  }

  // ---------- events ----------
  emit(ev) { for (const c of this.clients) c.out.push(ev); }
  toSquad(squad, ev) { for (const m of squad.members) if (m.client) m.client.out.push(ev); }
  toActor(a, ev) { if (a.client) a.client.out.push(ev); }
  notify(a, text, kind = 'info') { this.toActor(a, { e: 'note', text, kind }); }

  // ---------- NPCs & bot radio (local dialogue, no external API) ----------
  radio(a, trigger, force = false) {
    if (!a?.bot || !a.squad?.human || this.time < (a.radioAt ?? 0) || (!force && this.time < this.radioAt)) return false;
    const text = radioLine(a.personality, trigger, this.rand);
    if (!text) return false;
    a.radioAt = this.time + 18; this.radioAt = this.time + 7;
    for (const m of a.squad.members) if (m.client) send(m.client, { t: 'chat', from: `[RADIO] ${a.name}`, text });
    return true;
  }
  updateRadio(dt) {
    this.radioAcc += dt;
    if (this.radioAcc < 4 || this.variant === 'tdm' || this.variant === 'arena') return;
    this.radioAcc = 0;
    for (const s of this.squads) {
      if (!s.human) continue;
      const bot = s.members.find((m) => m.bot && m.state === ST.GROUND);
      if (!bot) continue;
      const z = this.zone;
      const trigger = s.contract ? 'contract' : (z.stage !== 'idle' && Math.hypot(bot.x - z.x, bot.z - z.z) > z.r - 18) ? 'zone' : bot.plates < 2 ? 'loot' : null;
      if (trigger && this.rand() < 0.55) this.radio(bot, trigger);
    }
  }
  npcHere(a) {
    const camp = this.map.adventure?.find((p) => p.id === 'camp');
    if (camp && Math.hypot(a.x - camp.x, a.z - camp.z) < 7 && Math.abs(a.y - this.map.height(camp.x, camp.z)) < 3) return { npc: NPCS[1], place: 'Abandoned Camp' };
    const i = this.map.buyStations.findIndex((b) => this.near(a, b[0], b[1], b[2], 4.2));
    if (i >= 0) return { npc: NPCS[i % NPCS.length], place: 'Buy Station' };
    return null;
  }
  onNpc(a, m) {
    if (!this.canAct(a) || a.gulag) return;
    const here = this.npcHere(a);
    if (!here) return this.notify(a, 'No one to talk to here', 'warn');
    const { npc, place } = here;
    const choice = ['greet', ...NPC_CHOICES.map((c) => c.id)].includes(m.choice) ? m.choice : 'greet';
    let text = npc.greeting;
    if (choice === 'intel') {
      const cost = ECONOMY.npc.intelCost;
      const crate = this.crates.filter((c) => !c.open).sort((x, y) => Math.hypot(x.x - a.x, x.z - a.z) - Math.hypot(y.x - a.x, y.z - a.z))[0];
      if (!crate) text = 'Every crate I know is already open. Save your cash.';
      else if (a.cash < cost) text = `Intel costs $${cost}. You are short, operator.`;
      else {
        a.cash -= cost;
        const d = Math.round(Math.hypot(crate.x - a.x, crate.z - a.z));
        text = `Unopened supply crate marked, about ${d}m. Do not walk straight at it.`;
        this.toSquad(a.squad, { e: 'ping', from: npc.name, fi: a.id, p: [r2(crate.x), r2(crate.y + 1), r2(crate.z)], kind: 'loot', label: 'NPC INTEL: CRATE' });
      }
    } else if (choice === 'supplies') {
      const cost = ECONOMY.npc.supplyCost;
      const needSlots = (a.bag.some((s) => s.kind === 'med' && s.n < 3) ? 0 : 1) + (a.bag.some((s) => s.kind === 'plates' && s.n <= 3) ? 0 : 1);
      if (a.cash < cost) text = `Field supplies are $${cost}. Contracts pay, if you are brave.`;
      else if (this.bagUsed(a) + needSlots > this.bagCap(a)) text = 'Your bag is full. Drop something or upgrade the bag first.';
      else if (this.bagAdd(a, { kind: 'plates', n: 2 }) && this.bagAdd(a, { kind: 'med', n: 1 })) { a.cash -= cost; text = 'Two plates and a medkit in your bag. Use them before the final circle.'; }
      else text = 'Cannot pack that. Check your bag.';
    } else if (choice === 'rumor') {
      text = npcRumor({ mutator: this.mutator, zonePhase: this.zone.phase, alive: this.actors.filter((x) => x.state !== ST.DEAD).length, mapName: this.map.theme?.name ?? 'the island' });
    } else if (choice === 'leave') text = 'Stay alive. Dead customers never tip.';
    this.toActor(a, { e: 'npc', npc: { name: npc.name, role: npc.role, place }, text, choices: NPC_CHOICES, cash: a.cash });
  }

  // ---------- loot ----------
  lootKey(x, z) { return (Math.floor(x / 8) + 2048) * 8192 + (Math.floor(z / 8) + 2048); }

  addLoot(item, silent) {
    item.id = this.nextLoot++;
    this.loot.set(item.id, item);
    const k = this.lootKey(item.x, item.z);
    let set = this.lootGrid.get(k);
    if (!set) this.lootGrid.set(k, (set = new Set()));
    set.add(item);
    if (!silent) this.emit({ e: 'loot+', l: packLoot(item) });
    return item;
  }

  removeLoot(item) {
    if (!this.loot.delete(item.id)) return;
    this.lootGrid.get(this.lootKey(item.x, item.z))?.delete(item);
    this.emit({ e: 'loot-', id: item.id });
  }

  lootNear(x, z, radius) {
    const out = [];
    const n = Math.ceil(radius / 8);
    for (let ix = -n; ix <= n; ix++) {
      for (let iz = -n; iz <= n; iz++) {
        const set = this.lootGrid.get(this.lootKey(x + ix * 8, z + iz * 8));
        if (set) for (const l of set) if (Math.hypot(l.x - x, l.z - z) <= radius) out.push(l);
      }
    }
    return out;
  }

  rollRarity(boost = 0) {
    const r = this.rand() + boost;
    const rr = r + (this.mutator?.rarityBoost ?? 0); return rr > 1.04 ? 4 : rr > 0.92 ? 3 : rr > 0.72 ? 2 : rr > 0.42 ? 1 : 0;
  }

  rollWeapon(boost) {
    const r = this.rand();
    const id = r < 0.2 ? 'ar' : r < 0.3 ? 'burst' : r < 0.44 ? 'smg' : r < 0.52 ? 'tacsmg' : r < 0.63 ? 'shotgun' : r < 0.69 ? 'autosg' : r < 0.79 ? 'lmg' : r < 0.88 ? 'dmr' : r < 0.96 ? 'sniper' : 'pistol';
    return { wid: id, rarity: this.rollRarity(boost), ammo: WEAPONS[id].mag };
  }

  spawnRandomLoot(x, y, z, silent, initial, tier) {
    const hot = tier === 'hot' || Math.hypot(x - 10, z - 5) < 80; // downtown = best loot
    if (this.rand() < (hot ? 0.05 : 0.025)) { this.addLoot({ type: 'bag', n: hot && this.rand() < 0.45 ? 3 : 2, x, y, z }, silent); return; }
    if (this.rand() < 0.045) { this.addLoot({ type: 'med', n: 1, x, y, z }, silent); return; }
    if (this.rand() < (hot ? 0.16 : 0.07)) { const ids = Object.keys(ATTACHMENTS); this.addLoot({ type: 'att', att: ids[Math.floor(this.rand() * ids.length)], x, y, z }, silent); return; }
    const r = this.rand();
    if (r < 0.36) this.addLoot({ type: 'w', x, y, z, ...this.rollWeapon(hot ? 0.22 : 0) }, silent);
    else if (r < 0.57) this.addLoot({ type: 'cash', x, y, z, n: Math.round(100 * (2 + Math.floor(this.rand() * 9)) * this.mutator.cashMult) }, silent);
    else if (r < 0.72) this.addLoot({ type: 'plates', x, y, z, n: 1 + Math.floor(this.rand() * 3) }, silent);
    else if (r < 0.9) this.addLoot({ type: 'ammo', x, y, z, at: AMMO_TYPES[Math.floor(this.rand() * 4)] }, silent);
    else if (r < 0.925) this.addLoot({ type: 'nade', x, y, z }, silent);
    else if (r < 0.94) this.addLoot({ type: 'equip', eq: ['stun','smoke','knife'][Math.floor(this.rand()*3)], x, y, z }, silent);
    else if (r < 0.962) this.addLoot({ type: 'mask', x, y, z }, silent);
    else if (r < 0.978 || !initial) this.addLoot({ type: 'revive', x, y, z }, silent);
    else this.addLoot({ type: 'streak', x, y, z, s: this.rand() < 0.5 ? 'uav' : 'cluster' }, silent);
  }

  scatter(x, y, z, items) {
    const base = this.rand() * 6.28;
    items.forEach((it, i) => {
      const a = base + (i / items.length) * 6.28;
      let px = x + Math.cos(a) * 1.25, pz = z + Math.sin(a) * 1.25;
      // keep drops on the reachable side of walls
      if (!this.world.los(x, y + 0.6, z, px, y + 0.6, pz)) { px = x + Math.cos(a) * 0.25; pz = z + Math.sin(a) * 0.25; }
      const g = this.world.groundBelow(px, y + 0.8, pz, 0.1, 40);
      this.addLoot({ ...it, x: px, y: (g ?? y) + 0.05, z: pz });
    });
  }

  openCrate(a, cr) {
    if (cr.open) return;
    cr.open = true;
    this.emit({ e: 'crate', id: cr.id });
    const w = this.rollWeapon(0.18);
    const items = [
      { type: 'w', ...w },
      { type: 'cash', n: Math.round(100 * (6 + Math.floor(this.rand() * 12)) * this.mutator.cashMult) },
      { type: 'plates', n: 2 + Math.floor(this.rand() * 2) },
      { type: 'ammo', at: WEAPONS[w.wid].ammo },
    ];
    const r = this.rand();
    if (r < 0.1) items.push({ type: 'streak', s: ['uav', 'airstrike', 'cluster'][Math.floor(this.rand() * 3)] });
    else if (r < 0.16) items.push({ type: 'revive' });
    else if (r < 0.22) items.push({ type: 'mask' });
    else if (r < 0.30) items.push({ type: 'nade' });
    else if (r < 0.36) items.push({ type: ['satchel','sensor','token'][Math.floor(this.rand()*3)] });
    else if (r < 0.44) items.push({ type: 'bag', n: this.rand() < 0.35 ? 3 : 2 });
    else if (r < 0.52) items.push({ type: 'med', n: 1 });
    if (this.mutator.crateBonus) items.push(this.rand() < 0.5 ? { type: 'cash', n: 500 } : { type: 'plates', n: 2 });
    this.scatter(cr.x, cr.y, cr.z, items);
  }

  bagCap(a) { return BAGS[a.bagTier ?? 1]?.cap ?? 8; }
  bagUsed(a) { return (a.bag ?? []).length; }
  bagSpeed(a) { return 1 - 0.07 * Math.min(1, this.bagUsed(a) / Math.max(1, this.bagCap(a))); }
  bagAdd(a, item) {
    a.bag ??= [];
    const max = BAG_STACK[item.kind] ?? 1;
    let left = item.n ?? 1;
    for (const s of a.bag) if (s.kind === item.kind && s.sub === item.sub && s.n < max) { const take = Math.min(max - s.n, left); s.n += take; left -= take; if (!left) return true; }
    while (left > 0) {
      if (a.bag.length >= this.bagCap(a)) return false;
      const take = Math.min(max, left); a.bag.push({ kind: item.kind, sub: item.sub ?? null, n: take }); left -= take;
    }
    return true;
  }
  bagTake(a, kind, sub, want) {
    let got = 0;
    for (let i = (a.bag?.length ?? 0) - 1; i >= 0 && got < want; i--) {
      const s = a.bag[i]; if (s.kind !== kind || (sub !== undefined && s.sub !== sub)) continue;
      const take = Math.min(s.n, want - got); s.n -= take; got += take; if (s.n <= 0) a.bag.splice(i, 1);
    }
    return got;
  }
  useBagItem(a, i) {
    const s = a.bag?.[i]; if (!s || a.state !== ST.GROUND) return false;
    if (s.kind === 'med') { if (a.health >= PLAYER.maxHealth) return false; a.health = Math.min(PLAYER.maxHealth, a.health + 75); }
    else if (s.kind === 'plates') { const cap = a.satchel || a.perk === 'fieldmedic' ? 12 : PLAYER.maxPlates; if (a.plates >= cap) return false; const take = Math.min(s.n, cap - a.plates); a.plates += take; s.n -= take; if (s.n > 0) { this.notify(a, `Moved ${take} plates from bag`, 'good'); return true; } }
    else if (s.kind === 'ammo') { if (a.res[s.sub] >= AMMO_MAX[s.sub]) return false; const take = Math.min(s.n, AMMO_MAX[s.sub] - a.res[s.sub]); a.res[s.sub] += take; s.n -= take; if (s.n > 0) { this.notify(a, `Moved ${take} ${s.sub} ammo from bag`, 'good'); return true; } }
    else if (s.kind === 'equip') { const key = { frag: 'nades', stun: 'stuns', smoke: 'smokes', knife: 'knives' }[s.sub]; const cap = s.sub === 'knife' ? 4 : 3; if (!key || a[key] >= cap) return false; a[key]++; }
    else if (s.kind === 'att') { const w = a.weapons[a.cur]; if (!w) return false; const old = attachToWeapon(w, s.sub); if (old === null) return false; if (old) { s.sub = old; this.notify(a, `${ATTACHMENTS[old].name} returned to bag`, 'good'); return true; } }
    else return false;
    a.bag.splice(i, 1); this.notify(a, 'Used item from bag', 'good'); return true;
  }
  dropBagItem(a, i) {
    const s = a.bag?.[i]; if (!s || a.state !== ST.GROUND) return false;
    const loot = s.kind === 'plates' ? { type: 'plates', n: s.n } : s.kind === 'med' ? { type: 'med', n: s.n } : s.kind === 'ammo' ? { type: 'ammo', at: s.sub, n: s.n } : s.kind === 'att' ? { type: 'att', att: s.sub } : s.sub === 'frag' ? { type: 'nade' } : { type: 'equip', eq: s.sub };
    a.bag.splice(i, 1);
    this.addLoot({ ...loot, x: a.x + Math.sin(a.yaw) * -1.2, y: a.y + 0.05, z: a.z + Math.cos(a.yaw) * -1.2 });
    return true;
  }
  botBagUse(a) {
    if (!a.bag?.length) return;
    if (a.health < 75) { const i = a.bag.findIndex((s) => s.kind === 'med'); if (i >= 0) this.useBagItem(a, i); }
    if (a.plates < 2) { const i = a.bag.findIndex((s) => s.kind === 'plates'); if (i >= 0) this.useBagItem(a, i); }
    const w = a.weapons[a.cur];
    if (w && a.res[WEAPONS[w.id].ammo] < WEAPONS[w.id].mag) { const i = a.bag.findIndex((s) => s.kind === 'ammo' && s.sub === WEAPONS[w.id].ammo); if (i >= 0) this.useBagItem(a, i); }
  }

  pickup(a, l, manual) {
    if (!this.loot.has(l.id)) return false;
    let label = '';
    switch (l.type) {
      case 'cash': a.cash += l.n; label = `+$${l.n}`; break;
      case 'bag': {
        const tier = Math.min(3, Math.max(1, l.n ?? 2));
        if (tier <= (a.bagTier ?? 1) && !manual) return false;
        if (tier === (a.bagTier ?? 1)) return false;
        const old = a.bagTier ?? 1; a.bagTier = tier;
        if (old > 1) this.addLoot({ type: 'bag', n: old, x: a.x, y: a.y + 0.05, z: a.z });
        label = `${BAGS[tier].name} Lv${tier} · ${BAGS[tier].cap} slots [Tab]`; break;
      }
      case 'med':
        if (this.bagAdd(a, { kind: 'med', n: l.n ?? 1 })) label = `Medkit in bag (${this.bagUsed(a)}/${this.bagCap(a)})`;
        else return false;
        break;
      case 'plates': {
        const cap = a.satchel || a.perk === 'fieldmedic' ? 12 : PLAYER.maxPlates;
        const take = Math.max(0, Math.min(l.n, cap - a.plates)); a.plates += take;
        const left = l.n - take;
        if (left > 0 && !this.bagAdd(a, { kind: 'plates', n: left })) { a.plates -= take; return false; }
        label = left ? `+${take} plates, ${left} in bag` : `+${l.n} Armor Plate${l.n > 1 ? 's' : ''}`; break;
      }
      case 'ammo': {
        const pack = l.n ?? AMMO_PACK[l.at];
        const take = Math.max(0, Math.min(pack, AMMO_MAX[l.at] - a.res[l.at])); a.res[l.at] += take;
        const left = pack - take;
        if (left > 0 && !this.bagAdd(a, { kind: 'ammo', sub: l.at, n: left })) { a.res[l.at] -= take; return false; }
        label = left ? `+${take} ammo, ${left} in bag` : `+${pack} ${l.at.toUpperCase()} ammo`; break;
      }
      case 'att': {
        const w = a.weapons[a.cur];
        if (w) { const old = attachToWeapon(w, l.att); if (old !== null) { label = `${ATTACHMENTS[l.att].name} attached${old ? ` · ${ATTACHMENTS[old].name} dropped` : ''}`; if (old) this.addLoot({ type: 'att', att: old, x: a.x, y: a.y + 0.05, z: a.z }); break; } }
        if (!this.bagAdd(a, { kind: 'att', sub: l.att, n: 1 })) return false;
        label = `${ATTACHMENTS[l.att].name} in bag`;
        break;
      }
      case 'nade':
        if (a.nades < 3) { a.nades++; label = '+1 Frag'; }
        else if (this.bagAdd(a, { kind: 'equip', sub: 'frag', n: 1 })) label = 'Frag in bag';
        else return false;
        break;
      case 'equip':
        const key = { stun: 'stuns', smoke: 'smokes', knife: 'knives' }[l.eq]; const cap = l.eq === 'knife' ? 4 : 3;
        if (a[key] < cap) { a[key]++; label = `+1 ${l.eq}`; }
        else if (this.bagAdd(a, { kind: 'equip', sub: l.eq, n: 1 })) label = `${l.eq} in bag`;
        else return false;
        break;
      case 'satchel': if (a.satchel) return false; a.satchel = true; a.plates = Math.min(12, a.plates + 4); label = 'Armor Satchel'; break;
      case 'sensor': if (a.sensor) return false; a.sensor = true; label = 'Pulse Sensor [N]'; break;
      case 'token': if (a.token) return false; a.token = true; label = 'Redeploy Token'; break;
      case 'revive':
        if (a.selfRevive) return false;
        a.selfRevive = true; label = 'Self-Revive Kit'; break;
      case 'mask':
        if (a.mask > (manual ? 11 : 0)) return false;
        a.mask = 12; label = 'Gas Mask'; break;
      case 'streak':
        a.streaks ??= a.streak ? [a.streak] : [];
        if (a.streaks.length >= 3) return false;
        a.streaks.push(l.s); a.streak = a.streaks[0]; label = 'Killstreak acquired [Shift+3 cycle]'; break;
      case 'w': {
        if (!manual) return false;
        let slot = a.weapons.findIndex((w) => !w);
        if (slot < 0) slot = a.cur;
        const old = a.weapons[slot];
        if (old) this.addLoot({ type: 'w', ...weaponLoot(old), x: a.x, y: a.y + 0.05, z: a.z });
        a.weapons[slot] = { id: l.wid, rarity: l.rarity, ammo: l.ammo, att: l.att ?? [] };
        a.cur = slot;
        a.reloadT = 0;
        const ammo = WEAPONS[l.wid].ammo;
        a.res[ammo] = Math.min(AMMO_MAX[ammo], a.res[ammo] + WEAPONS[l.wid].mag);
        label = `${RARITY[l.rarity].name} ${WEAPONS[l.wid].name}`;
        break;
      }
      default: return false;
    }
    this.removeLoot(l);
    this.toActor(a, { e: 'pickup', type: l.type, label });
    return true;
  }

  dropDeathLoot(a) {
    const items = [];
    for (const w of a.weapons) if (w && !(w.id === 'pistol' && w.rarity === 0)) items.push({ type: 'w', ...weaponLoot(w) });
    if (a.cash > 0) items.push({ type: 'cash', n: a.cash });
    if (a.plates > 0 || a.bot) items.push({ type: 'plates', n: Math.max(a.plates, 2) });
    const main = a.weapons[a.cur] ?? a.weapons[0];
    if (main) items.push({ type: 'ammo', at: WEAPONS[main.id].ammo });
    for (const s of a.streaks ?? []) items.push({ type: 'streak', s });
    if (a.sensor) items.push({ type: 'sensor' }); if (a.satchel) items.push({ type: 'satchel' });
    if (a.selfRevive) items.push({ type: 'revive' });
    if ((a.bagTier ?? 1) > 1) items.push({ type: 'bag', n: a.bagTier });
    for (const s of a.bag ?? []) items.push(s.kind === 'plates' ? { type: 'plates', n: s.n } : s.kind === 'med' ? { type: 'med', n: s.n } : s.kind === 'ammo' ? { type: 'ammo', at: s.sub, n: s.n } : s.kind === 'att' ? { type: 'att', att: s.sub } : s.sub === 'frag' ? { type: 'nade' } : { type: 'equip', eq: s.sub });
    a.cash = 0;
    a.plates = 0;
    a.streak = null; a.streaks = []; a.sensor = false; a.satchel = false;
    a.selfRevive = false; a.bag = []; a.bagTier = 1;
    a.weapons = [{ id: 'pistol', rarity: 0, ammo: WEAPONS.pistol.mag }, null];
    a.cur = 0;
    if (items.length) this.scatter(a.x, a.y, a.z, items);
  }

  // ---------- combat ----------
  canAct(a) {
    if (a.car) return false;
    if (a.state === ST.GULAG) return a.gulag && a.gulag.t > 3;
    return a.state === ST.GROUND;
  }

  hittable(a, t) {
    if (t === a) return false;
    if (t.state !== ST.GROUND && t.state !== ST.DOWNED && t.state !== ST.CHUTE && t.state !== ST.FREEFALL && t.state !== ST.GULAG) return false;
    if (a.squad === t.squad) return false;
    if ((this.variant === 'tdm' || this.variant === 'arena') && a.team === t.team) return false;
    if (a.gulag || t.gulag) return a.gulag === t.gulag;
    return true;
  }

  // where the target was at time `at`, interpolated like the shooter saw it
  rewind(t, at) {
    const h = t.history;
    for (let i = h.length - 1; i >= 0; i--) {
      const p = h[i], q = h[i + 1];
      if (p[0] > at) continue;
      if (!q || Math.hypot(q[1] - p[1], q[3] - p[3]) > 8) return p;
      const k = Math.min(1, (at - p[0]) / (q[0] - p[0] || 1));
      return [at, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k, p[3] + (q[3] - p[3]) * k];
    }
    return null;
  }

  breakWindow(win, by) {
    if (!win || this.world.brokenWindows.has(win.id)) return false;
    this.world.breakWindow(win.id);
    this.emit({ e: 'window', id: win.id, p: [r2(win.cx), r2(win.cy), r2(win.cz)] });
    return true;
  }

  fireWeapon(a, w, o, dirs, rt) {
    const def = weaponStats(w.id, w.att ?? []);
    w.ammo--;
    a.fireUntil = this.time + 0.12;
    a.plateT = 0;
    const ends = [];
    const hits = new Map();
    const carHits = new Map();
    const falloff = (d) => { const [r0, r1] = def.range; return d <= r0 ? 1 : d >= r1 ? def.min : 1 - ((d - r0) / (r1 - r0)) * (1 - def.min); };
    const maxR = def.scope ? 700 : def.range[1] * 2.2;
    for (const d0 of dirs) {
      // Long-range rounds follow a shallow gravity arc. Collision is tested
      // in 25 m segments along that arc, so drop affects walls, cars and
      // operators consistently instead of being a visual-only effect.
      let best = maxR, target = null, head = false, car = null, end = null;
      const vel = def.velocity ?? 0, dropK = def.drop ?? 0;
      for (let s0 = 0; s0 < maxR && !end; s0 += 25) {
        const segLen = Math.min(25, maxR - s0);
        const t0 = vel ? s0 / vel : 0;
        const so = [o[0] + d0[0] * s0, o[1] + d0[1] * s0 - dropK * 4.9 * t0 * t0, o[2] + d0[2] * s0];
        let d = [d0[0], d0[1] - (vel ? dropK * 9.8 * t0 / vel : 0), d0[2]];
        const dl = Math.hypot(...d) || 1; d = d.map((v) => v / dl);
        const wall = this.world.raycast(so[0], so[1], so[2], d[0], d[1], d[2], segLen);
        const pane = this.world.windowHit(so[0], so[1], so[2], d[0], d[1], d[2], wall ? wall.t : segLen);
        if (pane) this.breakWindow(pane.window, a);
        let segBest = wall ? wall.t : segLen, segTarget = null, segHead = false, segCar = null;
        for (const k of this.cars) {
          const h = a.gulag ? null : rayCar(k, so[0], so[1], so[2], d[0], d[1], d[2], segBest);
          if (h !== null && h < segBest) { segBest = h; segCar = k; }
        }
        for (const t of this.actors) {
          if (t.car || !this.hittable(a, t)) continue;
          const past = this.rewind(t, rt);
          const px = past ? past[1] : t.x, py = past ? past[2] : t.y, pz = past ? past[3] : t.z;
          const along = (px - so[0]) * d[0] + (py + 0.9 - so[1]) * d[1] + (pz - so[2]) * d[2];
          if (along < -1 || along > segBest + 2) continue;
          const h = hitActor(so[0], so[1], so[2], d[0], d[1], d[2], px, py, pz, t.h, t.state === ST.DOWNED);
          if (h && h.t < segBest) { segBest = h.t; segTarget = t; segHead = h.head; }
        }
        if (wall || segTarget || segCar || s0 + segLen >= maxR) {
          best = s0 + segBest; target = segTarget; head = segHead; car = segCar;
          end = [so[0] + d[0] * segBest, so[1] + d[1] * segBest, so[2] + d[2] * segBest];
        }
      }
      ends.push([r2(end[0]), r2(end[1]), r2(end[2]), target ? 1 : car ? 2 : 0]);
      if (car && !target) {
        const dmg = def.dmg * RARITY[w.rarity].mult * falloff(best) * CAR_BULLET * (a.bot ? this.diff.dmgScale : 1);
        carHits.set(car, (carHits.get(car) ?? 0) + dmg);
      }
      if (target) {
        let dmg = def.dmg * RARITY[w.rarity].mult * falloff(best) * (head ? def.head : 1);
        if (a.bot) dmg *= isBot(target) ? (this.variant === 'arena' || this.variant === 'tdm' ? 0.6 : this.time < 430 ? 0.2 : this.time < 700 ? 0.3 : 0.48) : this.diff.dmgScale;
        const acc = hits.get(target) ?? { dmg: 0, head: false, dist: best };
        acc.dmg += dmg;
        acc.head ||= head;
        hits.set(target, acc);
      }
    }
    const ev = { e: 'shot', id: a.id, w: w.id, o: o.map(r2), ends };
    for (const c of this.clients) {
      const v = c.actor;
      if (c.actor !== a && (!v || Math.hypot(v.x - a.x, v.z - a.z) < 420)) c.out.push(ev);
    }
    if (!def.quiet) botHear(this, a);
    for (const end of ends) for (const b of this.barrels ?? []) {
      if (!b.dead && Math.hypot(end[0] - b.x, end[1] - (b.y + 0.5), end[2] - b.z) < 0.8) {
        b.dead = true; this.emit({ e: 'barrel', id: b.id, p: [r2(b.x), r2(b.y + 0.5), r2(b.z)] });
        this.explode(b.x, b.y + 0.5, b.z, 6, 140, a, 'barrel');
      }
    }
    for (const [t, h] of hits) this.damage(t, h.dmg, a, { weapon: w.id, head: h.head, dist: Math.round(h.dist) });
    for (const [car, dmg] of carHits) {
      if (car.dead) continue;
      this.toActor(a, { e: 'carhit' });
      this.damageCar(car, dmg, a);
    }
  }

  damage(t, amount, by, info = {}) {
    if (this.variant === 'training' && !t.bot) return; // range operator is invulnerable
    if (t.state === ST.DEAD || t.state === ST.PLANE || t.state === ST.GULAG_WAIT) return;
    if (by && by !== t && (by.squad === t.squad || ((this.variant === 'tdm' || this.variant === 'arena') && by.team === t.team))) return;
    if (t.state === ST.GULAG && t.gulag.t < 3) return;
    t.lastDamage = this.time;
    if (by && by !== t) t.lastHurtBy = by;
    const dealt = Math.min(amount, t.state === ST.DOWNED ? t.downHp : t.health + (info.gas || info.fall ? 0 : t.armor));
    let armorBroke = false, armorHit = false;
    if (t.state === ST.DOWNED) {
      t.downHp -= amount;
    } else {
      let left = amount;
      if (!info.gas && !info.fall && t.armor > 0) {
        const soaked = Math.min(t.armor, left);
        t.armor -= soaked;
        left -= soaked;
        armorHit = soaked > 0;
        if (t.armor <= 0.01) { t.armor = 0; armorBroke = true; }
      }
      t.health -= left;
    }
    const down = t.state !== ST.DOWNED && t.health <= 0;
    const dead = t.state === ST.DOWNED && t.downHp <= 0;
    let killed = dead, knocked = false;
    if (down) {
      const helpers = this.variant !== 'tdm' && this.variant !== 'arena' && this.variant !== 'training' && t.squad.members.some((m) => m !== t && UP_STATES.has(m.state));
      if (t.state !== ST.GULAG && t.state !== ST.FREEFALL && t.state !== ST.CHUTE && (helpers || t.selfRevive)) knocked = true;
      else killed = true;
    }
    if (by && by !== t) {
      by.damage += dealt;
      this.toActor(by, { e: 'hit', id: t.id, weapon: info.weapon ?? null, dmg: Math.round(amount), head: !!info.head, armor: armorHit, broke: armorBroke, kill: killed, knock: knocked });
    }
    if (!info.gas) this.toActor(t, { e: 'hurt', from: by ? [r2(by.x), r2(by.z)] : null, dmg: Math.round(amount), armor: armorHit, broke: armorBroke });
    if (knocked) this.down(t, by, info);
    else if (killed) this.kill(t, by, info);
  }

  down(t, by, info) {
    t.state = ST.DOWNED;
    this.leaveCar(t);
    t.health = 1;
    t.armor = 0;
    t.downHp = 100;
    t.downedBy = by;
    t.reloadT = 0;
    t.plateT = 0;
    t.reviveP = 0;
    t.reviver = null;
    t.selfReviving = false;
    t.flags = 0;
    this.emit({ e: 'feed', a: by?.name, ai: by?.id, b: t.name, bi: t.id, w: info.weapon, head: info.head, knock: true });
    this.toSquad(t.squad, { e: 'note', text: `${t.name} is down!`, kind: 'warn' });
    if (t.bot) this.radio(t, 'down', true);
    this.checkSquad(t.squad);
  }

  gulagAllowed(t) {
    if (this.variant === 'tdm' || this.variant === 'arena') return false;
    return !isBot(t) && !t.gulagUsed && !t.gulag && this.zone.phase < 4 && this.aliveSquads().length > 3;
  }

  kill(t, by, info) {
    if (t.state === ST.DEAD || t.state === ST.GULAG_WAIT) return;
    if (this.variant === 'training' && t.bot) {
      const killer = by && by !== t ? by : t.downedBy;
      if (killer && killer !== t) { killer.kills++; killer.squad.kills++; }
      this.emit({ e: 'feed', a: killer?.name, ai: killer?.id, b: t.name, bi: t.id, w: info.weapon, head: info.head });
      this.emit({ e: 'death', id: t.id, p: [r2(t.x), r2(t.y), r2(t.z)] });
      t.state = ST.DEAD; t.diedAt = this.time; t.health = 0; t.armor = 0; t.flags = 0; t.respawnAt = this.time + 2;
      return;
    }
    const killer = by && by !== t ? by : t.downedBy;
    this.emit({ e: 'feed', a: killer?.name, ai: killer?.id, b: t.name, bi: t.id, w: info.weapon, head: info.head, gas: info.gas, gulag: t.state === ST.GULAG });
    if (t.state === ST.GULAG) {
      this.endGulag(t.gulag, t.gulag.fighters.find((f) => f !== t));
      return;
    }
    this.leaveCar(t);
    if (killer && killer !== t) {
      killer.kills++;
      killer.squad.kills++;
      if (killer.bot) this.radio(killer, 'kill');
      if (t.squad.id > 0 && t.squad.members.every((m) => m === t || m.state === ST.DEAD)) this.toSquad(killer.squad, { e: 'announce', text: 'SQUAD WIPED', sub: `${killer.name} finished the squad`, voice: 'Enemy squad wiped' });
      t.killedBy = killer; t.killedWith = info.weapon ?? null; t.killedHead = !!info.head; t.killedDist = info.dist ?? null;
    }
    if ((this.variant === 'tdm' || this.variant === 'arena') && killer && killer !== t) this.tdmScore[killer.team]++;
    if (this.variant !== 'tdm' && this.variant !== 'arena') this.dropDeathLoot(t);
    this.emit({ e: 'death', id: t.id, p: [r2(t.x), r2(t.y), r2(t.z)] });
    t.state = ST.DEAD;
    t.diedAt = this.time;
    t.health = 0;
    t.armor = 0;
    t.reviver = null;
    t.selfReviving = false;
    t.downedBy = null;
    t.flags = 0;
    if (this.variant === 'tdm' || this.variant === 'arena') t.respawnAt = this.time + 3;
    if (this.gulagAllowed(t)) {
      t.state = ST.GULAG_WAIT;
      t.gulagUsed = true;
      t.gulagAt = this.time + 4;
      this.toActor(t, { e: 'captured' });
    } else if (t.client) {
      this.toActor(t, { e: 'died', by: killer?.id ?? null, byName: killer?.name ?? null, weapon: info.weapon ?? null, head: !!info.head, dist: info.dist ?? null });
    }
    this.checkSquad(t.squad);
  }

  checkSquad(squad) {
    const anyUp = squad.members.some((m) => UP_STATES.has(m.state));
    if (!anyUp) {
      for (const m of squad.members) if (m.state === ST.DOWNED && !m.selfRevive) this.kill(m, null, {});
    }
    if (!squad.placement && squad.id > 0 && !this.squadAlive(squad)) {
      squad.placement = this.aliveSquads().length + 1;
      this.toSquad(squad, { e: 'eliminated', placement: squad.placement });
    }
  }

  squadAlive(s) { return s.members.some((m) => m.state !== ST.DEAD); }
  aliveSquads() { return this.squads.filter((s) => this.squadAlive(s)); }

  revive(t) {
    t.state = ST.GROUND;
    t.health = 75;
    t.downHp = 0;
    t.reviveP = 0;
    t.downedBy = null;
    t.lastDamage = this.time;
    const by = t.reviver;
    t.reviver = null;
    t.selfReviving = false;
    this.toSquad(t.squad, { e: 'note', text: by && by !== t ? `${by.name} revived ${t.name}` : `${t.name} is back up`, kind: 'good' });
  }

  redeploy(t, x, z, y = 130) {
    t.state = ST.FREEFALL;
    t.gulag = null;
    t.health = PLAYER.maxHealth;
    t.armor = 50;
    t.plates = 3;
    t.weapons = [{ id: 'smg', rarity: 1, ammo: WEAPONS.smg.mag }, { id: 'pistol', rarity: 0, ammo: WEAPONS.pistol.mag }];
    t.cur = 0;
    t.res = { light: 130, rifle: 0, shell: 0, sniper: 0 };
    t.nades = 1;
    t.reloadT = 0;
    t.plateT = 0;
    t.flags = 0;
    t.history.length = 0;
    this.teleport(t, x, y, z);
    t.vy = -10;
    if (t.bot && t.ai) t.ai.drop = [x + (this.rand() - 0.5) * 20, z + (this.rand() - 0.5) * 20];
  }

  teleport(a, x, y, z, yaw) {
    a.x = x; a.y = y; a.z = z;
    a.vx = a.vy = a.vz = 0;
    if (yaw !== undefined) a.yaw = yaw;
    a.tpSeq++;
    a.budget = 8;
    a.lastMoveT = this.time;
    this.toActor(a, { e: 'tp', p: [x, y, z], yaw: a.yaw, st: a.state, seq: a.tpSeq });
  }

  jump(a) {
    if (a.state !== ST.PLANE) return;
    if (!isBot(a)) {
      for (const m of a.squad.members) {
        if (!m.bot || m.state !== ST.PLANE || m.ai.lead) continue;
        m.ai.lead = a;
        m.ai.jumpAt = this.planeT() + 0.01 + this.rand() * 0.02;
      }
    }
    const [x, y, z] = this.planePos();
    a.state = ST.FREEFALL;
    this.teleport(a, x + (this.rand() - 0.5) * 6, y - 4, z + (this.rand() - 0.5) * 6);
    a.vy = -8;
  }

  explode(x, y, z, radius, dmg, owner, weapon, skip) {
    for (const win of this.map.windows ?? []) {
      if (Math.hypot(win.cx - x, win.cy - y, win.cz - z) < radius + 2.5) this.breakWindow(win, owner);
    }
    this.emit({ e: 'boom', p: [r2(x), r2(y), r2(z)], r: radius });
    for (const t of this.actors) {
      if (t.car || skip?.includes(t)) continue;
      if (t.state !== ST.GROUND && t.state !== ST.DOWNED && t.state !== ST.CHUTE && t.state !== ST.GULAG) continue;
      if (owner && t !== owner && !this.hittable(owner, t)) continue;
      const cy = t.y + (t.state === ST.DOWNED ? 0.3 : 0.9);
      const d = Math.hypot(t.x - x, cy - y, t.z - z);
      if (d > radius) continue;
      if (!this.world.los(x, y + 0.6, z, t.x, cy + 0.4, t.z) && !this.world.los(x, y + 0.6, z, t.x, cy - 0.5, t.z)) continue;
      let v = dmg * (1 - 0.7 * (d / radius));
      if (owner?.bot && !isBot(t)) v *= this.diff.dmgScale;
      this.damage(t, v, owner, { weapon });
    }
    for (const car of this.cars) {
      const d = Math.max(0, Math.hypot(car.x - x, car.y + 0.7 - y, car.z - z) - 1.5); // the body reaches out from its centre
      // thin metal does badly against explosives
      if (d < radius) this.damageCar(car, dmg * 2.2 * (1 - 0.7 * (d / radius)), owner);
    }
  }

  // ---------- vehicles ----------
  // occupants keep state GROUND; `a.car` and `a.seat` say where they sit
  enterCar(a, car) {
    if (!car || car.dead || a.car || !this.canAct(a) || a.gulag) return false;
    if (Math.abs(car.y - a.y) > 2.4 || distToCar(car, a.x, a.z) > CAR.reach + 0.8) return false;
    // no climbing into a car an enemy is sitting in
    if (car.seats.some((o) => o && o.squad !== a.squad)) return false;
    // bots cannot drive, so they never take the wheel
    const seat = car.seats.indexOf(null, a.bot ? 1 : 0);
    if (seat < 0) return false;
    car.seats[seat] = a;
    car.changed = this.time;
    if (seat === 0) { car.lastDriver = a; car.heard = this.time; }
    Object.assign(a, { car, seat, reloadT: 0, plateT: 0, flags: 0, h: PLAYER.crouchH, budget: 8, lastMoveT: this.time, reviver: null });
    this.sit(a);
    return true;
  }

  sit(a) {
    const [x, y, z] = seatPos(a.car, a.seat);
    a.x = x; a.y = y; a.z = z;
    a.vx = Math.sin(a.car.yaw) * a.car.speed;
    a.vz = Math.cos(a.car.yaw) * a.car.speed;
    a.vy = 0;
  }

  leaveCar(a) {
    const car = a.car;
    if (!car) return;
    car.seats[a.seat] = null;
    car.changed = this.time;
    a.car = null;
    a.h = PLAYER.standH;
    const [x, y, z] = exitSpot(this.world, car, a.seat);
    this.teleport(a, x, y, z);
  }

  damageCar(car, amount, by) {
    if (car.dead || amount <= 0) return;
    // no friendly fire on a car with a squadmate in it
    if (by && car.seats.some((o) => o && o !== by && o.squad === by.squad)) return;
    car.hp = Math.max(0, car.hp - amount);
    car.changed = this.time;
    if (by) car.lastHit = by;
    if (car.hp <= 0) this.destroyCar(car, by ?? car.lastHit);
  }

  destroyCar(car, by) {
    car.dead = true;
    car.speed = 0;
    const riders = car.seats.filter(Boolean);
    for (const a of riders) this.leaveCar(a);
    for (const a of riders) this.damage(a, 220, by && by.squad !== a.squad ? by : null, { weapon: 'car' });
    this.emit({ e: 'cardead', id: car.id });
    this.explode(car.x, car.y + 0.8, car.z, 7, 150, by, 'car', riders);
  }

  runOver(car) {
    const speed = Math.abs(car.speed);
    if (speed < 5) return;
    const by = car.seats[0] ?? car.lastDriver;
    const fx = Math.sin(car.yaw) * Math.sign(car.speed), fz = Math.cos(car.yaw) * Math.sign(car.speed);
    for (const t of this.actors) {
      if (t.car || t.gulag || (t.state !== ST.GROUND && t.state !== ST.DOWNED)) continue;
      if (Math.abs(t.y - car.y) > 1.6 || this.time - t.ranOverAt < 1 || distToCar(car, t.x, t.z) > t.r + 0.3) continue;
      // only what it drives into, never your own squad
      if ((t.x - car.x) * fx + (t.z - car.z) * fz <= 0 || (by && t.squad === by.squad)) continue;
      t.ranOverAt = this.time;
      this.damage(t, (speed - 3) * 15, by, { weapon: 'car' });
    }
  }

  updateCars(dt) {
    for (const car of this.cars) {
      // nobody at the wheel: let it roll to a stop
      if (!car.seats[0] && !car.dead && car.speed !== 0) {
        stepCar(this.world, car, {}, dt, this.cars);
        car.changed = this.time;
      }
      // a driver whose game has frozen is not moving, whatever they last said
      if (car.seats[0] && this.time - car.heard > 0.6) car.speed = 0;
      for (const a of car.seats) if (a) { car.changed = this.time; this.sit(a); }
      this.runOver(car);
    }
    // cars are solid; players sort this out for themselves, bots need doing here
    for (const a of this.actors) {
      if (!a.bot || a.car || a.gulag || (a.state !== ST.GROUND && a.state !== ST.DOWNED)) continue;
      for (const car of this.cars) if (Math.abs(a.x - car.x) < 4 && Math.abs(a.z - car.z) < 4) pushOut(a, car);
    }
  }

  onCar(a, m) {
    if (m.a === 'enter' && Number.isInteger(m.id)) this.enterCar(a, this.cars[m.id]);
    else if (m.a === 'exit' && a.car) this.leaveCar(a);
  }

  // the driver's client runs the car; check it stays within what a car can do
  onDrive(a, m) {
    a.yaw = m.yaw;
    a.pitch = clamp(m.pitch, -1.55, 1.55);
    const car = a.car, c = m.car;
    if (a.seat !== 0 || !Array.isArray(c) || c.length !== 6 || !c.every(Number.isFinite)) return;
    const [x, y, z, yaw, speed, steer] = c;
    const dt = clamp(this.time - a.lastMoveT, 0, 1);
    a.lastMoveT = this.time;
    const max = CAR.maxSpeed + 3;
    a.budget = Math.min(a.budget + dt * max, max * 0.9 + 2);
    const dist = Math.hypot(x - car.x, z - car.z);
    if (dist > a.budget + 1.5 || Math.abs(x) > 320 || Math.abs(z) > 320 || Math.abs(y - car.y) > 3) {
      this.toActor(a, { e: 'carfix', s: packCar(car) });
      return;
    }
    a.budget -= dist;
    car.fuel = Math.max(0, (car.fuel ?? 100) - Math.abs(speed) * dt * 0.06);
    const spd = car.fuel <= 0 ? 0 : clamp(speed, -CAR.maxReverse, CAR.maxSpeed);
    Object.assign(car, { x, y, z, yaw, speed: spd, steer: clamp(steer, -CAR.maxSteer, CAR.maxSteer), changed: this.time, heard: this.time });
    this.sit(a);
    if (Number.isFinite(m.hit) && m.hit > 8) this.damageCar(car, (Math.min(m.hit, 24) - 8) * 14, null);
  }

  // ---------- client messages ----------
  onMessage(c, m) {
    if (this.state === 'lobby') {
      if (m.t === 'ready') { c.ready = !!m.ready; this.sendLobby(); }
      if (m.t === 'start') { this.countdown = Math.min(this.countdown ?? 3, 3); this.sendLobby(); }
      if (m.t === 'chat') this.chat(c, m);
      return;
    }
    if (m.t === 'chat') { this.chat(c, m); return; }
    const a = c.actor;
    if (this.state !== 'playing' || !a) return;
    switch (m.t) {
      case 'mv': this.onMove(a, m); break;
      case 'jump': if (this.planeT() > 0.07) this.jump(a); break;
      case 'fire': this.onFire(a, m); break;
      case 'reload': this.startReload(a); break;
      case 'switch':
        if ((m.slot === 0 || m.slot === 1) && a.weapons[m.slot] && this.canAct(a) && a.cur !== m.slot) { a.cur = m.slot; a.reloadT = 0; a.nextShot = this.time + 0.3; }
        break;
      case 'plate': this.startPlate(a); break;
      case 'use': this.onUse(a, m); break;
      case 'revive': this.onRevive(a, m); break;
      case 'buy': this.onBuy(a, m); break;
      case 'loadout': this.onLoadout(a, m); break;
      case 'streak': this.onStreak(a, m); break;
      case 'nade': this.onNade(a, m); break;
      case 'melee': this.melee(a); break;
      case 'ping': this.onPing(a, m); break;
      case 'equip': this.onEquip(a, m); break;
      case 'knife': this.onKnife(a, m); break;
      case 'finisher': this.finisher(a, m); break;
      case 'sensor': this.onSensor(a); break;
      case 'baguse': this.useBagItem(a, m.i | 0); break;
      case 'bagdrop': this.dropBagItem(a, m.i | 0); break;
      case 'order': this.onOrder(a, m); break;
      case 'npc': this.onNpc(a, m); break;
      case 'streakCycle': if (a.streaks?.length > 1) { a.streaks.push(a.streaks.shift()); a.streak = a.streaks[0]; this.notify(a, `Killstreak: ${a.streak}`, 'good'); } break;
      case 'car': this.onCar(a, m); break;
      case 'spec': a.spectate = this.byId.has(m.id) ? m.id : null; break;
      default: break;
    }
  }

  chat(c, m) {
    const text = String(m.text ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, 90).trim();
    if (!text) return;
    for (const o of this.clients) if (!m.squad || o.actor?.squad === c.actor?.squad) send(o, { t: 'chat', from: (m.squad ? '[SQUAD] ' : '') + c.name, text });
  }

  onMove(a, m) {
    if (m.seq !== a.tpSeq || !finite3(m.p) || !Number.isFinite(m.yaw) || !Number.isFinite(m.pitch)) return;
    const s = a.state;
    if (s !== ST.GROUND && s !== ST.FREEFALL && s !== ST.CHUTE && s !== ST.DOWNED && s !== ST.GULAG) return;
    if (a.car) { this.onDrive(a, m); return; }
    const [x, y, z] = m.p;
    const dt = clamp(this.time - a.lastMoveT, 0, 1);
    a.lastMoveT = this.time;
    const max = s === ST.FREEFALL ? 75 : s === ST.CHUTE ? 34 : s === ST.DOWNED ? 3 : 15;
    a.budget = Math.min(a.budget + dt * max, max * 0.9 + 2);
    const dist = Math.hypot(x - a.x, z - a.z);
    const inBounds = s === ST.GULAG ? Math.abs(x - a.gulag.arena.cx) < 15 && Math.abs(z - a.gulag.arena.cz) < 11 : Math.abs(x) <= 325 && Math.abs(z) <= 325;
    const climb = (s === ST.GROUND || s === ST.GULAG || s === ST.DOWNED) && (y - a.y > Math.max(1.2, dt * 9 + 0.6));
    const inSolid = (s === ST.GROUND || s === ST.GULAG) && !this.world.inWindowOpening(x, y, z) && !this.world.fits(x, y + 0.02, z, a.h, a.r * 0.8);
    if (dist > a.budget + 1.2 || !inBounds || climb || inSolid) {
      this.teleport(a, a.x, a.y, a.z);
      return;
    }
    a.budget -= dist;
    a.vx = dt > 0 ? (x - a.x) / Math.max(dt, 0.02) : 0;
    a.vz = dt > 0 ? (z - a.z) / Math.max(dt, 0.02) : 0;
    a.x = x; a.y = y; a.z = z;
    a.yaw = m.yaw;
    a.pitch = clamp(m.pitch, -1.55, 1.55);
    a.flags = (m.fl | 0) & (FL.CROUCH | FL.SPRINT | FL.SLIDE | FL.ADS | FL.AIR | FL.LEANL | FL.LEANR | FL.TAC);
    a.h = a.flags & (FL.CROUCH | FL.SLIDE) ? PLAYER.crouchH : PLAYER.standH;
    if (s === ST.FREEFALL && m.chute) a.state = ST.CHUTE;
    if (s === ST.FREEFALL || s === ST.CHUTE) {
      const g = this.world.groundBelow(a.x, a.y + 0.5, a.z, a.r, 1.2);
      // deep water counts as landed: players wade at the surface
      if (m.land && (g !== null || a.y <= 0.1)) a.state = ST.GROUND;
    }
    if (Number.isFinite(m.fall) && m.fall > 17 && s === ST.GROUND) this.damage(a, (Math.min(m.fall, 40) - 17) * 9, null, { fall: true });
  }

  onFire(a, m) {
    if (!this.canAct(a)) return;
    const w = a.weapons[a.cur];
    if (!w) return;
    const def = WEAPONS[w.id];
    if (a.reloadT > 0.15 || w.ammo <= 0 || this.time < a.nextShot - 0.12) return;
    if (a.reloadT > 0) this.finishReload(a);
    a.nextShot = Math.max(this.time, a.nextShot) + 60 / def.rpm;
    if (!finite3(m.o) || !Array.isArray(m.d)) return;
    let o = m.o;
    const eye = [a.x, a.y + eyeHeight(a), a.z];
    if (Math.hypot(o[0] - eye[0], o[1] - eye[1], o[2] - eye[2]) > 2.5) o = eye;
    const dirs = [];
    for (const d of m.d.slice(0, def.pellets)) {
      if (!finite3(d)) continue;
      const l = Math.hypot(...d);
      if (l > 0.5 && l < 1.5) dirs.push([d[0] / l, d[1] / l, d[2] / l]);
    }
    if (!dirs.length) return;
    const rt = Number.isFinite(m.rt) ? clamp(m.rt, this.time - 0.4, this.time) : this.time;
    this.fireWeapon(a, w, o, dirs, rt);
  }

  startReload(a) {
    if (!this.canAct(a) || a.reloadT > 0) return;
    const w = a.weapons[a.cur];
    if (!w) return;
    const def = weaponStats(w.id, w.att ?? []);
    if (w.ammo >= def.mag || (this.variant !== 'training' && a.res[def.ammo] <= 0)) return;
    a.reloadT = def.reload * (a.perk === 'quickhands' ? 0.72 : 1);
    a.plateT = 0;
  }

  finishReload(a) {
    a.reloadT = 0;
    const w = a.weapons[a.cur];
    if (!w) return;
    const def = weaponStats(w.id, w.att ?? []);
    const take = this.variant === 'training' ? def.mag - w.ammo : Math.min(def.mag - w.ammo, a.res[def.ammo]);
    w.ammo += take;
    if (this.variant !== 'training') a.res[def.ammo] -= take;
  }

  riding(a) { return !!a.car && a.state === ST.GROUND; }

  startPlate(a) {
    if (!(this.canAct(a) || this.riding(a)) || a.plateT > 0 || a.plates <= 0 || a.armor >= PLAYER.maxArmor) return;
    a.plateT = PLAYER.plateTime * (a.perk === 'quickhands' ? 0.7 : 1);
    a.reloadT = 0;
  }

  near(a, x, y, z, r = 3) { return Math.hypot(a.x - x, a.z - z) <= r && Math.abs(a.y - y) < 2.4; }
  nearBuy(a) { return this.map.buyStations.some((b) => this.near(a, b[0], b[1], b[2], 3.8)); }

  onUse(a, m) {
    if (!this.canAct(a) || a.gulag) return;
    if (m.kind === 'loot') {
      const l = this.loot.get(m.id);
      if (l && this.near(a, l.x, l.y, l.z, 3.2)) this.pickup(a, l, true);
    } else if (m.kind === 'crate') {
      const cr = this.crates[m.id];
      if (cr && !cr.open && this.near(a, cr.x, cr.y, cr.z, 3.2)) this.openCrate(a, cr);
    } else if (m.kind === 'repair') {
      const car = this.cars[m.id];
      if (car && this.near(a, car.x, car.y, car.z, 4.5) && a.cash >= 500 && (car.hp < CAR.hp || car.fuel < 100)) { a.cash -= 500; car.hp = CAR.hp; car.fuel = 100; car.dead = false; car.changed = this.time; this.notify(a, 'Vehicle repaired + refuelled -$500', 'good'); }
      else if (car) this.notify(a, 'Repair needs $500', 'warn');
    } else if (m.kind === 'contract') {
      const k = this.contracts[m.id];
      if (k && !k.taken && this.near(a, k.x, k.y, k.z, 3.2)) this.takeContract(a, k);
    }
  }

  onRevive(a, m) {
    const t = this.byId.get(m.id);
    if (!t || a.car) return;
    if (t === a) {
      a.selfReviving = !!m.on && a.state === ST.DOWNED && a.selfRevive;
      if (!a.selfReviving) a.reviveP = 0;
      return;
    }
    if (m.on) {
      if (t.state === ST.DOWNED && t.squad === a.squad && a.state === ST.GROUND && this.near(a, t.x, t.y, t.z, 2.8)) t.reviver = a;
    } else if (t.reviver === a) {
      t.reviver = null;
      t.reviveP = 0;
    }
  }

  onBuy(a, m) {
    if (!this.canAct(a) || a.gulag || !this.nearBuy(a)) return;
    const item = SHOP.find((i) => i.id === m.item);
    if (!item) return;
    const price = shopPrice(item, this.mutator);
    if (a.cash < price) return this.notify(a, 'Not enough cash', 'warn');
    switch (item.id) {
      case 'plates': {
        const cap = a.satchel || a.perk === 'fieldmedic' ? 12 : PLAYER.maxPlates;
        if (a.plates >= cap) return this.notify(a, 'Plate carrier is full', 'warn');
        a.plates = Math.min(cap, a.plates + 5);
        break;
      }
      case 'bag': if ((a.bagTier ?? 1) >= 3) return this.notify(a, 'Titan Bag already owned', 'warn'); a.bagTier = (a.bagTier ?? 1) + 1; break;
      case 'satchel': if (a.satchel) return this.notify(a, 'Satchel already owned', 'warn'); a.satchel = true; a.plates = Math.min(12, a.plates + 5); break;
      case 'sensor': if (a.sensor) return this.notify(a, 'Sensor already owned', 'warn'); a.sensor = true; break;
      case 'token': if (a.token) return this.notify(a, 'Token already owned', 'warn'); a.token = true; break;
      case 'equipment': a.nades = Math.min(3, a.nades + 2); a.stuns = Math.min(3, a.stuns + 2); a.smokes = Math.min(3, a.smokes + 2); a.knives = Math.min(4, a.knives + 2); break;
      case 'ammo':
        for (const w of a.weapons) if (w) a.res[WEAPONS[w.id].ammo] = AMMO_MAX[WEAPONS[w.id].ammo];
        a.nades = Math.min(3, a.nades + 2);
        break;
      case 'selfrevive':
        if (a.selfRevive) return this.notify(a, 'You already have a kit', 'warn');
        a.selfRevive = true;
        break;
      case 'gasmask': a.mask = 12; break;
      case 'redeploy': {
        const dead = a.squad.members.find((x) => x.state === ST.DEAD && !x.disconnected);
        if (!dead) return this.notify(a, 'No fallen squadmates', 'warn');
        a.squad.placement = 0;
        this.redeploy(dead, a.x + 2, a.z + 2, a.y + 90);
        this.toSquad(a.squad, { e: 'note', text: `${a.name} redeployed ${dead.name}`, kind: 'good' });
        this.toActor(dead, { e: 'redeployed' });
        break;
      }
      default:
        a.streaks ??= [];
        if (a.streaks.length >= 3) return this.notify(a, 'Killstreak wheel full (3)', 'warn');
        a.streaks.push(item.id); a.streak = a.streaks[0];
        break;
    }
    a.cash -= price;
    this.toActor(a, { e: 'bought', item: item.id, label: item.name });
  }

  onLoadout(a, m) {
    if (!this.canAct(a) || a.gulag) return;
    const d = this.drops.find((x) => x.id === m.drop);
    const lo = LOADOUTS[m.idx | 0];
    if (!d || !lo || this.time < d.landAt || d.used.has(a.id) || !this.near(a, d.x, d.y, d.z, 3.8)) return;
    d.used.add(a.id);
    a.weapons = lo.w.map(([id, rarity]) => ({ id, rarity, ammo: WEAPONS[id].mag }));
    a.cur = 0;
    a.reloadT = 0;
    for (const w of a.weapons) a.res[WEAPONS[w.id].ammo] = AMMO_MAX[WEAPONS[w.id].ammo];
    a.armor = PLAYER.maxArmor;
    a.plates = Math.max(a.plates, 5);
    a.nades = 3; a.stuns = 2; a.smokes = 2; a.knives = 2; a.perk = lo.perk; a.satchel = true; a.plates = Math.max(a.plates, 8);
    this.toActor(a, { e: 'note', text: `${lo.name} loadout · ${PERKS[lo.perk].name}: ${PERKS[lo.perk].desc}`, kind: 'good' });
  }

  onStreak(a, m) {
    // a UAV needs no aiming, so it can be called from a seat
    if (!(this.canAct(a) || (this.riding(a) && a.streak === 'uav')) || a.gulag || !a.streak) return;
    const s = a.streak;
    if (s === 'uav') {
      a.squad.uavUntil = this.time + 30;
      this.uavAcc = 2;
      this.toSquad(a.squad, { e: 'announce', text: 'UAV ONLINE', sub: `${a.name} called in a UAV`, voice: 'U A V online' });
      for (const c of this.clients) if (c.actor && c.actor.squad !== a.squad && Math.hypot(c.actor.x - a.x, c.actor.z - a.z) < 220) c.out.push({ e: 'note', text: 'Enemy UAV overhead', kind: 'warn' });
      a.streaks.shift(); a.streak = a.streaks[0] ?? null;
      return;
    }
    if (!finite3(m.p)) return;
    const [px, , pz] = m.p;
    if (Math.hypot(px - a.x, pz - a.z) > 320 || Math.abs(px) > 320 || Math.abs(pz) > 320) return;
    const drop = (x, z) => {
      const hit = this.world.raycast(x, 120, z, 0, -1, 0, 200);
      return hit ? 120 - hit.t : Math.max(0, this.map.height(x, z));
    };
    if (s === 'loadout') {
      const y = drop(px, pz);
      const d = { id: this.nextDrop++, x: px, y, z: pz, landAt: this.time + 7, used: new Set() };
      this.drops.push(d);
      this.emit({ e: 'drop', id: d.id, p: [r2(px), r2(y), r2(pz)], eta: 7 });
      this.toSquad(a.squad, { e: 'announce', text: 'LOADOUT INBOUND', sub: 'Follow the red smoke', voice: 'Loadout drop incoming' });
    } else {
      const bombs = [];
      if (s === 'airstrike') {
        let dx = px - a.x, dz = pz - a.z;
        const l = Math.hypot(dx, dz) || 1;
        dx /= l; dz /= l;
        for (let i = 0; i < 9; i++) {
          const x = px + dx * (i - 4) * 4.6, z = pz + dz * (i - 4) * 4.6;
          bombs.push([x, z, 3 + i * 0.13]);
        }
      } else {
        for (let i = 0; i < 14; i++) {
          const ang = this.rand() * 6.28, r = Math.sqrt(this.rand()) * 14;
          bombs.push([px + Math.cos(ang) * r, pz + Math.sin(ang) * r, 3 + this.rand() * 2.2]);
        }
      }
      const pts = bombs.map(([x, z, t]) => {
        const y = drop(x, z);
        this.strikes.push({ at: this.time + t, x, y, z, owner: a, r: s === 'airstrike' ? 8 : 6.5, dmg: s === 'airstrike' ? 260 : 170, w: s });
        return [r2(x), r2(y), r2(z), r2(t)];
      });
      this.emit({ e: 'strike', kind: s, p: [r2(px), r2(drop(px, pz)), r2(pz)], from: [r2(a.x), r2(a.z)], pts, sq: a.squad.id });
    }
    a.streaks.shift(); a.streak = a.streaks[0] ?? null;
  }

  onNade(a, m) {
    if (!this.canAct(a) || a.nades <= 0 || !finite3(m.d)) return;
    const l = Math.hypot(...m.d);
    if (l < 0.5 || l > 1.5) return;
    this.throwNade(a, m.d.map((v) => v / l));
  }

  throwNade(a, d) {
    a.nades--;
    a.plateT = 0;
    const o = [a.x + d[0] * 0.3, a.y + eyeHeight(a), a.z + d[2] * 0.3];
    const v = [d[0] * 20, d[1] * 20 + 4, d[2] * 20];
    this.projectiles.push({ x: o[0], y: o[1], z: o[2], vx: v[0], vy: v[1], vz: v[2], fuse: 2.7, owner: a });
    this.emit({ e: 'nade', id: a.id, o: o.map(r2), v: v.map(r2), fuse: 2.7 });
  }

  melee(a) {
    if (!this.canAct(a) || this.time < a.nextShot) return;
    a.nextShot = this.time + 0.7;
    const fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
    const pane = this.world.windowHit(a.x, a.y + eyeHeight(a), a.z, fx, 0, fz, 2.3);
    if (pane) this.breakWindow(pane.window, a);
    for (const t of this.actors) {
      if (t.car || !this.hittable(a, t)) continue;
      const dx = t.x - a.x, dz = t.z - a.z, d = Math.hypot(dx, dz);
      if (d > 2.4 || Math.abs(t.y - a.y) > 1.6 || (d > 0.4 && (dx * fx + dz * fz) / d < 0.5)) continue;
      this.damage(t, 90, a, { weapon: 'melee' });
      break;
    }
  }


  onEquip(a, m) {
    if (!this.canAct(a) || !finite3(m.d)) return;
    const kind = m.kind;
    if (kind === 'stun' && a.stuns > 0) a.stuns--; else if (kind === 'smoke' && a.smokes > 0) a.smokes--; else return;
    const l = Math.hypot(...m.d); if (l < 0.5 || l > 1.5) return;
    const d = m.d.map((v) => v / l);
    const o = [a.x + d[0] * 0.3, a.y + eyeHeight(a), a.z + d[2] * 0.3];
    const v = [d[0] * 18, d[1] * 18 + 4, d[2] * 18];
    this.projectiles.push({ x:o[0],y:o[1],z:o[2],vx:v[0],vy:v[1],vz:v[2],fuse:kind==='stun'?1.4:1.8,owner:a,kind });
    this.emit({ e:'nade', id:a.id, o:o.map(r2), v:v.map(r2), fuse:kind==='stun'?1.4:1.8, kind });
  }
  onKnife(a, m) {
    if (!this.canAct(a) || a.knives <= 0 || !finite3(m.d) || this.time < a.nextShot) return;
    const l = Math.hypot(...m.d); if (l < 0.5 || l > 1.5) return;
    a.knives--; a.nextShot = this.time + 0.55;
    const d = m.d.map((v) => v / l), o = [a.x, a.y + eyeHeight(a), a.z];
    const wall = this.world.raycast(o[0],o[1],o[2],d[0],d[1],d[2],45);
    const pane = this.world.windowHit(o[0],o[1],o[2],d[0],d[1],d[2],wall ? wall.t : 45);
    if (pane) this.breakWindow(pane.window, a);
    let best = wall ? wall.t : 45, target = null;
    for (const t of this.actors) { if (t.car || !this.hittable(a,t)) continue; const h = hitActor(o[0],o[1],o[2],d[0],d[1],d[2],t.x,t.y,t.z,t.h,t.state===ST.DOWNED); if (h && h.t < best) { best=h.t; target=t; } }
    this.emit({ e:'knife', id:a.id, o:o.map(r2), end:[r2(o[0]+d[0]*best),r2(o[1]+d[1]*best),r2(o[2]+d[2]*best)] });
    if (target) this.damage(target, 180, a, { weapon:'knife' });
  }
  finisher(a, m) {
    const t = this.byId.get(m.id);
    if (!this.canAct(a) || !t || t.state !== ST.DOWNED || t.squad === a.squad || !this.near(a,t.x,t.y,t.z,2.4)) return;
    this.toSquad(a.squad, { e:'note', text:`${a.name} finished ${t.name}`, kind:'good' });
    this.damage(t, 999, a, { weapon:'finisher' });
  }
  onSensor(a) {
    if (!this.canAct(a) || !a.sensor || this.time < a.sensorAt) return;
    a.sensorAt = this.time + 8;
    const pts = [];
    for (const t of this.actors) {
      if (t.squad === a.squad || (t.state !== ST.GROUND && t.state !== ST.DOWNED)) continue;
      if (t.perk === 'shadowstep' && (t.flags & FL.CROUCH)) continue;
      const d = Math.hypot(t.x-a.x,t.z-a.z); if (d < 45) pts.push([Math.round(t.x),Math.round(t.z),Math.round(d)]);
    }
    this.toActor(a, { e:'sensor', pts });
    this.notify(a, pts.length ? `Pulse: ${pts.length} hostile(s) within 45m` : 'Pulse: clear', pts.length ? 'warn' : 'good');
  }
  onOrder(a, m) {
    const leader = a.squad.members.find((x) => !x.bot && x.state !== ST.DEAD) ?? a.squad.members[0];
    if (a !== leader || !finite3(m.p)) return;
    const order = ['move','hold','loot','push'].includes(m.order) ? m.order : 'move';
    this.toSquad(a.squad, { e:'ping', from:a.name, fi:a.id, p:m.p.map(r2), kind:'order', label:`ORDER: ${order.toUpperCase()}` });
    this.toSquad(a.squad, { e:'note', text:`Squad leader: ${order.toUpperCase()}`, kind:'good' });
  }

  onPing(a, m) {
    if (!finite3(m.p) || this.time - a.pingAt < 0.4) return;
    a.pingAt = this.time;
    const kind = ['enemy', 'loot', 'loc', 'order'].includes(m.kind) ? m.kind : 'loc';
    this.toSquad(a.squad, { e: 'ping', from: a.name, fi: a.id, p: m.p.map(r2), kind, label: String(m.label ?? '').slice(0, 30) });
  }

  // ---------- contracts ----------
  takeContract(a, k) {
    const squad = a.squad;
    if (squad.contract) return this.notify(a, 'Finish your current contract first', 'warn');
    let type = k.type;
    const contract = { type, time: 150, progress: 0, x: 0, z: 0, step: 0 };
    if (type === 'scavenger') {
      let from = { x: k.x, z: k.z };
      const used = new Set();
      contract.crates = [];
      for (let i = 0; i < 3; i++) {
        let best = null, bd = 1e9;
        for (const cr of this.crates) {
          if (cr.open || used.has(cr.id) || Math.abs(cr.y - this.map.height(cr.x, cr.z)) > 1) continue;
          const d = Math.hypot(cr.x - from.x, cr.z - from.z) + this.rand() * 15;
          if (d < bd && d > 8) { bd = d; best = cr; }
        }
        if (!best) break;
        used.add(best.id);
        contract.crates.push(best.id);
        from = best;
      }
      if (contract.crates.length < 3) type = contract.type = 'recon';
      else { const cr = this.crates[contract.crates[0]]; contract.x = cr.x; contract.z = cr.z; contract.time = 180; }
    }
    if (type === 'bounty') {
      const targets = this.actors.filter((t) => t.squad !== squad && (t.state === ST.GROUND) && !t.gulag)
        .sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z)).slice(0, 7);
      if (!targets.length) type = contract.type = 'recon';
      else {
        const t = targets[Math.floor(this.rand() * targets.length)];
        contract.target = t.id;
        contract.name = t.name;
        contract.x = t.x;
        contract.z = t.z;
        contract.time = 180;
        this.toActor(t, { e: 'announce', text: 'YOU ARE BEING HUNTED', sub: 'An enemy squad has a bounty on you', voice: 'There is a bounty on you' });
      }
    }
    if (type === 'recon') {
      for (let i = 0; i < 40; i++) {
        const ang = this.rand() * 6.28, r = 60 + this.rand() * 90;
        const x = k.x + Math.cos(ang) * r, z = k.z + Math.sin(ang) * r;
        if (Math.abs(x) < 280 && Math.abs(z) < 280 && this.map.height(x, z) > 1.5 && !this.nav.isBlocked(x, z) && Math.hypot(x - this.zone.x, z - this.zone.z) < this.zone.r * 0.9) {
          contract.x = x; contract.z = z;
          break;
        }
      }
      if (!contract.x && !contract.z) { contract.x = k.x; contract.z = k.z; }
    }
    k.taken = true;
    squad.contract = contract;
    this.emit({ e: 'contractGone', id: k.id });
    const names = { recon: 'RECON', scavenger: 'SCAVENGER', bounty: 'BOUNTY' };
    this.toSquad(squad, { e: 'announce', text: `${names[type]} CONTRACT`, sub: type === 'recon' ? 'Secure the marked point' : type === 'scavenger' ? 'Open 3 marked supply crates' : `Eliminate ${contract.name}`, voice: `${names[type]} contract accepted` });
  }

  finishContract(squad, ok, reward, text) {
    squad.contract = null;
    if (ok) {
      reward = Math.round(reward * this.mutator.contractMult);
      for (const m of squad.members) if (m.state !== ST.DEAD) { m.cash += reward; m.contractsDone = (m.contractsDone ?? 0) + 1; }
      this.toSquad(squad, { e: 'announce', text: 'CONTRACT COMPLETE', sub: `+$${reward} ${text ?? ''}`, voice: 'Contract complete' });
    } else this.toSquad(squad, { e: 'note', text: text ?? 'Contract failed', kind: 'warn' });
  }

  updateContracts(dt) {
    for (const s of this.squads) {
      const k = s.contract;
      if (!k) continue;
      if (!this.squadAlive(s)) { s.contract = null; continue; }
      k.time -= dt;
      if (k.type === 'recon') {
        const inside = s.members.some((m) => m.state === ST.GROUND && Math.hypot(m.x - k.x, m.z - k.z) < 6);
        k.progress = clamp(k.progress + (inside ? dt / 12 : -dt / 40), 0, 1);
        if (k.progress >= 1) {
          s.uavUntil = this.time + 20;
          this.finishContract(s, true, 2500, '+ UAV sweep');
          continue;
        }
      } else if (k.type === 'scavenger') {
        while (k.step < 3 && this.crates[k.crates[k.step]].open) {
          k.step++;
          if (k.step < 3) {
            const cr = this.crates[k.crates[k.step]];
            k.x = cr.x; k.z = cr.z;
            this.toSquad(s, { e: 'note', text: `Crate ${k.step}/3 secured`, kind: 'good' });
          }
        }
        k.progress = k.step / 3;
        if (k.step >= 3) {
          const cr = this.crates[k.crates[2]];
          this.scatter(cr.x, cr.y, cr.z, [{ type: 'w', ...this.rollWeapon(0.6) }, { type: 'streak', s: 'airstrike' }]);
          this.finishContract(s, true, 2000, '+ bonus loot');
          continue;
        }
      } else {
        const t = this.byId.get(k.target);
        if (!t || t.state === ST.DEAD || t.state === ST.GULAG_WAIT || t.state === ST.GULAG) {
          const mine = t?.killedBy?.squad === s;
          this.finishContract(s, true, mine ? 3500 : 1000, mine ? 'bounty claimed' : 'target lost');
          continue;
        }
        k.pingT = (k.pingT ?? 0) - dt;
        if (k.pingT <= 0) {
          k.pingT = 2.5;
          k.x = t.x + (this.rand() - 0.5) * 16;
          k.z = t.z + (this.rand() - 0.5) * 16;
        }
      }
      if (k.time <= 0) this.finishContract(s, false);
    }
  }

  // ---------- gulag ----------
  updateGulags(dt) {
    const waiting = this.actors.filter((a) => a.state === ST.GULAG_WAIT && this.time >= a.gulagAt);
    while (waiting.length) {
      const arena = this.map.gulags.find((g) => !this.gulags.some((x) => x.arena === g));
      if (!arena) break;
      const a = waiting.shift();
      let i = waiting.findIndex((w) => w.squad !== a.squad);
      let b = i >= 0 ? waiting.splice(i, 1)[0] : null;
      if (!b) {
        if (this.time - a.gulagAt < 3) continue;
        const ghost = { id: -this.nextId, members: [], contract: null, uavUntil: 0, placement: 1, kills: 0 };
        b = this.makeActor(`Inmate ${100 + Math.floor(this.rand() * 900)}`, null, ghost, { gulagBot: true });
        this.emit({ e: 'roster', r: [b.id, b.name, ghost.id, 3, 1] });
      }
      this.startGulag(arena, a, b);
    }
    for (const g of [...this.gulags]) {
      g.t += dt;
      if (g.t > 26) {
        for (const f of g.fighters) {
          const on = Math.hypot(f.x - g.arena.flag[0], f.z - g.arena.flag[2]) < 2.2;
          g.cap[f.id] = on ? (g.cap[f.id] ?? 0) + dt : 0;
          if (g.cap[f.id] >= 3) { this.endGulag(g, f); break; }
        }
      }
      if (this.gulags.includes(g) && g.t > 48) {
        const [p, q] = g.fighters;
        this.endGulag(g, p.health >= q.health ? p : q);
      }
    }
  }

  startGulag(arena, a, b) {
    const ids = ['pistol', 'smg', 'shotgun', 'ar'];
    const wid = ids[Math.floor(this.rand() * ids.length)];
    const g = { arena, fighters: [a, b], t: 0, cap: {}, wid };
    this.gulags.push(g);
    g.fighters.forEach((f, i) => {
      const [x, y, z, yaw] = arena.spawns[i];
      f.state = ST.GULAG;
      f.gulag = g;
      f.health = PLAYER.maxHealth;
      f.armor = 0;
      f.plates = 0;
      f.weapons = [{ id: wid, rarity: 1, ammo: WEAPONS[wid].mag }, null];
      f.cur = 0;
      f.res = { light: 120, rifle: 120, shell: 28, sniper: 0 };
      f.nades = 1;
      f.streak = null; f.streaks = [];
      f.mask = 0;
      f.reloadT = 0;
      f.plateT = 0;
      f.flags = 0;
      f.history.length = 0;
      this.teleport(f, x, y, z, yaw);
      this.toActor(f, { e: 'gulag', vs: g.fighters[1 - i].name, w: WEAPONS[wid].name, arena: this.map.gulags.indexOf(arena) });
    });
  }

  endGulag(g, winner) {
    const i = this.gulags.indexOf(g);
    if (i < 0) return;
    this.gulags.splice(i, 1);
    const loser = g.fighters.find((f) => f !== winner);
    for (const f of g.fighters) {
      if (f.gulagBot) {
        f.state = ST.DEAD;
        f.gulag = null;
        this.actors.splice(this.actors.indexOf(f), 1);
        this.byId.delete(f.id);
      }
    }
    if (!loser.gulagBot) {
      loser.gulag = null;
      loser.state = ST.DEAD;
      loser.diedAt = this.time;
      loser.health = 0;
      this.toActor(loser, { e: 'died', by: null, byName: winner.name, gulag: true });
      this.checkSquad(loser.squad);
    }
    if (!winner.gulagBot) {
      winner.gulag = null;
      const z = this.zone;
      const ang = this.rand() * 6.28, r = Math.sqrt(this.rand()) * Math.min(z.r, 220) * 0.6;
      let x = clamp(z.x + Math.cos(ang) * r, -240, 240), zz = clamp(z.z + Math.sin(ang) * r, -240, 240);
      if (this.map.height(x, zz) < 1) { x = z.x; zz = z.z; }
      winner.gulagWins++;
      this.redeploy(winner, x, zz, 140);
      this.toActor(winner, { e: 'announce', text: 'GULAG SURVIVED', sub: 'Redeploying to the fight', voice: 'You earned your freedom. Redeploying.' });
    }
  }

  // ---------- zone ----------
  nextCircle(r) {
    const z = this.zone;
    for (let i = 0; i < 40; i++) {
      const ang = this.rand() * 6.28, d = Math.sqrt(this.rand()) * Math.max(0, Math.min(z.r, 260) - r) * 0.9;
      const x = clamp(z.x + Math.cos(ang) * d, -220, 220), zz = clamp(z.z + Math.sin(ang) * d, -220, 220);
      if (this.map.height(x, zz) > 1.2 && !this.nav.isBlocked(x, zz)) return [x, zz];
    }
    return [z.x, z.z];
  }

  // Genre-convention match events (original names/art): red-zone bombardment + supply airdrop.
  updateMatchEvents(dt) {
    if (this.variant === 'tdm' || this.variant === 'arena') return;
    if (!this.redZone && this.time >= this.nextRedAt) {
      const z = this.zone;
      const ang = this.rand() * 6.28, d = Math.sqrt(this.rand()) * Math.max(20, Math.min(z.r, 220) * 0.7);
      this.redZone = { x: clamp(z.x + Math.cos(ang) * d, -230, 230), z: clamp(z.z + Math.sin(ang) * d, -230, 230), r: 55, until: this.time + 35, nextBomb: this.time + 4 };
      this.emit({ e: 'announce', text: 'RED ZONE', sub: 'Artillery bombardment marked on your map', voice: 'Warning. Red zone.' });
    }
    if (this.redZone) {
      const rz = this.redZone;
      if (this.time >= rz.nextBomb && this.time < rz.until) {
        rz.nextBomb = this.time + 1.6;
        const ang = this.rand() * 6.28, d = Math.sqrt(this.rand()) * rz.r;
        const x = rz.x + Math.cos(ang) * d, zz = rz.z + Math.sin(ang) * d;
        const hit = this.world.raycast(x, 120, zz, 0, -1, 0, 200);
        this.strikes.push({ at: this.time + 0.8, x, y: hit ? 120 - hit.t : Math.max(0, this.map.height(x, zz)), z: zz, owner: null, r: 7, dmg: 110, w: 'redzone' });
      }
      if (this.time >= rz.until) { this.redZone = null; this.nextRedAt = this.time + (this.variant === 'fast' ? 90 : 180); }
    }
    if (this.nextConvoyAt === undefined) this.nextConvoyAt = this.variant === 'fast' ? 180 : 360;
    if (this.time >= this.nextConvoyAt) {
      this.nextConvoyAt = this.time + 300;
      const convoy = this.cars.find((c) => !c.dead && !c.seats.some(Boolean) && c.type === 'truck') ?? this.cars.find((c) => !c.dead && !c.seats.some(Boolean));
      if (convoy) {
        convoy.hp = Math.min(1400, convoy.hp + 500); convoy.fuel = 100;
        this.addLoot({ type: 'w', ...this.rollWeapon(0.35), x: convoy.x + 2, y: convoy.y + 0.1, z: convoy.z });
        this.addLoot({ type: 'plates', n: 4, x: convoy.x - 2, y: convoy.y + 0.1, z: convoy.z });
        this.emit({ e: 'announce', text: 'ARMORED CONVOY', sub: 'A reinforced truck and high-tier loot are marked by supply smoke', voice: 'Armored convoy spotted' });
        this.emit({ e: 'ping', p: [r2(convoy.x), r2(convoy.y + 3), r2(convoy.z)], kind: 'loot', label: 'ARMORED CONVOY', from: 'INTEL' });
      }
    }
    if (this.time >= this.nextSupplyAt) {
      this.nextSupplyAt = this.time + (this.variant === 'fast' ? 150 : 240);
      const z = this.zone;
      const ang = this.rand() * 6.28, d = Math.sqrt(this.rand()) * Math.max(20, Math.min(z.nr || z.r, 200) * 0.75);
      const x = clamp(z.nx + Math.cos(ang) * d, -230, 230), zz = clamp(z.nz + Math.sin(ang) * d, -230, 230);
      const hit = this.world.raycast(x, 120, zz, 0, -1, 0, 200);
      const y = hit ? 120 - hit.t : Math.max(0, this.map.height(x, zz));
      const drop = { id: this.nextDrop++, x, y, z: zz, landAt: this.time + 7, used: new Set() };
      this.drops.push(drop);
      this.emit({ e: 'drop', id: drop.id, p: [r2(x), r2(y), r2(zz)], eta: 7 });
      this.emit({ e: 'announce', text: 'SUPPLY DROP INBOUND', sub: 'High-tier loot marked on your map', voice: 'Supply drop incoming' });
    }
  }

  zonePhase(i = this.zone.phase) {
    const p = ZONE_PHASES[i];
    const k = this.variant === 'fast' ? 0.45 : 1; // Fast stays short; BR/Night run 10-15 min
    return { ...p, wait: p.wait * k, shrink: p.shrink * k };
  }

  updateZone(dt) {
    const z = this.zone;
    if (z.stage === 'idle') {
      if (this.planeT() >= 1) {
        z.stage = 'wait';
        z.t = this.zonePhase(0).wait;
        z.nr = ZONE_PHASES[0].r;
        [z.nx, z.nz] = this.nextCircle(z.nr);
        this.emit({ e: 'announce', text: 'SAFE ZONE MARKED', sub: 'The gas is coming', voice: 'Safe zone marked' });
      }
      return;
    }
    if (z.stage === 'done') return;
    z.t -= dt;
    const p = this.zonePhase();
    if (z.stage === 'wait') {
      if (z.t <= 0) {
        z.stage = 'shrink';
        z.t = p.shrink;
        z.fx = z.x; z.fz = z.z; z.fr = z.r;
        this.emit({ e: 'announce', text: 'GAS CLOSING IN', sub: 'Get to the safe zone', voice: 'Warning. Gas is closing in.' });
      }
    } else {
      const k = clamp(1 - z.t / p.shrink, 0, 1);
      z.x = z.fx + (z.nx - z.fx) * k;
      z.z = z.fz + (z.nz - z.fz) * k;
      z.r = z.fr + (z.nr - z.fr) * k;
      if (z.t <= 0) {
        z.phase++;
        if (z.phase >= ZONE_PHASES.length) { z.stage = 'done'; z.phase = ZONE_PHASES.length - 1; return; }
        z.stage = 'wait';
        z.t = this.zonePhase().wait;
        z.nr = ZONE_PHASES[z.phase].r;
        [z.nx, z.nz] = this.nextCircle(z.nr);
      }
    }
  }

  gasDps() {
    const z = this.zone;
    if (z.stage === 'idle') return 0;
    return ZONE_PHASES[z.phase].dps;
  }

  // ---------- per tick ----------
  updateActor(a, dt) {
    if (a.state === ST.DEAD || a.state === ST.GULAG_WAIT) return;
    if (a.state === ST.PLANE) {
      const [x, y, z] = this.planePos();
      a.x = x; a.y = y; a.z = z;
      if (this.planeT() > 0.92) this.jump(a);
      return;
    }
    // A human whose client stalls mid-drop must not hang in freefall forever:
    // after 1.5s without a move update the server glides them down itself.
    if (!a.bot && (a.state === ST.FREEFALL || a.state === ST.CHUTE) && this.time - a.lastMoveT > 1.5) {
      const chute = a.state === ST.CHUTE;
      a.vx = 0; a.vz = 0; a.vy = chute ? -10 : -40;
      this.world.move(a, dt);
      if (!chute && a.y - this.map.height(a.x, a.z) < 55) { a.state = ST.CHUTE; this.teleport(a, a.x, a.y, a.z); }
      else if (a.onGround || a.y <= 0.1) { a.state = ST.GROUND; a.vx = a.vy = a.vz = 0; this.teleport(a, a.x, Math.max(a.y, 0), a.z); }
    }
    if (this.variant === 'arena' && a.state === ST.GROUND) { a.x = clamp(a.x, -42, 62); a.z = clamp(a.z, -28, 36); }
    a.history.push([this.time, a.x, a.y, a.z]);
    if (a.history.length > 24) a.history.shift();

    if (a.reloadT > 0) { a.reloadT -= dt; if (a.reloadT <= 0) this.finishReload(a); }
    if (a.plateT > 0) {
      a.plateT -= dt;
      if (a.plateT <= 0) {
        a.armor = Math.min(PLAYER.maxArmor, a.armor + PLAYER.plate);
        a.plates--;
        a.plateT = a.plates > 0 && a.armor < PLAYER.maxArmor ? PLAYER.plateTime * (a.perk === 'quickhands' ? 0.7 : 1) : 0;
        this.toActor(a, { e: 'plated' });
      }
    }
    if (a.state !== ST.DOWNED && a.health < PLAYER.maxHealth && this.time - a.lastDamage > PLAYER.regenDelay) a.health = Math.min(PLAYER.maxHealth, a.health + PLAYER.regenRate * dt);

    if (a.state === ST.DOWNED) {
      const rv = a.reviver;
      if (rv && (rv.state !== ST.GROUND || !this.near(rv, a.x, a.y, a.z, 3))) a.reviver = null;
      if (a.reviver) {
        a.reviveP += dt / (PLAYER.reviveTime * (rv.perk === 'fieldmedic' ? 0.55 : 1));
        if (a.reviveP >= 1) this.revive(a);
      } else if (a.selfReviving && a.selfRevive) {
        a.reviveP += dt / PLAYER.selfReviveTime;
        if (a.reviveP >= 1) { a.selfRevive = false; this.revive(a); }
      } else {
        a.reviveP = 0;
        a.downHp -= dt * 2.6;
        if (a.downHp <= 0) this.kill(a, null, {});
      }
    }

    if (a.state === ST.GROUND || a.state === ST.DOWNED || a.state === ST.CHUTE) {
      const z = this.zone;
      const dps = this.gasDps();
      if (dps && Math.hypot(a.x - z.x, a.z - z.z) > z.r) {
        if (a.mask > 0) a.mask = Math.max(0, a.mask - dt);
        else {
          a.lastDamage = this.time;
          if (a.state === ST.DOWNED) a.downHp -= dps * 2 * dt;
          else a.health -= dps * dt;
          if (a.state === ST.DOWNED && a.downHp <= 0) this.kill(a, null, { gas: true });
          else if (a.state !== ST.DOWNED && a.health <= 0) this.damage(a, 1, null, { gas: true });
        }
      }
    }
  }

  autoPickup() {
    for (const a of this.actors) if (a.bot && a.state === ST.GROUND) this.botBagUse(a);
    for (const a of this.actors) {
      if (a.state !== ST.GROUND || a.gulag || a.car) continue;
      for (const l of this.lootNear(a.x, a.z, 1.35)) {
        if (l.type !== 'w' && Math.abs(l.y - a.y) < 1.5) this.pickup(a, l, false);
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.fuse -= dt;
      stepNade(this.world, p, dt);
      if (p.fuse <= 0) {
        this.projectiles.splice(i, 1);
        if (p.kind === 'smoke') { this.smokes ??= []; this.smokes.push({ x:p.x,y:p.y,z:p.z,until:this.time+18 }); this.emit({ e:'smoke', p:[r2(p.x),r2(p.y),r2(p.z)] }); }
        else if (p.kind === 'stun') {
          this.emit({ e:'stun', p:[r2(p.x),r2(p.y),r2(p.z)] });
          for (const t of this.actors) if (t.squad !== p.owner?.squad && t.state === ST.GROUND && Math.hypot(t.x-p.x,t.z-p.z) < 11 && this.world.los(p.x,p.y+0.5,p.z,t.x,t.y+1,t.z)) { t.stunnedUntil = this.time + 3.2; this.toActor(t,{e:'stunned'}); }
        } else this.explode(p.x, p.y + 0.1, p.z, 7.5, 200, p.owner, 'frag');
      }
    }
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const s = this.strikes[i];
      if (this.time >= s.at) {
        this.strikes.splice(i, 1);
        this.explode(s.x, s.y + 0.3, s.z, s.r, s.dmg, s.owner, s.w);
      }
    }
  }

  updateUAV(dt) {
    this.uavAcc += dt;
    if (this.uavAcc < 2) return;
    this.uavAcc = 0;
    for (const s of this.squads) {
      if (s.uavUntil < this.time || !s.human) continue;
      const pts = [];
      for (const t of this.actors) {
        if (t.squad === s || (t.state !== ST.GROUND && t.state !== ST.DOWNED && t.state !== ST.CHUTE)) continue;
        if (t.perk === 'shadowstep' && (t.flags & FL.CROUCH)) continue;
        if (s.members.some((m) => m.state !== ST.DEAD && !m.gulag && Math.hypot(m.x - t.x, m.z - t.z) < 220)) pts.push([Math.round(t.x), Math.round(t.z)]);
      }
      this.toSquad(s, { e: 'uav', pts, left: Math.round(s.uavUntil - this.time) });
    }
  }

  checkEnd() {
    if (this.variant === 'training') return;
    if (this.variant === 'tdm' || this.variant === 'arena') { const target = this.variant === 'arena' ? 30 : 50; if (Math.max(...this.tdmScore) >= target || this.time > 600) { const winTeam = this.tdmScore[0] >= this.tdmScore[1] ? 0 : 1; this.end(this.squads.find((sq) => sq.members[0]?.team === winTeam) ?? null); } return; }
    if (this.time < 3) return;
    const alive = this.aliveSquads();
    if (alive.length > 1) return;
    this.end(alive[0] ?? null);
  }

  end(winner) {
    this.state = 'ended';
    if (winner) winner.placement = 1;
    this.flushEvents();
    const winnerNames = winner ? winner.members.map((m) => m.name) : [];
    for (const c of this.clients) {
      const a = c.actor;
      if (!a) continue;
      const board = [...this.actors].sort((x, y) => y.kills - x.kills || y.damage - x.damage).slice(0, 10).map((x) => [x.name, x.kills, Math.round(x.damage)]);
      send(c, { t: 'end', win: a.squad === winner, placement: a.squad.placement || 1, squads: this.squads.length, kills: a.kills, contracts: a.contractsDone ?? 0, damage: Math.round(a.damage), time: Math.round(this.time), winners: winnerNames, board, mvp: board[0]?.[0] ?? null, variant: this.variant, mapId: this.mapId, tdmScore: this.tdmScore });
    }
    // players who were waiting for this match go straight into the next lobby
    for (const c of [...this.clients]) if (!c.actor) this.hub.join(c, c.joinInfo);
  }

  // whom a dead player watches next: a squadmate, else up the chain of killers, else anyone still fighting
  spectateTarget(a, from) {
    const mate = a.squad.members.find((m) => m.state !== ST.DEAD);
    if (mate) return mate;
    for (let k = from.killedBy, i = 0; k && i < 40; k = k.killedBy, i++) if (k.state !== ST.DEAD) return k;
    return this.actors.find((o) => o.state === ST.GROUND) ?? this.actors.find((o) => o.state !== ST.DEAD) ?? a;
  }

  sendSnapshots() { this.snapSeq = (this.snapSeq ?? 0) + 1;
    const z = this.zone;
    const zone = [r2(z.x), r2(z.z), r2(z.r), r2(z.nx), r2(z.nz), r2(z.nr), z.stage === 'shrink' ? 1 : z.stage === 'wait' ? 0 : z.stage === 'done' ? 2 : -1, Math.max(0, r2(z.t)), this.gasDps()];
    let aliveP = 0;
    for (const a of this.actors) if (a.state !== ST.DEAD && !a.gulagBot) aliveP++;
    const squadsAlive = this.aliveSquads().length;
    const planeOn = this.planeT() < 1.15;
    const packed = [];
    for (const a of this.actors) {
      if (a.state === ST.PLANE || a.state === ST.GULAG_WAIT) continue;
      if (a.state === ST.DEAD && this.time - a.diedAt > 0.3) continue;
      let fl = a.flags;
      if (a.fireUntil > this.time) fl |= FL.FIRING;
      if (a.reloadT > 0) fl |= FL.RELOADING;
      if (a.plateT > 0) fl |= FL.PLATING;
      if (a.car) fl |= FL.VEHICLE;
      const w = a.weapons[a.cur];
      packed.push([a, [a.id, r2(a.x), r2(a.y), r2(a.z), r2(a.yaw), r2(a.pitch), a.state, fl, w ? w.id : '']]);
    }
    // cars that have not changed lately are left out
    const cars = this.cars.filter((k) => this.time - k.changed < 0.4).map(packCar);
    for (const c of this.clients) {
      const a = c.actor;
      if (!a) continue;
      if (c.ws.bufferedAmount > 512 * 1024) continue;
      let view = a;
      if (a.state === ST.DEAD) {
        view = this.byId.get(a.spectate) ?? a.killedBy ?? a;
        if (view === a || view.state === ST.DEAD) view = this.spectateTarget(a, view);
      }
      const e = [];
      for (const [o, data] of packed) {
        if (o === a) continue;
        const mate = o.squad === a.squad;
        const dist = Math.hypot(o.x - view.x, o.z - view.z);
        if (!mate && dist > 330) continue;
        // 100-operator bandwidth tier: far non-mates at 10 Hz, near/mates at 20 Hz
        if (!mate && dist > 180 && ((o.id + this.snapSeq) % 2)) continue;
        e.push(data);
      }
      const k = a.squad.contract;
      const me = {
        st: a.state, hp: Math.ceil(a.health), ar: Math.ceil(a.armor), pl: a.plates, cash: a.cash,
        w: a.weapons.map((w) => (w ? [w.id, w.rarity, w.ammo, w.att ?? []] : null)), cur: a.cur,
        res: AMMO_TYPES.map((t) => a.res[t]), nades: a.nades, stuns:a.stuns, smokes:a.smokes, knives:a.knives, streak: a.streak, streaks:a.streaks ?? [], perk:a.perk, satchel:a.satchel?1:0, sensor:a.sensor?1:0, token:a.token?1:0, stunned:Math.max(0,r2((a.stunnedUntil??0)-this.time)), sr: a.selfRevive ? 1 : 0, mask: r2(a.mask), bagTier: a.bagTier ?? 1, bag: a.bag ?? [], bagCap: this.bagCap(a), bagUsed: this.bagUsed(a),
        kills: a.kills, dmg: Math.round(a.damage), reload: r2(Math.max(0, a.reloadT)), plate: r2(Math.max(0, a.plateT)),
        downHp: Math.ceil(a.downHp), rev: r2(a.reviveP), revBy: a.reviver?.name, seq: a.tpSeq,
        car: a.car ? [a.car.id, a.seat] : null,
      };
      const leader = a.squad.members.find((x) => !x.bot && x.state !== ST.DEAD) ?? a.squad.members[0];
      const squad = a.squad.members.map((m) => [m.id, m.name, Math.ceil(m.health), Math.ceil(m.armor), m.state, Math.ceil(m.downHp), m.cash, r2(m.x), r2(m.z), r2(m.y), m.kills, m === leader ? 1 : 0, m.plates]);
      const msg = { t: 's', now: r2(this.time), e, me, squad, z: zone, alive: aliveP, squads: squadsAlive };
      if (planeOn) msg.pl = this.planePos().map(r2);
      if (this.redZone) msg.rz = [r2(this.redZone.x), r2(this.redZone.z), this.redZone.r];
      if (cars.length) msg.cars = cars;
      if (view !== a) msg.view = view.id;
      if (k) msg.k = [k.type, r2(k.x), r2(k.z), r2(k.progress), Math.ceil(k.time), k.name ?? null];
      if (a.gulag) {
        const g = a.gulag;
        msg.g = [r2(g.t), r2(g.cap[a.id] ?? 0), r2(g.cap[g.fighters.find((f) => f !== a).id] ?? 0)];
      }
      send(c, msg);
    }
  }

  flushEvents() {
    for (const c of this.clients) {
      if (!c.out.length) continue;
      send(c, { t: 'ev', l: c.out });
      c.out = [];
    }
  }

  tick(dt) {
    if (this.state === 'lobby') {
      if (this.countdown === null) return;
      const before = Math.ceil(this.countdown);
      this.countdown -= dt;
      if (this.countdown <= 0) { this.start(); return; }
      if (Math.ceil(this.countdown) !== before) this.sendLobby();
      return;
    }
    if (this.state !== 'playing') return;
    this.time += dt;
    for (const a of this.actors.slice()) if (a.bot && a.state !== ST.DEAD && this.byId.has(a.id)) thinkBot(this, a, dt);
    this.updateCars(dt);
    for (const a of this.actors.slice()) if (this.byId.has(a.id)) this.updateActor(a, dt);
    this.pickupAcc += dt;
    if (this.pickupAcc > 0.15) { this.pickupAcc = 0; this.autoPickup(); }
    this.updateProjectiles(dt);
    if (!['tdm', 'arena', 'training'].includes(this.variant)) { this.updateZone(dt); this.updateMatchEvents(dt); }
    if (this.variant === 'tdm' || this.variant === 'arena') for (const a of this.actors) if (a.state === ST.DEAD && a.respawnAt && this.time >= a.respawnAt) { a.respawnAt = 0; a.state = ST.GROUND; a.health = PLAYER.maxHealth; a.armor = 100; a.plates = 4; const bx = this.variant === 'arena' ? (a.team ? 48 : -28) : (a.team ? 55 : -35), bz = this.variant === 'arena' ? -8 + ((a.id >> 1) % 4) * 7 : 5 + (a.id % 8) * 4 - 14; this.teleport(a, bx, Math.max(0, this.map.height(bx, bz)) + 0.1, bz); }
    if (this.variant === 'training') for (const a of this.actors) if (a.bot && a.state === ST.DEAD && a.respawnAt && this.time >= a.respawnAt) { a.respawnAt = 0; a.state = ST.GROUND; a.health = PLAYER.maxHealth; a.armor = (a.id % 3 === 0) ? 100 : 0; const [hx, hy, hz] = a.ai.home; this.teleport(a, hx, hy, hz, Math.PI / 2); }
    for (const a of this.actors) if (a.token && a.state === ST.DEAD && this.time - a.diedAt > 5 && this.variant !== 'tdm' && this.variant !== 'arena') { a.token = false; a.squad.placement = 0; this.redeploy(a, a.squad.members.find((m)=>m.state===ST.GROUND)?.x ?? this.zone.x, a.squad.members.find((m)=>m.state===ST.GROUND)?.z ?? this.zone.z, 120); this.toActor(a,{e:'redeployed'}); this.toSquad(a.squad,{e:'note',text:`${a.name} used Redeploy Token`,kind:'good'}); }
    this.updateGulags(dt);
    this.updateContracts(dt);
    this.updateRadio(dt);
    this.updateUAV(dt);
    this.snapAcc += dt;
    if (this.snapAcc >= 1 / SNAP_RATE - 0.001) {
      this.snapAcc = 0; this.snapSeq = 0;
      this.sendSnapshots();
    }
    this.flushEvents();
    this.checkEnd();
  }
}


function weaponLoot(w) { return { wid: w.id, rarity: w.rarity, ammo: w.ammo, att: w.att ?? [] }; }

function packLoot(l) {
  const extra = l.type === 'w' ? [l.wid, l.rarity, l.att ?? []] : l.type === 'ammo' ? l.at : l.type === 'streak' ? l.s : l.type === 'att' ? l.att : l.type === 'equip' ? l.eq : l.n ?? 0;
  return [l.id, l.type, r2(l.x), r2(l.y), r2(l.z), extra];
}
