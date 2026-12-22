// Procedural detailed props: cash, armor plates, ammo, medkit, mask, streak case,
// buy-station dressing and the first-person plate. All geometry is generated in code
// (no downloads), vertex-coloured and merged so each loot item is one draw call.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const propMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.22 });

const _c = new THREE.Color();
function paint(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const n = g.attributes.position.count, arr = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) arr.set([_c.r, _c.g, _c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
const box = (list, w, h, d, x, y, z, color, ry = 0, rx = 0, rz = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry);
  list.push(paint(g.translate(x, y, z), color));
};
const cyl = (list, r0, r1, h, seg, x, y, z, color, rx = 0, rz = 0) => {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg);
  if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz);
  list.push(paint(g.translate(x, y, z), color));
};
const merge = (list) => mergeGeometries(list);

// a stack of banknote bundles with paper bands, fanned on a small tray
function cashGeo() {
  const L = [];
  box(L, 0.46, 0.025, 0.3, 0, 0.013, 0, 0x2c3326);
  const bills = [0x7fae6d, 0x8fbc79, 0x749c62, 0x86b271];
  let i = 0;
  for (const [x, z, ry, layers] of [[-0.11, -0.055, 0.08, 3], [0.11, 0.05, -0.12, 2], [0.02, -0.02, 0.35, 2]]) {
    for (let k = 0; k < layers; k++) {
      const y = 0.045 + k * 0.032;
      box(L, 0.19, 0.03, 0.095, x, y, z, bills[i++ % bills.length], ry);
      box(L, 0.045, 0.034, 0.1, x, y, z, 0xd8c98a, ry); // paper band
      box(L, 0.05, 0.004, 0.06, x, y + 0.017, z, 0x5d8a52, ry); // printed seal block
    }
  }
  // a few loose notes spilling off the tray
  box(L, 0.17, 0.004, 0.085, 0.24, 0.012, 0.14, 0x8fbc79, 0.7);
  box(L, 0.17, 0.004, 0.085, -0.25, 0.01, 0.12, 0x7fae6d, -0.4);
  return merge(L);
}

// curved-look armor plates: stacked slabs with bevel strips, straps and a carrier pouch
function platesGeo() {
  const L = [];
  box(L, 0.42, 0.05, 0.46, 0, 0.025, 0, 0x333a30); // pouch base
  for (let k = 0; k < 3; k++) {
    const y = 0.075 + k * 0.045, x = (k - 1) * 0.018, z = (k - 1) * -0.014, ry = (k - 1) * 0.09;
    box(L, 0.3, 0.035, 0.38, x, y, z, k === 2 ? 0x3d7fc4 : 0x2f6fb5, ry);
    box(L, 0.26, 0.012, 0.34, x, y + 0.022, z, 0x5b9bd8, ry); // raised face
    box(L, 0.3, 0.04, 0.045, x, y, z + 0.185, 0x1d4a7a, ry); // bottom edge guard
  }
  box(L, 0.07, 0.16, 0.02, -0.13, 0.1, 0.235, 0x22271f); // straps
  box(L, 0.07, 0.16, 0.02, 0.13, 0.1, 0.235, 0x22271f);
  box(L, 0.1, 0.05, 0.025, 0, 0.21, 0.1, 0xd8dee6); // label
  return merge(L);
}

const AMMO_COLORS = { light: 0xe8c34a, rifle: 0xd8772f, shell: 0xc4392d, sniper: 0x6fb0d8 };
// steel ammo can with latch, handle, stencil band and loose rounds on top
function ammoGeo(kind) {
  const L = [], band = AMMO_COLORS[kind] ?? 0xe8c34a;
  box(L, 0.34, 0.2, 0.2, 0, 0.1, 0, 0x3d4630);
  box(L, 0.36, 0.045, 0.22, 0, 0.215, 0, 0x46523a); // lid
  box(L, 0.36, 0.05, 0.22, 0, 0.13, 0, band); // stencil band
  box(L, 0.07, 0.09, 0.02, 0, 0.17, 0.11, 0x8b9299); // latch
  box(L, 0.16, 0.02, 0.03, 0, 0.26, 0, 0x2b3126); // carry handle
  box(L, 0.02, 0.045, 0.03, -0.07, 0.24, 0, 0x2b3126);
  box(L, 0.02, 0.045, 0.03, 0.07, 0.24, 0, 0x2b3126);
  // loose cartridges beside the can
  for (let i = 0; i < 5; i++) {
    const x = 0.24 + (i % 3) * 0.035, z = -0.05 + Math.floor(i / 3) * 0.07;
    cyl(L, 0.008, 0.009, 0.045, 6, x, 0.012, z, 0xc9a227, Math.PI / 2);
    cyl(L, 0.001, 0.008, 0.025, 6, x, 0.012, z - 0.035, 0xb87333, -Math.PI / 2);
  }
  if (kind === 'shell') for (let i = 0; i < 3; i++) cyl(L, 0.013, 0.013, 0.06, 8, -0.25, 0.014, -0.05 + i * 0.05, 0xc4392d, 0, Math.PI / 2);
  return merge(L);
}

// white medkit / self-revive case with red cross, handle, latches and a syringe pouch
function medkitGeo() {
  const L = [];
  box(L, 0.38, 0.2, 0.28, 0, 0.1, 0, 0xe8e8e8);
  box(L, 0.4, 0.04, 0.3, 0, 0.21, 0, 0xd4d8dc);
  box(L, 0.2, 0.015, 0.06, 0, 0.238, 0, 0xd4271d);
  box(L, 0.06, 0.015, 0.2, 0, 0.238, 0, 0xd4271d);
  box(L, 0.16, 0.025, 0.035, 0, 0.27, 0, 0x3a3f45); // handle
  box(L, 0.025, 0.05, 0.035, -0.07, 0.245, 0, 0x3a3f45);
  box(L, 0.025, 0.05, 0.035, 0.07, 0.245, 0, 0x3a3f45);
  box(L, 0.06, 0.08, 0.02, -0.12, 0.16, 0.145, 0x8b9299); // latches
  box(L, 0.06, 0.08, 0.02, 0.12, 0.16, 0.145, 0x8b9299);
  box(L, 0.2, 0.12, 0.02, 0, 0.1, -0.145, 0xd4271d); // back panel
  cyl(L, 0.016, 0.016, 0.16, 8, 0.26, 0.02, 0.08, 0xbfd9e8, 0, Math.PI / 2); // stim syringe
  cyl(L, 0.02, 0.02, 0.04, 8, 0.35, 0.02, 0.08, 0xd4271d, 0, Math.PI / 2);
  return merge(L);
}

// gas mask with twin filter canisters, straps and tinted lenses
function maskGeo() {
  const L = [];
  box(L, 0.24, 0.24, 0.16, 0, 0.14, 0, 0x2e3330);
  box(L, 0.2, 0.07, 0.02, 0, 0.2, -0.085, 0x9fc4d8); // lens band
  box(L, 0.03, 0.07, 0.025, 0, 0.2, -0.085, 0x1c1f1d);
  cyl(L, 0.055, 0.06, 0.1, 12, -0.15, 0.09, -0.06, 0x3d4630, Math.PI / 2);
  cyl(L, 0.055, 0.06, 0.1, 12, 0.15, 0.09, -0.06, 0x3d4630, Math.PI / 2);
  cyl(L, 0.04, 0.04, 0.02, 12, -0.15, 0.09, -0.12, 0x22271f, Math.PI / 2);
  cyl(L, 0.04, 0.04, 0.02, 12, 0.15, 0.09, -0.12, 0x22271f, Math.PI / 2);
  box(L, 0.26, 0.035, 0.03, 0, 0.27, 0.05, 0x22271f); // head strap
  box(L, 0.05, 0.05, 0.05, 0, 0.07, -0.1, 0x454c45); // voice diaphragm
  return merge(L);
}

// killstreak tablet case with antenna, screen and gold trim
function streakGeo() {
  const L = [];
  box(L, 0.44, 0.15, 0.3, 0, 0.08, 0, 0x20262a);
  box(L, 0.46, 0.035, 0.32, 0, 0.17, 0, 0x2b3238);
  box(L, 0.3, 0.012, 0.2, 0, 0.195, 0, 0x35d06a); // screen
  box(L, 0.46, 0.03, 0.32, 0, 0.1, 0, 0xe6a624); // gold band
  box(L, 0.14, 0.02, 0.03, 0, 0.215, 0.12, 0x17181a); // handle
  cyl(L, 0.006, 0.008, 0.34, 6, 0.19, 0.32, 0.11, 0x8b9299, 0, -0.25); // antenna
  cyl(L, 0.014, 0.014, 0.03, 8, 0.23, 0.48, 0.11, 0xd4271d);
  box(L, 0.06, 0.07, 0.02, -0.14, 0.13, 0.155, 0x8b9299);
  box(L, 0.06, 0.07, 0.02, 0.14, 0.13, 0.155, 0x8b9299);
  return merge(L);
}

function attGeo(kind) {
  const L = [];
  box(L, 0.34, 0.05, 0.22, 0, 0.025, 0, 0x20262a);
  if (kind === 'scope') { cyl(L, 0.035, 0.04, 0.3, 12, 0, 0.11, 0, 0x17181a, 0, Math.PI/2); cyl(L, 0.045, 0.045, 0.03, 12, 0.16, 0.11, 0, 0x6fb0d8, 0, Math.PI/2); box(L, 0.05,0.06,0.05, 0,0.16,0,0x2b3238); }
  else if (kind === 'grip') { box(L, 0.07, 0.22, 0.07, 0, 0.15, 0, 0x2e3330, 0, 0, 0.35); box(L, 0.16,0.04,0.06, 0,0.27,0,0x454c45); }
  else { cyl(L, 0.045, 0.045, 0.34, 14, 0, 0.1, 0, 0x24282c, 0, Math.PI/2); cyl(L, 0.048,0.048,0.03,14, -0.1,0.1,0,0x3d4630,0,Math.PI/2); }
  return merge(L);
}
function bagGeo(tier) {
  const L = []; const c = tier >= 3 ? 0x8a5a1d : tier === 2 ? 0x2f6fb5 : 0x46523a;
  box(L, 0.42, 0.52, 0.28, 0, 0.27, 0, c); box(L, 0.36, 0.3, 0.1, 0, 0.24, 0.18, 0x2e3330);
  box(L, 0.44, 0.08, 0.3, 0, 0.55, 0, 0x20262a); box(L, 0.08, 0.34, 0.03, -0.14, 0.3, -0.16, 0x17181a); box(L, 0.08, 0.34, 0.03, 0.14, 0.3, -0.16, 0x17181a);
  box(L, 0.2, 0.05, 0.05, 0, 0.62, 0, 0xf4c13d);
  return merge(L);
}
const cache = new Map();
export function lootGeometry(type, extra) {
  const key = type === 'ammo' || type === 'att' || type === 'bag' ? `${type}:${extra}` : type;
  if (!cache.has(key)) {
    cache.set(key, type === 'att' ? attGeo(extra) : type === 'bag' ? bagGeo(extra) : ({ cash: cashGeo, plates: platesGeo, revive: medkitGeo, med: medkitGeo, mask: maskGeo, streak: streakGeo }[type]?.() ?? ammoGeo(extra)));
  }
  return cache.get(key);
}

// dressing around a buy station: plate stack, ammo cans, cash tray, crate, antenna, keypad
export function buyStationProps() {
  const L = [];
  // side crate with plates on top (left)
  box(L, 0.62, 0.45, 0.5, -1.05, 0.23, 0.25, 0x46523a);
  box(L, 0.66, 0.06, 0.54, -1.05, 0.48, 0.25, 0x39432f);
  for (let k = 0; k < 3; k++) box(L, 0.3, 0.035, 0.38, -1.05 + (k - 1) * 0.02, 0.53 + k * 0.045, 0.25, k === 2 ? 0x3d7fc4 : 0x2f6fb5, (k - 1) * 0.1);
  // ammo cans (right)
  for (const [x, z, ry, band] of [[1.02, 0.3, 0.15, 0xd8772f], [1.05, -0.12, -0.1, 0xe8c34a]]) {
    box(L, 0.36, 0.22, 0.22, x, 0.11, z, 0x3d4630, ry);
    box(L, 0.38, 0.05, 0.24, x, 0.245, z, 0x46523a, ry);
    box(L, 0.38, 0.05, 0.24, x, 0.14, z, band, ry);
  }
  // cash bundles on the counter
  for (let k = 0; k < 3; k++) {
    box(L, 0.2, 0.035, 0.1, -0.42, 1.42 + k * 0.037, 0.22, 0x7fae6d, 0.12 * k);
    box(L, 0.05, 0.04, 0.105, -0.42, 1.42 + k * 0.037, 0.22, 0xd8c98a, 0.12 * k);
  }
  // medkit on counter, keypad, card reader, antenna with beacon
  box(L, 0.3, 0.16, 0.22, 0.44, 1.48, 0.2, 0xe8e8e8);
  box(L, 0.16, 0.012, 0.05, 0.44, 1.565, 0.2, 0xd4271d);
  box(L, 0.05, 0.012, 0.16, 0.44, 1.565, 0.2, 0xd4271d);
  box(L, 0.2, 0.03, 0.15, 0.3, 1.42, -0.25, 0x17181a, 0, -0.4); // keypad
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) box(L, 0.035, 0.008, 0.03, 0.25 + c * 0.05, 1.445 - r * 0.012, -0.28 + r * 0.035, 0x35d06a, 0, -0.4);
  box(L, 0.09, 0.16, 0.05, -0.32, 1.48, -0.28, 0x22262a); // card reader
  box(L, 0.07, 0.05, 0.012, -0.32, 1.53, -0.31, 0x35d06a);
  cyl(L, 0.012, 0.016, 1.1, 6, 0.62, 2.85, -0.3, 0x8b9299);
  cyl(L, 0.03, 0.03, 0.05, 8, 0.62, 3.42, -0.3, 0xd4271d);
  const mesh = new THREE.Mesh(merge(L), propMaterial);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// first-person armor plate with bevel, straps and label (held while plating)
export function plateViewMesh() {
  const L = [];
  box(L, 0.17, 0.2, 0.022, 0, 0, 0, 0x2f6fb5);
  box(L, 0.145, 0.175, 0.012, 0, 0, -0.016, 0x3d7fc4);
  box(L, 0.17, 0.025, 0.03, 0, -0.1, 0, 0x1d4a7a);
  box(L, 0.035, 0.2, 0.008, -0.055, 0, -0.024, 0x22271f);
  box(L, 0.035, 0.2, 0.008, 0.055, 0, -0.024, 0x22271f);
  box(L, 0.06, 0.03, 0.006, 0, 0.065, -0.026, 0xd8dee6);
  const mesh = new THREE.Mesh(merge(L), propMaterial);
  return mesh;
}
