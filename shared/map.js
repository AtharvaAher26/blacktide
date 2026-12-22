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

function rawHeight(x, z, seed) {
  const n = fbm(x / 120 + 7.3, z / 120 - 2.1, seed, 4);
  let h = 1.4 + Math.pow(n, 1.7) * 30;
  const dr = Math.hypot(x - 20, z + 235);
  h += Math.max(0, 1 - dr / 110) * 10;
  for (const p of POIS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r + 35) h += (p.h - h) * smooth((p.r + 35 - d) / 35);
  }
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

export function generateMap(seed = MAP_SEED) {
  const rng = makeRng(seed);
  const heights = new Float32Array(HN * HN);
  for (let iz = 0; iz < HN; iz++) {
    for (let ix = 0; ix < HN; ix++) heights[iz * HN + ix] = rawHeight(-HALF + ix * HM, -HALF + iz * HM, seed);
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

  const boxes = [], decor = [], lootSpots = [], crateSpots = [], trees = [], rocks = [], bushes = [];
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
      if (o.v0 > 0) { // window glass (visual only, shots pass like other glass)
        if (axis === 'x') deco(o.a + 0.03, y0 + o.v0 + 0.03, c - 0.03, o.b - 0.03, y0 + o.v1 - 0.03, c + 0.03, 'glass');
        else deco(c - 0.03, y0 + o.v0 + 0.03, o.a + 0.03, c + 0.03, y0 + o.v1 - 0.03, o.b - 0.03, 'glass');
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

  // roadside shacks and cover between POIs
  const overlapsFoot = (x0, z0, x1, z1) => footprints.some((f) => x1 > f[0] && x0 < f[2] && z1 > f[1] && z0 < f[3]);
  let shacks = 0;
  for (let i = 0; i < 900 && shacks < 16; i++) { // river/tunnel footprints reject more spots than before
    const x = (rng() - 0.5) * 500, z = (rng() - 0.5) * 500;
    if (height(x, z) < 1.6 || POIS.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 12)) continue;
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

  // ---------- vegetation ----------
  for (let i = 0; i < 6000 && trees.length < 1100; i++) {
    const x = (rng() - 0.5) * 590, z = (rng() - 0.5) * 590;
    const h = height(x, z);
    if (h < 1.6) continue;
    const forest = fbm(x / 70 + 3, z / 70 + 9, seed + 7, 3);
    if (forest < 0.46 && rng() > 0.09) continue;
    const near = POIS.find((p) => Math.hypot(x - p.x, z - p.z) < p.r);
    if (near && (near.id !== 'farm' && near.id !== 'village' && near.id !== 'mill' ? rng() > 0.04 : rng() > 0.25)) continue;
    if (nearRoad(x, z, 6) || overlapsFoot(x - 2, z - 2, x + 2, z + 2)) continue;
    const pine = h > 8 ? rng() < 0.85 : rng() < 0.4;
    trees.push({ x, y: h, z, s: 0.8 + rng() * 0.7, a: rng() * 6.28, t: pine ? 0 : 1 });
  }
  for (const t of trees) addBox(t.x - 0.26, t.y - 0.5, t.z - 0.26, t.x + 0.26, t.y + 5 * t.s, t.z + 0.26, 'trunk', { hidden: true });
  for (let i = 0; i < 1200 && rocks.length < 260; i++) {
    const x = (rng() - 0.5) * 610, z = (rng() - 0.5) * 610;
    const h = height(x, z);
    if (h < -0.6 || overlapsFoot(x - 3, z - 3, x + 3, z + 3) || nearRoad(x, z, 4.5)) continue;
    if (POIS.some((p) => Math.hypot(x - p.x, z - p.z) < p.r * 0.9)) continue;
    rocks.push({ x, y: h, z, s: 0.5 + Math.pow(rng(), 2) * 2.4, a: rng() * 6.28 });
  }
  for (const r of rocks) {
    const w = r.s * 0.82;
    addBox(r.x - w, r.y - 1, r.z - w, r.x + w, r.y + r.s * 0.78, r.z + w, 'rockbox', { hidden: true });
  }
  for (let i = 0; i < 4000 && bushes.length < 1100; i++) {
    const x = (rng() - 0.5) * 600, z = (rng() - 0.5) * 600;
    const h = height(x, z);
    if (h < 1.3 || overlapsFoot(x - 1, z - 1, x + 1, z + 1) || nearRoad(x, z, 4.5)) continue;
    if (POIS.some((p) => Math.hypot(x - p.x, z - p.z) < p.r * 0.7)) continue;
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
  for (const p of POIS) {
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
    for (const p of POIS) { const d = Math.hypot(x - p.x, z - p.z); if (d < bd) { bd = d; best = p; } }
    if (best.id === 'downtown' && bd < best.r + 12) return 'hot';
    return bd < best.r ? tierOfPoi(best.id) : 'low';
  };
  const loot = [];
  for (const s of lootSpots) {
    const y = s[3] === 'ground' ? height(s[0], s[2]) + 0.05 : s[1];
    if (!inSolid(s[0], y, s[2])) loot.push([s[0], y, s[2], TIERS.includes(s[3]) ? s[3] : tierAt(s[0], s[2])]);
  }
  for (const p of POIS) {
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

  return {
    seed, heights, height, boxes, decor, trees, rocks, bushes, roads, pois: POIS, districts: POIS,
    river: RIVER, bridges: BRIDGES, tunnel: TUNNEL,
    lootSpots: loot, crateSpots: crates, buyStations, contractSpots, gulags, footprints, cars, vehicles, interiors,
  };
}
