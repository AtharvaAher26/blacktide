// Turns the CC0 soldier by Quaternius (assets/models/soldier.glb) into things the game can
// draw cheaply: one skinned mesh per soldier, one mesh per gun and a pair of first-person arms.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V3 = THREE.Vector3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// the source model has toy proportions; these pull it towards a soldier
const LOOK = { head: 0.66, pad: 0.65, hand: 0.66, foot: 1.14, leg: 1.14, height: 1.82 };
const LEG_REACH = 0.83; // hip height in model units
// first-person arms only
const SLIM = { hand: 0.63, arm: 0.8 };
const ARM_GLOVES = [0x35362a, 0x463d2c, 0x2b2f36, 0x342f29];

// pull the finger roots in towards the forearm axis along with the slimmed palm
export function slimFingers(bones) {
  for (const s of ['L', 'R']) {
    const axis = bones['Middle1' + s].position.clone().normalize();
    for (const f of ['Pinky1', 'Index1', 'Thumb1']) {
      const p = bones[f + s].position;
      const on = axis.clone().multiplyScalar(p.dot(axis));
      p.sub(on).multiplyScalar(SLIM.hand).add(on);
    }
  }
}

export const PALETTES = [
  { Character_Main: 0x4f5a37, Sleeve: 0x49542f, Pants: 0x58563d, Vest: 0x34382a, Black: 0x222326, Grey: 0x3b4034, Skin: 0xb27b56, Glove: 0x23241f, Boot: 0x2b241c },
  { Character_Main: 0x8c7a54, Sleeve: 0x84724d, Pants: 0x72664a, Vest: 0x554a33, Black: 0x2b2822, Grey: 0x5a5038, Skin: 0xc8946b, Glove: 0x3a3226, Boot: 0x3d3022 },
  { Character_Main: 0x49535f, Sleeve: 0x424b57, Pants: 0x383e46, Vest: 0x262b31, Black: 0x191b1f, Grey: 0x2f353d, Skin: 0x8a5b3e, Glove: 0x1b1c1e, Boot: 0x1f1d1b },
  { Character_Main: 0x63665a, Sleeve: 0x5b5e52, Pants: 0x45473c, Vest: 0x3a342a, Black: 0x202021, Grey: 0x3b3d35, Skin: 0xa86f49, Glove: 0x282420, Boot: 0x2a2520 },
];

// the source materials are reused across very different parts, so colour by bone as well
function surface(material, bone) {
  if (material === 'Skin') return bone.startsWith('Head') ? 'Skin' : 'Glove';
  if (material === 'DarkGrey') return 'Vest';
  if (material === 'Black') {
    if (/^(UpperArm|LowerArm)/.test(bone)) return 'Sleeve';
    if (/^(Foot|LowerLeg)/.test(bone)) return 'Boot';
  }
  return material;
}

function dominantBones(g, bones) {
  const si = g.attributes.skinIndex.array, sw = g.attributes.skinWeight.array;
  return Array.from({ length: g.attributes.position.count }, (_, v) => {
    let best = 0;
    for (let k = 1; k < 4; k++) if (sw[v * 4 + k] > sw[v * 4 + best]) best = k;
    return bones[si[v * 4 + best]].name;
  });
}

const GUN_COLORS = { Black: 0x232529, Grey: 0x3d4247, Grey2: 0x2c3034, DarkGrey: 0x1f2124, Wood: 0x6b4526, DarkWood: 0x49321f, LightGrey: 0x7b8086, Red: 0x8b3a38 };

// node: source mesh · b/u: its barrel and up axes · length in metres · squash: [width, height]
// grip, fore: [distance from muzzle, height] as fractions of the gun's bounding box
export const GUN_SPECS = {
  ar: { node: 'AK', b: [1, 0, 0], u: [0, 0, 1], length: 0.9, squash: [0.85, 0.7], grip: [0.725, 0.49], fore: [0.36, 0.6], accent: [0.56, 0.72], optic: true, bore: 0.77, sight: [0.56, 0.9], mag: { z: [0.3, 0.6], below: 0.5 } },
  smg: { node: 'SMG', b: [-1, 0, 0], u: [0, -1, 0], length: 0.66, squash: [0.85, 0.66], grip: [0.9, 0.43], fore: [0.46, 0.55], accent: [0.62, 0.72], optic: true, bore: 0.83, sight: [0.7, 0.93], mag: { z: [0.35, 0.65], below: 0.45 } },
  sniper: { node: 'Sniper', b: [1, 0, 0], u: [0, 0, 1], length: 1.2, squash: [0.85, 0.78], grip: [0.785, 0.39], fore: [0.46, 0.5], accent: [0.66, 0.6], bore: 0.7, sight: [0.66, 0.875], mag: { z: [0.5, 0.72], below: 0.3 } },
  shotgun: { node: 'Shotgun', b: [-1, 0, 0], u: [0, -1, 0], length: 0.92, squash: [0.9, 0.82], grip: [0.745, 0.38], fore: [0.24, 0.3], accent: [0.56, 0.62], over: 0.022, bore: 0.76, sight: [0.6, 0.93], mag: null },
  pistol: { node: 'Pistol', b: [1, 0, 0], u: [0, 0, 1], length: 0.25, squash: [0.9, 0.95], grip: [0.84, 0.3], fore: [0.8, 0.22], accent: [0.6, 0.78], over: 0.009, bore: 0.74, sight: [0.6, 0.95], mag: null },
  lmg: { node: 'AK', b: [1, 0, 0], u: [0, 0, 1], length: 1.06, squash: [1.05, 0.72], grip: [0.725, 0.49], fore: [0.34, 0.58], accent: [0.56, 0.72], optic: true, bore: 0.75, sight: [0.56, 0.92], mag: { z: [0.3, 0.6], below: 0.5 }, heavy: true },
};

export const rig = { ready: false, guns: {} };

export async function loadRig(url = 'assets/models/soldier.glb') {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  build(await loader.loadAsync(url));
  rig.ready = true;
}

// ---------- geometry helpers ----------
const READ = ['getX', 'getY', 'getZ', 'getW'];
function unpack(attr, Type = Float32Array) {
  const n = attr.itemSize, out = new Type(attr.count * n);
  for (let i = 0; i < attr.count; i++) for (let k = 0; k < n; k++) out[i * n + k] = attr[READ[k]](i);
  return new THREE.BufferAttribute(out, n);
}

function plain(geometry, skinned) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', unpack(geometry.attributes.position));
  g.setAttribute('normal', unpack(geometry.attributes.normal));
  if (skinned) {
    g.setAttribute('skinIndex', unpack(geometry.attributes.skinIndex, Uint16Array));
    g.setAttribute('skinWeight', unpack(geometry.attributes.skinWeight));
  }
  const idx = geometry.index ? Uint32Array.from(geometry.index.array) : Uint32Array.from({ length: geometry.attributes.position.count }, (_, i) => i);
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

function paint(count, color, out = new Float32Array(count * 3), at = 0) {
  const c = new THREE.Color(color);
  for (let i = 0; i < count; i++) out.set([c.r, c.g, c.b], (at + i) * 3);
  return out;
}

// triangles for which keep(a, b, c) is true, with unused vertices dropped
function filterTriangles(g, keep) {
  const idx = g.index.array, map = new Map(), order = [], out = [];
  for (let i = 0; i < idx.length; i += 3) {
    if (!keep(idx[i], idx[i + 1], idx[i + 2])) continue;
    for (let k = 0; k < 3; k++) {
      let v = map.get(idx[i + k]);
      if (v === undefined) { v = order.length; map.set(idx[i + k], v); order.push(idx[i + k]); }
      out.push(v);
    }
  }
  const res = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const n = a.itemSize, arr = new a.array.constructor(order.length * n);
    order.forEach((from, to) => { for (let k = 0; k < n; k++) arr[to * n + k] = a.array[from * n + k]; });
    res.setAttribute(name, new THREE.BufferAttribute(arr, n));
  }
  res.setIndex(out);
  return res;
}

// connected pieces of a mesh (vertices at the same spot count as joined)
function pieces(g) {
  const p = g.attributes.position, parent = [], seen = new Map();
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const weld = new Int32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * 400)},${Math.round(p.getY(i) * 400)},${Math.round(p.getZ(i) * 400)}`;
    let w = seen.get(k);
    if (w === undefined) { w = parent.length; parent.push(w); seen.set(k, w); }
    weld[i] = w;
  }
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) {
    const a = find(weld[idx[i]]), b = find(weld[idx[i + 1]]), c = find(weld[idx[i + 2]]);
    parent[b] = a;
    parent[find(c)] = a;
  }
  const boxes = new Map(), owner = new Int32Array(p.count), v = new V3();
  for (let i = 0; i < p.count; i++) {
    const r = find(weld[i]);
    owner[i] = r;
    let box = boxes.get(r);
    if (!box) boxes.set(r, (box = new THREE.Box3()));
    box.expandByPoint(v.fromBufferAttribute(p, i));
  }
  return { boxes, owner };
}

// ---------- guns ----------
function buildGun(scene, id, spec) {
  const node = scene.getObjectByName(spec.node);
  const toNode = node.matrixWorld.clone().invert();
  const b = new V3(...spec.b), u = new V3(...spec.u);
  const basis = new THREE.Matrix4().makeBasis(new V3().crossVectors(b, u), u, b.clone().negate());
  const turn = basis.invert(); // barrel to -z, top to +y
  const parts = [];
  node.traverse((o) => {
    if (!o.isMesh) return;
    const g = plain(o.geometry).applyMatrix4(toNode.clone().multiply(o.matrixWorld)).applyMatrix4(turn);
    g.setAttribute('color', new THREE.BufferAttribute(paint(g.attributes.position.count, GUN_COLORS[o.material.name] ?? 0x444444), 3));
    parts.push(g);
  });
  let geo = mergeGeometries(parts);
  geo.computeBoundingBox();
  const bb = geo.boundingBox, size = bb.getSize(new V3());
  const k = spec.length / size.z;
  geo.scale(k * spec.squash[0], k * spec.squash[1], k);
  geo.computeBoundingBox();
  const min = geo.boundingBox.min.clone(), dim = geo.boundingBox.getSize(new V3());
  const at = ([along, height]) => new V3(min.x + dim.x / 2, min.y + dim.y * height, min.z + dim.z * along);
  const grip = at(spec.grip);
  geo.translate(-grip.x, -grip.y, -grip.z);
  const point = (p) => at(p).sub(grip);

  let mag = null;
  if (spec.mag) {
    const { boxes, owner } = pieces(geo);
    const lo = min.z - grip.z + dim.z * spec.mag.z[0], hi = min.z - grip.z + dim.z * spec.mag.z[1];
    const limit = min.y - grip.y + dim.y * spec.mag.below;
    const isMag = new Set();
    for (const [r, box] of boxes) {
      const cz = (box.min.z + box.max.z) / 2;
      if (cz > lo && cz < hi && (box.min.y + box.max.y) / 2 < limit) isMag.add(r);
    }
    if (isMag.size && isMag.size < boxes.size) {
      mag = filterTriangles(geo, (a) => isMag.has(owner[a]));
      geo = filterTriangles(geo, (a) => !isMag.has(owner[a]));
    }
  }

  const extras = [];
  const block = (w, h, d, p, color) => {
    const g = plain(new THREE.BoxGeometry(w, h, d).translate(p.x, p.y, p.z));
    g.setAttribute('color', new THREE.BufferAttribute(paint(g.attributes.position.count, color), 3));
    return g;
  };
  if (spec.heavy) {
    // a box magazine and a folded bipod turn the rifle into a light machine gun
    const m = point([0.48, 0.3]);
    mag = mergeGeometries([block(0.09, 0.11, 0.13, m, 0x4a4a34), block(0.094, 0.02, 0.134, m.clone().add(new V3(0, 0.05, 0)), 0x2b2b22)]);
    const tip = point([0.2, spec.bore]);
    for (const s of [-1, 1]) extras.push(block(0.012, 0.012, 0.24, tip.clone().add(new V3(s * 0.022, -0.02, 0)), 0x1f2124));
    extras.push(block(0.042, 0.042, 0.06, point([0.03, spec.bore]), 0x1f2124));
    geo = mergeGeometries([geo, ...extras]);
  }
  const sight = point(spec.sight);
  if (spec.optic || spec.over) {
    // height of the receiver where the sight goes, measured from above
    const probe = new THREE.Mesh(geo), ray = new THREE.Raycaster();
    let top = -1;
    for (const dz of [-0.03, -0.012, 0.012, 0.03]) {
      ray.set(new V3(0, 0.6, sight.z + dz), new V3(0, -1, 0));
      const hit = ray.intersectObject(probe)[0];
      if (hit) top = Math.max(top, hit.point.y);
    }
    if (spec.over) sight.y = top + spec.over;
    else {
      // an open reflex sight, so aiming looks through something
      const at = (x, y) => new V3(x, top + y, sight.z);
      geo = mergeGeometries([geo, block(0.036, 0.014, 0.07, at(0, 0.004), 0x17181a),
        block(0.005, 0.052, 0.012, at(-0.027, 0.037), 0x17181a), block(0.005, 0.052, 0.012, at(0.027, 0.037), 0x17181a),
        block(0.059, 0.005, 0.012, at(0, 0.065), 0x17181a)]);
      sight.y = top + 0.037;
    }
  }
  geo.computeBoundingSphere();
  const muzzle = point([0, spec.bore]);
  return { id, geo, mag, muzzle, fore: point(spec.fore), sight, accent: point(spec.accent), length: spec.length };
}

// ---------- soldier ----------
function build(gltf) {
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  for (const [id, spec] of Object.entries(GUN_SPECS)) rig.guns[id] = buildGun(scene, id, spec);

  const skinned = [], rigid = [];
  scene.traverse((o) => {
    if (o.isSkinnedMesh) { skinned.push(o); return; }
    if (!o.isMesh) return;
    let p = o.parent;
    while (p && !p.isBone) p = p.parent;
    if (p && (p.name === 'Head' || p.name.startsWith('UpperArm'))) rigid.push({ mesh: o, bone: p });
  });
  const { skeleton, bindMatrix } = skinned[0];
  const unbind = bindMatrix.clone().invert();
  const parts = skinned.map((m) => {
    const geo = plain(m.geometry, true);
    return { geo, keys: dominantBones(geo, skeleton.bones).map((b) => surface(m.material.name, b)), body: true };
  });
  for (const { mesh, bone } of rigid) {
    const i = skeleton.bones.indexOf(bone);
    const g = plain(mesh.geometry);
    g.applyMatrix4(bone.matrixWorld.clone().invert().multiply(mesh.matrixWorld)); // into bone space
    if (bone.name !== 'Head') {
      g.computeBoundingBox();
      const c = g.boundingBox.getCenter(new V3());
      g.translate(-c.x, -c.y, -c.z).scale(LOOK.pad, LOOK.pad, LOOK.pad).translate(c.x, c.y, c.z);
    }
    g.applyMatrix4(unbind.clone().multiply(skeleton.boneInverses[i].clone().invert()));
    const n = g.attributes.position.count;
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let v = 0; v < n; v++) { si[v * 4] = i; sw[v * 4] = 1; }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    g.normalizeNormals();
    parts.push({ geo: g, mat: mesh.material.name, head: bone.name === 'Head' });
  }

  const merged = mergeGeometries(parts.map((p) => p.geo));
  const total = merged.attributes.position.count;
  const geometryFor = (palette) => {
    const colors = new Float32Array(total * 3);
    let at = 0;
    for (const p of parts) {
      const n = p.geo.attributes.position.count;
      if (p.keys) p.keys.forEach((key, v) => paint(1, PALETTES[palette][key] ?? 0x333333, colors, at + v));
      else paint(n, PALETTES[palette][p.mat] ?? 0x333333, colors, at);
      at += n;
    }
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(merged.attributes)) g.setAttribute(name, a);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.setIndex(merged.index);
    g.computeBoundingSphere();
    return g;
  };
  rig.geo = PALETTES.map((_, i) => geometryFor(i));

  // first-person arms: only what hangs off the shoulders, without the pads
  // The source hands are toy-sized, so the palms and forearms are slimmed around the arm's axis
  // (finger bones are moved in to match, see slimFingers) and the gloves lightened so they read.
  const arm = new Set(skeleton.bones.map((bone, i) => (/^(UpperArm|LowerArm|Pinky|Middle|Index|Thumb)/.test(bone.name) ? i : -1)).filter((i) => i >= 0));
  const bodyCount = parts.filter((p) => p.body).reduce((s, p) => s + p.geo.attributes.position.count, 0);
  const si = merged.attributes.skinIndex, sw = merged.attributes.skinWeight;
  const armWeight = (v) => {
    let s = 0;
    for (let k = 0; k < 4; k++) if (arm.has(si.array[v * 4 + k])) s += sw.array[v * 4 + k];
    return s;
  };
  const jointAt = (name) => {
    const i = skeleton.bones.findIndex((b) => b.name === name);
    return new V3().setFromMatrixPosition(unbind.clone().multiply(skeleton.boneInverses[i].clone().invert()));
  };
  const domBone = dominantBones(merged, skeleton.bones);
  const keys = parts.flatMap((p) => p.keys ?? []);
  const slim = (g, palette) => {
    const pos = g.attributes.position.clone(), col = g.attributes.color.clone();
    const p = new V3(), q = new V3(), glove = new THREE.Color(ARM_GLOVES[palette]);
    for (let v = 0; v < bodyCount; v++) {
      if (keys[v] === 'Glove') col.setXYZ(v, glove.r, glove.g, glove.b);
      const lower = domBone[v].startsWith('LowerArm');
      if (!lower && !domBone[v].startsWith('UpperArm')) continue;
      const s = domBone[v].slice(-1);
      const a = jointAt((lower ? 'LowerArm' : 'UpperArm') + s), b = jointAt((lower ? 'Middle1' : 'LowerArm') + s).sub(a);
      p.fromBufferAttribute(pos, v);
      q.copy(b).multiplyScalar(q.copy(p).sub(a).dot(b) / b.lengthSq()).add(a);
      p.sub(q).multiplyScalar(keys[v] === 'Glove' ? SLIM.hand : SLIM.arm).add(q);
      pos.setXYZ(v, p.x, p.y, p.z);
    }
    const out = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) out.setAttribute(name, name === 'position' ? pos : name === 'color' ? col : attr);
    out.setIndex(g.index);
    return out;
  };
  rig.armGeo = rig.geo.map((g, i) => filterTriangles(slim(g, i), (a, b, c) => a < bodyCount && armWeight(a) > 0.5 && armWeight(b) > 0.5 && armWeight(c) > 0.5));

  // strip the original meshes and weapons, then add the single merged one
  const holder = skinned[0].parent;
  const gone = [];
  scene.traverse((o) => { if (o.isMesh || (o.parent?.isBone && !o.isBone)) gone.push(o); });
  for (const o of gone) o.removeFromParent();
  rig.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.04 });
  const mesh = new THREE.SkinnedMesh(rig.geo[0], rig.material);
  mesh.name = 'body';
  holder.add(mesh);
  mesh.updateMatrixWorld(true);
  mesh.bind(skeleton, bindMatrix);

  const bone = (n) => scene.getObjectByName(n);
  // where the ankles are, in shin space (measured before the legs are stretched)
  rig.ankle = {};
  rig.footRel = {};
  for (const s of ['L', 'R']) {
    const foot = bone('Foot' + s).getWorldPosition(new V3());
    foot.y += 0.09;
    rig.ankle[s] = bone('LowerLeg' + s).worldToLocal(foot);
    rig.footRel[s] = bone('LowerLeg' + s).matrixWorld.clone().invert().multiply(bone('Foot' + s).matrixWorld);
  }
  for (const s of ['L', 'R']) {
    for (const f of ['Pinky1', 'Middle1', 'Index1', 'Thumb1']) bone(f + s).scale.setScalar(LOOK.hand);
    bone('UpperLeg' + s).scale.set(1, LOOK.leg, 1);
    bone('Foot' + s).scale.setScalar(LOOK.foot);
  }
  bone('Head').scale.setScalar(LOOK.head);
  rig.lift = (LEG_REACH * (LOOK.leg - 1)) / 100; // armature units are centimetres
  bone('Body').position.y += rig.lift;
  scene.updateMatrixWorld(true);

  // overall height: measured on the head, which is rigid
  const headBone = bone('Head'), hi = skeleton.bones.indexOf(headBone);
  const m = headBone.matrixWorld.clone().multiply(skeleton.boneInverses[hi]).multiply(bindMatrix);
  let top = 0;
  const v = new V3();
  for (let i = bodyCount; i < total; i++) if (si.array[i * 4] === hi) top = Math.max(top, v.fromBufferAttribute(merged.attributes.position, i).applyMatrix4(m).y);
  bone('Body').position.y -= rig.lift;
  scene.updateMatrixWorld(true);
  rig.scale = LOOK.height / top;
  rig.footUp = 0.09 * rig.scale;
  // palm centre and thumb direction of each hand, in forearm space
  const bones = {};
  scene.traverse((o) => { if (o.isBone) bones[o.name] = o; });
  rig.palm = {};
  rig.thumb = {};
  for (const s of ['L', 'R']) {
    const a = bones['Middle1' + s].getWorldPosition(new V3()), b = bones['Middle2' + s].getWorldPosition(new V3());
    rig.palm[s] = bones['LowerArm' + s].worldToLocal(a.lerp(b, 0.75));
    rig.thumb[s] = thumbRef(bones, s);
  }
  rig.template = scene;
  rig.clips = {};
  for (const clip of gltf.animations) {
    const tracks = new Map();
    for (const t of clip.tracks) {
      const dot = t.name.lastIndexOf('.'), node = t.name.slice(0, dot), prop = t.name.slice(dot + 1);
      if (prop === 'scale') continue;
      if (!tracks.has(node)) tracks.set(node, {});
      tracks.get(node)[prop === 'quaternion' ? 'q' : 'p'] = t.createInterpolant();
    }
    rig.clips[clip.name.split('|').pop()] = { tracks, duration: clip.duration };
  }
}

export function makeModel(palette, geometries = rig.geo) {
  const model = cloneSkinned(rig.template);
  const mesh = model.getObjectByName('body');
  mesh.geometry = geometries[palette % geometries.length];
  // generous bounds: the pose moves well outside the bind shape
  if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
  mesh.boundingSphere = mesh.geometry.boundingSphere.clone();
  mesh.boundingSphere.radius *= 1.8;
  const bones = {};
  model.traverse((o) => { if (o.isBone) bones[o.name] = o; });
  return { model, mesh, bones };
}

// ---------- inverse kinematics ----------
const _s = new V3(), _e = new V3(), _w = new V3(), _d = new V3(), _p = new V3(), _k = new V3(), _t = new V3();
const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qw = new THREE.Quaternion();

// rotate a bone by a world-space quaternion, keeping its children up to date
export function turnWorld(bone, delta) {
  bone.parent.getWorldQuaternion(_qp);
  bone.getWorldQuaternion(_qw).premultiply(delta);
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}
const turnAxis = new THREE.Quaternion();
export function turnAbout(bone, axis, angle) { turnWorld(bone, turnAxis.setFromAxisAngle(axis, angle)); }

// two-bone solver: put the point `tip` (in `lower` space) on `target`, bending towards `pole`
export function solveLimb(upper, lower, tip, target, pole) {
  upper.getWorldPosition(_s);
  lower.getWorldPosition(_e);
  lower.localToWorld(_w.copy(tip));
  const la = _e.distanceTo(_s), lb = _w.distanceTo(_e);
  _d.subVectors(target, _s);
  const reach = _d.length();
  _d.divideScalar(reach || 1);
  const d = clamp(reach, Math.abs(la - lb) + 1e-3, la + lb - 1e-3);
  const a = (la * la - lb * lb + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, la * la - a * a));
  _p.subVectors(pole, _s);
  _p.addScaledVector(_d, -_p.dot(_d)).normalize();
  _k.copy(_s).addScaledVector(_d, a).addScaledVector(_p, h); // where the joint goes
  turnWorld(upper, _q.setFromUnitVectors(_e.sub(_s).normalize(), _k.sub(_s).normalize()));
  lower.getWorldPosition(_e);
  lower.localToWorld(_w.copy(tip));
  _t.copy(_s).addScaledVector(_d, d).sub(_e).normalize();
  turnWorld(lower, _q.setFromUnitVectors(_w.sub(_e).normalize(), _t));
}

// roll a forearm so the direction `ref` (bone space) points as close to `want` as it can
export function rollTo(lower, tip, ref, want) {
  lower.getWorldPosition(_e);
  lower.localToWorld(_w.copy(tip));
  const axis = _w.sub(_e).normalize();
  lower.getWorldQuaternion(_qw);
  const cur = _k.copy(ref).applyQuaternion(_qw);
  cur.addScaledVector(axis, -cur.dot(axis)).normalize();
  const aim = _t.copy(want).addScaledVector(axis, -want.dot(axis)).normalize();
  const angle = Math.atan2(_p.crossVectors(cur, aim).dot(axis), cur.dot(aim));
  turnAbout(lower, _d.copy(axis), angle);
}

// direction of the thumb in forearm space, used to keep the hands the right way up
export function thumbRef(bones, side) {
  const lower = bones['LowerArm' + side];
  lower.updateWorldMatrix(true, true);
  const a = bones['Thumb1' + side].getWorldPosition(new V3()), b = bones['Thumb2' + side].getWorldPosition(new V3());
  return b.sub(a).normalize().applyQuaternion(lower.getWorldQuaternion(new THREE.Quaternion()).invert());
}
