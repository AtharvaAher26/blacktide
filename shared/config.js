// Game balance. Both server (authoritative) and client read from here.
export const MAP_SEED = 20261222;
export const TICK_RATE = 30;
export const SNAP_RATE = 20;
export const LOBBY_SIZE = 100; // total match capacity: human players + bots filling empty slots
export const MODES = { solo: 1, duos: 2, quads: 4 };
export const VARIANTS = { br: { size: 100 }, night: { size: 100 }, fast: { size: 24 }, tdm: { size: 32 }, arena: { size: 8 }, training: { size: 13 } };
export const BAGS = [null, { name: 'Scout Bag', cap: 8 }, { name: 'Raider Bag', cap: 14 }, { name: 'Titan Bag', cap: 20 }];
export const BAG_STACK = { plates: 5, med: 3, ammo: 300, equip: 3, att: 1 };
// Five attachment slots. Every attachment changes real handling/stats on
// both client (feel/HUD) and server (damage, ammo, reload validation).
export const ATTACHMENTS = {
  reddot: { name: 'Red Dot Sight', slot: 'optic', zoom: 1.12, adsSpread: 0.82 },
  holo: { name: 'Holo Sight', slot: 'optic', zoom: 1.25, adsSpread: 0.76 },
  scope2: { name: '2x Scope', slot: 'optic', zoom: 1.45, adsSpread: 0.68 },
  scope: { name: '3x Scope', slot: 'optic', zoom: 1.9, adsSpread: 0.62 },
  scope4: { name: '4x Scope', slot: 'optic', zoom: 2.35, adsSpread: 0.55, move: 0.985 },
  suppressor: { name: 'Suppressor', slot: 'muzzle', quiet: true, dmg: 0.96, range: 0.94 },
  compensator: { name: 'Compensator', slot: 'muzzle', recoil: 0.72, spread: 1.08 },
  barrelLong: { name: 'Extended Barrel', slot: 'barrel', dmg: 1.04, range: 1.18, move: 0.975 },
  barrelShort: { name: 'Short Barrel', slot: 'barrel', range: 0.88, spread: 0.9, move: 1.025 },
  grip: { name: 'Angled Grip', slot: 'underbarrel', spread: 0.78, recoil: 0.78 },
  foregrip: { name: 'Vertical Foregrip', slot: 'underbarrel', spread: 0.88, recoil: 0.62, move: 0.99 },
  magExt: { name: 'Extended Magazine', slot: 'magazine', mag: 1.5, reload: 1.12, move: 0.99 },
  magFast: { name: 'Fast Magazine', slot: 'magazine', reload: 0.68 },
};
export const ATTACHMENT_IDS = Object.keys(ATTACHMENTS);
// One attachment per slot; attaching a new one replaces the old in that slot.
export function attachToWeapon(w, attId) {
  const att = ATTACHMENTS[attId];
  if (!w || !att) return null;
  w.att ??= [];
  const old = w.att.find((id) => ATTACHMENTS[id]?.slot === att.slot);
  if (old === attId) return null;
  w.att = w.att.filter((id) => ATTACHMENTS[id]?.slot !== att.slot);
  w.att.push(attId);
  return old ?? '';
}
export function weaponStats(id, att = []) {
  const base = WEAPONS[id];
  if (!base) return null;
  const out = { ...base, recoil: [...base.recoil], range: [...base.range], att: [...att] };
  for (const id2 of att) {
    const a = ATTACHMENTS[id2]; if (!a) continue;
    if (a.dmg) out.dmg *= a.dmg;
    if (a.spread) { out.spread *= a.spread; out.adsSpread *= a.spread; }
    if (a.adsSpread) out.adsSpread *= a.adsSpread;
    if (a.recoil) out.recoil = out.recoil.map((v) => v * a.recoil);
    if (a.range) out.range = out.range.map((v) => v * a.range);
    if (a.zoom) out.zoom *= a.zoom;
    if (a.move) out.move *= a.move;
    if (a.reload) out.reload *= a.reload;
    if (a.mag) out.mag = Math.max(1, Math.round(out.mag * a.mag));
    if (a.quiet) out.quiet = true;
  }
  return out;
}

export const CHAR_TYPES = ['male', 'female', 'other'];
export const COSTUMES = ['Forest Camo', 'Desert Tan', 'Urban Grey', 'Ashen Ops'];
export const CHUTES = [
  { name: 'Ember', a: 0x2b3138, b: 0xc9962b },
  { name: 'Crimson', a: 0x7a1f1f, b: 0xe8e3d8 },
  { name: 'Viper', a: 0x1f3d2a, b: 0x9fd356 },
  { name: 'Arctic', a: 0xdfe8ee, b: 0x3a6ea8 },
];
export const ST = { PLANE: 0, FREEFALL: 1, CHUTE: 2, GROUND: 3, DOWNED: 4, DEAD: 5, GULAG_WAIT: 6, GULAG: 7 };
export const FL = { CROUCH: 1, SPRINT: 2, SLIDE: 4, ADS: 8, FIRING: 16, RELOADING: 32, PLATING: 64, AIR: 128, VEHICLE: 256, LEANL: 512, LEANR: 1024, TAC: 2048 };
export const PERKS = { shadowstep:{name:'Shadowstep',desc:'Hidden from UAV/sensor while crouched'}, quickhands:{name:'Quick Hands',desc:'Faster reload, plates, equipment'}, longstride:{name:'Long Stride',desc:'Longer tactical sprint, faster slide'}, fieldmedic:{name:'Field Medic',desc:'Faster revive, extra plate space'} };

export const PLAYER = {
  radius: 0.36, standH: 1.8, crouchH: 1.25, downH: 0.75,
  eyeStand: 1.64, eyeCrouch: 1.08, eyeSlide: 0.82, eyeDown: 0.55,
  walk: 5.0, sprint: 7.6, tacSprint: 9.3, crouch: 2.7, ads: 3.1, crawl: 1.1, slide: 11,
  jump: 5.9, gravity: 17,
  maxHealth: 150, maxArmor: 150, plate: 50, maxPlates: 8,
  plateTime: 1.3, reviveTime: 4, selfReviveTime: 6, regenDelay: 5, regenRate: 35,
};

export const RARITY = [
  { name: 'Common', color: '#c3c9d1', mult: 1.0 },
  { name: 'Uncommon', color: '#62d36b', mult: 1.06 },
  { name: 'Rare', color: '#4aa9ff', mult: 1.12 },
  { name: 'Epic', color: '#bb72ff', mult: 1.18 },
  { name: 'Legendary', color: '#ffa033', mult: 1.26 },
];

// spread in degrees, range = [full damage, minimum damage] metres
export const WEAPONS = {
  pistol: { name: 'P9 Sidearm', cls: 'PISTOL', dmg: 32, head: 1.5, rpm: 380, mag: 15, reload: 1.3, auto: false, pellets: 1, spread: 1.6, adsSpread: 0.3, recoil: [1.1, 0.35], range: [18, 45], min: 0.6, ammo: 'light', zoom: 1.2, move: 1.0 },
  smg: { name: 'Vector-K', cls: 'SMG', dmg: 24, head: 1.4, rpm: 850, mag: 32, reload: 1.7, auto: true, pellets: 1, spread: 2.4, adsSpread: 0.8, recoil: [0.5, 0.35], range: [15, 40], min: 0.55, ammo: 'light', zoom: 1.3, move: 1.03 },
  ar: { name: 'M7 Ranger', cls: 'ASSAULT RIFLE', dmg: 30, head: 1.5, rpm: 660, mag: 30, reload: 2.1, auto: true, pellets: 1, spread: 3.0, adsSpread: 0.3, recoil: [0.62, 0.28], range: [40, 100], min: 0.7, ammo: 'rifle', zoom: 1.6, move: 0.98, velocity: 620, drop: 0.4 },
  lmg: { name: 'Bastion 75', cls: 'LMG', dmg: 31, head: 1.4, rpm: 570, mag: 75, reload: 4.4, auto: true, pellets: 1, spread: 4.5, adsSpread: 0.55, recoil: [0.7, 0.42], range: [50, 110], min: 0.75, ammo: 'rifle', zoom: 1.6, move: 0.9, velocity: 600, drop: 0.4 },
  shotgun: { name: 'Breacher-12', cls: 'SHOTGUN', dmg: 24, head: 1.25, rpm: 80, mag: 7, reload: 2.8, auto: false, pellets: 9, spread: 4.6, adsSpread: 3.2, recoil: [3.2, 0.9], range: [8, 24], min: 0.25, ammo: 'shell', zoom: 1.2, move: 0.98 },
  sniper: { name: 'Longbow .338', cls: 'SNIPER', dmg: 135, head: 2.3, rpm: 40, mag: 5, reload: 3.1, auto: false, pellets: 1, spread: 7.0, adsSpread: 0.0, recoil: [4.0, 0.8], range: [180, 450], min: 0.85, ammo: 'sniper', zoom: 4.5, move: 0.92, scope: true, velocity: 720, drop: 1 },
  burst: { name: 'Kite-3 Burst Rifle', cls: 'ASSAULT RIFLE', dmg: 27, head: 1.55, rpm: 780, mag: 30, reload: 2.0, auto: false, burst: 3, pellets: 1, spread: 2.5, adsSpread: 0.22, recoil: [0.5, 0.2], range: [45, 110], min: 0.68, ammo: 'rifle', zoom: 1.7, move: 0.99, velocity: 650, drop: 0.45 },
  tacsmg: { name: 'Wasp Suppressed SMG', cls: 'SMG', dmg: 21, head: 1.4, rpm: 720, mag: 36, reload: 1.9, auto: true, pellets: 1, spread: 2.0, adsSpread: 0.65, recoil: [0.42, 0.28], range: [18, 45], min: 0.58, ammo: 'light', zoom: 1.35, move: 1.04, quiet: true, velocity: 420, drop: 0.25 },
  dmr: { name: 'Harrier DMR', cls: 'MARKSMAN', dmg: 62, head: 2.0, rpm: 210, mag: 12, reload: 2.5, auto: false, pellets: 1, spread: 4.8, adsSpread: 0.05, recoil: [1.7, 0.45], range: [90, 260], min: 0.78, ammo: 'sniper', zoom: 3.2, move: 0.95, scope: true, velocity: 680, drop: 0.8 },
  autosg: { name: 'Mauler Auto Shotgun', cls: 'SHOTGUN', dmg: 15, head: 1.2, rpm: 210, mag: 10, reload: 3.2, auto: true, pellets: 8, spread: 5.2, adsSpread: 3.8, recoil: [1.8, 0.7], range: [7, 20], min: 0.22, ammo: 'shell', zoom: 1.15, move: 0.96 },
};
export const WEAPON_IDS = Object.keys(WEAPONS);
export const AMMO_TYPES = ['light', 'rifle', 'shell', 'sniper'];
export const AMMO_MAX = { light: 300, rifle: 300, shell: 48, sniper: 35 };
export const AMMO_PACK = { light: 45, rifle: 45, shell: 10, sniper: 8 };

export const STREAKS = {
  uav: 'UAV',
  airstrike: 'Precision Airstrike',
  cluster: 'Cluster Strike',
  loadout: 'Loadout Marker',
};

export const SHOP = [
  { id: 'plates', name: 'Armor Plates x5', price: 1000, desc: 'Restock your plate carrier' },
  { id: 'ammo', name: 'Ammo Crate', price: 750, desc: 'Max ammo, +2 frags' },
  { id: 'uav', name: 'UAV', price: 3500, desc: 'Reveals nearby hostiles for 30s' },
  { id: 'airstrike', name: 'Precision Airstrike', price: 3500, desc: 'Jet bombing run on your mark' },
  { id: 'cluster', name: 'Cluster Strike', price: 3000, desc: 'Saturation bombs on your mark' },
  { id: 'selfrevive', name: 'Self-Revive Kit', price: 4000, desc: 'Get yourself back up when downed' },
  { id: 'gasmask', name: 'Gas Mask', price: 2000, desc: '12s of gas protection' },
  { id: 'loadout', name: 'Loadout Drop', price: 6500, desc: 'Call in a Legendary loadout' },
  { id: 'redeploy', name: 'Redeploy Squadmate', price: 4000, desc: 'Buy back a fallen teammate' },
  { id: 'satchel', name: 'Armor Satchel', price: 2500, desc: 'Carry 12 plates, refill plates' },
  { id: 'sensor', name: 'Pulse Sensor', price: 2500, desc: 'Press N: scan hostiles 45m' },
  { id: 'token', name: 'Redeploy Token', price: 4500, desc: 'Auto-redeploy once after death' },
  { id: 'bag', name: 'Bag Upgrade', price: 2500, desc: 'Next bag tier: more carry slots' },
  { id: 'equipment', name: 'Equipment Pack', price: 1000, desc: '+2 frag, +2 stun, +2 smoke, +2 knives' },
];

export const LOADOUTS = [
  { name: 'ASSAULT', perk:'longstride', desc: 'M7 Ranger + Vector-K · Long Stride', w: [['ar', 4], ['smg', 3]] },
  { name: 'MARKSMAN', perk:'shadowstep', desc: 'Longbow .338 + Vector-K · Shadowstep', w: [['sniper', 4], ['smg', 3]] },
  { name: 'BREACHER', perk:'quickhands', desc: 'Breacher-12 + M7 Ranger · Quick Hands', w: [['shotgun', 4], ['ar', 3]] },
  { name: 'HEAVY', perk:'fieldmedic', desc: 'Bastion 75 + P9 Sidearm · Field Medic', w: [['lmg', 4], ['pistol', 3]] },
];

export const ZONE_START_R = 430;
export const ZONE_PHASES = [
  { wait: 175, shrink: 95, r: 240, dps: 3 },
  { wait: 125, shrink: 85, r: 150, dps: 5 },
  { wait: 90, shrink: 70, r: 88, dps: 8 },
  { wait: 75, shrink: 60, r: 42, dps: 12 },
  { wait: 60, shrink: 50, r: 18, dps: 16 },
  { wait: 45, shrink: 60, r: 0.5, dps: 24 },
];

export const DIFFICULTY = {
  recruit: { skill: 0.2, dmgScale: 0.45, react: 0.95 },
  regular: { skill: 0.55, dmgScale: 0.65, react: 0.65 },
  veteran: { skill: 0.9, dmgScale: 0.9, react: 0.4 },
};
