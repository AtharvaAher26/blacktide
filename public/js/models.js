// Weapon and soldier models, plus the aircraft.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RARITY, CHUTES } from '../../shared/config.js';
import { rig, makeModel, solveLimb, rollTo, turnAbout } from './rig.js';
import { damp, locomotionWeights } from './anim.js';

export { rig, loadRig } from './rig.js';

const tmpColor = new THREE.Color();
const V3 = THREE.Vector3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Frame-rate-independent exponential damping (see anim.js). Rates are
// tuned a touch hotter than the old linear ease to keep the same feel.
const ease = (v, target, rate, dt) => damp(v, target, rate * 1.15, dt);

function tint(geo, color) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  tmpColor.set(color);
  for (let i = 0; i < n; i++) arr.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

export const gunMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.35, emissive: 0x101c2b, emissiveIntensity: 0.3 });
export const clothMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02, emissive: 0x16283d, emissiveIntensity: 0.36 });

// ---------- guns ----------
const cache = new Map();

// a coloured strip on each side of the receiver shows the rarity
function accents(gun, color) {
  const probe = new THREE.Mesh(gun.geo, gunMaterial);
  const ray = new THREE.Raycaster();
  const list = [];
  for (const side of [-1, 1]) {
    ray.set(new V3(side * 0.5, gun.accent.y, gun.accent.z), new V3(-side, 0, 0));
    const hit = ray.intersectObject(probe)[0];
    const x = hit ? Math.abs(hit.point.x) : 0.02;
    const g = new THREE.BoxGeometry(0.003, 0.012, Math.min(0.11, gun.length * 0.2)).translate(side * (x + 0.0012), gun.accent.y, gun.accent.z);
    g.deleteAttribute('uv');
    list.push(tint(g, color));
  }
  return list;
}

// Procedural detail layer over the CC0 base guns: rails, handguard vents, grips,
// muzzle devices, optics, controls and markings, so each weapon reads as a real
// firearm up close. Coordinates: grip at origin, barrel to -z, top +y.
function gunDetails(id, gun) {
  const L = [];
  const part = (geo, color) => {
    const g = geo; // keep index: base gun geometry is indexed, merge needs matching attributes
    g.deleteAttribute('uv');
    tint(g, color);
    L.push(g);
  };
  const bx = (w, h, d, x, y, z, color, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    part(g.translate(x, y, z), color);
  };
  const cy = (r0, r1, h, x, y, z, color, seg = 12) => part(new THREE.CylinderGeometry(r0, r1, h, seg).rotateX(Math.PI / 2).translate(x, y, z), color);
  const dark = 0x17181a, steel = 0x3d4247, polymer = 0x26282c, tan = 0x8a764f, brass = 0xc9a227;
  const mz = gun.muzzle, boreY = mz.y, fore = gun.fore, sight = gun.sight;
  const long = id !== 'pistol';

  if (long) {
    // top Picatinny rail with cross slots, from receiver to handguard
    const railY = sight.y - 0.028, railZ0 = sight.z + 0.1, railZ1 = fore.z - 0.1;
    bx(0.024, 0.008, railZ0 - railZ1, 0, railY, (railZ0 + railZ1) / 2, dark);
    for (let z = railZ1 + 0.015; z < railZ0; z += 0.028) bx(0.03, 0.006, 0.01, 0, railY + 0.006, z, steel);
    // handguard side vents + bottom rail
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) bx(0.004, 0.014, 0.032, s * 0.026, boreY - 0.012, fore.z - 0.09 + i * 0.045, dark);
    bx(0.02, 0.006, 0.2, 0, boreY - 0.052, fore.z - 0.02, dark);
    // angled foregrip under the fore-end
    bx(0.026, 0.075, 0.04, 0, boreY - 0.085, fore.z + 0.01, polymer, 0.35);
    // charging handle, ejection port, selector, mag release, pins
    bx(0.05, 0.014, 0.03, 0, sight.y - 0.01, sight.z + 0.16, steel);
    bx(0.004, 0.026, 0.07, 0.024, boreY + 0.005, sight.z + 0.05, dark);
    bx(0.012, 0.012, 0.045, -0.028, boreY - 0.045, 0.045, steel, -0.5);
    bx(0.01, 0.03, 0.014, 0.028, boreY - 0.05, -0.015, steel);
    for (const s of [-1, 1]) cy(0.006, 0.006, 0.052, 0, boreY - 0.02, sight.z + 0.11, brass, 8);
    // trigger guard + trigger
    bx(0.008, 0.006, 0.075, 0, -0.055, -0.035, dark);
    bx(0.008, 0.04, 0.006, 0, -0.038, -0.068, dark);
    bx(0.006, 0.035, 0.01, 0, -0.04, -0.03, steel, 0.25);
    // sling mounts + rear stock pad / cheek riser
    bx(0.03, 0.008, 0.02, 0, boreY - 0.04, fore.z - 0.14, steel);
    bx(0.045, 0.1, 0.025, 0, boreY - 0.025, gun.length * 0.21, dark);
    bx(0.04, 0.02, 0.12, 0, sight.y - 0.045, gun.length * 0.15, polymer);
  }

  if (['ar','burst','smg','tacsmg'].includes(id)) {
    // muzzle brake with ports, suppressor-ready collar, flip-up front sight
    cy(0.016, 0.016, 0.055, 0, boreY, mz.z - 0.02, steel);
    for (let i = 0; i < 3; i++) bx(0.036, 0.01, 0.008, 0, boreY + 0.012, mz.z - 0.038 + i * 0.016, dark);
    cy(0.011, 0.011, 0.03, 0, boreY, mz.z + 0.025, dark);
    bx(0.006, 0.045, 0.01, 0, sight.y + 0.01, fore.z - 0.13, dark);
    // weapon light under handguard
    cy(0.014, 0.016, 0.07, 0.03, boreY - 0.045, fore.z - 0.08, dark);
    cy(0.013, 0.013, 0.006, 0.03, boreY - 0.045, fore.z - 0.118, 0xbfd9e8);
  }
  if (id === 'lmg') {
    // carry handle, ammo belt into the box, big muzzle brake, bipod feet
    bx(0.02, 0.012, 0.16, 0, sight.y + 0.055, sight.z + 0.02, dark);
    bx(0.02, 0.045, 0.02, 0, sight.y + 0.03, sight.z - 0.05, dark);
    bx(0.02, 0.045, 0.02, 0, sight.y + 0.03, sight.z + 0.09, dark);
    for (let i = 0; i < 6; i++) cy(0.007, 0.007, 0.04, -0.055 - i * 0.004, boreY - 0.02 - i * 0.016, -0.02 + i * 0.008, brass, 6);
    cy(0.02, 0.02, 0.07, 0, boreY, mz.z - 0.025, steel);
    for (let i = 0; i < 4; i++) bx(0.044, 0.012, 0.009, 0, boreY + 0.015, mz.z - 0.05 + i * 0.018, dark);
    for (const s of [-1, 1]) {
      bx(0.01, 0.16, 0.014, s * 0.045, boreY - 0.11, fore.z - 0.12, steel, 0);
      bx(0.045, 0.012, 0.06, s * 0.055, boreY - 0.195, fore.z - 0.12, dark);
    }
  }
  if (id === 'shotgun' || id === 'autosg') {
    // ribbed pump, magazine tube, bead sight, shell carrier with red shells on receiver
    for (let i = 0; i < 6; i++) bx(0.052, 0.055, 0.014, 0, boreY - 0.028, fore.z - 0.075 + i * 0.03, 0x5a3d22);
    cy(0.013, 0.013, 0.34, 0, boreY - 0.045, fore.z - 0.02, steel);
    cy(0.016, 0.016, 0.03, 0, boreY - 0.045, mz.z + 0.06, dark);
    part(new THREE.SphereGeometry(0.007, 8, 6).translate(0, sight.y + 0.012, mz.z + 0.03), brass);
    for (let i = 0; i < 4; i++) cy(0.011, 0.011, 0.05, -0.032, boreY - 0.01, 0.02 + i * 0.035, 0xc4392d, 8);
    cy(0.017, 0.019, 0.045, 0, boreY, mz.z - 0.012, dark); // choke
  }
  if (id === 'sniper' || id === 'dmr') {
    // full scope: tube, turrets, objective/ocular bells, tinted lenses, mount rings
    const sy = sight.y + 0.035;
    cy(0.021, 0.021, 0.3, 0, sy, sight.z, dark, 16);
    cy(0.03, 0.024, 0.07, 0, sy, sight.z - 0.17, dark, 16);
    cy(0.026, 0.026, 0.004, 0, sy, sight.z - 0.207, 0x2e6b8a, 16);
    cy(0.024, 0.02, 0.06, 0, sy, sight.z + 0.17, dark, 16);
    cy(0.02, 0.02, 0.004, 0, sy, sight.z + 0.202, 0x1d3a4a, 16);
    part(new THREE.CylinderGeometry(0.018, 0.018, 0.035, 12).translate(0, sy + 0.035, sight.z), steel); // elevation turret
    part(new THREE.CylinderGeometry(0.016, 0.016, 0.03, 12).rotateZ(Math.PI / 2).translate(0.032, sy, sight.z), steel); // windage
    for (const dz of [-0.09, 0.09]) {
      cy(0.026, 0.026, 0.025, 0, sy, sight.z + dz, steel, 16);
      bx(0.02, 0.04, 0.025, 0, sy - 0.04, sight.z + dz, dark);
    }
    // bolt handle, cheek pad, suppressor, bipod
    bx(0.045, 0.01, 0.012, 0.035, boreY - 0.01, 0.09, steel);
    part(new THREE.SphereGeometry(0.014, 10, 8).translate(0.062, boreY - 0.025, 0.1), dark);
    bx(0.045, 0.025, 0.16, 0, sight.y - 0.02, gun.length * 0.16, tan);
    cy(0.024, 0.024, 0.16, 0, boreY, mz.z - 0.06, polymer, 16);
    cy(0.02, 0.02, 0.01, 0, boreY, mz.z - 0.145, dark, 16);
    for (const s of [-1, 1]) {
      bx(0.008, 0.15, 0.012, s * 0.04, boreY - 0.105, fore.z - 0.1, steel);
      bx(0.04, 0.01, 0.05, s * 0.05, boreY - 0.185, fore.z - 0.1, dark);
    }
  }
  if (id === 'pistol') {
    // slide serrations, accessory rail + weapon light, sights, mag baseplate, controls
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) bx(0.003, 0.028, 0.006, s * 0.014, boreY + 0.01, 0.005 + i * 0.011, dark);
    bx(0.02, 0.008, 0.07, 0, boreY - 0.045, mz.z + 0.07, dark);
    bx(0.028, 0.032, 0.055, 0, boreY - 0.062, mz.z + 0.065, polymer);
    cy(0.011, 0.011, 0.005, 0, boreY - 0.062, mz.z + 0.035, 0xbfd9e8);
    bx(0.005, 0.02, 0.008, 0, sight.y + 0.008, mz.z + 0.025, dark);
    bx(0.03, 0.016, 0.01, 0, sight.y + 0.004, 0.085, dark);
    bx(0.004, 0.006, 0.006, -0.009, sight.y + 0.006, 0.082, 0x7ee787);
    bx(0.004, 0.006, 0.006, 0.009, sight.y + 0.006, 0.082, 0x7ee787);
    bx(0.034, 0.018, 0.05, 0, -0.082, 0.02, polymer); // extended baseplate
    bx(0.008, 0.014, 0.04, -0.02, boreY - 0.035, 0.03, steel); // slide stop
    bx(0.008, 0.03, 0.006, 0, -0.045, -0.015, dark); // trigger guard front
    bx(0.008, 0.006, 0.05, 0, -0.058, 0.008, dark);
  }
  return L;
}

export function gunParts(id, rarity = 0) {
  const key = id + rarity;
  if (cache.has(key)) return cache.get(key);
  const baseId = { burst: 'ar', tacsmg: 'smg', dmr: 'sniper', autosg: 'shotgun' }[id] ?? id;
  const gun = rig.guns[baseId] ?? rig.guns.ar;
  const detail = gunDetails(id, gun);
  const body = mergeGeometries([gun.geo, ...detail, ...(rarity > 0 ? accents(gun, RARITY[rarity].color) : [])]);
  const res = { body, mag: gun.mag, muzzle: gun.muzzle, sight: gun.sight, fore: gun.fore, length: gun.length, rarity };
  cache.set(key, res);
  return res;
}

// The first-person copy of a gun: the stock is angled down behind the grip, where it would
// otherwise fill the bottom of the screen with its butt while aiming.
export function viewParts(id, rarity = 0) {
  const key = 'view:' + id + rarity;
  if (cache.has(key)) return cache.get(key);
  const p = gunParts(id, rarity);
  const body = p.body.clone(), pos = body.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const behind = pos.getZ(i) - 0.06;
    if (behind > 0) pos.setY(i, pos.getY(i) - behind * 0.55);
  }
  const res = { ...p, body };
  if (id === 'pistol') {
    // seen end-on so close to the camera, the sidearm needs a little extra size to read
    body.scale(1.18, 1.18, 1.18);
    for (const k of ['muzzle', 'sight', 'fore']) res[k] = p[k].clone().multiplyScalar(1.18);
  }
  cache.set(key, res);
  return res;
}

export function gunMesh(id, rarity) {
  const p = gunParts(id, rarity);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(p.body, gunMaterial));
  if (p.mag) g.add(new THREE.Mesh(p.mag, gunMaterial));
  return g;
}

// ---------- soldiers ----------
const canopyCache = [];
function canopy(skin = 0) {
  if (canopyCache[skin]) return canopyCache[skin];
  const g = new THREE.SphereGeometry(2.3, 18, 5, 0, Math.PI * 2, 0, Math.PI * 0.34).toNonIndexed();
  g.scale(1.1, 0.75, 0.62);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    const a = Math.atan2(p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2), p.getX(i) + p.getX(i + 1) + p.getX(i + 2));
    tmpColor.set(Math.floor(((a + Math.PI) / (Math.PI * 2)) * 12) % 2 ? CHUTES[skin].a : CHUTES[skin].b);
    for (let j = 0; j < 3; j++) col.set([tmpColor.r, tmpColor.g, tmpColor.b], (i + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.translate(0, -1.4, 0);
  canopyCache[skin] = g;
  return g;
}
const canopyMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 });
const lineMat = new THREE.LineBasicMaterial({ color: 0x15181b });

// a whole standing soldier baked into one static mesh, so a distant one costs a single draw call
const farCache = [];
function farGeometry(palette, type = 'male') {
  const key = palette + ':' + type;
  if (farCache[key]) return farCache[key];
  const s = new Soldier(palette, { type });
  s.setWeapon('ar');
  s.pose(1, { state: 3, crouch: false, sprint: false, ads: false, pitch: 0, speed: 0 });
  s.root.updateMatrixWorld(true);
  const mesh = s.mesh;
  mesh.skeleton.update();
  const src = mesh.geometry, n = src.attributes.position.count;
  const pos = new Float32Array(n * 3), v = new V3();
  for (let i = 0; i < n; i++) mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).toArray(pos, i * 3);
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  body.setAttribute('color', src.attributes.color);
  // silhouette gear (helmet, carrier, pack, pads) is baked in; small gear detail
  // (laces, tabs, buckles, MOLLE) is dropped far away where it cannot be seen
  const keep = rig.gearDetailStart ?? n, idx = [];
  for (let i = 0; i < src.index.count; i += 3) {
    const a = src.index.getX(i), b = src.index.getX(i + 1), c = src.index.getX(i + 2);
    if (a < keep && b < keep && c < keep) idx.push(a, b, c);
  }
  body.setIndex(idx);
  body.computeVertexNormals();
  const list = [body];
  for (const part of [rig.guns.ar.geo, rig.guns.ar.mag]) if (part) list.push(part.clone().applyMatrix4(s.gun.matrixWorld));
  farCache[key] = mergeGeometries(list);
  s.dispose();
  return farCache[key];
}

const UP = new V3(0, 1, 0);
const _right = new V3(), _fwd = new V3(), _a = new V3(), _b = new V3(), _c = new V3(), _pole = new V3();
const _sl = new V3(), _sr = new V3(), _mid = new V3(), _off = new V3(), _want = new V3(), _scale = new V3();
const _q = new THREE.Quaternion(), _qa = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _m = new THREE.Matrix4();
const SIDES = [['R', 1], ['L', -1]];
const _dir = new V3();
// share of the walk cycle each foot is down, and how far it travels under the body in that time
const stance = (speed) => 0.62 - 0.2 * clamp((speed - 2) / 3, 0, 1);
const stride = (speed, crouch) => clamp(0.4 + speed * 0.07, 0.45, 0.75) * (1 - crouch * 0.25);
const mix = (a, b, k) => _off.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);

// gun position relative to the middle of the shoulders: [right, up, back]
const HOLD = {
  long: { hip: [0.1, -0.16, -0.2], aim: [0.075, -0.035, -0.18], run: [0.1, -0.3, -0.16] },
  pistol: { hip: [0.05, -0.1, -0.4], aim: [0.02, -0.01, -0.45], run: [0.14, -0.34, -0.2] },
};

export class Soldier {
  constructor(palette = 0, look = {}) {
    const { model, mesh, bones } = makeModel(palette);
    this.palette = palette % rig.geo.length;
    this.charType = ['male', 'female', 'other'].includes(look.type) ? look.type : 'male';
    this.chuteSkin = [0, 1, 2, 3].includes(look.chute) ? look.chute : 0;
    this.mesh = mesh;
    this.bones = bones;
    this.rest = Object.values(bones).map((b) => ({ b, p: b.position.clone(), q: b.quaternion.clone() }));
    this.far = null;
    this.root = new THREE.Group();
    this.body = new THREE.Group(); // everything that is hidden when drawn far away
    this.tilt = new THREE.Group(); // lays the whole body flat for skydiving and crawling
    const flip = new THREE.Group(); // the source model faces +z, the game -z
    flip.rotation.y = Math.PI;
    flip.scale.setScalar(rig.scale);
    // operator variants: proportions + hair silhouette (same rig/animations)
    if (this.charType === 'female') flip.scale.multiply(new V3(0.9, 0.965, 0.92));
    else if (this.charType === 'other') flip.scale.multiply(new V3(0.94, 1.015, 0.94));
    flip.add(model);
    this.addHair(bones);
    this.tilt.add(flip);
    this.gun = new THREE.Group();
    this.body.add(this.tilt, this.gun);
    this.root.add(this.body);
    this.gunId = null;
    this.chute = null;
    this.clock = Math.random() * 6;
    this.phase = Math.random();
    this.gait = Math.random();
    this.moving = 0;
    this.crouch = 0;
    this.sprint = 0;
    this.ads = 0;
    this.twist = 0;
    this.recoil = 0;
    this.lean = 0; // -1 left .. 1 right (FL.LEANL/LEANR)
    this.slide = 0; // FL.SLIDE
    this.reload = 0; // FL.RELOADING
    this.deadT = 0;
  }

  addHair(bones) {
    const head = bones.Head;
    if (!head) return;
    const mat = new THREE.MeshStandardMaterial({ color: this.charType === 'female' ? 0x2a1c12 : this.charType === 'other' ? 0x3d2b5c : 0x1d1a16, roughness: 0.95 });
    const parts = [];
    if (this.charType === 'female') { // ponytail down the back (model faces +z pre-flip)
      const tail = new THREE.CylinderGeometry(0.07, 0.035, 0.66, 7);
      tail.translate(0, -0.22, -0.24); tail.rotateX(0.22);
      const bun = new THREE.SphereGeometry(0.085, 10, 8); bun.translate(0, 0.1, -0.13);
      parts.push(tail, bun);
    } else if (this.charType === 'other') { // mohawk fin
      const fin = new THREE.BoxGeometry(0.035, 0.17, 0.34); fin.translate(0, 0.17, 0.01);
      parts.push(fin);
    } else { // short crop under helmet line
      const cap = new THREE.SphereGeometry(0.145, 12, 7, 0, Math.PI * 2, 0, 1.25);
      cap.scale(1, 0.82, 1.08); cap.translate(0, 0.045, -0.01);
      parts.push(cap);
    }
    for (const g of parts) {
      const m = new THREE.Mesh(g, mat);
      m.castShadow = true;
      m.name = 'hair';
      // Hair geometry is authored in metres, but the Head bone lives under a
      // 100x armature with a 0.66 head scale: unscaled, a 0.17 m mohawk fin
      // rendered ~11 m tall (the giant purple slab / black spheres / ponytail
      // "legs" over the city). Counter-scale so world size = authored size.
      const ws = head.getWorldScale(new V3()).x || 1;
      m.scale.setScalar(clamp(rig.scale / ws, 0.001, 1));
      head.add(m);
    }
  }

  setWeapon(id) {
    if (id === this.gunId) return;
    this.gunId = id;
    this.gun.clear();
    if (!id) return;
    const g = gunMesh(id, 0);
    g.traverse((o) => { o.castShadow = !!this.shadows; });
    this.gun.add(g);
  }

  setLod(far) {
    if (far && !this.far) {
      this.far = new THREE.Mesh(farGeometry(this.palette, this.charType), clothMaterial);
      this.far.castShadow = !!this.shadows;
      this.root.add(this.far);
    }
    if (this.far) this.far.visible = far;
    this.body.visible = !far;
  }

  shot() { this.recoil = 1; }

  muzzleWorld(out) {
    if (!this.gunId || !this.body.visible || !this.gun.visible) return null;
    this.gun.updateWorldMatrix(true, false);
    return this.gun.localToWorld(out.copy(rig.guns[this.gunId].muzzle));
  }

  dispose() { this.mesh.skeleton.dispose(); }

  showChute(on) {
    if (on && !this.chute) {
      this.chute = new THREE.Group();
      const top = new THREE.Mesh(canopy(this.chuteSkin), canopyMat);
      top.position.y = 4.6;
      const pts = [];
      for (const [x, z] of [[-2.1, -0.9], [2.1, -0.9], [-2.1, 0.9], [2.1, 0.9], [-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]]) pts.push(new V3(x, 4.15, z), new V3(Math.sign(x) * 0.27, 1.95, 0));
      this.chute.add(top, new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
      this.root.add(this.chute);
    }
    if (this.chute) this.chute.visible = on;
  }

  // write one animation frame into the bones, optionally blended towards a second clip
  sample(a, ta, b, tb, w = 0) {
    for (const r of this.rest) {
      const bone = r.b, ka = a.tracks.get(bone.name), kb = w > 0.001 ? b.tracks.get(bone.name) : null;
      if (ka?.q) bone.quaternion.fromArray(ka.q.evaluate(ta)); else bone.quaternion.copy(r.q);
      if (ka?.p) bone.position.fromArray(ka.p.evaluate(ta)); else bone.position.copy(r.p);
      if (w > 0.001 && (kb || ka)) {
        if (kb?.q) _q.fromArray(kb.q.evaluate(tb)); else _q.copy(r.q);
        bone.quaternion.slerp(_q, w);
        if (kb?.p) _a.fromArray(kb.p.evaluate(tb)); else _a.copy(r.p);
        bone.position.lerp(_a, w);
      }
    }
  }

  // Normalized multi-clip blend. Sequential slerp with cumulative weights is
  // equivalent to a weighted blend for the small clip counts used here and
  // avoids allocating per bone/per frame.
  sampleBlend(entries) {
    const active = entries.filter((e) => e.clip && e.weight > 0.001);
    if (!active.length) return;
    const total = active.reduce((sum, e) => sum + e.weight, 0);
    for (const r of this.rest) {
      const bone = r.b;
      let done = 0;
      for (const e of active) {
        const track = e.clip.tracks.get(bone.name);
        if (track?.q) _q.fromArray(track.q.evaluate(e.time)); else _q.copy(r.q);
        if (track?.p) _a.fromArray(track.p.evaluate(e.time)); else _a.copy(r.p);
        if (!done) { bone.quaternion.copy(_q); bone.position.copy(_a); }
        else {
          const w = e.weight / (done + e.weight);
          bone.quaternion.slerp(_q, w);
          bone.position.lerp(_a, w);
        }
        done += e.weight;
      }
      void total;
    }
  }

  // state: { state, crouch, sprint, ads, pitch, speed, move (radians away from facing),
  //          lean (-1..1), slide, reload }
  pose(dt, s) {
    const air = s.state === 1 || s.state === 2, downed = s.state === 4, ground = !air && !downed;
    this.clock += dt;
    this.moving = ease(this.moving, ground ? clamp(s.speed / 2.2, 0, 1) : 0, 10, dt);
    this.crouch = ease(this.crouch, s.crouch && ground ? 1 : 0, 12, dt);
    this.sprint = ease(this.sprint, s.sprint && ground ? 1 : 0, 9, dt);
    this.ads = ease(this.ads, s.ads ? 1 : 0, 12, dt);
    this.lean = ease(this.lean, ground ? clamp(s.lean ?? 0, -1, 1) : 0, 12, dt);
    this.slide = ease(this.slide, s.slide && ground ? 1 : 0, 14, dt);
    this.reload = ease(this.reload, s.reload && ground ? 1 : 0, 10, dt);
    this.recoil = ease(this.recoil, 0, 14, dt);
    // only a sprint uses the run clip (it leaves the ground); slower gaits are stepped in legs()
    let move = s.move ?? 0;
    if (Math.abs(move) > 1.75) move -= Math.sign(move) * Math.PI;
    this.twist = ease(this.twist, ground && s.sprint && s.speed > 0.5 ? move : 0, 8, dt);
    const run = rig.clips.Run, idle = rig.clips.Idle;
    const walkClip = (this.gunId && rig.clips.Run_Gun) ? rig.clips.Run_Gun : run;
    this.phase = (this.phase + dt * clamp(s.speed / 4.6, 0.65, 1.4)) % run.duration;
    // a planted foot must cover the ground the body moves over while it is down
    this.gait = (this.gait + dt * (ground ? s.speed : 0) * stance(s.speed) / stride(s.speed, this.crouch)) % 1;

    // Idle / armed-walk / sprint 3-way blend, phase-locked by cycle fraction
    // so feet do not pop when the weights cross. Procedural legs + gun IK
    // still run afterwards and own final foot/hand placement.
    const weights = locomotionWeights({ speed: ground ? s.speed : 0, sprint: this.sprint, ground });
    const cycle = run.duration ? this.phase / run.duration : 0;
    this.sampleBlend([
      { clip: idle, time: this.clock % idle.duration, weight: weights.idle },
      { clip: walkClip, time: cycle * walkClip.duration, weight: weights.walk },
      { clip: run, time: this.phase, weight: weights.run },
    ]);
    this.bones.Body.position.y += rig.lift;
    this.showChute(s.state === 2);
    this.gun.visible = ground && !!this.gunId;
    this.tilt.rotation.set(0, 0, 0);
    this.tilt.position.set(0, 0, 0);
    if (s.state === 1) this.layFlat(-1.38, 0, Math.sin(this.clock * 11) * 0.02);
    else if (downed) this.layFlat(-1.46, -0.6, 0);
    // keep the head over the player's position, which is where the server's head sphere is
    else this.tilt.position.z = 0.1 + this.sprint * 0.17 + this.crouch * 0.13;
    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(_qa);
    _right.set(1, 0, 0).applyQuaternion(_qa);
    _fwd.set(0, 0, -1).applyQuaternion(_qa);

    if (s.state === 1) this.poseFall();
    else if (s.state === 2) this.poseChute();
    else if (downed) this.poseCrawl(s);
    else this.poseGround(s);
  }

  layFlat(angle, drop, shake) {
    const c = 0.95; // rotate about the middle of the body
    this.tilt.rotation.x = angle + shake;
    this.tilt.position.set(0, c - Math.cos(angle) * c + drop, -Math.sin(angle) * c);
  }

  poseGround(s) {
    const B = this.bones, c = this.crouch, sp = this.sprint;
    const pitch = s.pitch * (1 - sp);
    if (Math.abs(this.twist) > 0.01) {
      turnAbout(B.Root, UP, this.twist);
      turnAbout(B.Abdomen, UP, -this.twist);
    }
    const walk = this.moving * (1 - sp);
    if (c > 0.01 || walk > 0.01 || this.slide > 0.01) this.legs(c, walk, s);
    // forward hunch from sprint/crouch; a slide throws the spine back instead
    const lean = -(sp * 0.3 + c * 0.2 + this.moving * 0.05) + this.slide * 0.55;
    turnAbout(B.Abdomen, _right, lean + pitch * 0.35);
    turnAbout(B.Torso, _right, pitch * 0.25 + this.slide * 0.2);
    // peek lean: roll the upper body about the facing axis, head partly countered
    if (Math.abs(this.lean) > 0.01) {
      turnAbout(B.Abdomen, _fwd, this.lean * 0.22);
      turnAbout(B.Torso, _fwd, this.lean * 0.1);
      turnAbout(B.Head, _fwd, -this.lean * 0.14);
    }
    // a rifle is shouldered with the left side forward
    const blade = this.gunId && this.gunId !== 'pistol' ? -0.34 * (1 - sp) : 0;
    if (blade) {
      turnAbout(B.Torso, UP, blade);
      turnAbout(B.Head, UP, -blade);
    }
    turnAbout(B.Head, _right, pitch * 0.35 - lean * 0.8 - this.reload * 0.28); // eyes down to the magwell
    if (this.gunId) this.holdGun(pitch);
  }

  // Feet first (crouch stagger plus a walk cycle along the direction of travel), then drop the
  // hips and bend both legs to reach them.
  legs(c, walk, s) {
    const B = this.bones, move = s.move ?? 0, down = stance(s.speed), length = stride(s.speed, c);
    _dir.copy(_fwd).multiplyScalar(Math.cos(move)).addScaledVector(_right, -Math.sin(move));
    const feet = {};
    for (const [n, side] of SIDES) {
      // crouch stagger; a slide extends the front (left) leg and tucks the other under
      const stagger = (side < 0 ? 0.22 : -0.3) * c * (1 - this.moving) * (1 - this.slide)
        + (side < 0 ? 0.62 : -0.12) * this.slide;
      const foot = B['Foot' + n].getWorldPosition(new V3()).addScaledVector(_fwd, stagger).addScaledVector(_right, side * 0.04 * c);
      if (walk > 0.01) {
        const k = (this.gait + (side < 0 ? 0 : 0.5)) % 1;
        let along = 0.5 - k / down, lift = 0;
        if (k >= down) {
          const t = (k - down) / (1 - down);
          along = -0.5 + t * t * (3 - 2 * t);
          lift = Math.sin(t * Math.PI) * (0.09 + 0.022 * s.speed) * (1 - c * 0.5);
        }
        foot.addScaledVector(_dir, along * length * walk).addScaledVector(UP, lift * walk);
      }
      feet[n] = foot;
    }
    const bob = Math.cos(this.gait * Math.PI * 4) * 0.022 * walk;
    B.Body.position.y -= (c * 0.42 + this.slide * 0.14 + 0.05 * walk - bob) / (100 * rig.scale);
    this.root.updateMatrixWorld(true);
    for (const [n] of SIDES) {
      const upper = B['UpperLeg' + n], lower = B['LowerLeg' + n], foot = B['Foot' + n];
      // never ask for more than the leg can reach, or the boot would come off the shin
      const hip = upper.getWorldPosition(_a), knee = lower.getWorldPosition(_b);
      const reach = (hip.distanceTo(knee) + knee.distanceTo(lower.localToWorld(_c.copy(rig.ankle[n])))) * 0.995;
      _b.copy(feet[n]).addScaledVector(UP, rig.footUp).sub(hip);
      if (_b.length() > reach) _b.setLength(reach);
      _b.add(hip);
      foot.position.copy(foot.parent.worldToLocal(_c.copy(_b).addScaledVector(UP, -rig.footUp)));
      foot.updateMatrixWorld(true);
      _pole.copy(hip).addScaledVector(_fwd, 1.2).addScaledVector(UP, -0.2);
      solveLimb(upper, lower, rig.ankle[n], _b, _pole);
    }
  }

  holdGun(pitch) {
    const B = this.bones, R = this.root, gun = rig.guns[this.gunId], pistol = this.gunId === 'pistol';
    const H = pistol ? HOLD.pistol : HOLD.long, sp = this.sprint;
    R.worldToLocal(B.UpperArmL.getWorldPosition(_sl));
    R.worldToLocal(B.UpperArmR.getWorldPosition(_sr));
    _mid.addVectors(_sl, _sr).multiplyScalar(0.5);
    mix(H.hip, H.aim, this.ads);
    _off.lerp(_a.set(...H.run), sp);
    _off.z += this.recoil * 0.045;
    _off.x += this.lean * 0.12; // rifle follows the peek
    _off.y -= this.reload * 0.05;
    _off.z += this.reload * 0.05; // pulled in to the chest while reloading
    this.gun.position.copy(_off).applyEuler(_e.set(pitch, 0, 0)).add(_mid);
    // reload: muzzle up, magwell canted toward the support hand
    this.gun.rotation.set(pitch + sp * 0.5 + this.recoil * 0.07 + this.reload * 0.38, sp * 0.95, -this.lean * 0.16 + this.reload * 0.45, 'YXZ');
    this.gun.updateMatrixWorld(true);
    this.gun.getWorldQuaternion(_q);
    // right hand on the grip, elbow out and down
    this.gun.localToWorld(_a.set(0.006, -0.012, 0.012));
    R.localToWorld(_pole.set(_sr.x + 0.45, _sr.y - 0.5, _sr.z + 0.15));
    solveLimb(B.UpperArmR, B.LowerArmR, rig.palm.R, _a, _pole);
    rollTo(B.LowerArmR, rig.palm.R, rig.thumb.R, _want.set(-0.25, 1, -0.45).normalize().applyQuaternion(_q));
    // left hand under the fore-end; while reloading it works the magazine instead,
    // dipping to the carrier pouches and back up to the magwell
    _b.copy(gun.fore);
    if (pistol) _b.x -= 0.03, (_b.y -= 0.008);
    else _b.y -= 0.028, (_b.x -= 0.012);
    this.gun.localToWorld(_b);
    if (this.reload > 0.01) {
      const dip = 0.5 + 0.5 * Math.sin(this.clock * 6.5);
      this.gun.localToWorld(_a.set(-0.03, -0.17 - dip * 0.13, -0.04 + dip * 0.05));
      _b.lerp(_a, this.reload);
    }
    R.localToWorld(_pole.set(_sl.x - 0.3, _sl.y - 0.65, _sl.z - 0.05));
    solveLimb(B.UpperArmL, B.LowerArmL, rig.palm.L, _b, _pole);
    rollTo(B.LowerArmL, rig.palm.L, rig.thumb.L, _want.set(-0.3, 0.45, -0.85).normalize().applyQuaternion(_q));
  }

  // targets given in the standing body's own frame, which the tilt carries along
  reach(upper, lower, tip, x, y, z, px, py, pz) {
    this.tilt.localToWorld(_c.set(x, y, z));
    this.tilt.localToWorld(_pole.set(px, py, pz));
    solveLimb(this.bones[upper], this.bones[lower], tip, _c, _pole);
  }

  leg(n, x, y, z, px, py, pz) {
    this.reach('UpperLeg' + n, 'LowerLeg' + n, rig.ankle[n], x, y, z, px, py, pz);
    const lower = this.bones['LowerLeg' + n], foot = this.bones['Foot' + n];
    lower.updateWorldMatrix(true, false);
    _m.copy(foot.parent.matrixWorld).invert().multiply(lower.matrixWorld).multiply(rig.footRel[n]);
    _m.decompose(foot.position, foot.quaternion, _scale);
    foot.updateMatrixWorld(true);
  }

  arm(n, x, y, z, px, py, pz) { this.reach('UpperArm' + n, 'LowerArm' + n, rig.palm[n], x, y, z, px, py, pz); }

  poseFall() {
    const w = Math.sin(this.clock * 9) * 0.025;
    for (const [n, s] of SIDES) {
      this.arm(n, s * 0.56, 1.66 + w * s, -0.24, s * 1.1, 1.15, -0.1);
      this.leg(n, s * 0.34, 0.4 - w * s, 0.42, s * 0.4, 0.5, -1.2);
    }
    turnAbout(this.bones.Head, _right, 0.95);
  }

  poseChute() {
    const w = Math.sin(this.clock * 2.3) * 0.03;
    for (const [n, s] of SIDES) {
      this.arm(n, s * 0.3, 2.0, -0.04, s * 1.0, 1.45, -0.15);
      this.leg(n, s * 0.14, 0.14 + w * s, -0.2 + w * s * 2, s * 0.15, 0.6, -1.4);
    }
  }

  poseCrawl(s) {
    const k = Math.sin(this.clock * 4.5) * clamp(s.speed, 0, 1);
    for (const [n, side] of SIDES) {
      const q = k * side;
      this.arm(n, side * 0.27, 1.9 + q * 0.17, -0.16, side * 1.0, 1.35, 0.15);
      this.leg(n, side * 0.2, 0.14 + Math.max(0, q) * 0.22, 0, side * 0.9, 0.55, -0.35);
    }
    turnAbout(this.bones.Head, _right, 1.15);
  }

  die(dt) {
    this.setLod(false);
    this.showChute(false);
    if (this.deadT > 1.3) return;
    this.deadT += dt;
    const d = rig.clips.Death, k = Math.min(1, this.deadT / d.duration);
    this.sample(d, Math.min(this.deadT, d.duration));
    this.bones.Body.position.y += rig.lift * (1 - k);
    this.tilt.rotation.set(0, 0, 0);
    this.tilt.position.set(0, 0, 0);
    // the weapon drops beside the body
    this.gun.visible = !!this.gunId;
    const g = this.gun, fall = Math.min(1, dt * 7);
    g.position.lerp(_a.set(0.45, 0.06, -0.25), fall);
    g.rotation.z += (1.5 - g.rotation.z) * fall;
    g.rotation.x *= 1 - fall;
  }
}

export function planeModel() {
  const mat = new THREE.MeshStandardMaterial({ color: 0x5d666c, roughness: 0.55, metalness: 0.55 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x22272b, roughness: 0.6, metalness: 0.4 });
  const g = new THREE.Group();
  const add = (geo, m, x, y, z) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };
  add(new THREE.CylinderGeometry(3, 3, 22, 16).rotateX(Math.PI / 2), mat, 0, 0, 0);
  add(new THREE.SphereGeometry(3, 16, 10).scale(1, 1, 1.5), mat, 0, 0, -11);
  add(new THREE.ConeGeometry(3, 10, 16).rotateX(Math.PI / 2), mat, 0, 0.6, 16);
  add(new THREE.BoxGeometry(38, 0.6, 4.6), mat, 0, 2.8, -1);
  add(new THREE.BoxGeometry(14, 0.4, 2.8), mat, 0, 2.0, 18);
  add(new THREE.BoxGeometry(0.5, 6.5, 3.8), mat, 0, 4.8, 18.2);
  add(new THREE.BoxGeometry(4.2, 1.0, 1.6), dark, 0, 1.4, -12.6);
  const props = [];
  for (const x of [-12.5, -6.5, 6.5, 12.5]) {
    add(new THREE.CylinderGeometry(0.85, 0.85, 4.2, 12).rotateX(Math.PI / 2), dark, x, 2.3, -2.4);
    const p = add(new THREE.BoxGeometry(0.22, 4.4, 0.12), dark, x, 2.3, -4.7);
    add(new THREE.BoxGeometry(4.4, 0.22, 0.12), dark, 0, 0, 0).position.copy(p.position);
    props.push(p, g.children[g.children.length - 1]);
  }
  return { group: g, props };
}

export function jetModel() {
  const mat = new THREE.MeshStandardMaterial({ color: 0x4a5258, roughness: 0.4, metalness: 0.7 });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.ConeGeometry(0.9, 11, 10).rotateX(-Math.PI / 2), mat));
  const wing = new THREE.Mesh(new THREE.BoxGeometry(10, 0.18, 2.6), mat);
  wing.position.z = 2;
  const tail = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.14, 1.4), mat);
  tail.position.z = 4.6;
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.4, 1.6), mat);
  fin.position.set(0, 1.2, 4.6);
  g.add(wing, tail, fin);
  return g;
}
