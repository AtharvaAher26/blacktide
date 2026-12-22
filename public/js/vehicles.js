// Cars (and the frag grenade): CC0 kit models in assets/models, baked to vertex colours.
// Cars are repainted to the map's colours and come out in world metres, nose towards +Z,
// origin on the ground.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CARS, CAR_SIZE } from '../../shared/map.js';

// hue of each model's bodywork on the shared palette texture (null: keep its livery)
const BODY_HUE = { sedan: 12, suv: 160, truck: 160, van: 225, suv_luxury: 45, police_car: null };
const PAINT = { paint_red: 0x93271f, paint_blue: 0x23486e, paint_white: 0xb9bcbd, paint_green: 0x385a43, yellow: 0xc5981f, olive: 0x6e724c, rust: 0x6a3d27 };
const HEIGHT_SCALE = 1.32;

const models = {};
const cache = new Map();

export const carMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.3 });
export const wreckMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.12 });

export async function loadCars() {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  await Promise.all([...Object.keys(CARS).filter((t) => t !== 'boat'), 'grenade'].map(async (type) => {
    const gltf = await loader.loadAsync(`assets/models/${type}.glb`);
    models[type] = prepare(gltf.scene);
  }));
}

// the frag grenade, 22 cm tall (a little oversized so it can be seen), centred on its middle
export function grenadeGeometry() {
  if (cache.has('grenade')) return cache.get('grenade');
  const { pieces, box } = models.grenade;
  const c = new THREE.Color();
  const list = pieces.map((p) => {
    const colour = new Float32Array(p.rgb.length);
    for (let i = 0; i < p.rgb.length; i += 3) c.setRGB(p.rgb[i], p.rgb[i + 1], p.rgb[i + 2], THREE.SRGBColorSpace).multiplyScalar(0.7).toArray(colour, i);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p.pos.slice(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(p.normal.slice(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    return g;
  });
  const mid = box.getCenter(new THREE.Vector3()), k = 0.22 / (box.max.y - box.min.y);
  const g = mergeGeometries(list).translate(-mid.x, -mid.y, -mid.z).scale(k, k, k);
  cache.set('grenade', g);
  return g;
}

// split a model into body and wheels, keeping the palette colour of every vertex
function prepare(root) {
  root.updateMatrixWorld(true);
  const pieces = [];
  let pixels = null, width = 0, height = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (!pixels) {
      const img = o.material.map.image, c = document.createElement('canvas');
      width = c.width = img.width; height = c.height = img.height;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      pixels = g.getImageData(0, 0, width, height).data;
    }
    const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
    const n = src.attributes.position.count;
    const pos = new Float32Array(n * 3), normal = new Float32Array(n * 3), rgb = new Float32Array(n * 3);
    const v = new THREE.Vector3(), normals = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
    const uv = src.attributes.uv;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(src.attributes.position, i).applyMatrix4(o.matrixWorld).toArray(pos, i * 3);
      v.fromBufferAttribute(src.attributes.normal, i).applyMatrix3(normals).normalize().toArray(normal, i * 3);
      const x = Math.min(width - 1, Math.floor((((uv.getX(i) % 1) + 1) % 1) * width));
      const y = Math.min(height - 1, Math.floor((((uv.getY(i) % 1) + 1) % 1) * height));
      for (let k = 0; k < 3; k++) rgb[i * 3 + k] = pixels[(y * width + x) * 4 + k] / 255;
    }
    pieces.push({ wheel: /wheel/.test(o.name), pos, normal, rgb });
  });

  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const p of pieces) for (let i = 0; i < p.pos.length; i += 3) box.expandByPoint(v.fromArray(p.pos, i));
  return { pieces, box };
}

const hsl = { h: 0, s: 0, l: 0 };
function recolour(type, paint, piece, centre) {
  const n = piece.rgb.length / 3, out = new Float32Array(n * 3);
  const hue = BODY_HUE[type], wreck = paint === 'rust';
  const target = new THREE.Color(PAINT[paint] ?? 0x808080), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    c.setRGB(piece.rgb[i * 3], piece.rgb[i * 3 + 1], piece.rgb[i * 3 + 2], THREE.SRGBColorSpace);
    c.getHSL(hsl, THREE.SRGBColorSpace);
    const deg = hsl.h * 360;
    const near = (h, tol) => Math.abs(((deg - h + 540) % 360) - 180) <= tol;
    if (!piece.wheel && hsl.s > 0.8 && hsl.l > 0.72 && near(205, 16)) {
      c.set(wreck ? 0x15110f : 0x22333f); // windows
    } else if (!piece.wheel && hue !== null && hsl.s > 0.32 && hsl.l < 0.92 && near(hue, 17)) {
      c.copy(target).multiplyScalar(0.55 + hsl.l * 0.75);
    } else if (wreck) {
      c.lerp(target, 0.55).multiplyScalar(0.6);
    } else {
      c.multiplyScalar(piece.wheel ? 0.55 : 0.8);
    }
    if (wreck) {
      // blotchy corrosion that follows the position, so neighbouring faces agree
      const x = piece.pos[i * 3] + centre, y = piece.pos[i * 3 + 1], z = piece.pos[i * 3 + 2];
      const k = Math.sin(x * 9.1 + z * 4.3) * Math.sin(y * 11.7 - z * 7.9) + Math.sin(z * 15.3 + x * 3.7) * 0.5;
      c.multiplyScalar(1 + k * 0.28);
    }
    out[i * 3] = c.r; out[i * 3 + 1] = c.g; out[i * 3 + 2] = c.b;
  }
  return out;
}

// { body, wheels: [{ geometry, x, y, z, front }] } — wheel geometry is centred on its own axle
export function carParts(type, paint) {
  const key = `${type}:${paint}`;
  if (cache.has(key)) return cache.get(key);
  const { pieces, box } = models[type];
  const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
  const sx = CAR_SIZE.width / size.x, sy = HEIGHT_SCALE, sz = CAR_SIZE.length / size.z;
  const bodies = [], wheels = [];
  for (const piece of pieces) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(piece.pos.slice(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(piece.normal.slice(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(recolour(type, paint, piece, mid.x), 3));
    g.translate(-mid.x, -box.min.y, -mid.z);
    if (piece.wheel) {
      g.computeBoundingBox();
      const c = g.boundingBox.getCenter(new THREE.Vector3());
      g.translate(-c.x, -c.y, -c.z);
      g.scale(sy, sy, sy); // uniform, so the wheel stays round
      wheels.push({ geometry: g, x: c.x * sx, y: c.y * sy, z: c.z * sz, front: c.z > 0 });
    } else {
      g.scale(sx, sy, sz);
      g.normalizeNormals();
      bodies.push(g);
    }
  }
  const parts = { body: bodies.length === 1 ? bodies[0] : mergeGeometries(bodies), wheels };
  cache.set(key, parts);
  return parts;
}

// one geometry per car, for parked cars
export function carGeometry(type, paint) {
  const { body, wheels } = carParts(type, paint);
  return mergeGeometries([body.clone(), ...wheels.map((w) => w.geometry.clone().translate(w.x, w.y, w.z))]);
}

// Parked cars merged per 160 m cell, leaning with the ground they stand on.
export function buildParkedCars(map) {
  const cells = new Map();
  const q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  for (const car of map.cars) {
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    const at = (along, side) => map.height(car.x + fx * along + fz * side, car.z + fz * along - fx * side);
    // flat where the car stands on a floor or deck above the terrain
    const onGround = Math.abs(car.y - map.height(car.x, car.z)) < 0.05;
    const pitch = onGround ? Math.atan2(at(-1.4, 0) - at(1.4, 0), 2.8) : 0;
    const roll = onGround ? Math.atan2(at(0, 0.8) - at(0, -0.8), 1.6) : 0;
    e.set(pitch, car.yaw, roll);
    m.compose(new THREE.Vector3(car.x, car.y, car.z), q.setFromEuler(e), one);
    const g = carGeometry(car.type, car.paint).applyMatrix4(m);
    const wreck = car.paint === 'rust';
    const key = `${Math.floor(car.x / 160)}:${Math.floor(car.z / 160)}:${wreck}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { wreck, list: [] }));
    cell.list.push(g);
  }
  const group = new THREE.Group();
  for (const cell of cells.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(cell.list), cell.wreck ? wreckMaterial : carMaterial);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
