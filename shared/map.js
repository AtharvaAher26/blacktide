// Deterministic island generator. The server uses it for collision / line of sight,
// the client uses the exact same data to render it.
import { makeRng, fbm } from './rng.js';
import { MAP_SEED } from './config.js';

export const HALF = 320;
export const HM = 4;
export const HN = (HALF * 2) / HM + 1;
const T = 0.3; // wall thickness
const FH = 3.2; // floor height

export const POIS = [
  { id: 'harbor', name: 'MERIDIAN HARBOR', x: -200, z: 150, r: 70, h: 2.2 },
  { id: 'downtown', name: 'DOWNTOWN', x: 10, z: 5, r: 78, h: 6 },
  { id: 'base', name: 'FORT ASHGROVE', x: 170, z: -160, r: 68, h: 8 },
  { id: 'airfield', name: 'KESTREL AIRFIELD', x: -140, z: -160, r: 78, h: 5 },
  { id: 'village', name: 'SALT VILLAGE', x: 190, z: 110, r: 58, h: 4 },
  { id: 'radar', name: 'RADAR RIDGE', x: 20, z: -225, r: 42, h: 17 },
  { id: 'quarry', name: 'GRANITE QUARRY', x: -225, z: -15, r: 45, h: 4 },
  { id: 'farm', name: 'HOLLOW FARM', x: 40, z: 200, r: 55, h: 5 },
  { id: 'mill', name: 'TIMBER YARD', x: 225, z: -20, r: 42, h: 9 },
];

// named districts (same data as POIS; exported under both names)
export const DISTRICTS = POIS;

// Selectable maps. Same proven island skeleton (roads / stairs / nav / zone
// all keep working) re-themed per map: POI names, terrain flattening,
// material palette, vegetation, ground colours, lighting and a set of
// themed landmark props. All original names/art — genre references only.
export const MAPS = {
  kestrel: {
    name: 'KESTREL ISLAND', sub: 'Modern island · harbor + downtown', seed: 0,
    ground: 'green', veg: 1, bush: 1, grass: 1,
    sky: [0xa9c4d8, 0x2f66a8], fog: 0.00122, sun: 0xffe0b0, water: 0x14424f,
    poiNames: {},
    matMap: {},
  },
  frontline: {
    name: 'ASHEN FRONT 1944', sub: 'WW2 town · trenches + bunkers', seed: 1944,
    ground: 'mud', veg: 0.45, bush: 0.5, grass: 0.45, flatten: [5.2, 0.38],
    sky: [0xb8b0a0, 0x5d6a72], fog: 0.00165, sun: 0xf2ddba, water: 0x2c3a36,
    poiNames: { harbor: 'LANDING DOCKS', downtown: 'RUINED TOWN', base: 'FORT BASTION', airfield: 'GRASS AIRSTRIP', village: 'CHURCH VILLAGE', radar: 'ARTILLERY RIDGE', quarry: 'SHELL CRATERS', farm: 'BARN FIELDS', mill: 'SAWMILL' },
    matMap: { plaster_blue: 'plaster', white: 'plaster', corrugated: 'rust', roofmetal: 'rust', olive: 'stone', cont_blue: 'cont_green', cont_yellow: 'olive' },
  },
  ironcity: {
    name: 'IRON CITY 2032', sub: 'Modern war city · towers + checkpoints', seed: 2032,
    ground: 'urban', veg: 0.16, bush: 0.25, grass: 0.12, flatten: [6.2, 0.58],
    sky: [0x9fb4c4, 0x33506e], fog: 0.00145, sun: 0xffe6c4, water: 0x12333f,
    poiNames: { harbor: 'PORT TERMINAL', downtown: 'IRON DOWNTOWN', base: 'GARRISON HQ', airfield: 'SKYPORT', village: 'OLD QUARTER', radar: 'SIGNAL HEIGHTS', quarry: 'METRO YARDS', farm: 'DEPOT FIELDS', mill: 'FABRICATOR ROW' },
    matMap: { plaster: 'concrete', plaster_blue: 'glass', wood: 'darkmetal', barn: 'concrete', rooftile: 'roof', hay: 'crate', olive: 'concrete' },
  },
  duneharbor: {
    name: 'DUNE HARBOR', sub: 'Desert port · cranes + market', seed: 777,
    ground: 'sand', veg: 0.3, bush: 0.35, grass: 0.08, flatten: [4.2, 0.46],
    sky: [0xd8c9a8, 0x4a7ca8], fog: 0.00105, sun: 0xfff0cc, water: 0x166b7a,
    poiNames: { harbor: 'DUNE HARBOR', downtown: 'MARKET CITY', base: 'DESERT GARRISON', airfield: 'DUST AIRFIELD', village: 'PALM VILLAGE', radar: 'WATCHTOWER RIDGE', quarry: 'SALT QUARRY', farm: 'OASIS FARMS', mill: 'CARAVAN YARD' },
    matMap: { plaster_blue: 'white', olive: 'plaster', barn: 'plaster', corrugated_red: 'cont_yellow', wood: 'plaster' },
  },
};
export const MAP_IDS = Object.keys(MAPS);

// River from the west coast to a headwater lake south-west of downtown. It
// crosses exactly two roads; both crossings get a bridge. The channel bed is
// below the water plane (y=0) and below nav's walkable height, so the river
// is a real barrier and the bridges are the crossings. Nav has no notion of
// a deck over low ground (terrain height decides), so each bridge sits on a
// raised causeway strip hidden under the deck: that is what lets bots and
// vehicles actually path/drive across instead of treating the span as water.
export const RIVER = [[-308, 38], [-262, 48], [-218, 60], [-172, 72], [-128, 88], [-88, 104], [-52, 126]];
export const BRIDGES = [
  { x: -206.2, z: 63, axis: 'z', len: 36, wid: 9.5, deckY: 3.8 }, // quarry-harbor road
  // harbor-downtown road crosses diagonally, so the long rails have gaps where it enters/leaves
  { x: -97, z: 101, axis: 'x', len: 40, wid: 10, deckY: 6.5, gaps: { n: [-101, -89], s: [-117, -105] }, approach: [-124, 114, -70, 88] },
];
// Tunnel under Radar Ridge: a roofed trench (the heightfield cannot have
// ground over a void, and physics snaps bodies up to terrain height, so the
// trench floor IS the terrain and the ridge over it is collision boxes).
export const TUNNEL = { x0: -18, x1: 58, z: -239, half: 3.2, floorY: 12.5, roofY: 16.55 };

const ROAD_LINKS = [
  ['harbor', 'downtown', 30], ['downtown', 'base', -20], ['downtown', 'airfield', 25], ['downtown', 'village', 18],
  ['downtown', 'farm', -15], ['airfield', 'radar', -20], ['radar', 'base', -18], ['airfield', 'quarry', -20],
  ['quarry', 'harbor', -15], ['base', 'mill', 12], ['mill', 'village', 10], ['farm', 'village', 22], ['farm', 'harbor', 15],
];

const smooth = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

function rawHeight(x, z, seed, mapId = 'kestrel') {
  const n = fbm(x / 120 + 7.3, z / 120 - 2.1, seed, 4);
  let h = 1.4 + Math.pow(n, 1.7) * 30;
  const dr = Math.hypot(x - 20, z + 235);
  h += Math.max(0, 1 - dr / 110) * 10;
  for (const p of POIS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r + 35) h += (p.h - h) * smooth((p.r + 35 - d) / 35);
  }
  const flat = MAPS[mapId]?.flatten;
  if (flat) h += (flat[0] - h) * flat[1];
  // river channel: bed at -1.1 (under the y=0 water plane), banks blend out
  let rd = Math.hypot(x + 52, z - 126) - 6; // widened headwater lake
  for (let i = 1; i < RIVER.length; i++) rd = Math.min(rd, distToSeg(x, z, RIVER[i - 1][0], RIVER[i - 1][1], RIVER[i][0], RIVER[i][1]));
  if (rd < 14) h += (-1.1 - h) * (1 - smooth((rd - 5.5) / 8.5));
  // bridge causeways: raise the bed under each deck so nav/vehicles can cross
  for (const b of BRIDGES) {
    const hl = b.len / 2;
    const d = b.axis === 'x' ? distToSeg(x, z, b.x - hl, b.z, b.x + hl, b.z) : distToSeg(x, z, b.x, b.z - hl, b.x, b.z + hl);
    if (d < b.wid / 2 + 5 && h < b.deckY - 0.3) h += (b.deckY - 0.3 - h) * (1 - smooth((d - b.wid / 2) / 5));
    if (b.approach) { // road crosses diagonally: grade the road line itself up to deck level
      const ad = distToSeg(x, z, b.approach[0], b.approach[1], b.approach[2], b.approach[3]);
      if (ad < 10.5 && h < b.deckY - 0.3) h += (b.deckY - 0.3 - h) * (1 - smooth((ad - 5.5) / 5)); // wide: 4 m grid interpolation
    }
  }
  // tunnel trench through the radar plateau, ramping back up at both portals
  const tdz = Math.abs(z - TUNNEL.z);
  if (tdz < 5.6 && x > TUNNEL.x0 - 20 && x < TUNNEL.x1 + 20) {
    const along = Math.max(0, Math.min(1, (54 - Math.abs(x - 20)) / 16));
    const floorY = 17 - (17 - TUNNEL.floorY) * smooth(along);
    if (h > floorY) h += (floorY - h) * (1 - smooth((tdz - TUNNEL.half) / 2.4));
  }
  const q = Math.sqrt(Math.sqrt(x ** 4 + z ** 4));
  if (q > 280) h += (-7 - h) * smooth((q - 280) / 35);
  return h;
}

export function distToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

// car bodies: collision here, looks in public/js/vehicles.js. cabin = roofed part, rear (0) to nose (1)
export const CAR_SIZE = { length: 4.3, width: 1.95 };
export const CARS = {
  sedan: { cabin: [0.2, 0.7] }, suv: { cabin: [0.1, 0.7] }, truck: { cabin: [0.4, 0.75] },
  van: { cabin: [0, 0.8] }, police_car: { cabin: [0.2, 0.7] }, suv_luxury: { cabin: [0, 0.7] },
  boat: { cabin: [0.3, 0.7] }, // spawned by match.js, not placed by the map
};
const CAR_FOR = { paint_red: 'sedan', paint_blue: 'van', paint_green: 'suv', paint_white: 'police_car', yellow: 'suv_luxury', olive: 'truck' };

export function generateMap(seed = MAP_SEED, mapId = 'kestrel') {
  if (typeof seed === 'string') { mapId = seed; seed = MAP_SEED; }
  if (!MAPS[mapId]) mapId = 'kestrel';
  const theme = MAPS[mapId];
  const effSeed = seed + theme.seed;
  const pois = POIS.map((p) => ({ ...p, name: theme.poiNames[p.id] ?? p.name }));
  const rng = makeRng(effSeed);
  const heights = new Float32Array(HN * HN);
  for (let iz = 0; iz < HN; iz++) {
    for (let ix = 0; ix < HN; ix++) heights[iz * HN + ix] = rawHeight(-HALF + ix * HM, -HALF + iz * HM, effSeed, mapId);
  }
  // Same triangle split as the rendered terrain mesh.
  const height = (x, z) => {
    if (x < -HALF || x > HALF || z < -HALF || z > HALF) return -60;
    const gx = (x + HALF) / HM, gz = (z + HALF) / HM;
    const ix = Math.min(HN - 2, Math.floor(gx)), iz = Math.min(HN - 2, Math.floor(gz));
    const fx = gx - ix, fz = gz - iz;
    const i = iz * HN + ix;
    const h00 = heights[i], h10 = heights[i + 1], h01 = heights[i + HN], h11 = heights[i + HN + 1];
    if (fx + fz <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  };

  const boxes = [], decor = [], lootSpots = [], crateSpots = [], trees = [], rocks = [], bushes = [], windows = [];
  const footprints = [], buyStations = [], contractSpots = [], roads = [], cars = [], vehicles = [], interiors = [];
  const poi = Object.fromEntries(POIS.map((p) => [p.id, p]));

  for (const [a, b, bend] of ROAD_LINKS) {
    const A = poi[a], B = poi[b];
    const dx = B.x - A.x, dz = B.z - A.z, l = Math.hypot(dx, dz);
    const mx = (A.x + B.x) / 2 - (dz / l) * bend, mz = (A.z + B.z) / 2 + (dx / l) * bend;
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, u = 1 - t;
      pts.push([u * u * A.x + 2 * u * t * mx + t * t * B.x, u * u * A.z + 2 * u * t * mz + t * t * B.z]);
    }
    roads.push(pts);
  }
  const nearRoad = (x, z, d) => {
    for (const r of roads) {
      for (let i = 1; i < r.length; i++) if (distToSeg(x, z, r[i - 1][0], r[i - 1][1], r[i][0], r[i][1]) < d) return true;
    }
    return false;
  };

  // Flatten a level building pad into the height grid (terrain mesh + physics
  // read the same grid), blending back to natural ground over ~6 m. Without
  // this, slope-side doors sat up to ~0.9 m above the ground outside and
  // neither players nor bots could step in.
  function flattenPad(cx, cz, w, d, base) {
    const x0 = cx - w / 2 - 1, x1 = cx + w / 2 + 1, z0 = cz - d / 2 - 1, z1 = cz + d / 2 + 1;
    for (let iz = 0; iz < HN; iz++) for (let ix = 0; ix < HN; ix++) {
      const x = -HALF + ix * HM, z = -HALF + iz * HM;
      const dx = Math.max(x0 - x, 0, x - x1), dz = Math.max(z0 - z, 0, z - z1);
      const dist = Math.hypot(dx, dz);
      if (dist > 6) continue;
      const i = iz * HN + ix;
      heights[i] += (base - heights[i]) * (1 - smooth(dist / 6));
    }
  }

  // ---------- primitives ----------
  function addBox(x0, y0, z0, x1, y1, z1, mat, flags) {
    const b = { x0, y0, z0, x1, y1, z1, mat };
    if (flags) Object.assign(b, flags);
    boxes.push(b);
    return b;
  }
  const cbox = (cx, y, cz, w, h, d, mat, flags) => addBox(cx - w / 2, y, cz - d / 2, cx + w / 2, y + h, cz + d / 2, mat, flags);
  const deco = (x0, y0, z0, x1, y1, z1, mat) => decor.push({ type: 'box', x0, y0, z0, x1, y1, z1, mat });
  const cyl = (x, y, z, r, h, mat, extra) => decor.push({ type: 'cyl', x, y, z, r, h, mat, ...extra });

  function frame(axis, c, o, y, t) {
    const d = t / 2 + 0.04;
    const put = (a, b, v0, v1) => {
      if (axis === 'x') deco(a, v0, c - d, b, v1, c + d, 'trim');
      else deco(c - d, v0, a, c + d, v1, b, 'trim');
    };
    if (o.v0 > 0) put(o.a - 0.08, o.b + 0.08, y + o.v0 - 0.08, y + o.v0 + 0.02);
    put(o.a - 0.08, o.b + 0.08, y + o.v1 - 0.02, y + o.v1 + 0.1);
    put(o.a - 0.08, o.a + 0.02, y + o.v0, y + o.v1);
    put(o.b - 0.02, o.b + 0.08, y + o.v0, y + o.v1);
  }

  // Wall along `axis` at fixed coordinate c, with door / window openings.
  function wall(axis, c, a0, a1, y0, y1, openings, mat, t = T) {
    const put = (a, b, v0, v1) => {
      if (b - a < 0.01 || v1 - v0 < 0.01) return;
      if (axis === 'x') addBox(a, v0, c - t / 2, b, v1, c + t / 2, mat);
      else addBox(c - t / 2, v0, a, c + t / 2, v1, b, mat);
    };
    let cur = a0;
    for (const o of openings.slice().sort((p, q) => p.a - q.a)) {
      put(cur, o.a, y0, y1);
      if (o.v0 > 0) put(o.a, o.b, y0, y0 + o.v0);
      put(o.a, o.b, y0 + o.v1, y1);
      if (!o.noFrame) frame(axis, c, o, y0, t);
      if (o.v0 > 0) { // breakable window pane: transparent, blocks movement
        // while intact, breaks from shots/melee (networked per match)
        const pane = axis === 'x'
          ? { x0: o.a + 0.03, y0: y0 + o.v0 + 0.03, z0: c - 0.035, x1: o.b - 0.03, y1: y0 + o.v1 - 0.03, z1: c + 0.035 }
          : { x0: c - 0.035, y0: y0 + o.v0 + 0.03, z0: o.a + 0.03, x1: c + 0.035, y1: y0 + o.v1 - 0.03, z1: o.b - 0.03 };
        pane.id = windows.length;
        pane.axis = axis;
        pane.cx = (pane.x0 + pane.x1) / 2; pane.cy = (pane.y0 + pane.y1) / 2; pane.cz = (pane.z0 + pane.z1) / 2;
        pane.sill = y0 + o.v0;
        windows.push(pane);
        boxes.push({ ...pane, mat: 'windowglass', hidden: true, windowId: pane.id });
      } else if (o.v1 < 3) { // open door leaf flat against the inside wall
        const wdt = Math.min(o.b - o.a, 1.1);
        if (axis === 'x') deco(o.b + 0.05, y0, c + t / 2 + 0.02, o.b + 0.05 + wdt, y0 + o.v1 - 0.05, c + t / 2 + 0.09, 'wood');
        else deco(c + t / 2 + 0.02, y0, o.b + 0.05, c + t / 2 + 0.09, y0 + o.v1 - 0.05, o.b + 0.05 + wdt, 'wood');
      }
      cur = o.b;
    }
    put(cur, a1, y0, y1);
  }

  function stairsAndSlab(x0, z0, x1, z1, y, f, slabMat) {
    const back = f % 2 === 0;
    const zs0 = back ? z1 - T - 1.35 : z0 + T;
    const zs1 = back ? z1 - T : z0 + T + 1.35;
    const dir = back ? 1 : -1;
    const n = 10, rise = FH / n, run = 0.38;
    const start = back ? x0 + T + 0.95 : x1 - T - 0.95;
    for (let k = 1; k <= n; k++) {
      const a = start + (k - 1) * run * dir, b = start + k * run * dir;
      addBox(Math.min(a, b), y + (k - 1) * rise - 0.06, zs0, Math.max(a, b), y + k * rise, zs1, 'stairs');
    }
    const end = start + n * run * dir;
    const h0 = Math.min(start, end), h1 = Math.max(start, end);
    const sy0 = y + FH - 0.22, sy1 = y + FH;
    if (back) addBox(x0 + T, sy0, z0 + T, x1 - T, sy1, zs0, slabMat);
    else addBox(x0 + T, sy0, zs1, x1 - T, sy1, z1 - T, slabMat);
    addBox(x0 + T, sy0, zs0, h0, sy1, zs1, slabMat);
    addBox(h1, sy0, zs0, x1 - T, sy1, zs1, slabMat);
    const zc = (zs0 + zs1) / 2;
    // approach from inside the room, beside the flight (the old entry point
    // sat outside the side wall, so bots pressed against it forever)
    const approachZ = back ? zs0 - 1.0 : zs1 + 1.0;
    return {
      entry: [start + dir * 0.4, y, approachZ],
      mid: [start + dir * 0.4, y, zc],
      end: [end - dir * 0.2, y + FH, zc],
      exit: [end + dir * 0.9, y + FH, zc],
    };
  }

  function pitchedRoof(x0, z0, x1, z1, y, mat) {
    const w = x1 - x0, d = z1 - z0;
    const along = w >= d ? 'x' : 'z';
    const rise = Math.min(w, d) * 0.28;
    decor.push({ type: 'gable', x0: x0 - 0.4, z0: z0 - 0.4, x1: x1 + 0.4, z1: z1 + 0.4, y, h: rise, along, mat });
    for (let i = 0; i < 3; i++) {
      const s = (i + 0.5) / 3.3;
      const ya = y + (rise * i) / 3, yb = y + (rise * (i + 1)) / 3;
      if (along === 'x') addBox(x0, ya, z0 + (d / 2) * s, x1, yb, z1 - (d / 2) * s, mat, { hidden: true });
      else addBox(x0 + (w / 2) * s, ya, z0, x1 - (w / 2) * s, yb, z1, mat, { hidden: true });
    }
  }

  function building(cx, cz, w, d, floors, o = {}) {
    const base = o.h ?? height(cx, cz);
    const wallMat = o.wall ?? 'plaster';
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    footprints.push([x0 - 1, z0 - 1, x1 + 1, z1 + 1, 'building']);
    flattenPad(cx, cz, w, d, base);
    const interior = { x: cx, z: cz, x0, z0, x1, z1, base, floors, roofAccess: !!o.roofAccess && !o.pitched, stairs: [] };
    interiors.push(interior);
    addBox(x0 - 0.25, base - 1.4, z0 - 0.25, x1 + 0.25, base + 0.08, z1 + 0.25, 'foundation');
    const floor0 = base + 0.08;
    for (let f = 0; f < floors; f++) {
      const y = floor0 + f * FH, yT = y + FH;
      const top = f === floors - 1;
      const stairs = !top || o.roofAccess;
      const sides = [
        { axis: 'x', c: z0 + T / 2, a0: x0, a1: x1, name: 'front' },
        { axis: 'x', c: z1 - T / 2, a0: x0, a1: x1, name: 'back' },
        { axis: 'z', c: x0 + T / 2, a0: z0 + T, a1: z1 - T, name: 'left' },
        { axis: 'z', c: x1 - T / 2, a0: z0 + T, a1: z1 - T, name: 'right' },
      ];
      for (const s of sides) {
        const ops = [];
        if (f === 0 && (s.name === 'front' || (s.name === 'right' && w >= 9) || (s.name === 'left' && w >= 12))) {
          const dm = Math.floor((s.a0 + s.a1) / 2) + 0.5; // aligned with the nav grid
          ops.push({ a: dm - 0.9, b: dm + 0.9, v0: 0, v1: 2.45 });
        }
        const len = s.a1 - s.a0;
        const n = Math.floor((len - 1.0) / 3.1);
        for (let i = 0; i < n; i++) {
          const m = s.a0 + (len * (i + 0.5)) / n;
          const a = m - 0.65, b = m + 0.65;
          if (ops.some((p) => a < p.b + 0.45 && b > p.a - 0.45)) continue;
          ops.push({ a, b, v0: 1.05, v1: 2.3 });
        }
        wall(s.axis, s.c, s.a0, s.a1, y, yT, ops, wallMat);
      }
      // floor band trim on the outside
      deco(x0 - 0.06, yT - 0.2, z0 - 0.06, x1 + 0.06, yT - 0.02, z0 + 0.01, 'trim');
      deco(x0 - 0.06, yT - 0.2, z1 - 0.01, x1 + 0.06, yT - 0.02, z1 + 0.06, 'trim');
      deco(x0 - 0.06, yT - 0.2, z0, x0 + 0.01, yT - 0.02, z1, 'trim');
      deco(x1 - 0.01, yT - 0.2, z0, x1 + 0.06, yT - 0.02, z1, 'trim');
      // --- realistic facade dressing (visual only, hash-placed so the RNG
      // stream / loot layout never shifts): balconies, AC units, shutters,
      // signs, awnings, drainpipes, scorch damage, rubble at the base ---
      const hash = (a, b, c) => Math.abs(Math.floor(cx * 12.9898 + cz * 78.233 + a * 37.7 + b * 17.3 + c * 5.1)) % 100;
      const winXs = [];
      { const n = Math.floor((w - 1.0) / 3.1); for (let i = 0; i < n; i++) winXs.push(x0 + (w * (i + 0.5)) / n); }
      for (let i = 0; i < winXs.length; i++) {
        const mx = winXs[i], hsh = hash(f, i, 1);
        if (f > 0 && hsh < 42) { // balcony slab + rails, front face
          deco(mx - 1.05, y + 0.02, z0 - 0.95, mx + 1.05, y + 0.16, z0, 'concrete');
          deco(mx - 1.05, y + 0.16, z0 - 0.98, mx + 1.05, y + 1.02, z0 - 0.9, 'darkmetal');
          deco(mx - 1.08, y + 0.16, z0 - 0.98, mx - 1.0, y + 1.02, z0, 'darkmetal');
          deco(mx + 1.0, y + 0.16, z0 - 0.98, mx + 1.08, y + 1.02, z0, 'darkmetal');
          if (hsh < 14) deco(mx - 0.7, y + 0.16, z0 - 0.8, mx + 0.1, y + 0.62, z0 - 0.25, 'crate'); // stored crate
        } else if (hsh < 72) { // AC unit under the window
          deco(mx + 0.72, y + 0.42, z0 - 0.34, mx + 1.42, y + 1.0, z0 - 0.02, 'trim');
          cyl(mx + 1.07, y + 0.71, z0 - 0.36, 0.21, 0.05, 'darkmetal', { axis: 'z', center: true });
        }
        if (hash(f, i, 2) < 30) { // shutters
          deco(mx - 1.02, y + 1.02, z0 - 0.07, mx - 0.68, y + 2.34, z0 - 0.01, f % 2 ? 'olive' : 'wood');
          deco(mx + 0.68, y + 1.02, z0 - 0.07, mx + 1.02, y + 2.34, z0 - 0.01, f % 2 ? 'olive' : 'wood');
        }
        if (hash(f, i, 3) < 16) deco(mx - 0.55, y + 0.25, z0 - 0.05, mx + 0.55, y + 1.0, z0 - 0.01, 'scorched'); // blast scorch
        if (f > 0 && hash(f, i, 4) < 26) { // back balcony
          deco(mx - 1.05, y + 0.02, z1, mx + 1.05, y + 0.16, z1 + 0.95, 'concrete');
          deco(mx - 1.05, y + 0.16, z1 + 0.9, mx + 1.05, y + 1.02, z1 + 0.98, 'darkmetal');
        }
      }
      if (f === 0 && w >= 9) { // shop sign + awning over the front door side
        const signMats = ['sign_red', 'sign_teal', 'sign_yellow'];
        deco(cx - 2.6, y + 2.62, z0 - 0.22, cx + 2.6, y + 3.08, z0 - 0.04, signMats[hash(0, 0, 5) % 3]);
        deco(cx - 2.9, y + 2.42, z0 - 1.25, cx + 2.9, y + 2.52, z0, hash(0, 0, 6) < 50 ? 'barn' : 'olive');
        deco(cx - 2.8, y, z0 - 1.2, cx - 2.68, y + 2.42, z0 - 1.08, 'darkmetal');
        deco(cx + 2.68, y, z0 - 1.2, cx + 2.8, y + 2.42, z0 - 1.08, 'darkmetal');
      }
      if (f === 0) { // drainpipes + rubble piles against the walls
        cyl(x0 + 0.32, y, z0 - 0.14, 0.07, FH * floors, 'darkmetal');
        cyl(x1 - 0.32, y, z1 + 0.14, 0.07, FH * floors, 'darkmetal');
        for (let i = 0; i < 3; i++) {
          const rx = x0 + 1 + hash(0, i, 7) / 100 * (w - 2);
          deco(rx - 0.55, base, z0 - 0.75, rx + 0.55, base + 0.34 + (hash(0, i, 8) % 30) / 100, z0 - 0.05, 'rubble');
          deco(rx - 0.3, base + 0.3, z0 - 0.55, rx + 0.35, base + 0.58, z0 - 0.1, 'rubble');
        }
      }

      const slabMat = top && !o.pitched ? 'roof' : 'floor';
      if (stairs) interior.stairs.push(stairsAndSlab(x0, z0, x1, z1, y, f, slabMat));
      else addBox(x0 + T, yT - 0.22, z0 + T, x1 - T, yT, z1 - T, slabMat);

      // interior cover/furniture, clear of doors (centre), stairs (edge strip) and loot (side walls)
      if (w >= 9 && d >= 8) cbox(cx, y, cz + (f % 2 === 0 ? -d * 0.16 : d * 0.16), 2.6, 0.95, 1.1, 'wood');
      lootSpots.push([x0 + 1.3, y + 0.05, cz + (rng() - 0.5) * (d - 4)]);
      if (rng() < 0.75) lootSpots.push([x1 - 1.3, y + 0.05, cz + (rng() - 0.5) * (d - 4)]);
      if (rng() < 0.42) crateSpots.push([x1 - 1.1, y, z0 + 1.2, 1]); // corner, never in the side doorway
    }
    const roofY = floor0 + floors * FH;
    if (o.pitched) {
      pitchedRoof(x0, z0, x1, z1, roofY, o.roofMat ?? 'rooftile');
    } else {
      const p = 0.85;
      addBox(x0, roofY, z0, x1, roofY + p, z0 + 0.25, wallMat);
      addBox(x0, roofY, z1 - 0.25, x1, roofY + p, z1, wallMat);
      addBox(x0, roofY, z0 + 0.25, x0 + 0.25, roofY + p, z1 - 0.25, wallMat);
      addBox(x1 - 0.25, roofY, z0 + 0.25, x1, roofY + p, z1 - 0.25, wallMat);
      deco(x0 - 0.08, roofY + p, z0 - 0.08, x1 + 0.08, roofY + p + 0.1, z0 + 0.3, 'trim');
      deco(x0 - 0.08, roofY + p, z1 - 0.3, x1 + 0.08, roofY + p + 0.1, z1 + 0.08, 'trim');
      cbox(cx + w * 0.12, roofY, cz, 1.6, 1.0, 1.4, 'darkmetal');
      cyl(cx + w * 0.12, roofY + 1.0, cz, 0.5, 0.12, 'trim');
      if (floors >= 3) cyl(cx - w * 0.2, roofY, cz - d * 0.1, 0.06, 4.5, 'darkmetal');
      cyl(cx - w * 0.32, roofY, cz + d * 0.22, 0.85, 1.5, 'rust'); // rooftop water tank
      deco(cx - w * 0.32 - 0.9, roofY + 1.5, cz + d * 0.22 - 0.9, cx - w * 0.32 + 0.9, roofY + 1.66, cz + d * 0.22 + 0.9, 'darkmetal');
      deco(cx + w * 0.3 - 1.1, roofY + 0.32, cz - d * 0.26 - 0.7, cx + w * 0.3 + 1.1, roofY + 0.42, cz - d * 0.26 + 0.7, 'glass'); // solar panel
      deco(cx - w * 0.05 - 0.5, roofY, cz - d * 0.3 - 0.5, cx - w * 0.05 + 0.5, roofY + 0.8, cz - d * 0.3 + 0.5, 'trim'); // vent stack
      if (o.roofAccess && rng() < 0.8) crateSpots.push([cx - 0.5, roofY, cz, 1]);
      if (o.roofAccess) lootSpots.push([cx, roofY + 0.05, cz + 1.2]); // no stairs = no unreachable roof loot
    }
  }

  function warehouse(cx, cz, w, d, h, o = {}) {
    const base = o.h ?? height(cx, cz);
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    const mat = o.wall ?? 'corrugated';
    footprints.push([x0 - 1, z0 - 1, x1 + 1, z1 + 1, 'building']);
    flattenPad(cx, cz, w, d, base);
    interiors.push({ x: cx, z: cz, x0, z0, x1, z1, base, floors: 1, roofAccess: false, stairs: [] });
    addBox(x0 - 0.3, base - 1.4, z0 - 0.3, x1 + 0.3, base + 0.06, z1 + 0.3, 'foundation');
    const y = base + 0.06;
    const dw = Math.min(5.2, w - 4);
    const door = () => [{ a: cx - dw / 2, b: cx + dw / 2, v0: 0, v1: Math.min(h - 1.2, 4.2) }];
    const highWins = (a0, a1) => {
      const out = [];
      const len = a1 - a0, n = Math.floor(len / 4.5);
      for (let i = 0; i < n; i++) {
        const m = a0 + (len * (i + 0.5)) / n;
        out.push({ a: m - 0.9, b: m + 0.9, v0: h - 2.0, v1: h - 0.9 });
      }
      return out;
    };
    if (o.open === 'front') {
      addBox(x0, y, z1 - T, x0 + 1.2, y + h, z1, mat);
      addBox(x1 - 1.2, y, z1 - T, x1, y + h, z1, mat);
      addBox(x0 + 1.2, y + h - 1.0, z1 - T, x1 - 1.2, y + h, z1, mat);
    } else wall('x', z1 - T / 2, x0, x1, y, y + h, door(), mat);
    wall('x', z0 + T / 2, x0, x1, y, y + h, door(), mat);
    const side = (x) => {
      const m = Math.floor(cz) + 0.5;
      const ops = highWins(z0 + T, z1 - T).filter((p) => p.b < m - 1.2 || p.a > m + 1.2);
      ops.push({ a: m - 0.9, b: m + 0.9, v0: 0, v1: 2.5 });
      wall('z', x, z0 + T, z1 - T, y, y + h, ops, mat);
    };
    side(x0 + T / 2);
    side(x1 - T / 2);
    if (o.pitched) {
      addBox(x0, y + h, z0, x1, y + h + 0.18, z1, 'roofmetal');
      pitchedRoof(x0, z0, x1, z1, y + h + 0.18, o.roofMat ?? 'roofmetal');
    } else {
      addBox(x0 - 0.2, y + h, z0 - 0.2, x1 + 0.2, y + h + 0.25, z1 + 0.2, 'roofmetal');
      for (let i = -1; i <= 1; i++) deco(cx + i * w * 0.27 - 0.8, y + h + 0.25, cz - 1.5, cx + i * w * 0.27 + 0.8, y + h + 0.55, cz + 1.5, 'darkmetal');
    }
    // steel columns
    for (const x of [x0 + 0.45, x1 - 0.45]) {
      for (const z of [z0 + 0.45, z1 - 0.45]) cbox(x, y, z, 0.28, h, 0.28, 'darkmetal');
    }
    // interior cover
    const inside = [[x0 + 2.2, z0 + 2.2], [x1 - 2.2, z1 - 2.6], [x0 + 2.4, z1 - 2.8], [x1 - 2.4, z0 + 2.4]];
    for (let i = 0; i < inside.length; i++) {
      const [ix, iz] = inside[i];
      if (i < 2) {
        cbox(ix, y, iz, 1.3, 1.3, 1.3, 'crate');
        cbox(ix + 0.2, y + 1.3, iz, 0.9, 0.9, 0.9, 'crate');
      } else cbox(ix, y, iz, 2.0, 1.1, 1.0, 'crate');
      lootSpots.push([ix + (ix < cx ? 1.4 : -1.4), y + 0.05, iz]);
    }
    crateSpots.push([cx - w * 0.22, y, cz, 1]);
    if (w > 16) crateSpots.push([cx + w * 0.22, y, cz + 1, 1]);
    lootSpots.push([cx, y + 0.05, cz], [cx + 2, y + 0.05, cz - 2]); // was also on the roof: unreachable, removed
  }

  function container(cx, cz, rot, mat, level = 0, base) {
    const b = base ?? height(cx, cz);
    const L = 6.1, W = 2.45, H = 2.6;
    const w = rot ? W : L, d = rot ? L : W;
    cbox(cx, b + level * H, cz, w, H, d, mat);
    for (const s of [-1, 1]) {
      if (rot) deco(cx - w / 2 - 0.02, b + level * H + 0.1, cz + s * (d / 2) - 0.08, cx + w / 2 + 0.02, b + level * H + H - 0.05, cz + s * (d / 2) + 0.02, 'darkmetal');
      else deco(cx + s * (w / 2) - 0.08, b + level * H + 0.1, cz - d / 2 - 0.02, cx + s * (w / 2) + 0.02, b + level * H + H - 0.05, cz + d / 2 + 0.02, 'darkmetal');
    }
    if (level === 0) footprints.push([cx - w / 2 - 0.5, cz - d / 2 - 0.5, cx + w / 2 + 0.5, cz + d / 2 + 0.5, 'prop']);
  }

  function crate(cx, cz, s = 1.2, base) {
    const b = base ?? height(cx, cz);
    cbox(cx, b - 0.05, cz, s, s + 0.05, s, 'crate');
  }
  function barrier(cx, cz, rot, base) {
    const b = base ?? height(cx, cz);
    const w = rot ? 0.55 : 2.4, d = rot ? 2.4 : 0.55;
    cbox(cx, b - 0.1, cz, w, 1.15, d, 'concrete');
  }
  function sandbags(cx, cz, rot, len = 3.2, base) {
    const b = base ?? height(cx, cz);
    const w = rot ? 0.75 : len, d = rot ? len : 0.75;
    cbox(cx, b - 0.1, cz, w, 1.2, d, 'sandbag');
  }
  // rust wrecks are part of the world (static cover); painted cars can be driven, so they are
  // listed separately and simulated by shared/vehicle.js instead of being collision boxes
  function car(cx, cz, rot, mat, base) {
    const b = base ?? height(cx, cz);
    const { length: L, width: W } = CAR_SIZE;
    // which model: fixed by the paint, or by the position for wrecks (no extra random numbers)
    const type = CAR_FOR[mat] ?? ['sedan', 'suv', 'truck', 'van'][Math.abs(Math.floor(cx * 7.3 + cz * 13.7)) % 4];
    // the nose points along +x (rot false) or +z (rot true)
    const yaw = rot ? 0 : Math.PI / 2;
    const w = rot ? W : L, d = rot ? L : W;
    footprints.push([cx - w / 2 - 0.4, cz - d / 2 - 0.4, cx + w / 2 + 0.4, cz + d / 2 + 0.4, 'prop']);
    if (mat !== 'rust') {
      vehicles.push({ type, paint: mat, x: cx, y: b, z: cz, yaw });
      return;
    }
    const slab = (from, to, half, y0, y1, m) => {
      const a0 = -L / 2 + from * L, a1 = -L / 2 + to * L;
      if (rot) addBox(cx - half, y0, cz + a0, cx + half, y1, cz + a1, m, { noDraw: true });
      else addBox(cx + a0, y0, cz - half, cx + a1, y1, cz + half, m, { noDraw: true });
    };
    slab(0, 1, W / 2, b + 0.38, b + 1.06, mat);
    slab(CARS[type].cabin[0], CARS[type].cabin[1], W * 0.46, b + 1.06, b + 1.72, 'glass');
    cars.push({ type, paint: mat, x: cx, y: b, z: cz, yaw });
  }
  function watchtower(cx, cz, base) {
    const b = base ?? height(cx, cz);
    const H = 5.12;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cbox(cx + sx * 1.6, b - 0.3, cz + sz * 1.6, 0.3, H + 3.0, 0.3, 'wood');
    cbox(cx, b + H - 0.22, cz, 3.8, 0.22, 3.8, 'wood');
    addBox(cx - 1.9, b + H, cz - 1.9, cx + 1.9, b + H + 1.0, cz - 1.75, 'wood');
    addBox(cx - 1.9, b + H, cz + 1.75, cx + 1.9, b + H + 1.0, cz + 1.9, 'wood');
    addBox(cx - 1.9, b + H, cz - 1.75, cx - 1.75, b + H + 1.0, cz + 1.75, 'wood');
    addBox(cx + 1.75, b + H, cz - 1.75, cx + 1.9, b + H + 1.0, cz - 0.2, 'wood');
    cbox(cx, b + H + 2.7, cz, 4.4, 0.22, 4.4, 'roofmetal');
    // stair flight rising along +x side, arriving at the gap in the right rail
    const n = 16, rise = H / n, run = 0.4;
    for (let k = 1; k <= n; k++) {
      const za = cz + 0.4 + (n - k) * run;
      addBox(cx + 1.9, b + (k - 1) * rise - 0.08, za, cx + 3.2, b + k * rise, za + run, 'wood');
    }
    addBox(cx + 1.9, b + H - 0.22, cz - 0.3, cx + 3.2, b + H, cz + 0.4, 'wood');
    lootSpots.push([cx - 0.8, b + H + 0.05, cz]);
    crateSpots.push([cx - 0.9, b + H, cz + 0.8, 1]);
    footprints.push([cx - 2.5, cz - 2.5, cx + 3.5, cz + 7.5, 'prop']);
  }
  function silo(cx, cz, r, h) {
    const b = height(cx, cz);
    cbox(cx, b - 0.2, cz, r * 1.6, h, r * 1.6, 'corrugated', { hidden: true });
    cyl(cx, b - 0.2, cz, r, h, 'corrugated');
    decor.push({ type: 'dome', x: cx, y: b - 0.2 + h, z: cz, r, mat: 'roofmetal' });
    footprints.push([cx - r, cz - r, cx + r, cz + r, 'prop']);
  }
  function radarDish(cx, cz, r, ang) {
    const b = height(cx, cz);
    cbox(cx, b - 0.2, cz, 2.6, 2.2, 2.6, 'concrete');
    cbox(cx, b + 2, cz, 0.7, 3.2, 0.7, 'darkmetal');
    decor.push({ type: 'dish', x: cx, y: b + 6.2, z: cz, r, ang, mat: 'white' });
    footprints.push([cx - 2, cz - 2, cx + 2, cz + 2, 'prop']);
  }
  function fence(ax, az, bx, bz, mat = 'concrete', h = 2.4) {
    const len = Math.hypot(bx - ax, bz - az);
    const horiz = Math.abs(bx - ax) > Math.abs(bz - az);
    const n = Math.ceil(len / 4);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const y = height(x, z);
      cbox(x, y - 0.4, z, horiz ? len / n : 0.35, h + 0.4, horiz ? 0.35 : len / n, mat);
    }
  }
  function crane(cx, cz, rot) {
    const b = height(cx, cz);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cbox(cx + sx * 1.3, b - 0.2, cz + sz * 1.3, 0.4, 22, 0.4, 'yellow');
    for (let y = 3; y < 22; y += 4) {
      deco(cx - 1.5, b + y, cz - 1.5, cx + 1.5, b + y + 0.18, cz - 1.3, 'yellow');
      deco(cx - 1.5, b + y, cz + 1.3, cx + 1.5, b + y + 0.18, cz + 1.5, 'yellow');
      deco(cx - 1.5, b + y, cz - 1.3, cx - 1.3, b + y + 0.18, cz + 1.3, 'yellow');
      deco(cx + 1.3, b + y, cz - 1.3, cx + 1.5, b + y + 0.18, cz + 1.3, 'yellow');
    }
    if (rot) deco(cx - 0.5, b + 22, cz - 6, cx + 0.5, b + 23, cz + 22, 'yellow');
    else deco(cx - 6, b + 22, cz - 0.5, cx + 22, b + 23, cz + 0.5, 'yellow');
    deco(cx - 1.8, b + 20.4, cz - 1.8, cx + 1.8, b + 22, cz + 1.8, 'darkmetal');
    footprints.push([cx - 2, cz - 2, cx + 2, cz + 2, 'prop']);
  }

  // ---------- points of interest ----------
  // DOWNTOWN
  {
    const { x, z } = poi.downtown;
    building(x - 34, z - 32, 14, 12, 3, { wall: 'plaster', roofAccess: true });
    building(x - 4, z - 34, 10, 10, 2, { wall: 'brick' });
    building(x + 30, z - 30, 14, 14, 4, { wall: 'brick', roofAccess: true });
    building(x - 36, z + 2, 10, 14, 2, { wall: 'plaster_blue' });
    building(x + 37, z + 4, 12, 10, 3, { wall: 'concrete', roofAccess: true });
    building(x - 30, z + 36, 16, 12, 2, { wall: 'concrete' });
    building(x + 2, z + 36, 12, 12, 4, { wall: 'plaster', roofAccess: true });
    building(x + 34, z + 36, 12, 12, 2, { wall: 'brick', roofAccess: true });
    building(x + 62, z - 8, 9, 10, 1, { wall: 'plaster_blue', roofAccess: true });
    building(x - 62, z - 14, 9, 9, 1, { wall: 'brick', roofAccess: true });
    cbox(x, height(x, z) - 0.2, z, 5, 1.0, 5, 'concrete');
    cbox(x, height(x, z) + 0.8, z, 1.4, 6, 1.4, 'concrete');
    car(x - 16, z - 14, 0, 'paint_red'); car(x + 17, z + 16, 1, 'paint_blue'); car(x - 18, z + 19, 1, 'paint_white');
    car(x + 14, z - 17, 0, 'paint_white'); car(x + 2, z + 20, 0, 'paint_green'); car(x - 56, z + 28, 1, 'paint_red');
    for (const [dx, dz, r] of [[-10, -5, 1], [10, 6, 1], [-5, 11, 0], [6, -11, 0], [-21, 0, 1], [21, -6, 1]]) barrier(x + dx, z + dz, r);
    crate(x + 20, z + 1); crate(x + 20, z + 2.4, 0.9); crate(x - 22, z - 14, 1.3);
    lootSpots.push([x + 3.5, height(x, z) + 0.05, z + 3.5], [x - 3.5, height(x, z) + 0.05, z - 3.5]);
    crateSpots.push([x + 4, height(x + 4, z - 3), z - 3, 1], [x - 46, height(x - 46, z + 20), z + 20, 1]);
  }
  // MERIDIAN HARBOR
  {
    const { x, z } = poi.harbor;
    warehouse(x - 28, z - 28, 22, 16, 6.5, { wall: 'corrugated' });
    warehouse(x + 26, z - 30, 18, 24, 7, { wall: 'corrugated_red' });
    building(x + 40, z + 26, 10, 9, 2, { wall: 'plaster', roofAccess: true });
    const cols = ['cont_red', 'cont_blue', 'cont_green', 'cont_yellow'];
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 6; col++) {
        if (rng() < 0.2) continue;
        const cx = x - 42 + col * 12 + (row % 2) * 2, cz = z + 4 + row * 10;
        const mat = cols[Math.floor(rng() * 4)];
        const b = height(cx, cz);
        container(cx, cz, false, mat, 0, b);
        if (rng() < 0.38) container(cx + (rng() - 0.5) * 1.5, cz, false, cols[Math.floor(rng() * 4)], 1, b);
        else if (rng() < 0.5) lootSpots.push([cx, b + 2.65, cz]);
        if (rng() < 0.35) crate(cx + 4.3, cz + 0.4, 1.25, height(cx + 4.3, cz + 0.4));
        if (rng() < 0.3) crateSpots.push([cx, height(cx, cz + 2.4), cz + 2.4, 1]);
        lootSpots.push([cx - 1, height(cx - 1, cz - 2.6) + 0.05, cz - 2.6]);
      }
    }
    crane(x - 52, z - 2, true);
    crane(x - 52, z + 42, false);
    car(x + 8, z - 8, 1, 'paint_white');
  }
  // FORT ASHGROVE
  {
    const { x, z } = poi.base;
    building(x - 2, z - 22, 18, 12, 3, { wall: 'olive', roofAccess: true });
    warehouse(x - 30, z + 8, 20, 10, 4.5, { wall: 'olive' });
    warehouse(x - 30, z + 28, 20, 10, 4.5, { wall: 'olive' });
    warehouse(x + 28, z + 20, 20, 18, 8, { wall: 'corrugated', open: 'front' });
    building(x + 34, z - 16, 9, 9, 1, { wall: 'concrete', roofAccess: true });
    watchtower(x - 46, z - 44); watchtower(x + 44, z - 44); watchtower(x + 46, z + 38); watchtower(x - 48, z + 38);
    for (const [ax, az, bx, bz] of [[-52, -50, -10, -50], [8, -50, 52, -50], [-52, 52, -10, 52], [8, 52, 52, 52], [-52, -50, -52, -8], [-52, 8, -52, 52], [52, -50, 52, -8], [52, 8, 52, 52]]) {
      fence(x + ax, z + az, x + bx, z + bz);
    }
    for (const [dx, dz, r] of [[-6, 48, 0], [6, 48, 0], [-6, -46, 0], [6, -46, 0], [-48, -5, 1], [48, 5, 1], [0, 4, 0], [-9, -6, 1], [11, -4, 0]]) sandbags(x + dx, z + dz, r);
    car(x + 6, z + 16, 0, 'olive'); car(x + 6, z + 22, 0, 'olive'); car(x - 8, z + 34, 1, 'olive');
    container(x + 36, z + 42, false, 'cont_green'); container(x + 20, z - 36, false, 'cont_green'); container(x - 26, z - 34, true, 'cont_green');
    for (const [dx, dz] of [[2, -6], [-14, 18], [-14, 0], [16, -20], [26, -36], [-40, -20]]) crateSpots.push([x + dx, height(x + dx, z + dz), z + dz, 1]);
    for (let i = 0; i < 16; i++) lootSpots.push([x - 40 + rng() * 80, 0, z - 40 + rng() * 85, 'ground']);
  }
  // KESTREL AIRFIELD
  {
    const { x, z } = poi.airfield;
    const b = height(x, z);
    deco(x - 72, b - 0.1, z + 14, x + 72, b + 0.04, z + 34, 'asphalt');
    for (let i = -66; i < 70; i += 10) deco(x + i, b + 0.04, z + 23.7, x + i + 5, b + 0.055, z + 24.3, 'white');
    warehouse(x - 40, z - 14, 22, 18, 8.5, { wall: 'corrugated', open: 'front' });
    warehouse(x - 10, z - 14, 22, 18, 8.5, { wall: 'corrugated', open: 'front' });
    // control tower
    cbox(x + 36, b - 0.2, z - 24, 6, 13, 6, 'concrete');
    cbox(x + 36, b + 12.8, z - 24, 8.4, 0.4, 8.4, 'darkmetal');
    cbox(x + 36, b + 13.2, z - 24, 7.6, 2.4, 7.6, 'glass');
    cbox(x + 36, b + 15.6, z - 24, 8.6, 0.35, 8.6, 'white');
    cyl(x + 36, b + 15.9, z - 24, 0.08, 4, 'darkmetal');
    footprints.push([x + 31, z - 29, x + 41, z - 19, 'prop']);
    building(x + 48, z - 8, 12, 10, 2, { wall: 'concrete', roofAccess: true });
    building(x + 26, z - 2, 9, 8, 1, { wall: 'plaster', roofAccess: true });
    // grounded transport wreck
    cbox(x + 8, b + 0.6, z + 44, 18, 2.6, 3.2, 'white');
    cbox(x + 7, b + 2.0, z + 38.4, 3.4, 0.35, 8, 'white');
    cbox(x + 7, b + 2.0, z + 49.6, 3.4, 0.35, 8, 'white');
    cbox(x - 2.2, b + 0.9, z + 44, 2.4, 1.8, 2.2, 'glass');
    cbox(x + 16, b + 3.2, z + 44, 2.0, 2.8, 0.35, 'paint_red');
    for (const [dx, dz] of [[-56, 6], [-54, 8.5], [12, 4], [20, 8], [-24, 46], [30, 40]]) crate(x + dx, z + dz, 1.3);
    container(x - 58, z - 18, true, 'cont_blue'); container(x - 58, z - 8, true, 'cont_yellow'); container(x + 52, z + 40, false, 'cont_red');
    car(x + 18, z - 18, 0, 'yellow'); car(x - 30, z + 6, 0, 'paint_white');
    for (let i = 0; i < 14; i++) lootSpots.push([x - 60 + rng() * 120, 0, z - 2 + rng() * 45, 'ground']);
    crateSpots.push([x - 57, height(x - 57, z + 2), z + 2, 1], [x + 14, height(x + 14, z + 41), z + 41, 1], [x + 36, height(x + 36, z - 17), z - 19.5, 1]);
  }
  // SALT VILLAGE
  {
    const { x, z } = poi.village;
    const houses = [[-28, -24, 10, 9, 2, 'plaster'], [-4, -30, 9, 8, 1, 'plaster_blue'], [22, -26, 11, 9, 2, 'brick'], [-34, 4, 9, 10, 1, 'brick'],
      [30, 2, 10, 10, 2, 'plaster'], [-24, 30, 11, 9, 2, 'plaster_blue'], [4, 32, 9, 9, 1, 'plaster'], [28, 28, 10, 9, 2, 'plaster']];
    for (const [dx, dz, w, d, f, wall] of houses) building(x + dx, z + dz, w, d, f, { wall, pitched: true });
    cbox(x, height(x, z) - 0.2, z, 3, 1.1, 3, 'brick');
    for (const [dx, dz, r] of [[-12, -8, 0], [12, 8, 0], [-10, 14, 1], [13, -10, 1]]) fence(x + dx - (r ? 0 : 4), z + dz - (r ? 4 : 0), x + dx + (r ? 0 : 4), z + dz + (r ? 4 : 0), 'brick', 1.15);
    car(x - 14, z + 5, 1, 'paint_green'); car(x + 16, z - 2, 1, 'paint_red');
    for (let i = 0; i < 9; i++) lootSpots.push([x - 20 + rng() * 40, 0, z - 20 + rng() * 40, 'ground']);
    crateSpots.push([x + 3, height(x + 3, z + 4), z + 4, 1]);
  }
  // TIMBER YARD
  {
    const { x, z } = poi.mill;
    warehouse(x - 10, z - 14, 18, 13, 5, { wall: 'wood', pitched: true });
    building(x + 18, z + 10, 10, 9, 2, { wall: 'wood', pitched: true });
    warehouse(x - 14, z + 18, 14, 11, 4.5, { wall: 'wood' });
    for (const [dx, dz] of [[16, -18], [16, -10], [2, 6], [-30, 2]]) {
      const b = height(x + dx, z + dz);
      cbox(x + dx, b - 0.1, z + dz, 6, 1.4, 2.2, 'wood', { hidden: true });
      for (let i = 0; i < 3; i++) cyl(x + dx, b + 0.35, z + dz - 0.7 + i * 0.7, 0.36, 6, 'log', { axis: 'x', center: true });
      for (let i = 0; i < 2; i++) cyl(x + dx, b + 0.95, z + dz - 0.35 + i * 0.7, 0.36, 6, 'log', { axis: 'x', center: true });
      footprints.push([x + dx - 3.4, z + dz - 1.5, x + dx + 3.4, z + dz + 1.5, 'prop']);
    }
    car(x + 4, z - 4, 0, 'yellow');
    for (let i = 0; i < 8; i++) lootSpots.push([x - 25 + rng() * 50, 0, z - 25 + rng() * 50, 'ground']);
    crateSpots.push([x + 8, height(x + 8, z), z, 1]);
  }
  // GRANITE QUARRY
  {
    const { x, z } = poi.quarry;
    building(x + 14, z - 20, 10, 9, 2, { wall: 'concrete', roofAccess: true });
    warehouse(x - 12, z + 20, 16, 12, 5.5, { wall: 'corrugated_red' });
    container(x - 14, z - 8, false, 'cont_yellow'); container(x + 12, z + 6, true, 'cont_red'); container(x - 2, z - 26, false, 'cont_blue');
    crane(x - 24, z - 20, false);
    for (let i = 0; i < 22; i++) {
      const a = rng() * Math.PI * 2, r = 16 + rng() * 26;
      const rx = x + Math.cos(a) * r, rz = z + Math.sin(a) * r;
      if (footprints.some((f) => rx > f[0] - 3 && rx < f[2] + 3 && rz > f[1] - 3 && rz < f[3] + 3)) continue;
      rocks.push({ x: rx, y: height(rx, rz), z: rz, s: 1.4 + rng() * 1.8, a: rng() * 6.28 });
    }
    for (let i = 0; i < 10; i++) lootSpots.push([x - 25 + rng() * 50, 0, z - 25 + rng() * 50, 'ground']);
    crateSpots.push([x, height(x, z), z, 1], [x + 5, height(x + 5, z - 12), z - 12, 1]);
  }
  // RADAR RIDGE
  {
    const { x, z } = poi.radar;
    building(x - 2, z + 8, 14, 10, 2, { wall: 'white', roofAccess: true });
    building(x + 22, z - 4, 8, 8, 1, { wall: 'concrete', roofAccess: true });
    building(x - 24, z - 2, 8, 9, 1, { wall: 'concrete', roofAccess: true });
    radarDish(x - 12, z - 20, 5, 0.6);
    radarDish(x + 12, z - 22, 4, -0.5);
    for (const [dx, dz, r] of [[0, -10, 0], [-14, 8, 1], [14, 10, 1], [0, 26, 0]]) sandbags(x + dx, z + dz, r);
    for (let i = 0; i < 7; i++) lootSpots.push([x - 25 + rng() * 50, 0, z - 20 + rng() * 40, 'ground']);
    crateSpots.push([x, height(x, z - 14), z - 14, 1]);
  }
  // HOLLOW FARM
  {
    const { x, z } = poi.farm;
    warehouse(x - 16, z - 6, 16, 20, 5.5, { wall: 'barn', pitched: true, roofMat: 'roofmetal' });
    building(x + 20, z - 16, 11, 10, 2, { wall: 'plaster', pitched: true });
    warehouse(x + 18, z + 18, 13, 10, 4, { wall: 'barn', pitched: true });
    silo(x - 34, z - 16, 3, 11); silo(x - 34, z - 8, 3, 9);
    fence(x - 44, z + 24, x - 6, z + 24, 'wood', 1.1); fence(x - 44, z + 40, x - 6, z + 40, 'wood', 1.1); fence(x - 44, z + 24, x - 44, z + 40, 'wood', 1.1);
    for (const [dx, dz] of [[0, 8], [1.6, 8.4], [0.6, 8.2], [-30, 30], [-20, 34], [4, -26]]) {
      const b = height(x + dx, z + dz);
      cbox(x + dx, b - 0.1, z + dz, 1.5, 1.2, 1.2, 'hay');
    }
    car(x + 6, z - 2, 1, 'paint_red');
    for (let i = 0; i < 10; i++) lootSpots.push([x - 40 + rng() * 70, 0, z - 20 + rng() * 55, 'ground']);
    crateSpots.push([x - 25, height(x - 25, z + 32), z + 32, 1], [x + 3, height(x + 3, z + 4), z + 4, 1]);
  }
  // ---------- bridges over the river ----------
  for (const b of BRIDGES) {
    const hl = b.len / 2, hw = b.wid / 2;
    const x0 = b.axis === 'x' ? b.x - hl : b.x - hw, x1 = b.axis === 'x' ? b.x + hl : b.x + hw;
    const z0 = b.axis === 'x' ? b.z - hw : b.z - hl, z1 = b.axis === 'x' ? b.z + hw : b.z + hl;
    addBox(x0, b.deckY - 0.35, z0, x1, b.deckY, z1, 'concrete'); // deck (step up 0.3 from the causeway)
    deco(x0 + 0.3, b.deckY, z0 + 0.3, x1 - 0.3, b.deckY + 0.03, z1 - 0.3, 'asphalt');
    for (const t of [-0.34, 0, 0.34]) { // piers down into the channel
      const px = b.axis === 'x' ? b.x + t * b.len : b.x, pz = b.axis === 'x' ? b.z : b.z + t * b.len;
      cbox(px, -1.6, pz, b.axis === 'x' ? 1.3 : b.wid - 1.8, b.deckY + 1.25, b.axis === 'x' ? b.wid - 1.8 : 1.3, 'foundation');
    }
    // rails on the long sides (collision: keeps cars/bots on the deck, nav-blocked cells)
    const rail = (rx0, rz0, rx1, rz1) => {
      addBox(rx0, b.deckY, rz0, rx1, b.deckY + 0.55, rz1, 'concrete');
      deco(rx0, b.deckY + 0.82, rz0, rx1, b.deckY + 0.95, rz1, 'darkmetal');
    };
    if (b.axis === 'z') {
      rail(x0, z0, x0 + 0.28, z1);
      rail(x1 - 0.28, z0, x1, z1);
    } else {
      rail(x0, z0, b.gaps.n[0], z0 + 0.28); rail(b.gaps.n[1], z0, x1, z0 + 0.28);
      rail(x0, z1 - 0.28, b.gaps.s[0], z1); rail(b.gaps.s[1], z1 - 0.28, x1, z1);
    }
    footprints.push([x0 - 0.5, z0 - 0.5, x1 + 0.5, z1 + 0.5, 'prop']);
    lootSpots.push([b.axis === 'x' ? b.x + hl - 3 : b.x + hw - 1.2, b.deckY + 0.05, b.axis === 'x' ? b.z - hw + 1.2 : b.z + hl - 3, 'mid']);
    crateSpots.push([b.axis === 'x' ? x0 - 2.5 : x1 + 2.5, height(b.axis === 'x' ? x0 - 2.5 : x1 + 2.5, b.axis === 'x' ? z1 + 2 : z0 - 2.5), b.axis === 'x' ? z1 + 2 : z0 - 2.5, 1]);
  }

  // ---------- tunnel under Radar Ridge ----------
  {
    const { x0, x1, z, half, floorY, roofY } = TUNNEL;
    addBox(x0, floorY - 0.25, z - half, x1, floorY + 0.02, z + half, 'asphalt'); // floor slab
    addBox(x0, floorY - 0.7, z - half - 0.6, x1, roofY, z - half, 'concrete'); // walls
    addBox(x0, floorY - 0.7, z + half, x1, roofY, z + half + 0.6, 'concrete');
    addBox(x0, roofY, z - half - 0.9, x1, roofY + 0.4, z + half + 0.9, 'foundation'); // roof
    // Terraced ridge cover over the roof. The bottom step reaches 7.4 m out:
    // the 4 m height grid interpolates the trench slope that far, and a
    // narrower cover left a pit strip beside each wall that trapped anyone
    // crossing over the tunnel. Each step up is < 0.4 m.
    addBox(x0 - 1, roofY + 0.4, z - 7.4, x1 + 1, roofY + 0.7, z + 7.4, 'foundation');
    addBox(x0 + 1, roofY + 0.7, z - 5.4, x1 - 1, roofY + 1.0, z + 5.4, 'foundation');
    addBox(x0 + 2, roofY + 1.0, z - 3.6, x1 - 2, roofY + 1.3, z + 3.6, 'concrete');
    addBox(x0 + 4, roofY + 1.3, z - 2.0, x1 - 4, roofY + 1.55, z + 2.0, 'concrete');
    for (const px of [x0, x1]) { // portal frames
      addBox(px - 0.45, floorY - 0.5, z - half - 0.9, px + 0.45, roofY + 1.0, z - half + 0.3, 'brick');
      addBox(px - 0.45, floorY - 0.5, z + half - 0.3, px + 0.45, roofY + 1.0, z + half + 0.9, 'brick');
      addBox(px - 0.45, roofY, z - half - 0.9, px + 0.45, roofY + 1.0, z + half + 0.9, 'brick');
    }
    for (let x = x0 + 9; x < x1 - 4; x += 11) { // ribs + lights (visual only)
      deco(x - 0.25, floorY, z - half, x + 0.25, roofY, z - half + 0.18, 'trim');
      deco(x - 0.25, floorY, z + half - 0.18, x + 0.25, roofY, z + half, 'trim');
      deco(x - 0.6, roofY - 0.28, z - 0.35, x + 0.6, roofY - 0.06, z + 0.35, 'yellow');
    }
    cbox(2, floorY, z - 2.35, 1.3, 1.3, 1.3, 'crate'); // interior cover, lane stays ~4.5 m wide
    cbox(36, floorY, z + 2.35, 1.3, 1.3, 1.3, 'crate');
    sandbags(19, z + 2.45, 0, 3.0, floorY);
    lootSpots.push([11, floorY + 0.05, z, 'high'], [46, floorY + 0.05, z, 'high']);
    crateSpots.push([27, floorY, z - 2.3, 1]);
    footprints.push([x0 - 2, z - 6, x1 + 2, z + 6, 'prop']);
    // bots treat it like a (stairless) building: clear it, path through the portals
    interiors.push({ x: (x0 + x1) / 2, z, x0, z0: z - half, x1, z1: z + half, base: floorY, floors: 1, roofAccess: false, stairs: [], kind: 'tunnel' });
  }


  // ---------- themed landmark props per map ----------
  // Cover-looking props get real collision boxes (sandbags/barriers/walls);
  // pure dressing (wire, signs, helipad paint) is decor tight to geometry.
  const wire = (ax, az, bx, bz) => { // barbed-wire line: posts + 3 strands
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(len / 3));
    for (let i = 0; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
      cyl(x, height(x, z) - 0.1, z, 0.05, 1.15, 'darkmetal');
    }
    for (const h of [0.45, 0.75, 1.05]) {
      const steps = Math.ceil(len / 2);
      for (let i = 0; i < steps; i++) {
        const x0 = ax + ((bx - ax) * i) / steps, z0 = az + ((bz - az) * i) / steps;
        const x1 = ax + ((bx - ax) * (i + 1)) / steps, z1 = az + ((bz - az) * (i + 1)) / steps;
        deco(Math.min(x0, x1) - 0.03, height((x0 + x1) / 2, (z0 + z1) / 2) + h, Math.min(z0, z1) - 0.03,
             Math.max(x0, x1) + 0.03, height((x0 + x1) / 2, (z0 + z1) / 2) + h + 0.05, Math.max(z0, z1) + 0.03, 'darkmetal');
      }
    }
  };
  const trench = (ax, az, bx, bz) => { // mud strip + sandbag lip both sides
    const len = Math.hypot(bx - ax, bz - az), horiz = Math.abs(bx - ax) > Math.abs(bz - az);
    const steps = Math.ceil(len / 4);
    for (let i = 0; i < steps; i++) {
      const x = ax + ((bx - ax) * (i + 0.5)) / steps, z = az + ((bz - az) * (i + 0.5)) / steps, y = height(x, z);
      deco(x - (horiz ? 2 : 1.1), y + 0.02, z - (horiz ? 1.1 : 2), x + (horiz ? 2 : 1.1), y + 0.14, z + (horiz ? 1.1 : 2), 'mud');
      if (i % 2 === 0) {
        sandbags(x + (horiz ? 0 : 1.7), z + (horiz ? 1.7 : 0), horiz ? 0 : 1, 3.4);
        sandbags(x - (horiz ? 0 : 1.7), z - (horiz ? 1.7 : 0), horiz ? 0 : 1, 3.4);
      }
    }
    footprints.push([Math.min(ax, bx) - 2.5, Math.min(az, bz) - 2.5, Math.max(ax, bx) + 2.5, Math.max(az, bz) + 2.5, 'prop']);
  };
  const bunker = (cx, cz, rot) => {
    const b = height(cx, cz), w = rot ? 5 : 8, d = rot ? 8 : 5;
    cbox(cx, b - 0.3, cz, w, 2.5, d, 'concrete');
    cbox(cx, b + 2.2, cz, w + 0.7, 0.45, d + 0.7, 'foundation');
    deco(cx - (rot ? 0 : 2.6), b + 1.35, cz - (rot ? 2.6 : 0) - (rot ? 0 : d / 2 + 0.06), cx + (rot ? 0 : 2.6) + (rot ? -w / 2 - 0.06 : 0), b + 1.75, cz + (rot ? 2.6 : 0) + (rot ? 0 : -d / 2), 'scorched');
    sandbags(cx, cz - d / 2 - 1.4, 0, w * 0.8, b);
    sandbags(cx, cz + d / 2 + 1.4, 0, w * 0.8, b);
    footprints.push([cx - w / 2 - 1, cz - d / 2 - 2.2, cx + w / 2 + 1, cz + d / 2 + 2.2, 'prop']);
    lootSpots.push([cx + w / 2 + 2.2, height(cx + w / 2 + 2.2, cz) + 0.05, cz, 'high']);
  };
  const ruinedWall = (cx, cz, rot, len, h) => {
    const b = height(cx, cz);
    const segs = 4;
    for (let i = 0; i < segs; i++) {
      const t = (i + 0.5) / segs - 0.5, sh = h * (0.45 + 0.55 * Math.abs(Math.sin(cx + i * 2.1)));
      if (rot) cbox(cx, b - 0.2, cz + t * len, 0.45, sh, len / segs - 0.15, 'brick');
      else cbox(cx + t * len, b - 0.2, cz, len / segs - 0.15, sh, 0.45, 'brick');
    }
    deco(cx - (rot ? 0.9 : len / 3), b, cz - (rot ? len / 3 : 0.9), cx + (rot ? 0.9 : len / 3), b + 0.5, cz + (rot ? len / 3 : 0.9), 'rubble');
    footprints.push([cx - (rot ? 1.2 : len / 2), cz - (rot ? len / 2 : 1.2), cx + (rot ? 1.2 : len / 2), cz + (rot ? len / 2 : 1.2), 'prop']);
  };
  if (mapId === 'frontline') {
    const dt = poi.downtown, vil = poi.village, bs = poi.base, af = poi.airfield, fm = poi.farm;
    trench(dt.x - 52, dt.z - 46, dt.x + 52, dt.z - 46);
    trench(dt.x - 52, dt.z + 52, dt.x + 30, dt.z + 52);
    trench(fm.x - 40, fm.z - 34, fm.x + 40, fm.z - 34);
    wire(dt.x - 52, dt.z - 52, dt.x + 52, dt.z - 52);
    wire(bs.x - 56, bs.z - 56, bs.x + 56, bs.z - 56);
    wire(af.x - 60, af.z + 44, af.x + 60, af.z + 44);
    bunker(dt.x - 48, dt.z + 18, true); bunker(dt.x + 52, dt.z - 18, true);
    bunker(bs.x, bs.z - 62, false); bunker(af.x + 58, af.z - 30, true); bunker(fm.x - 48, fm.z + 6, true);
    ruinedWall(dt.x - 18, dt.z - 22, false, 13, 4.2); ruinedWall(dt.x + 20, dt.z + 24, true, 12, 3.6);
    ruinedWall(vil.x - 16, vil.z + 16, false, 11, 3.4); ruinedWall(poi.harbor.x + 18, poi.harbor.z + 44, false, 14, 4);
    // church tower in the village
    { const cx = vil.x - 12, cz = vil.z - 14, b = height(cx, cz);
      cbox(cx, b - 0.3, cz, 6.4, 17, 6.4, 'stone');
      deco(cx - 1.1, b + 12.6, cz - 3.28, cx + 1.1, b + 15.4, cz - 3.18, 'scorched'); // bell opening
      deco(cx - 1.5, b + 8.4, cz - 3.3, cx + 1.5, b + 11.4, cz - 3.2, 'white'); // clock face
      decor.push({ type: 'gable', x0: cx - 3.8, z0: cz - 3.8, x1: cx + 3.8, z1: cz + 3.8, y: b + 17, h: 5.5, along: 'x', mat: 'rooftile' });
      cyl(cx, b + 22.2, cz, 0.07, 2.6, 'darkmetal');
      footprints.push([cx - 3.6, cz - 3.6, cx + 3.6, cz + 3.6, 'prop']);
      crateSpots.push([cx + 5, height(cx + 5, cz), cz, 1]);
    }
    for (const [x, z] of [[dt.x - 24, dt.z + 8], [dt.x + 26, dt.z - 8], [vil.x + 14, vil.z - 14], [fm.x + 30, fm.z + 24]]) {
      const b = height(x, z);
      deco(x - 2.4, b, z - 2.4, x + 2.4, b + 0.65, z + 2.4, 'rubble'); // shell-crater rubble
      deco(x - 1.3, b + 0.5, z - 1.3, x + 1.3, b + 1.0, z + 1.3, 'mud');
    }
  } else if (mapId === 'ironcity') {
    const dt = poi.downtown, bs = poi.base, af = poi.airfield, hb = poi.harbor;
    // damaged towers flanking downtown (solid cores, broken tops, lit glass)
    for (const [cx, cz, hgt] of [[dt.x - 52, dt.z - 44, 34], [dt.x + 54, dt.z - 40, 27], [dt.x + 52, dt.z + 48, 38], [dt.x - 54, dt.z + 46, 24]]) {
      const b = height(cx, cz);
      cbox(cx, b - 0.3, cz, 13, hgt, 13, 'concrete');
      for (let y = 4; y < hgt - 2; y += 3.2) {
        deco(cx - 6.56, b + y, cz - 5.4, cx - 6.44, b + y + 1.7, cz + 5.4, 'glass');
        deco(cx + 6.44, b + y, cz - 5.4, cx + 6.56, b + y + 1.7, cz + 5.4, 'glass');
        deco(cx - 5.4, b + y, cz - 6.56, cx + 5.4, b + y + 1.7, cz - 6.44, 'glass');
      }
      cbox(cx - 2.5, b + hgt - 0.3, cz + 1.5, 7, 2.6, 8, 'scorched'); // broken crown
      deco(cx - 8.5, b, cz - 8.5, cx + 8.5, b + 0.8, cz - 6.8, 'rubble');
      footprints.push([cx - 7.2, cz - 7.2, cx + 7.2, cz + 7.2, 'prop']);
    }
    // checkpoints on the downtown approaches
    for (const [cx, cz, rot] of [[dt.x - 66, dt.z, 1], [dt.x + 68, dt.z, 1], [dt.x, dt.z - 58, 0], [dt.x, dt.z + 60, 0], [bs.x, bs.z - 60, 0]]) {
      barrier(cx - (rot ? 0 : 3.4), cz - (rot ? 3.4 : 0), rot); barrier(cx + (rot ? 0 : 3.4), cz + (rot ? 3.4 : 0), rot);
      sandbags(cx + (rot ? 2.2 : 0), cz + (rot ? 0 : 2.2), rot, 3.6);
      const b = height(cx, cz);
      deco(cx - 1.4, b, cz - 1.1, cx + 1.4, b + 2.5, cz + 1.1, 'darkmetal'); // guard booth
      deco(cx - 1.45, b + 1.5, cz - 1.15, cx + 1.45, b + 2.2, cz + 1.15, 'glass');
      deco(cx - 0.9, b + 2.62, cz - 0.12, cx + 0.9, b + 3.05, cz + 0.12, 'sign_teal');
      footprints.push([cx - 2, cz - 2, cx + 2, cz + 2, 'prop']);
    }
    // subway entrance south of downtown
    { const cx = dt.x - 16, cz = dt.z + 30, b = height(cx, cz);
      deco(cx - 2.2, b + 0.03, cz - 3.4, cx + 2.2, b + 0.16, cz + 3.4, 'scorched');
      for (let i = 0; i < 5; i++) deco(cx - 1.9, b + 0.16 - i * 0.02, cz - 3 + i * 1.25, cx + 1.9, b + 0.24 - i * 0.02, cz - 2.1 + i * 1.25, 'trim');
      deco(cx - 2.45, b, cz - 3.6, cx - 2.25, b + 1.05, cz + 3.6, 'darkmetal');
      deco(cx + 2.25, b, cz - 3.6, cx + 2.45, b + 1.05, cz + 3.6, 'darkmetal');
      cyl(cx + 3.1, b, cz - 3.4, 0.09, 3.4, 'darkmetal');
      deco(cx + 2.35, b + 3.0, cz - 3.52, cx + 3.85, b + 3.85, cz - 3.28, 'sign_teal');
      footprints.push([cx - 2.8, cz - 3.9, cx + 2.8, cz + 3.9, 'prop']);
    }
    // helipad on the airfield apron
    { const cx = af.x + 52, cz = af.z + 24, b = height(cx, cz);
      cyl(cx, b + 0.02, cz, 7.5, 0.14, 'asphalt');
      deco(cx - 0.35, b + 0.17, cz - 2.6, cx + 0.35, b + 0.22, cz + 2.6, 'white');
      deco(cx - 2.2, b + 0.17, cz - 0.35, cx + 2.2, b + 0.22, cz + 0.35, 'white');
      crateSpots.push([cx - 9, height(cx - 9, cz), cz, 1]);
    }
    ruinedWall(hb.x + 30, hb.z + 40, false, 15, 5); ruinedWall(poi.village.x - 20, poi.village.z - 18, true, 12, 4);
    wire(bs.x - 56, bs.z + 56, bs.x + 56, bs.z + 56);
  } else if (mapId === 'duneharbor') {
    const hb = poi.harbor, vil = poi.village, dt = poi.downtown, fm = poi.farm;
    crane(hb.x + 52, hb.z + 30, true);
    container(fm.x - 30, fm.z + 30, false, 'cont_yellow'); container(fm.x - 30, fm.z + 30, false, 'cont_red', 1, height(fm.x - 30, fm.z + 30));
    container(poi.mill.x + 26, poi.mill.z - 22, true, 'cont_blue'); container(dt.x - 58, dt.z + 30, false, 'cont_yellow');
    // lighthouse on the harbor coast
    { const cx = hb.x - 56, cz = hb.z + 34, b = Math.max(height(cx, cz), 0.6);
      cbox(cx, b - 0.4, cz, 4.6, 3, 4.6, 'stone');
      cyl(cx, b + 2.6, cz, 1.9, 13, 'white');
      cyl(cx, b + 6.2, cz, 1.96, 2.2, 'sign_red');
      cyl(cx, b + 11.4, cz, 1.96, 2.2, 'sign_red');
      cyl(cx, b + 15.6, cz, 1.35, 1.7, 'glass');
      decor.push({ type: 'dome', x: cx, y: b + 17.3, z: cz, r: 1.6, mat: 'sign_red' });
      footprints.push([cx - 2.6, cz - 2.6, cx + 2.6, cz + 2.6, 'prop']);
      crateSpots.push([cx + 5, height(cx + 5, cz), cz, 1]);
    }
    // market stalls with awnings in the village + market city
    for (const [cx, cz] of [[vil.x - 13, vil.z - 6], [vil.x + 13, vil.z + 7], [vil.x, vil.z + 18], [dt.x - 24, dt.z + 12], [dt.x + 25, dt.z - 12], [fm.x + 8, fm.z + 26]]) {
      const b = height(cx, cz);
      cbox(cx, b - 0.05, cz, 3.6, 1.05, 1.7, 'wood');
      deco(cx - 2.2, b + 2.35, cz - 1.5, cx + 2.2, b + 2.5, cz + 1.5, ['sign_red', 'sign_teal', 'sign_yellow'][Math.abs(Math.floor(cx + cz)) % 3]);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) deco(cx + sx * 2.05 - 0.06, b, cz + sz * 1.35 - 0.06, cx + sx * 2.05 + 0.06, b + 2.35, cz + sz * 1.35 + 0.06, 'wood');
      deco(cx - 1.4, b + 1.05, cz - 0.6, cx - 0.3, b + 1.45, cz + 0.5, 'hay');
      deco(cx + 0.4, b + 1.05, cz - 0.5, cx + 1.5, b + 1.4, cz + 0.6, 'crate');
      footprints.push([cx - 2.3, cz - 1.7, cx + 2.3, cz + 1.7, 'prop']);
      lootSpots.push([cx, b + 1.15, cz + 1.6, 'mid']);
    }
    for (const [x, z] of [[dt.x - 40, dt.z - 40], [fm.x - 44, fm.z - 20], [vil.x + 36, vil.z + 30]]) {
      const b = height(x, z);
      deco(x - 6, b, z - 2.2, x + 6, b + 0.85, z + 2.2, 'sand'); // sand drift
      deco(x - 3.6, b + 0.6, z - 1.4, x + 3.6, b + 1.25, z + 1.4, 'sand');
    }
  }

  // roadside shacks and cover between POIs
  const overlapsFoot = (x0, z0, x1, z1) => footprints.some((f) => x1 > f[0] && x0 < f[2] && z1 > f[1] && z0 < f[3]);
  let shacks = 0;
  for (let i = 0; i < 900 && shacks < 16; i++) { // river/tunnel footprints reject more spots than before
    const x = (rng() - 0.5) * 500, z = (rng() - 0.5) * 500;
    if (height(x, z) < 1.6 || pois.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 12)) continue;
    if (nearRoad(x, z, 8) || !nearRoad(x, z, 30) || overlapsFoot(x - 8, z - 8, x + 8, z + 8)) continue;
    const hs = [height(x - 4, z - 3.5), height(x + 4, z - 3.5), height(x - 4, z + 3.5), height(x + 4, z + 3.5), height(x, z)];
    const lo = Math.min(...hs), hi = Math.max(...hs);
    if (hi - lo > 1.0) continue;
    building(x, z, 8, 7, 1, { wall: ['wood', 'plaster', 'brick', 'concrete'][shacks % 4], pitched: shacks % 2 === 0, h: (lo + hi) / 2 });
    shacks++;
  }
  for (let i = 0; i < 500; i++) {
    const x = (rng() - 0.5) * 560, z = (rng() - 0.5) * 560;
    if (height(x, z) < 1.2 || overlapsFoot(x - 3, z - 3, x + 3, z + 3) || nearRoad(x, z, 3.2)) continue;
    const k = rng();
    if (k < 0.04) { car(x, z, rng() < 0.5, 'rust'); }
    else if (k < 0.07) crate(x, z, 1.3);
    else if (k < 0.09) sandbags(x, z, rng() < 0.5);
  }

  // Roads originally ran POI-centre to POI-centre, straight through 11
  // buildings. Push every road point out of building footprints (with a
  // verge) and smooth, so streets pass beside buildings, not through them.
  {
    const blds = footprints.filter((f) => f[4] === 'building');
    for (let ri = 0; ri < roads.length; ri++) { // densify so segments cannot cut corners through walls
      const r = roads[ri], dense = [r[0]];
      for (let i = 1; i < r.length; i++) {
        const [ax, az] = r[i - 1], [bx, bz] = r[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
        for (let k = 1; k <= n; k++) dense.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
      }
      roads[ri] = dense;
    }
    for (const r of roads) {
      for (let pass = 0; pass < 40; pass++) {
        for (let i = 1; i < r.length - 1; i++) {
          let [x, z] = r[i];
          for (const f of blds) {
            const m = 6.5;
            if (x > f[0] - m && x < f[2] + m && z > f[1] - m && z < f[3] + m) {
              const dl = x - (f[0] - m), dr = (f[2] + m) - x, dn = z - (f[1] - m), ds = (f[3] + m) - z;
              const mn = Math.min(dl, dr, dn, ds);
              if (mn === dl) x = f[0] - m; else if (mn === dr) x = f[2] + m;
              else if (mn === dn) z = f[1] - m; else z = f[3] + m;
            }
          }
          r[i] = [x, z];
        }
        // segment midpoints too: endpoints outside can still cut a corner
        for (let i = 1; i < r.length; i++) {
          for (const f of blds) {
            const m = 5.2, mx = (r[i - 1][0] + r[i][0]) / 2, mz = (r[i - 1][1] + r[i][1]) / 2;
            if (mx > f[0] - m && mx < f[2] + m && mz > f[1] - m && mz < f[3] + m) {
              const dl = mx - (f[0] - m), dr = (f[2] + m) - mx, dn = mz - (f[1] - m), ds = (f[3] + m) - mz;
              const mn = Math.min(dl, dr, dn, ds);
              const sh = mn === dl ? [-mn, 0] : mn === dr ? [mn, 0] : mn === dn ? [0, -mn] : [0, mn];
              if (i - 1 > 0) r[i - 1] = [r[i - 1][0] + sh[0], r[i - 1][1] + sh[1]];
              if (i < r.length - 1) r[i] = [r[i][0] + sh[0], r[i][1] + sh[1]];
            }
          }
        }
        if (pass < 34) for (let i = 1; i < r.length - 1; i++) { // final passes push only, smoothing must not pull roads back in
          r[i] = [(r[i - 1][0] + r[i][0] * 2 + r[i + 1][0]) / 4, (r[i - 1][1] + r[i][1] * 2 + r[i + 1][1]) / 4];
        }
      }
    }
  }


  // ---------- adventure POIs (all maps, own names/art) ----------
  // Cave, waterfall, lookout + zipline towers, abandoned camp, river
  // crossing and a treasure cache. Collision boxes for anything solid;
  // loot/crates reward the detour. Footprints keep trees/roads clear.
  const adventure = [];
  const ziplines = [[10, 22, 5, 60, 8, 40], [60, 20, 40, 10, 9, 5], [-200, 18, 150, -150, 6, 110]];
  { // GRANITE CAVE — rock arch chamber west of the quarry road
    const cx = -185, cz = 28, b = height(cx, cz);
    cbox(cx - 5.2, b - 0.4, cz, 3.2, 7.5, 11, 'stone');
    cbox(cx + 5.2, b - 0.4, cz, 3.2, 7.5, 11, 'stone');
    cbox(cx, b - 0.4, cz - 5.2, 13.6, 7.5, 3.0, 'stone'); // back wall
    cbox(cx, b + 5.6, cz, 13.6, 2.2, 13.4, 'stone'); // roof slab
    deco(cx - 3.4, b + 0.02, cz - 3.4, cx + 3.4, b + 0.14, cz + 4.6, 'mud'); // cave floor
    for (let i = 0; i < 7; i++) cyl(cx - 3 + i, b + 4.1, cz - 2.5 + (i % 3) * 2.4, 0.16, 1.5, 'stone'); // stalactites
    crateSpots.push([cx - 2.2, b + 0.14, cz - 2.4, 1]);
    lootSpots.push([cx + 2.2, b + 0.14, cz - 2.2, 'high'], [cx, b + 0.14, cz + 1.8, 'high']);
    footprints.push([cx - 7.5, cz - 7.5, cx + 7.5, cz + 7.5, 'prop']);
    adventure.push({ id: 'cave', name: 'GRANITE CAVE', x: cx, z: cz });
  }
  { // HEADWATER FALLS — cliff + falling water into the river lake
    const cx = -38, cz = 152, b = height(cx, cz);
    cbox(cx - 4.6, b - 0.4, cz - 2, 3.4, 9, 7, 'stone');
    cbox(cx + 4.6, b - 0.4, cz - 2, 3.4, 9, 7, 'stone');
    cbox(cx, b + 7.4, cz - 2.6, 12.6, 2.0, 5.6, 'stone');
    for (let i = 0; i < 4; i++) deco(cx - 2.4 + i * 1.35, b - 3.4, cz + 0.9, cx - 1.5 + i * 1.35, b + 7.5, cz + 1.25, 'glass'); // falls
    deco(cx - 3.6, b - 3.9, cz + 1.0, cx + 3.6, b - 3.55, cz + 6.4, 'glass'); // plunge pool sheen
    deco(cx - 2.8, b - 3.4, cz + 1.6, cx + 2.8, b - 2.9, cz + 4.6, 'white'); // mist foam
    lootSpots.push([cx + 6.4, 0, cz + 4, 'ground'], [cx - 6.4, 0, cz + 4, 'ground']);
    crateSpots.push([cx + 7.6, height(cx + 7.6, cz - 1), cz - 1, 1]);
    footprints.push([cx - 7, cz - 6, cx + 7, cz + 7, 'prop']);
    adventure.push({ id: 'falls', name: 'HEADWATER FALLS', x: cx, z: cz });
  }
  { // RIDGE LOOKOUT — climbable tower, zipline down to the east woods
    const cx = 0, cz = -118, b = height(cx, cz), top = b + 10.5;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cbox(cx + sx * 2.2, b - 0.3, cz + sz * 2.2, 0.42, 10.8, 0.42, 'log');
    for (let i = 0; i < 12; i++) addBox(cx - 2.0, b + i * 0.86, cz + 2.55 - i * 0.36, cx - 0.7, b + i * 0.86 + 0.22, cz + 2.9 - i * 0.36, 'wood'); // stair flight
    addBox(cx - 3.1, top, cz - 3.1, cx + 3.1, top + 0.3, cz + 3.1, 'wood'); // platform
    for (const [x0, z0, x1, z1] of [[cx - 3.1, cz - 3.1, cx + 3.1, cz - 2.85], [cx - 3.1, cz + 2.85, cx - 0.6, cz + 3.1], [cx - 3.1, cz - 3.1, cx - 2.85, cz + 3.1], [cx + 2.85, cz - 3.1, cx + 3.1, cz + 3.1]])
      addBox(x0, top + 0.3, z0, x1, top + 1.25, z1, 'log'); // rails (gap at stair + zipline side)
    decor.push({ type: 'gable', x0: cx - 3.7, z0: cz - 3.7, x1: cx + 3.7, z1: cz + 3.7, y: top + 3.1, h: 1.8, along: 'x', mat: 'rooftile' });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl(cx + sx * 2.9, top + 0.3, cz + sz * 2.9, 0.09, 2.8, 'log');
    lootSpots.push([cx + 1.6, top + 0.36, cz - 1.6, 'high']);
    crateSpots.push([cx + 4.6, height(cx + 4.6, cz + 3), cz + 3, 1]);
    footprints.push([cx - 4, cz - 4, cx + 4, cz + 4.6, 'prop']);
    // zipline tower pair: lookout platform -> east woods landing post
    const lx = 64, lz = -52, lb = height(lx, lz);
    cbox(lx, lb - 0.3, lz, 0.5, 7.2, 0.5, 'log');
    addBox(lx - 1.6, lb + 6.9, lz - 1.6, lx + 1.6, lb + 7.2, lz + 1.6, 'wood');
    footprints.push([lx - 2, lz - 2, lx + 2, lz + 2, 'prop']);
    ziplines.push([cx + 2.4, top + 1.6, cz, lx, lb + 7.6, lz], [lx, lb + 7.6, lz, cx + 2.4, top + 1.6, cz]);
    for (let i = 0; i <= 22; i++) { // cable segments (visual)
      const t = i / 22, x = cx + 2.4 + (lx - cx - 2.4) * t, z = cz + (lz - cz) * t;
      const y = (top + 2.6) + (lb + 8.6 - top - 2.6) * t - Math.sin(t * Math.PI) * 2.2;
      deco(x - 0.05, y, z - 0.05, x + 0.05, y + 0.09, z + 0.05, 'darkmetal');
    }
    adventure.push({ id: 'lookout', name: 'RIDGE LOOKOUT', x: cx, z: cz });
  }
  { // ABANDONED CAMP — tents, campfire, supply cache in the east woods
    const cx = 122, cz = 62, b = height(cx, cz);
    for (const [tx, tz, mat] of [[cx - 5, cz - 3, 'olive'], [cx + 4.6, cz + 3.4, 'sign_teal'], [cx + 1, cz - 6.4, 'hay']]) {
      const tb = height(tx, tz);
      cbox(tx, tb - 0.1, tz, 3.4, 0.5, 4.2, mat);
      decor.push({ type: 'gable', x0: tx - 1.9, z0: tz - 2.3, x1: tx + 1.9, z1: tz + 2.3, y: tb + 0.4, h: 1.7, along: 'z', mat });
      deco(tx - 0.55, tb, tz + 2.12, tx + 0.55, tb + 1.5, tz + 2.24, 'scorched'); // tent mouth
    }
    for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.28; cbox(cx + Math.cos(a) * 1.15, b - 0.05, cz + Math.sin(a) * 1.15, 0.55, 0.42, 0.55, 'stone'); }
    deco(cx - 0.7, b + 0.05, cz - 0.16, cx + 0.7, b + 0.3, cz + 0.16, 'log');
    deco(cx - 0.16, b + 0.28, cz - 0.7, cx + 0.16, b + 0.5, cz + 0.7, 'scorched');
    deco(cx - 0.34, b + 0.5, cz - 0.34, cx + 0.34, b + 1.05, cz + 0.34, 'sign_yellow'); // fire glow block
    crateSpots.push([cx - 2.6, height(cx - 2.6, cz + 4.6), cz + 4.6, 1], [cx + 6.8, height(cx + 6.8, cz - 2), cz - 2, 1]);
    lootSpots.push([cx + 2.4, 0, cz + 1.6, 'ground'], [cx - 3.4, 0, cz - 0.6, 'ground']);
    footprints.push([cx - 8.5, cz - 9.5, cx + 8.5, cz + 8, 'prop']);
    adventure.push({ id: 'camp', name: 'ABANDONED CAMP', x: cx, z: cz });
  }
  { // RIVER CROSSING — rope-and-plank footbridge + stepping stones
    const cx = -150, cz = 80;
    for (let i = 0; i < 11; i++) {
      const t = i / 10, x = cx - 11 + t * 22, z = cz + 6 - t * 12;
      const y = 1.55 + Math.sin(t * Math.PI) * 0.85;
      deco(x - 1.05, y, z - 0.85, x + 1.05, y + 0.16, z + 0.85, 'wood');
      if (i % 2 === 0) { deco(x - 0.06, y + 0.85, z - 0.95, x + 0.06, y + 0.97, z - 0.83, 'log'); deco(x - 0.06, y + 0.85, z + 0.83, x + 0.06, y + 0.97, z + 0.95, 'log'); }
    }
    for (const [sx, sz] of [[-136, 92], [-141, 88], [-146, 84], [-156, 76], [-161, 72]]) {
      const sb = Math.max(height(sx, sz), -0.4);
      cbox(sx, sb, sz, 1.7, 1.15, 1.7, 'stone'); // stepping stone (standable)
    }
    lootSpots.push([cx - 13.5, 0, cz + 8.5, 'ground']);
    adventure.push({ id: 'crossing', name: 'RIVER CROSSING', x: cx, z: cz });
  }
  { // TREASURE CACHE — buried stash in the north-west forest
    const cx = -92, cz = -62, b = height(cx, cz);
    deco(cx - 2.6, b, cz - 2.6, cx + 2.6, b + 0.55, cz + 2.6, 'mud');
    deco(cx - 1.7, b + 0.45, cz - 1.7, cx + 1.7, b + 0.95, cz + 1.7, 'mud');
    cbox(cx, b + 0.8, cz, 1.5, 0.85, 1.1, 'crate');
    deco(cx - 0.78, b + 1.62, cz - 0.58, cx + 0.78, b + 1.8, cz + 0.58, 'yellow'); // gold lid
    crateSpots.push([cx + 2.8, height(cx + 2.8, cz + 1.6), cz + 1.6, 1]);
    lootSpots.push([cx - 2.4, 0, cz + 2.2, 'ground'], [cx + 0.4, b + 1.85, cz, 'high']);
    footprints.push([cx - 3.4, cz - 3.4, cx + 3.4, cz + 3.4, 'prop']);
    adventure.push({ id: 'cache', name: 'TREASURE CACHE', x: cx, z: cz });
  }

  // ---------- vegetation ----------
  for (let i = 0; i < 9000 && trees.length < Math.round(1500 * theme.veg); i++) {
    const x = (rng() - 0.5) * 590, z = (rng() - 0.5) * 590;
    const h = height(x, z);
    if (h < 1.6) continue;
    const forest = fbm(x / 70 + 3, z / 70 + 9, seed + 7, 3);
    if (forest < 0.46 && rng() > 0.09) continue;
    const near = pois.find((p) => Math.hypot(x - p.x, z - p.z) < p.r);
    if (near && (near.id !== 'farm' && near.id !== 'village' && near.id !== 'mill' ? rng() > 0.04 : rng() > 0.25)) continue;
    if (nearRoad(x, z, 6) || overlapsFoot(x - 2, z - 2, x + 2, z + 2)) continue;
    const pine = h > 8 ? rng() < 0.85 : rng() < 0.4;
    let t = pine ? 0 : 1;
    if (mapId === 'duneharbor' && h < 9) t = 2; // palms in the lowlands
    else if (mapId === 'frontline' && rng() < 0.55) t = 3; // scorched dead trees
    trees.push({ x, y: h, z, s: 0.8 + rng() * 0.7, a: rng() * 6.28, t });
  }
  for (const t of trees) addBox(t.x - 0.26, t.y - 0.5, t.z - 0.26, t.x + 0.26, t.y + 5 * t.s, t.z + 0.26, 'trunk', { hidden: true });
  for (let i = 0; i < 1800 && rocks.length < 340; i++) {
    const x = (rng() - 0.5) * 610, z = (rng() - 0.5) * 610;
    const h = height(x, z);
    if (h < -0.6 || overlapsFoot(x - 3, z - 3, x + 3, z + 3) || nearRoad(x, z, 4.5)) continue;
    if (pois.some((p) => Math.hypot(x - p.x, z - p.z) < p.r * 0.9)) continue;
    rocks.push({ x, y: h, z, s: 0.5 + Math.pow(rng(), 2) * 2.4, a: rng() * 6.28 });
  }
  for (const r of rocks) {
    const w = r.s * 0.82;
    addBox(r.x - w, r.y - 1, r.z - w, r.x + w, r.y + r.s * 0.78, r.z + w, 'rockbox', { hidden: true });
  }
  for (let i = 0; i < 6000 && bushes.length < Math.round(1450 * theme.bush); i++) {
    const x = (rng() - 0.5) * 600, z = (rng() - 0.5) * 600;
    const h = height(x, z);
    if (h < 1.3 || overlapsFoot(x - 1, z - 1, x + 1, z + 1) || nearRoad(x, z, 4.5)) continue;
    if (pois.some((p) => Math.hypot(x - p.x, z - p.z) < p.r * 0.7)) continue;
    bushes.push({ x, y: h, z, s: 0.5 + rng() * 0.8, a: rng() * 6.28 });
  }

  // ---------- gulag arenas (far outside the island) ----------
  const gulags = [];
  for (let i = 0; i < 4; i++) {
    const cx = 1000 + i * 80, cz = 1000, y = 20;
    addBox(cx - 14, y - 1, cz - 10, cx + 14, y, cz + 10, 'gulag_floor');
    addBox(cx - 14.5, y, cz - 10.5, cx + 14.5, y + 6, cz - 10, 'gulag_wall');
    addBox(cx - 14.5, y, cz + 10, cx + 14.5, y + 6, cz + 10.5, 'gulag_wall');
    addBox(cx - 14.5, y, cz - 10, cx - 14, y + 6, cz + 10, 'gulag_wall');
    addBox(cx + 14, y, cz - 10, cx + 14.5, y + 6, cz + 10, 'gulag_wall');
    cbox(cx, y, cz, 4.5, 0.45, 4.5, 'concrete');
    for (const s of [-1, 1]) {
      cbox(cx + s * 5, y, cz + s * 3, 1.0, 2.4, 4.0, 'brick');
      cbox(cx + s * 5, y, cz - s * 5, 1.6, 1.25, 1.6, 'crate');
      cbox(cx + s * 9, y, cz + s * 0.5, 0.7, 1.15, 2.6, 'sandbag');
      cbox(cx, y, cz + s * 6.6, 3.5, 2.6, 0.8, 'corrugated_red');
      for (const t of [-1, 1]) cyl(cx + s * 13.4, y, cz + t * 9.4, 0.12, 6.2, 'darkmetal');
    }
    gulags.push({ cx, cz, y, spawns: [[cx - 12, y, cz, -Math.PI / 2], [cx + 12, y, cz, Math.PI / 2]], flag: [cx, y + 0.45, cz] });
  }

  // ---------- buy stations & contracts on free ground ----------
  const solid = boxes;
  const isFree = (x, z) => {
    const y = height(x, z);
    if (y < 1) return false;
    for (const b of solid) if (x + 1.0 > b.x0 && x - 1.0 < b.x1 && z + 1.0 > b.z0 && z - 1.0 < b.z1 && b.y1 > y + 0.15 && b.y0 < y + 2.2) return false;
    if (vehicles.some((v) => Math.hypot(v.x - x, v.z - z) < 3.4)) return false;
    return !footprints.some((f) => f[4] === 'building' && x > f[0] && x < f[2] && z > f[1] && z < f[3]);
  };
  const freeSpot = (x, z) => {
    for (let r = 0; r < 30; r += 1.5) {
      for (let a = 0; a < 6.28; a += 0.5) {
        const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
        if (isFree(px, pz)) return [px, height(px, pz), pz];
      }
    }
    return [x, height(x, z), z];
  };
  for (const [id, dx, dz] of [['downtown', -10, 14], ['harbor', 6, -14], ['base', -14, -4], ['airfield', 12, 4], ['village', 9, -12], ['radar', 8, 18], ['quarry', -4, 2], ['farm', 4, -12], ['mill', 4, 12]]) {
    buyStations.push(freeSpot(poi[id].x + dx, poi[id].z + dz));
  }
  buyStations.push(freeSpot(-90, 60), freeSpot(100, -70), freeSpot(110, 40));
  for (const p of pois) {
    contractSpots.push(freeSpot(p.x + 22, p.z + 9));
    contractSpots.push(freeSpot(p.x - p.r * 0.6, p.z - p.r * 0.35));
  }
  // resolve ground loot heights and drop spots that ended up inside geometry
  const inSolid = (x, y, z) => {
    for (const b of boxes) if (x > b.x0 - 0.2 && x < b.x1 + 0.2 && z > b.z0 - 0.2 && z < b.z1 + 0.2 && y + 0.3 > b.y0 && y + 0.3 < b.y1) return true;
    // drivable cars have no boxes; they are parked along x or z
    for (const v of vehicles) {
      const along = Math.abs(v.yaw) < 0.1;
      const hx = (along ? CAR_SIZE.width : CAR_SIZE.length) / 2 + 0.2, hz = (along ? CAR_SIZE.length : CAR_SIZE.width) / 2 + 0.2;
      if (Math.abs(x - v.x) < hx && Math.abs(z - v.z) < hz && y + 0.3 > v.y && y + 0.3 < v.y + 1.8) return true;
    }
    return false;
  };
  // loot tier marker as 4th element: 'hot' downtown (best), 'high' military/
  // airfield/harbor/radar, 'mid' other districts, 'low' countryside. Older
  // readers only use [0..2], so this is backward compatible; spawnRandomLoot
  // already accepts it as its `tier` argument.
  const TIERS = ['hot', 'high', 'mid', 'low'];
  const tierOfPoi = (id) => (id === 'downtown' ? 'hot' : ['base', 'airfield', 'harbor', 'radar'].includes(id) ? 'high' : 'mid');
  const tierAt = (x, z) => {
    let best = null, bd = Infinity;
    for (const p of pois) { const d = Math.hypot(x - p.x, z - p.z); if (d < bd) { bd = d; best = p; } }
    if (best.id === 'downtown' && bd < best.r + 12) return 'hot';
    return bd < best.r ? tierOfPoi(best.id) : 'low';
  };
  const loot = [];
  for (const s of lootSpots) {
    const y = s[3] === 'ground' ? height(s[0], s[2]) + 0.05 : s[1];
    if (!inSolid(s[0], y, s[2])) loot.push([s[0], y, s[2], TIERS.includes(s[3]) ? s[3] : tierAt(s[0], s[2])]);
  }
  for (const p of pois) {
    for (let i = 0; i < 7; i++) {
      const a = rng() * Math.PI * 2, r = rng() * p.r * 0.85;
      const s = freeSpot(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r);
      loot.push([s[0], s[1] + 0.05, s[2], tierOfPoi(p.id)]);
    }
  }
  const crates = crateSpots.filter((c) => !inSolid(c[0], c[1] + 0.1, c[2])).map((c) => [c[0], c[1], c[2]]);
  // scattered supply crates in the countryside
  for (let i = 0; i < 300 && crates.length < 170; i++) {
    const x = (rng() - 0.5) * 520, z = (rng() - 0.5) * 520;
    if (height(x, z) > 1.5 && isFree(x, z)) crates.push([x, height(x, z), z]);
  }

  if (Object.keys(theme.matMap).length) {
    for (const b of boxes) if (theme.matMap[b.mat]) b.mat = theme.matMap[b.mat];
    for (const d of decor) if (theme.matMap[d.mat]) d.mat = theme.matMap[d.mat];
  }
  return {
    seed, mapId, theme, heights, height, boxes, decor, trees, rocks, bushes, roads, pois, districts: pois,
    river: RIVER, bridges: BRIDGES, tunnel: TUNNEL,
    windows, lootSpots: loot, crateSpots: crates, buyStations, contractSpots, gulags, footprints, cars, vehicles, interiors, adventure, ziplines,
  };
}
