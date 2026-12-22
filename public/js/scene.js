// Environment (sky, sun, water) and the static world built from the shared map.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HALF, HM, HN, distToSeg } from '../../shared/map.js';
import { makeRng, fbm, noise2 } from '../../shared/rng.js';
import { createMaterials, detailTexture, waterNormal, grassTexture } from './textures.js';
import { buildParkedCars } from './vehicles.js';

export const SUN_DIR = new THREE.Vector3(0.46, 0.55, 0.3).normalize();
const HORIZON = new THREE.Color(0xa9c4d8);

function skyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sunDir: { value: SUN_DIR }, time: { value: 0 }, horizon: { value: HORIZON.clone() },
      zenith: { value: new THREE.Color(0x2f66a8) }, gas: { value: 0 },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 sunDir, horizon, zenith; uniform float time, gas; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      float fb(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*n(p); p*=2.03; a*=0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        vec3 col = mix(horizon, zenith, pow(max(d.y, 0.0), 0.5));
        float s = max(dot(d, sunDir), 0.0);
        col += vec3(1.0,0.82,0.55) * (pow(s, 1500.0)*9.0 + pow(s, 60.0)*0.35 + pow(s, 6.0)*0.12);
        if (d.y > 0.0) {
          vec2 uv = d.xz / (d.y + 0.12) * 1.3 + vec2(time*0.004, time*0.001);
          float c = fb(uv);
          float cover = smoothstep(0.47, 0.82, c);
          vec3 cc = mix(vec3(0.62,0.66,0.74), vec3(1.05,0.98,0.9), smoothstep(0.55, 0.9, fb(uv*1.7+3.1)) + s*0.4);
          col = mix(col, cc, cover * smoothstep(0.0, 0.2, d.y) * 0.85);
        } else col = mix(horizon, vec3(0.2,0.27,0.3), min(-d.y*5.0, 1.0));
        col = mix(col, vec3(0.22,0.36,0.14), gas*0.55);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export function createEnvironment(scene, renderer) {
  const skyMat = skyMaterial();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 20), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 20), skyMaterial()));
  scene.environment = pmrem.fromScene(envScene, 0.02, 0.1, 500).texture;
  scene.environmentIntensity = 0.45;
  pmrem.dispose();

  scene.fog = new THREE.FogExp2(HORIZON.clone(), 0.0015);
  const sun = new THREE.DirectionalLight(0xffe9c8, 2.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const cam = sun.shadow.camera;
  cam.left = cam.bottom = -55;
  cam.right = cam.top = 55;
  cam.near = 10;
  cam.far = 320;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xbcd6ff, 0x7a6650, 0.85);
  scene.add(hemi);

  const normal = waterNormal();
  normal.repeat.set(90, 90);
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(3000, 3000),
    new THREE.MeshStandardMaterial({ color: 0x1d4f5c, roughness: 0.16, metalness: 0.35, normalMap: normal, normalScale: new THREE.Vector2(0.6, 0.6) }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0;
  water.receiveShadow = false;
  scene.add(water);

  let gas = 0;
  const gasFog = new THREE.Color(0x5f7c3a);
  return {
    sun,
    setShadows(size) {
      sun.castShadow = size > 0;
      if (size > 0 && sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    },
    update(dt, t, camera, focus, inGas) {
      gas += ((inGas ? 1 : 0) - gas) * Math.min(1, dt * 2.5);
      skyMat.uniforms.time.value = t;
      skyMat.uniforms.gas.value = gas;
      sky.position.copy(camera.position);
      scene.fog.color.copy(HORIZON).lerp(gasFog, gas);
      scene.fog.density = 0.0015 + gas * 0.016;
      // snap the shadow frustum to texels so edges do not shimmer
      const texel = 110 / sun.shadow.mapSize.x * 4;
      const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
      sun.target.position.set(fx, focus.y, fz);
      sun.position.set(fx + SUN_DIR.x * 150, focus.y + SUN_DIR.y * 150, fz + SUN_DIR.z * 150);
      normal.offset.set((t * 0.012) % 1, (t * 0.009) % 1);
    },
  };
}

// ---------- ground ----------
function groundTexture(map) {
  const S = 2048, K = S / (HALF * 2);
  const small = document.createElement('canvas');
  small.width = small.height = 640;
  const sg = small.getContext('2d');
  const img = sg.createImageData(640, 640);
  for (let py = 0; py < 640; py++) {
    for (let px = 0; px < 640; px++) {
      const x = px - HALF + 0.5, z = py - HALF + 0.5;
      const h = map.height(x, z);
      const slope = Math.abs(map.height(x + 2, z) - h) + Math.abs(map.height(x, z + 2) - h);
      const n1 = fbm(x / 38, z / 38, 11, 3), n2 = fbm(x / 9, z / 9, 23, 2);
      let r = 72 + n1 * 58, gg = 92 + n1 * 44, b = 42 + n1 * 26;
      const dirt = Math.max(0, Math.min(1, (fbm(x / 26 + 5, z / 26, 31, 3) - 0.52) * 6));
      r += (128 - r) * dirt; gg += (105 - gg) * dirt; b += (74 - b) * dirt;
      const rock = Math.max(0, Math.min(1, (slope - 1.1) * 1.3));
      r += (112 - r) * rock; gg += (108 - gg) * rock; b += (100 - b) * rock;
      const sand = Math.max(0, Math.min(1, (1.7 - h) * 1.6));
      r += (176 - r) * sand; gg += (157 - gg) * sand; b += (112 - b) * sand;
      const v = (n2 - 0.4) * 34 + (noise2(x * 1.7, z * 1.7, 5) - 0.5) * 16;
      const i = (py * 640 + px) * 4;
      img.data[i] = r + v;
      img.data[i + 1] = gg + v;
      img.data[i + 2] = b + v * 0.7;
      img.data[i + 3] = 255;
    }
  }
  sg.putImageData(img, 0, 0);
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, 0, 0, S, S);
  const P = (v) => (v + HALF) * K;
  // paved pads under the larger locations
  const pads = { downtown: ['rgba(112,110,104,', 0.95, 0.82], harbor: ['rgba(108,106,98,', 0.9, 0.8], base: ['rgba(138,122,90,', 0.85, 0.82], airfield: ['rgba(120,118,104,', 0.55, 0.8], village: ['rgba(143,120,88,', 0.7, 0.55], quarry: ['rgba(148,136,116,', 0.9, 0.85], radar: ['rgba(128,120,102,', 0.7, 0.75], mill: ['rgba(132,106,72,', 0.8, 0.75], farm: ['rgba(140,112,70,', 0.6, 0.6] };
  for (const p of map.pois) {
    const [col, a, k] = pads[p.id];
    const gr = g.createRadialGradient(P(p.x), P(p.z), p.r * K * 0.35, P(p.x), P(p.z), p.r * K * k * 1.15);
    gr.addColorStop(0, col + a + ')');
    gr.addColorStop(0.75, col + a * 0.8 + ')');
    gr.addColorStop(1, col + '0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(P(p.x), P(p.z), p.r * K * 1.2, 0, 7);
    g.fill();
  }
  const road = (width, style, dash) => {
    g.lineWidth = width * K;
    g.strokeStyle = style;
    g.setLineDash(dash ?? []);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const r of map.roads) {
      g.beginPath();
      r.forEach(([x, z], i) => (i ? g.lineTo(P(x), P(z)) : g.moveTo(P(x), P(z))));
      g.stroke();
    }
  };
  road(9, 'rgba(120,104,76,0.75)');
  road(6, '#45464a');
  road(0.22, 'rgba(225,205,120,0.8)', [3 * K, 4 * K]);
  g.setLineDash([]);
  for (const f of map.footprints) {
    if (f[4] !== 'building') continue;
    g.fillStyle = 'rgba(105,100,92,0.75)';
    g.fillRect(P(f[0] - 0.8), P(f[1] - 0.8), (f[2] - f[0] + 1.6) * K, (f[3] - f[1] + 1.6) * K);
  }
  const rnd = makeRng(4);
  for (let i = 0; i < 52000; i++) {
    const v = rnd() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${rnd() * 0.13})`;
    g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  return c;
}

function buildTerrain(map, canvas) {
  const pos = new Float32Array(HN * HN * 3), uv = new Float32Array(HN * HN * 2);
  for (let iz = 0; iz < HN; iz++) {
    for (let ix = 0; ix < HN; ix++) {
      const i = iz * HN + ix;
      const x = -HALF + ix * HM, z = -HALF + iz * HM;
      pos.set([x, map.heights[i], z], i * 3);
      uv.set([(x + HALF) / (HALF * 2), 1 - (z + HALF) / (HALF * 2)], i * 2);
    }
  }
  const idx = [];
  for (let iz = 0; iz < HN - 1; iz++) {
    for (let ix = 0; ix < HN - 1; ix++) {
      const a = iz * HN + ix, b = a + 1, c = a + HN, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.97, metalness: 0 });
  const detail = detailTexture();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.detailMap = { value: detail };
    shader.fragmentShader = 'uniform sampler2D detailMap;\n' + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float det = texture2D(detailMap, vMapUv * 260.0).r;
      float det2 = texture2D(detailMap, vMapUv * 41.0).r;
      diffuseColor.rgb *= (0.5 + det) * (0.65 + det2 * 0.7);`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

// ---------- structures ----------
class Batch {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  quad(v, nx, ny, nz, uvs, shade) {
    const base = this.p.length / 3;
    for (let k = 0; k < 4; k++) {
      this.p.push(v[k][0], v[k][1], v[k][2]);
      this.n.push(nx, ny, nz);
      this.u.push(uvs[k][0], uvs[k][1]);
      const s = shade[k];
      this.c.push(s, s, s);
    }
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

function addBoxFaces(batch, b, s, ground) {
  const { x0, y0, z0, x1, y1, z1 } = b;
  // cheap baked ambient occlusion towards the ground
  const ao = (y) => Math.max(0.6, Math.min(1, 0.62 + ((y - ground) / 2.6) * 0.38));
  const lo = ao(y0), hi = ao(y1);
  batch.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], 1, 0, 0, [[-z1 / s, y0 / s], [-z0 / s, y0 / s], [-z0 / s, y1 / s], [-z1 / s, y1 / s]], [lo, lo, hi, hi]);
  batch.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], -1, 0, 0, [[z0 / s, y0 / s], [z1 / s, y0 / s], [z1 / s, y1 / s], [z0 / s, y1 / s]], [lo, lo, hi, hi]);
  batch.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], 0, 1, 0, [[x0 / s, -z1 / s], [x1 / s, -z1 / s], [x1 / s, -z0 / s], [x0 / s, -z0 / s]], [hi, hi, hi, hi]);
  if (y0 > ground + 0.1) batch.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], 0, -1, 0, [[x0 / s, z0 / s], [x1 / s, z0 / s], [x1 / s, z1 / s], [x0 / s, z1 / s]], [lo * 0.85, lo * 0.85, lo * 0.85, lo * 0.85]);
  batch.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0, 0, 1, [[x0 / s, y0 / s], [x1 / s, y0 / s], [x1 / s, y1 / s], [x0 / s, y1 / s]], [lo, lo, hi, hi]);
  batch.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], 0, 0, -1, [[-x1 / s, y0 / s], [-x0 / s, y0 / s], [-x0 / s, y1 / s], [-x1 / s, y1 / s]], [lo, lo, hi, hi]);
}

function withColor(geo, shade = 1) {
  const n = geo.attributes.position.count;
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(shade), 3));
  return geo;
}

function gableGeometry(d, s) {
  const { x0, x1, z0, z1, y, h } = d;
  const tris = [];
  if (d.along === 'x') {
    const zm = (z0 + z1) / 2;
    tris.push([[x0, y, z1], [x1, y, z1], [x1, y + h, zm]], [[x0, y, z1], [x1, y + h, zm], [x0, y + h, zm]]);
    tris.push([[x1, y, z0], [x0, y, z0], [x0, y + h, zm]], [[x1, y, z0], [x0, y + h, zm], [x1, y + h, zm]]);
    tris.push([[x1, y, z1], [x1, y, z0], [x1, y + h, zm]], [[x0, y, z0], [x0, y, z1], [x0, y + h, zm]]);
  } else {
    const xm = (x0 + x1) / 2;
    tris.push([[x1, y, z1], [x1, y, z0], [xm, y + h, z0]], [[x1, y, z1], [xm, y + h, z0], [xm, y + h, z1]]);
    tris.push([[x0, y, z0], [x0, y, z1], [xm, y + h, z1]], [[x0, y, z0], [xm, y + h, z1], [xm, y + h, z0]]);
    tris.push([[x0, y, z1], [x1, y, z1], [xm, y + h, z1]], [[x1, y, z0], [x0, y, z0], [xm, y + h, z0]]);
  }
  const p = [], u = [];
  for (const t of tris) for (const v of t) { p.push(...v); u.push((d.along === 'x' ? v[0] : v[2]) / s, (v[1] * 2) / s); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  g.computeVertexNormals();
  g.setIndex([...Array(p.length / 3).keys()]);
  return withColor(g);
}

function buildStructures(map, mats) {
  const chunks = new Map();
  const chunk = (x, z, mat) => {
    const k = `${Math.floor((x + HALF) / 160)}:${Math.floor((z + HALF) / 160)}:${mat}`;
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = { mat, batch: new Batch(), geos: [] }));
    return c;
  };
  const groundAt = (x, z) => (x > HALF ? 20 : map.height(x, z));
  const shaded = (b) => {
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    addBoxFaces(chunk(cx, cz, b.mat).batch, b, mats[b.mat].userData.scale, groundAt(cx, cz));
  };
  for (const b of map.boxes) if (!b.hidden && !b.noDraw) shaded(b);
  for (const d of map.decor) {
    if (d.type === 'box') { shaded(d); continue; }
    const s = mats[d.mat].userData.scale;
    let g;
    if (d.type === 'gable') g = gableGeometry(d, s);
    else if (d.type === 'cyl') {
      g = new THREE.CylinderGeometry(d.r, d.r, d.h, d.r > 1 ? 20 : 10);
      if (d.axis === 'x') g.rotateZ(Math.PI / 2);
      if (d.axis === 'z') g.rotateX(Math.PI / 2);
      g.translate(d.x, d.y + (d.center ? 0 : d.h / 2), d.z);
      withColor(g);
    } else if (d.type === 'dome') {
      g = new THREE.SphereGeometry(d.r, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
      g.scale(1, 0.5, 1);
      g.translate(d.x, d.y, d.z);
      withColor(g);
    } else if (d.type === 'dish') {
      g = new THREE.SphereGeometry(d.r, 24, 8, 0, Math.PI * 2, Math.PI * 0.66, Math.PI * 0.34);
      g.translate(0, d.r * 0.85, 0);
      g.rotateX(0.75);
      g.rotateY(d.ang);
      g.translate(d.x, d.y, d.z);
      withColor(g);
    }
    const cx = d.x ?? (d.x0 + d.x1) / 2, cz = d.z ?? (d.z0 + d.z1) / 2;
    chunk(cx, cz, d.mat).geos.push(g);
  }
  const group = new THREE.Group();
  for (const c of chunks.values()) {
    const list = [...c.geos];
    if (c.batch.i.length) list.push(c.batch.geometry());
    const geo = list.length === 1 ? list[0] : mergeGeometries(list);
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, mats[c.mat]);
    mesh.castShadow = c.mat !== 'glass';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

// ---------- vegetation ----------
function paintGeo(geo, color, jitter = 0, rnd = Math.random) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  const c = new THREE.Color(color);
  for (let i = 0; i < n; i += 3) {
    const k = 1 + (rnd() - 0.5) * jitter;
    for (let j = 0; j < 3 && i + j < n; j++) col.set([c.r * k, c.g * k, c.b * k], (i + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  return g;
}

function lumpy(radius, detail, amount, rnd) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + (noise2(x * 2.3 + z, y * 2.3 - z, 77) - 0.5) * amount;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function buildVegetation(map) {
  const rnd = makeRng(12);
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true });
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const instanced = (geo, items, fn, shadow = true) => {
    // split into map quadrants so off-screen vegetation is culled
    for (let q = 0; q < 9; q++) {
      const sub = items.filter((t) => Math.min(2, Math.floor((t.x + HALF) / 214)) + 3 * Math.min(2, Math.floor((t.z + HALF) / 214)) === q);
      if (!sub.length) continue;
      const m = new THREE.InstancedMesh(geo, mat, sub.length);
      sub.forEach((t, i) => {
        fn(t, dummy);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
        const k = 0.82 + rnd() * 0.36;
        m.setColorAt(i, color.setRGB(k * (0.95 + rnd() * 0.12), k, k * 0.92));
      });
      m.castShadow = shadow;
      m.receiveShadow = true;
      m.computeBoundingSphere();
      group.add(m);
    }
  };
  const place = (t, d) => {
    d.position.set(t.x, t.y - 0.1, t.z);
    d.rotation.set(0, t.a, 0);
    d.scale.setScalar(t.s);
  };
  const trunk = () => paintGeo(new THREE.CylinderGeometry(0.16, 0.3, 4.2, 7).translate(0, 2.1, 0), 0x5a4330, 0.3, rnd);
  const pine = mergeGeometries([
    trunk(),
    ...[[2.1, 2.6, 2.9, 0x2e4a2c], [1.75, 2.4, 4.3, 0x335432], [1.3, 2.1, 5.6, 0x3a5e37], [0.8, 1.7, 6.8, 0x42693d]].map(([r, h, y, c]) => paintGeo(new THREE.ConeGeometry(r, h, 8).translate(0, y, 0), c, 0.3, rnd)),
  ]);
  const broad = mergeGeometries([
    trunk(),
    ...[[1.9, 0, 4.9, 0, 0x4a6b31], [1.35, 1.2, 4.2, 0.4, 0x557a38], [1.4, -1.0, 4.5, -0.6, 0x43622c], [1.2, 0.2, 6.1, 0.3, 0x5d823c]].map(([r, x, y, z, c]) => paintGeo(lumpy(r, 1, 0.55, rnd).translate(x, y, z), c, 0.35, rnd)),
  ]);
  instanced(pine, map.trees.filter((t) => t.t === 0), place);
  instanced(broad, map.trees.filter((t) => t.t === 1), place);
  const rock = paintGeo(lumpy(1, 1, 0.55, rnd).scale(1.05, 0.82, 1.05), 0x7d7a73, 0.28, rnd);
  instanced(rock, map.rocks, (t, d) => {
    d.position.set(t.x, t.y + t.s * 0.12, t.z);
    d.rotation.set(0, t.a, 0);
    d.scale.setScalar(t.s);
  });
  const bush = mergeGeometries([[0.6, 0, 0.35, 0], [0.45, 0.5, 0.25, 0.2], [0.42, -0.4, 0.25, -0.3]].map(([r, x, y, z]) => paintGeo(lumpy(r * 1.08, 0, 0.7, rnd).translate(x, y, z), 0x4c6a30, 0.45, rnd)));
  instanced(bush, map.bushes, place, false);
  return group;
}

// Grass tufts that follow the camera.
function createGrass(map) {
  const tex = grassTexture();
  const quad = new THREE.PlaneGeometry(0.9, 0.55).translate(0, 0.27, 0);
  const geo = mergeGeometries([quad, quad.clone().rotateY(Math.PI / 3), quad.clone().rotateY((Math.PI * 2) / 3)]);
  const nrm = geo.attributes.normal;
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
  const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, color: 0xffffff });
  const uniforms = { time: { value: 0 } };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.time = uniforms.time;
    // blades are lit like the ground from both sides, so no tuft turns black
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n      normal = normalize(vNormal);');
    shader.vertexShader = 'uniform float time;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 ip = instanceMatrix[3].xyz;
      transformed.x += sin(time*1.7 + ip.x*0.5 + ip.z*0.3) * 0.09 * position.y * 2.0;`);
  };
  const MAX = 5200;
  const mesh = new THREE.InstancedMesh(geo, mat, MAX);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;

  // mask out roads, buildings, paved pads and water
  const mask = new Uint8Array(HALF * 2 * HALF * 2);
  const W = HALF * 2;
  const clear = (x0, z0, x1, z1) => {
    for (let z = Math.max(0, Math.floor(z0 + HALF)); z < Math.min(W, Math.ceil(z1 + HALF)); z++) {
      for (let x = Math.max(0, Math.floor(x0 + HALF)); x < Math.min(W, Math.ceil(x1 + HALF)); x++) mask[z * W + x] = 1;
    }
  };
  for (const f of map.footprints) clear(f[0], f[1], f[2], f[3]);
  for (const r of map.roads) {
    for (let i = 1; i < r.length; i++) {
      const [ax, az] = r[i - 1], [bx, bz] = r[i];
      for (let z = Math.floor(Math.min(az, bz) - 5); z <= Math.max(az, bz) + 5; z++) {
        for (let x = Math.floor(Math.min(ax, bx) - 5); x <= Math.max(ax, bx) + 5; x++) {
          if (distToSeg(x, z, ax, az, bx, bz) < 4.6) clear(x - 0.5, z - 0.5, x + 0.5, z + 0.5);
        }
      }
    }
  }
  const sparse = { downtown: 1, harbor: 1, quarry: 1, base: 0.8, airfield: 0.5, radar: 0.7, mill: 0.7, village: 0.45, farm: 0.3 };
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let lx = 1e9, lz = 1e9, radius = 42;
  return {
    mesh,
    setRadius(r) { radius = r; lx = 1e9; mesh.visible = r > 0; },
    update(t, cam) {
      uniforms.time.value = t;
      if (!radius || Math.hypot(cam.x - lx, cam.z - lz) < 6) return;
      lx = cam.x; lz = cam.z;
      const STEP = 1.15;
      let n = 0;
      const cx = Math.round(cam.x / STEP), cz = Math.round(cam.z / STEP), R = Math.ceil(radius / STEP);
      for (let dz = -R; dz <= R && n < MAX; dz++) {
        for (let dx = -R; dx <= R && n < MAX; dx++) {
          if (dx * dx + dz * dz > R * R) continue;
          const gx = cx + dx, gz = cz + dz;
          const h1 = noise2(gx * 13.37, gz * 7.77, 3), h2 = noise2(gx * 5.13, gz * 11.9, 8);
          const x = gx * STEP + (h1 - 0.5) * 1.6, z = gz * STEP + (h2 - 0.5) * 1.6;
          if (x <= -HALF || x >= HALF || z <= -HALF || z >= HALF || mask[Math.floor(z + HALF) * W + Math.floor(x + HALF)]) continue;
          const y = map.height(x, z);
          if (y < 1.6) continue;
          const patch = fbm(x / 14, z / 14, 41, 2);
          if (patch < 0.34) continue;
          const p = map.pois.find((q) => Math.hypot(x - q.x, z - q.z) < q.r * 0.8);
          if (p && h1 < sparse[p.id]) continue;
          dummy.position.set(x, y - 0.04, z);
          dummy.rotation.set(0, h2 * 6.28, 0);
          const s = 0.4 + patch * 0.45 + h1 * 0.18;
          dummy.scale.set(s, s * (0.8 + h2 * 0.5), s);
          dummy.updateMatrix();
          mesh.setMatrixAt(n, dummy.matrix);
          const k = 0.75 + h2 * 0.5;
          mesh.setColorAt(n, color.setRGB(0.14 * k + patch * 0.05, 0.21 * k + patch * 0.025, 0.055 * k));
          n++;
        }
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}

export function buildWorld(scene, map) {
  const mats = createMaterials();
  const groundCanvas = groundTexture(map);
  scene.add(buildTerrain(map, groundCanvas));
  scene.add(buildStructures(map, mats));
  scene.add(buildParkedCars(map));
  scene.add(buildVegetation(map));
  const grass = createGrass(map);
  scene.add(grass.mesh);
  return { grass, groundCanvas, mats };
}
