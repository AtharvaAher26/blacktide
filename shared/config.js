// Game balance. Both server (authoritative) and client read from here.
export const MAP_SEED = 20261222;
export const TICK_RATE = 30;
export const SNAP_RATE = 20;
export const LOBBY_SIZE = 100; // total match capacity: human players + bots filling empty slots
export const MODES = { solo: 1, duos: 2, quads: 4 };
export const VARIANTS = { br: { size: 100 }, night: { size: 100 }, fast: { size: 24 }, tdm: { size: 32 }, arena: { size: 8 } };
export const BAGS = [null, { name: 'Scout Bag', cap: 8 }, { name: 'Raider Bag', cap: 14 }, { name: 'Titan Bag', cap: 20 }];
export const BAG_STACK = { plates: 5, med: 3, ammo: 300, equip: 3, att: 1 };
export const ATTACHMENTS = {
  scope: { name: '3x Scope', zoom: 1.9, spread: 0.75 },
  grip: { name: 'Angled Grip', spread: 0.72, recoil: 0.7 },
  suppressor: { name: 'Suppressor', quiet: true, dmg: 0.96 },
};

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
  ar: { name: 'M7 Ranger', cls: 'ASSAULT RIFLE', dmg: 30, head: 1.5, rpm: 660, mag: 30, reload: 2.1, auto: true, pellets: 1, spread: 3.0, adsSpread: 0.3, recoil: [0.62, 0.28], range: [40, 100], min: 0.7, ammo: 'rifle', zoom: 1.6, move: 0.98 },
  lmg: { name: 'Bastion 75', cls: 'LMG', dmg: 31, head: 1.4, rpm: 570, mag: 75, reload: 4.4, auto: true, pellets: 1, spread: 4.5, adsSpread: 0.55, recoil: [0.7, 0.42], range: [50, 110], min: 0.75, ammo: 'rifle', zoom: 1.6, move: 0.9 },
  shotgun: { name: 'Breacher-12', cls: 'SHOTGUN', dmg: 24, head: 1.25, rpm: 80, mag: 7, reload: 2.8, auto: false, pellets: 9, spread: 4.6, adsSpread: 3.2, recoil: [3.2, 0.9], range: [8, 24], min: 0.25, ammo: 'shell', zoom: 1.2, move: 0.98 },
  sniper: { name: 'Longbow .338', cls: 'SNIPER', dmg: 135, head: 2.3, rpm: 40, mag: 5, reload: 3.1, auto: false, pellets: 1, spread: 7.0, adsSpread: 0.0, recoil: [4.0, 0.8], range: [180, 450], min: 0.85, ammo: 'sniper', zoom: 4.5, move: 0.92, scope: true },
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
  { id: 'plates', name: 'Armor Plates x5', price: 1500, desc: 'Restock your plate carrier' },
  { id: 'ammo', name: 'Ammo Crate', price: 1000, desc: 'Max ammo, +2 frags' },
  { id: 'uav', name: 'UAV', price: 4000, desc: 'Reveals nearby hostiles for 30s' },
  { id: 'airstrike', name: 'Precision Airstrike', price: 3500, desc: 'Jet bombing run on your mark' },
  { id: 'cluster', name: 'Cluster Strike', price: 3000, desc: 'Saturation bombs on your mark' },
  { id: 'selfrevive', name: 'Self-Revive Kit', price: 4500, desc: 'Get yourself back up when downed' },
  { id: 'gasmask', name: 'Gas Mask', price: 2000, desc: '12s of gas protection' },
  { id: 'loadout', name: 'Loadout Drop', price: 8000, desc: 'Call in a Legendary loadout' },
  { id: 'redeploy', name: 'Redeploy Squadmate', price: 4000, desc: 'Buy back a fallen teammate' },
  { id: 'satchel', name: 'Armor Satchel', price: 2500, desc: 'Carry 12 plates, refill plates' },
  { id: 'sensor', name: 'Pulse Sensor', price: 3000, desc: 'Press B: scan hostiles 45m' },
  { id: 'token', name: 'Redeploy Token', price: 5000, desc: 'Auto-redeploy once after death' },
  { id: 'bag', name: 'Bag Upgrade', price: 2500, desc: 'Next bag tier: more carry slots' },
  { id: 'equipment', name: 'Equipment Pack', price: 1500, desc: '+2 frag, +2 stun, +2 smoke, +2 knives' },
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
