// BLACKTIDE graphics pass (v1.5): displacement-mapped cliffs, fractal
// trees, alpha-masked foliage cards, procedural bark/moss/wood, PCSS soft
// shadows, GTAO, planar-reflection pool, flow-map water, mist/spray
// particles, volumetric light shafts and emissive lanterns (bloom).
// Heavy effects are gated by the quality preset in main.js:
//   Low/Medium: foliage, cliffs, flow water, mist, lanterns (cheap, always)
//   High:       + bloom, planar reflection, volumetric shafts
//   Ultra:      + PCSS shadows, GTAO
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { makeRng, fbm, noise2 } from '../../shared/rng.js';
import { glowTexture, puffTexture } from './textures.js';

const rng = makeRng(20261225);
export const gfxTime = { value: 0 }; // shared wind/flow clock

// ---------------------------------------------------------------- PCSS ----
// Real percentage-closer soft shadows: blocker search over the raw depth
// texture, penumbra width from blocker/receiver distance, then a Vogel-disk
// PCF whose radius grows with that penumbra (sharp at contact, soft far
// from the occluder). three's PCF path uses comparison samplers and cannot
// read blocker depth, so PCSS runs on the BasicShadowMap path whose
// getShadow branch receives a plain sampler2D — we replace that branch.
// Ultra only (main.js flips renderer.shadowMap.type); PCF path untouched.
let pcssInstalled = false;
export function installPCSS() {
  if (pcssInstalled) return true;
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const marker = '\t#else\n\t\tfloat getShadow( sampler2D shadowMap';
  const start = chunk.indexOf(marker);
  if (start < 0) { console.warn('PCSS: shadow chunk shape changed, keeping stock shadows'); return false; }
  const end = chunk.indexOf('\n\t#endif', start);
  if (end < 0) return false;
  const pcss = `\t#else
\t\t// BLACKTIDE PCSS (Ultra): blocker search + penumbra-scaled PCF
\t\tfloat btPcssNoise( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
\t\tvec2 btVogel( int i, int n, float phi ) {
\t\t\tfloat r = sqrt( ( float( i ) + 0.5 ) / float( n ) );
\t\t\tfloat th = float( i ) * 2.399963229728653 + phi;
\t\t\treturn vec2( cos( th ), sin( th ) ) * r;
\t\t}
\t\tfloat getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
\t\t\tfloat shadow = 1.0;
\t\t\tshadowCoord.xyz /= shadowCoord.w;
\t\t\tshadowCoord.z += shadowBias;
\t\t\tbool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
\t\t\tif ( inFrustum && shadowCoord.z <= 1.0 ) {
\t\t\t\tvec2 texel = vec2( 1.0 ) / shadowMapSize;
\t\t\t\tfloat phi = btPcssNoise( gl_FragCoord.xy ) * 6.28318530718;
\t\t\t\t// 1) blocker search: average depth of occluders nearer than receiver
\t\t\t\tfloat blockerSum = 0.0; float blockerCount = 0.0;
\t\t\t\tfor ( int i = 0; i < 12; i ++ ) {
\t\t\t\t\tfloat d = textureLod( shadowMap, shadowCoord.xy + btVogel( i, 12, phi ) * 0.005, 0.0 ).r;
\t\t\t\t\tif ( d < shadowCoord.z - 0.0004 ) { blockerSum += d; blockerCount += 1.0; }
\t\t\t\t}
\t\t\t\tif ( blockerCount < 0.5 ) {
\t\t\t\t\tshadow = 1.0;
\t\t\t\t} else {
\t\t\t\t\t// 2) penumbra from blocker/receiver separation (shadowRadius = light size)
\t\t\t\t\tfloat avgBlocker = blockerSum / blockerCount;
\t\t\t\t\tfloat gap = max( shadowCoord.z - avgBlocker, 0.0 );
\t\t\t\t\tfloat radius = clamp( gap * shadowRadius * 0.22, texel.x * 1.3, 0.011 );
\t\t\t\t\t// 3) PCF at that radius
\t\t\t\t\tfloat lit = 0.0;
\t\t\t\t\tfor ( int i = 0; i < 16; i ++ ) {
\t\t\t\t\t\tfloat d = textureLod( shadowMap, shadowCoord.xy + btVogel( i, 16, phi ) * radius, 0.0 ).r;
\t\t\t\t\t\tlit += step( shadowCoord.z, d );
\t\t\t\t\t}
\t\t\t\t\tshadow = lit / 16.0;
\t\t\t\t}
\t\t\t}
\t\t\treturn mix( 1.0, shadow, shadowIntensity );
\t\t}`;
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, start) + pcss + chunk.slice(end);
  pcssInstalled = true;
  return true;
}

// ---------------------------------------------------------------- GTAO ----
// Ground-truth ambient occlusion (horizon-integral form): for several
// screen-space slice directions, march the depth buffer both ways and
// track the highest horizon cosine against the surface normal (rebuilt
// from depth derivatives — no normal prepass needed). Ultra only.
export function createGTAOPass(camera) {
  const shader = {
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: null },
      projInverse: { value: new THREE.Matrix4() },
      projY: { value: 1 }, radius: { value: 2.4 }, strength: { value: 0.92 },
      resolution: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform sampler2D tDiffuse, tDepth;
      uniform mat4 projInverse;
      uniform float projY, radius, strength;
      uniform vec2 resolution;
      varying vec2 vUv;
      vec3 viewPos(vec2 uv){
        float d = texture2D(tDepth, uv).x;
        vec4 clip = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
        vec4 v = projInverse * clip;
        return v.xyz / v.w;
      }
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      void main(){
        vec4 col = texture2D(tDiffuse, vUv);
        float depth = texture2D(tDepth, vUv).x;
        if (depth >= 0.9999) { gl_FragColor = col; return; } // sky
        vec3 P = viewPos(vUv);
        float dist = -P.z;
        vec3 N = normalize(cross(dFdx(P), dFdy(P)));
        if (dot(N, -normalize(P)) < 0.0) N = -N;
        float rot = hash(gl_FragCoord.xy) * 6.2831853;
        float radiusUv = clamp(radius * projY / (2.0 * dist), 0.004, 0.16);
        float occlusion = 0.0;
        const int DIRS = 4;
        const int STEPS = 5;
        for (int i = 0; i < DIRS; i++) {
          float a = rot + float(i) * (3.14159265 / float(DIRS));
          vec2 dir = vec2(cos(a), sin(a));
          dir.x *= resolution.y / resolution.x; // keep slices circular on screen
          float horizon = 0.0;
          for (int s = 1; s <= STEPS; s++) {
            float f = float(s) / float(STEPS);
            for (int side = 0; side < 2; side++) {
              vec2 uv = vUv + dir * radiusUv * f * (side == 0 ? 1.0 : -1.0);
              if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) continue;
              vec3 S = viewPos(uv);
              vec3 v = S - P;
              float d = length(v);
              if (d < 0.02 || d > radius * 1.6) continue;
              float cosH = dot(v / d, N);
              float atten = exp(-d / radius);
              horizon = max(horizon, cosH * atten);
            }
          }
          occlusion += clamp(horizon, 0.0, 1.0);
        }
        float ao = 1.0 - clamp(occlusion / float(DIRS), 0.0, 1.0) * strength;
        // fade AO out with distance so far terrain never greys
        ao = mix(ao, 1.0, smoothstep(55.0, 130.0, dist));
        gl_FragColor = vec4(col.rgb * ao, col.a);
      }`,
  };
  const pass = new ShaderPass(shader);
  const baseRender = pass.render.bind(pass);
  pass.render = (renderer, writeBuffer, readBuffer, dt, maskActive) => {
    pass.uniforms.tDepth.value = readBuffer.depthTexture ?? null;
    pass.uniforms.projInverse.value.copy(camera.projectionMatrixInverse);
    pass.uniforms.projY.value = camera.projectionMatrix.elements[5];
    pass.uniforms.resolution.value.set(readBuffer.width, readBuffer.height);
    baseRender(renderer, writeBuffer, readBuffer, dt, maskActive);
  };
  return pass;
}

// ------------------------------------------------------- canvas textures ----
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Flow map: RG = flow direction (encoded -1..1), B = foam/streak noise.
// Direction field = downstream bias bent by fbm swirls, so water visibly
// curls around rocks instead of scrolling in one straight line.
let _flowTex = null;
export function flowTexture() {
  if (_flowTex) return _flowTex;
  const N = 256;
  _flowTex = canvasTex(N, N, (g) => {
    const img = g.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      const swirl = fbm(u * 5 + 3, v * 5, 17, 3) - 0.5;
      const ang = swirl * 2.6 + (fbm(u * 2, v * 2 + 9, 23, 2) - 0.5) * 1.2;
      const fx = Math.sin(ang) * 0.75, fy = Math.cos(ang); // mostly +v (downstream)
      const foam = fbm(u * 14, v * 3.2, 41, 3); // stretched along flow = streaks
      const i = (y * N + x) * 4;
      img.data[i] = (fx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (fy * 0.5 + 0.5) * 255;
      img.data[i + 2] = foam * 255;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, false);
  return _flowTex;
}

// Alpha-masked foliage cards, painted once and shared by every map.
let _leafTex = null, _fernTex = null, _vineTex = null;
export function leafTexture() {
  if (_leafTex) return _leafTex;
  _leafTex = canvasTex(256, 256, (g) => {
    g.clearRect(0, 0, 256, 256);
    for (let i = 0; i < 115; i++) {
      const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * 104;
      const x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d * 0.92;
      const s = 10 + rng() * 17, rot = rng() * Math.PI * 2;
      const hue = 92 + rng() * 34, li = 27 + rng() * 21;
      g.save(); g.translate(x, y); g.rotate(rot);
      g.fillStyle = `hsl(${hue},42%,${li}%)`;
      g.beginPath(); g.ellipse(0, 0, s * 0.34, s, 0, 0, 7); g.fill();
      g.strokeStyle = `hsla(${hue},45%,${li + 16}%,0.65)`; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(0, -s); g.lineTo(0, s); g.stroke();
      g.restore();
    }
  });
  _leafTex.wrapS = _leafTex.wrapT = THREE.ClampToEdgeWrapping;
  return _leafTex;
}
export function fernTexture() {
  if (_fernTex) return _fernTex;
  _fernTex = canvasTex(256, 256, (g) => {
    g.clearRect(0, 0, 256, 256);
    for (let f = 0; f < 9; f++) {
      const lean = (f / 8 - 0.5) * 1.7, len = 150 + rng() * 88;
      const hue = 100 + rng() * 26;
      for (let k = 0; k <= 22; k++) {
        const t = k / 22;
        const x = 128 + Math.sin(lean) * len * t + Math.sin(t * 2.4 + f) * 5;
        const y = 252 - Math.cos(lean * 0.72) * len * t + t * t * 34 * Math.abs(lean);
        const w = (1 - t) * 34 + 3;
        g.strokeStyle = `hsl(${hue},44%,${22 + t * 14}%)`;
        g.lineWidth = 2.6 - t * 1.4;
        g.beginPath(); g.moveTo(x - w, y + w * 0.34); g.lineTo(x, y); g.lineTo(x + w, y + w * 0.34); g.stroke();
      }
    }
  });
  _fernTex.wrapS = _fernTex.wrapT = THREE.ClampToEdgeWrapping;
  return _fernTex;
}
export function vineTexture() {
  if (_vineTex) return _vineTex;
  _vineTex = canvasTex(256, 256, (g) => {
    g.clearRect(0, 0, 256, 256);
    for (let s = 0; s < 7; s++) {
      let x = 22 + s * 34 + rng() * 14;
      const drop = 150 + rng() * 100, hue = 96 + rng() * 30;
      g.strokeStyle = `hsl(${hue},36%,20%)`; g.lineWidth = 2.4;
      g.beginPath(); g.moveTo(x, -4);
      for (let y = 0; y <= drop; y += 16) g.lineTo(x + Math.sin(y * 0.045 + s * 2) * 9, y);
      g.stroke();
      for (let y = 12; y < drop; y += 15 + rng() * 12) {
        const lx = x + Math.sin(y * 0.045 + s * 2) * 9 + (rng() - 0.5) * 16;
        g.save(); g.translate(lx, y); g.rotate(rng() * 6.28);
        g.fillStyle = `hsl(${hue + rng() * 18},42%,${19 + rng() * 13}%)`;
        g.beginPath(); g.ellipse(0, 0, 6 + rng() * 6, 11 + rng() * 9, 0, 0, 7); g.fill();
        g.restore();
      }
    }
  });
  _vineTex.wrapS = _vineTex.wrapT = THREE.ClampToEdgeWrapping;
  return _vineTex;
}

// Cracked-rock colour + displacement height, painted as a matched pair:
// dark crack web in the colour map is carved deep in the height map.
let _rockMaps = null;
export function rockMaps() {
  if (_rockMaps) return _rockMaps;
  const N = 512;
  const height = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N;
    let h = fbm(u * 7, v * 7, 61, 4) * 0.62 + fbm(u * 22, v * 22, 67, 3) * 0.26;
    const crack = 1 - Math.abs(fbm(u * 5 + 9, v * 5, 71, 3) * 2 - 1); // ridged = crack lines
    h -= Math.pow(Math.max(0, crack - 0.78) / 0.22, 1.6) * 0.55;
    const strata = Math.sin((v * 9 + fbm(u * 4, v * 4, 73, 2) * 1.4) * Math.PI * 2);
    h += strata * 0.045;
    height[y * N + x] = Math.max(0, Math.min(1, h));
  }
  const heightTex = canvasTex(N, N, (g) => {
    const img = g.createImageData(N, N);
    for (let i = 0; i < N * N; i++) {
      const v = height[i] * 255;
      img.data.set([v, v, v, 255], i * 4);
    }
    g.putImageData(img, 0, 0);
  }, false);
  const colorTex = canvasTex(N, N, (g) => {
    const img = g.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, h = height[i];
      const u = x / N, v = y / N;
      const moss = Math.max(0, fbm(u * 6 + 4, v * 6, 83, 3) - 0.52) * 2.4 * (1.15 - h);
      let r = 96 + h * 84, gg = 92 + h * 78, b = 80 + h * 62;
      const wet = Math.max(0, 0.34 - h) * 1.4;
      r *= 1 - wet * 0.5; gg *= 1 - wet * 0.42; b *= 1 - wet * 0.3;
      r += (62 - r) * Math.min(1, moss); gg += (104 - gg) * Math.min(1, moss); b += (44 - b) * Math.min(1, moss);
      const sp = (noise2(x * 0.9, y * 0.9, 89) - 0.5) * 26;
      img.data.set([r + sp, gg + sp, b + sp * 0.8, 255], i * 4);
    }
    g.putImageData(img, 0, 0);
  });
  _rockMaps = { colorTex, heightTex };
  return _rockMaps;
}

// ------------------------------------------------------------- materials ----
function windify(mat, amp = 0.06) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.btTime = gfxTime;
    shader.vertexShader = 'uniform float btTime;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float btPhase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.53;
      #else
        float btPhase = 0.0;
      #endif
      float btW = uv.y * uv.y;
      transformed.x += (sin(btTime * 1.7 + btPhase) + 0.5 * sin(btTime * 3.3 + btPhase * 1.7)) * ${amp.toFixed(3)} * btW;
      transformed.z += cos(btTime * 1.35 + btPhase) * ${(amp * 0.6).toFixed(3)} * btW;`);
  };
  mat.customProgramCacheKey = () => 'bt-wind-' + amp;
  return mat;
}

let _leafMat = null, _fernMat = null, _vineMat = null;
export function leafMaterial() {
  if (_leafMat) return _leafMat;
  _leafMat = windify(new THREE.MeshStandardMaterial({
    map: leafTexture(), alphaTest: 0.42, side: THREE.DoubleSide,
    roughness: 0.95, metalness: 0, vertexColors: true, envMapIntensity: 0.45,
    emissive: new THREE.Color(0x16240f), emissiveIntensity: 0.55,
  }), 0.05);
  _leafMat.userData.own = true; _leafMat.userData.keepMap = true;
  return _leafMat;
}
function fernMaterial() {
  if (_fernMat) return _fernMat;
  _fernMat = windify(new THREE.MeshStandardMaterial({
    map: fernTexture(), alphaTest: 0.4, side: THREE.DoubleSide,
    roughness: 0.96, metalness: 0, envMapIntensity: 0.4,
  }), 0.07);
  _fernMat.userData.own = true; _fernMat.userData.keepMap = true;
  return _fernMat;
}
function vineMaterial() {
  if (_vineMat) return _vineMat;
  _vineMat = windify(new THREE.MeshStandardMaterial({
    map: vineTexture(), alphaTest: 0.4, side: THREE.DoubleSide,
    roughness: 0.96, metalness: 0, envMapIntensity: 0.4,
  }), 0.04);
  _vineMat.userData.own = true; _vineMat.userData.keepMap = true;
  return _vineMat;
}

// Displacement-mapped cracked rock: subdivided geometry + displacementMap
// (GPU vertex displacement along normals), bump from the same heightfield.
let _rockMat = null;
export function displacedRockMaterial(scale = 0.55) {
  const { colorTex, heightTex } = rockMaps();
  const mat = new THREE.MeshStandardMaterial({
    map: colorTex, bumpMap: heightTex, bumpScale: 1.4,
    displacementMap: heightTex, displacementScale: scale, displacementBias: -scale * 0.55,
    roughness: 0.96, metalness: 0, envMapIntensity: 0.5,
  });
  mat.userData.own = true; mat.userData.keepMap = true;
  return mat;
}
export function displacedBoulderGeometry() {
  // UV sphere so displacementMap has coordinates; squashed like a field rock
  const g = new THREE.SphereGeometry(1, 15, 11);
  g.scale(1.08, 0.8, 1.02);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.5, uv.getY(i) * 1.8);
  return g;
}

// ---------------------------------------------------------- fractal trees ---
// Recursive branch splitting: every branch forks into 2-3 children with
// taper, upward bias and droop. Returns merged branch geometry (bark UVs +
// vertex tint) and alpha leaf-card geometry for the canopy.
export function fractalTree(seed = 1, depth = 4, leafy = true) {
  const r = makeRng(seed * 7919 + 13);
  const branches = [], leaves = [];
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  function addColor(geo, hex, jitter) {
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    color.set(hex);
    const k = 1 + (r() - 0.5) * jitter;
    for (let i = 0; i < n; i++) col.set([color.r * k, color.g * k, color.b * k], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  }
  function grow(pos, dir, len, rad, d) {
    const end = pos.clone().addScaledVector(dir, len);
    const seg = new THREE.CylinderGeometry(Math.max(0.012, rad * 0.68), rad, len, d > 2 ? 5 : 4, 1, true);
    seg.translate(0, len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(up, dir.clone().normalize());
    seg.applyQuaternion(q);
    seg.translate(pos.x, pos.y, pos.z);
    // bark UVs run along the branch
    const uv = seg.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.5, uv.getY(i) * len * 0.55);
    branches.push(addColor(seg, d >= depth - 1 ? 0xe2cdb2 : 0xcdb096, 0.3));
    if (d === 0) {
      if (leafy) for (let i = 0; i < 2; i++) {
        const s = 1.65 + r() * 1.05;
        const card = new THREE.PlaneGeometry(s, s * 0.82);
        card.rotateX((r() - 0.5) * 1.5); card.rotateY(r() * Math.PI * 2); card.rotateZ((r() - 0.5) * 0.9);
        card.translate(end.x + (r() - 0.5) * 0.9, end.y + (r() - 0.5) * 0.7, end.z + (r() - 0.5) * 0.9);
        leaves.push(addColor(card, [0xd6e6ba, 0xe6f0c9, 0xbcd69c, 0xf0f4d8][(r() * 4) | 0], 0.35));
      }
      return;
    }
    const kids = d === depth ? 3 : (r() < 0.16 ? 3 : 2);
    for (let i = 0; i < kids; i++) {
      const nd = dir.clone();
      const spread = 0.42 + r() * 0.5;
      nd.x += (r() - 0.5) * 2 * spread;
      nd.z += (r() - 0.5) * 2 * spread;
      nd.y += 0.34 - d * 0.045 + (r() - 0.5) * 0.3; // reach for light, droop when old
      nd.normalize();
      grow(end, nd, len * (0.68 + r() * 0.16), rad * (0.58 + r() * 0.14), d - 1);
    }
    if (leafy && d <= 2 && r() < 0.45) { // mid-canopy fill so crowns read solid
      const s = 1.9 + r() * 1.2;
      const card = new THREE.PlaneGeometry(s, s * 0.82);
      card.rotateX((r() - 0.5) * 1.4); card.rotateY(r() * Math.PI * 2);
      card.translate(end.x, end.y + 0.25, end.z);
      leaves.push(addColor(card, 0xdcebc4, 0.35));
    }
  }
  grow(new THREE.Vector3(0, -0.15, 0), new THREE.Vector3((r() - 0.5) * 0.14, 1, (r() - 0.5) * 0.14).normalize(), 2.5, 0.3, depth);
  return {
    branchGeo: mergeGeometries(branches),
    leafGeo: leaves.length ? mergeGeometries(leaves) : null,
  };
}

// ------------------------------------------------------------ flow water ----
// Two-phase flow-map advection (Valve-style): sample the streak field at
// two phase offsets along the flow direction and cross-fade, so the
// pattern moves with the current without ever stretching or popping.
const FLOW_FRAG = `
  uniform sampler2D flowMap;
  uniform float time, opacity, foamBoost;
  uniform vec3 deepColor, foamColor;
  varying vec2 vUv;
  varying vec3 vWorld;
  float streaks(vec2 uv, vec2 flow, float phase){
    vec2 fuv = uv + flow * phase * 0.42;
    return texture2D(flowMap, fuv).b;
  }
  void main(){
    vec4 fm = texture2D(flowMap, vUv * 0.85);
    vec2 flow = fm.rg * 2.0 - 1.0;
    #ifdef FALLS
      flow = normalize(vec2(flow.x * 0.35, -1.0)); // gravity wins on the sheet
      vec2 baseUv = vec2(vUv.x * 2.6, vUv.y * 1.15);
    #else
      vec2 baseUv = vUv * 2.2;
    #endif
    float speed = ${'0.62'};
    float ph0 = fract(time * speed);
    float ph1 = fract(time * speed + 0.5);
    float s0 = streaks(baseUv, flow, ph0);
    float s1 = streaks(baseUv, flow, ph1);
    float streak = mix(s0, s1, abs(ph0 * 2.0 - 1.0));
    float foam = smoothstep(0.52, 0.86, streak) * foamBoost;
    #ifdef FALLS
      float edge = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
      foam += smoothstep(0.30, 0.0, vUv.y) * 0.75;         // impact foam at the base
      foam += smoothstep(0.86, 1.0, vUv.y) * 0.35;          // lip foam at the top
      float alpha = edge * (0.34 + streak * 0.5 + foam * 0.45);
    #else
      vec2 c = vUv - 0.5;
      float rad = length(c) * 2.0;
      float rings = 0.5 + 0.5 * sin(rad * 26.0 - time * 3.4 + streak * 5.0);
      foam += smoothstep(0.62, 0.95, rings) * smoothstep(0.85, 0.25, rad) * 0.5;
      float alpha = smoothstep(1.0, 0.82, rad) * (0.62 + streak * 0.3);
    #endif
    vec3 col = mix(deepColor, foamColor, clamp(foam, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha * opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
const FLOW_VERT = `
  varying vec2 vUv; varying vec3 vWorld;
  void main(){
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
function flowMaterial({ falls = false, deep = 0x1d4e5e, foam = 0xeaf6fb, opacity = 1, foamBoost = 1 } = {}) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      flowMap: { value: flowTexture() }, time: gfxTime,
      opacity: { value: opacity }, foamBoost: { value: foamBoost },
      deepColor: { value: new THREE.Color(deep) }, foamColor: { value: new THREE.Color(foam) },
    },
    vertexShader: FLOW_VERT, fragmentShader: FLOW_FRAG,
    defines: falls ? { FALLS: 1 } : {},
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  mat.userData.own = true; mat.userData.keepMap = true;
  return mat;
}

// --------------------------------------------------------------- particles --
function particleSystem({ count, origins, spread, rise, drift, size, color, opacity, additive = false, life = 1 }) {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const o = origins[(rng() * origins.length) | 0];
    pos.set([o[0] + (rng() - 0.5) * spread[0], o[1] + rng() * spread[1], o[2] + (rng() - 0.5) * spread[2]], i * 3);
    seed.set([rng(), 0.5 + rng() * 0.9, rng() * Math.PI * 2, 0.6 + rng() * 0.9], i * 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      time: gfxTime, uSize: { value: size }, uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity }, uRise: { value: rise }, uDrift: { value: drift }, uLife: { value: life },
    },
    vertexShader: `
      attribute vec4 aSeed;
      uniform float time, uSize, uRise, uDrift, uLife;
      varying float vFade;
      void main(){
        float t = fract(time * 0.14 * aSeed.y / uLife + aSeed.x);
        vec3 p = position;
        p.y += t * uRise;
        p.x += sin(aSeed.z + t * 5.0) * uDrift * t + t * uDrift * 0.7;
        p.z += cos(aSeed.z * 1.3 + t * 4.0) * uDrift * t;
        vFade = sin(t * 3.14159);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(uSize * aSeed.w * (0.5 + t) * 160.0 / max(1.0, -mv.z), 1.0, 190.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uOpacity;
      varying float vFade;
      void main(){
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c) * 2.0;
        float a = smoothstep(1.0, 0.12, d) * vFade * uOpacity;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, fog: false,
  });
  mat.userData.own = true;
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 6;
  return points;
}

// -------------------------------------------------------- volumetric shafts -
function shaftMaterial() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { time: gfxTime, uIntensity: { value: 0.5 }, uColor: { value: new THREE.Color(0xffe3b0) } },
    vertexShader: `
      varying vec2 vUv; varying vec3 vNormalW; varying vec3 vWorld;
      void main(){
        vUv = uv;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float time, uIntensity; uniform vec3 uColor;
      varying vec2 vUv; varying vec3 vNormalW; varying vec3 vWorld;
      void main(){
        vec3 V = normalize(cameraPosition - vWorld);
        float edge = pow(abs(dot(V, normalize(vNormalW))), 1.6); // fade at silhouette
        float axial = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
        float bands = 0.72 + 0.28 * sin(vUv.x * 25.13 + time * 0.35 + sin(vUv.y * 9.0 - time * 0.5));
        float a = edge * axial * bands * uIntensity * 0.16;
        gl_FragColor = vec4(uColor, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, fog: false,
  });
  mat.userData.own = true;
  return mat;
}

// ------------------------------------------------------------ world build ---
export function buildGraphics(map, sunDir, mats) {
  const group = new THREE.Group();
  const adv = Object.fromEntries((map.adventure ?? []).map((a) => [a.id, a]));
  const falls = adv.falls ?? { x: -38, z: 152 };
  const cave = adv.cave ?? { x: -185, z: 28 };
  const camp = adv.camp ?? { x: 122, z: 62 };
  const cache = adv.cache ?? { x: -92, z: -62 };
  const lookout = adv.lookout ?? { x: 0, z: -118 };
  const H = (x, z) => map.height(x, z);
  const fb = H(falls.x, falls.z), cb = H(cave.x, cave.z), kb = H(camp.x, camp.z);
  const stats = { ferns: 0, lanterns: 0, shafts: 0, boulders: 0, heroTrees: 0, vines: 0 };

  // ---- 1) displacement-mapped cracked-rock cliffs (falls + cave) ----
  const cliffMat = displacedRockMaterial(0.62);
  const panel = (w, h, x, y, z, ry = 0) => {
    const geo = new THREE.PlaneGeometry(w, h, Math.max(12, Math.round(w * 7)), Math.max(12, Math.round(h * 7)));
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / 3.2, uv.getY(i) * h / 3.2);
    const m = new THREE.Mesh(geo, cliffMat);
    m.position.set(x, y, z); m.rotation.y = ry;
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };
  panel(3.9, 9.5, falls.x - 4.6, fb + 4.25, falls.z + 1.66);
  panel(3.9, 9.5, falls.x + 4.6, fb + 4.25, falls.z + 1.66);
  panel(13.0, 2.5, falls.x, fb + 8.45, falls.z + 0.42);
  panel(4.4, 9.0, falls.x - 7.1, fb + 4.0, falls.z + 0.1, 0.72);
  panel(4.4, 9.0, falls.x + 7.1, fb + 4.0, falls.z + 0.1, -0.72);
  panel(3.7, 7.9, cave.x - 5.2, cb + 3.65, cave.z + 5.66);
  panel(3.7, 7.9, cave.x + 5.2, cb + 3.65, cave.z + 5.66);
  panel(13.9, 2.5, cave.x, cb + 6.75, cave.z + 6.86);
  panel(4.2, 7.4, cave.x - 7.6, cb + 3.4, cave.z + 4.2, 0.7);
  panel(4.2, 7.4, cave.x + 7.6, cb + 3.4, cave.z + 4.2, -0.7);

  // displaced boulders ringing the pool / cave mouth / camp / cache
  const boulderSpots = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    if (Math.abs(Math.sin(a)) < 0.25 && Math.cos(a) < 0) continue; // keep falls mouth open
    boulderSpots.push([falls.x + Math.cos(a) * 4.55, falls.z + 4.2 + Math.sin(a) * 4.55, 0.55 + rng() * 0.85]);
  }
  for (const [cx, cz, n, rad] of [[cave.x, cave.z + 7.5, 7, 5.5], [camp.x, camp.z, 6, 8.6], [cache.x, cache.z, 5, 4.2]]) {
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2;
      boulderSpots.push([cx + Math.cos(a) * rad, cz + Math.sin(a) * rad, 0.5 + rng() * 1.1]);
    }
  }
  const boulders = new THREE.InstancedMesh(displacedBoulderGeometry(), displacedRockMaterial(0.34), boulderSpots.length);
  {
    const d = new THREE.Object3D();
    boulderSpots.forEach(([x, z, s], i) => {
      d.position.set(x, H(x, z) + s * 0.3, z);
      d.rotation.set(rng() * 0.6, rng() * Math.PI * 2, rng() * 0.6);
      d.scale.setScalar(s);
      d.updateMatrix();
      boulders.setMatrixAt(i, d.matrix);
    });
  }
  boulders.castShadow = boulders.receiveShadow = true;
  boulders.computeBoundingSphere();
  group.add(boulders);
  stats.boulders = boulderSpots.length;

  // ---- 2) hero fractal trees flanking the POIs (instanced forest in scene.js) ----
  const barkMat = mats?.bark ?? new THREE.MeshStandardMaterial({ color: 0x4c3826, roughness: 0.97, vertexColors: true });
  const heroSpots = [
    [falls.x - 9.2, falls.z + 4.5, 1.25], [falls.x + 9.4, falls.z + 3.2, 1.1],
    [cave.x - 9.6, cave.z + 6.5, 1.2], [cave.x + 9.8, cave.z + 5.0, 1.05],
    [camp.x - 9.5, camp.z - 4.0, 1.15], [camp.x + 9.8, camp.z + 5.5, 1.25],
    [cache.x - 5.5, cache.z + 4.5, 1.1], [lookout.x + 7.5, lookout.z + 5.0, 1.0],
  ];
  heroSpots.forEach(([x, z, s], i) => {
    const { branchGeo, leafGeo } = fractalTree(100 + i * 7 + map.seed % 31, 5, true);
    const branches = new THREE.Mesh(branchGeo, barkMat);
    branches.position.set(x, H(x, z), z);
    branches.rotation.y = rng() * Math.PI * 2;
    branches.scale.setScalar(s);
    branches.castShadow = branches.receiveShadow = true;
    group.add(branches);
    if (leafGeo) {
      const leaves = new THREE.Mesh(leafGeo, leafMaterial());
      leaves.position.copy(branches.position);
      leaves.rotation.copy(branches.rotation);
      leaves.scale.setScalar(s);
      leaves.castShadow = false; // alpha cards would cast solid quads
      group.add(leaves);
    }
    stats.heroTrees++;
  });

  // ---- 3) alpha-masked ferns (instanced) + vines on the cliffs ----
  const fernSpots = [];
  (map.bushes ?? []).forEach((b, i) => { if (i % 2 === 0 && fernSpots.length < 760) fernSpots.push([b.x, b.z, 0.85 + rng() * 0.8]); });
  for (let i = 0; i < 46; i++) {
    const a = rng() * Math.PI * 2, rad = 5.2 + rng() * 3.4;
    fernSpots.push([falls.x + Math.cos(a) * rad, falls.z + 3 + Math.sin(a) * rad, 0.9 + rng() * 0.7]);
    fernSpots.push([camp.x + Math.cos(a) * (rad + 2), camp.z + Math.sin(a) * (rad + 2), 0.8 + rng() * 0.6]);
  }
  const fernGeo = mergeGeometries([0, Math.PI / 3, (Math.PI * 2) / 3].map((ry) =>
    new THREE.PlaneGeometry(1.15, 0.95).translate(0, 0.44, 0).rotateY(ry)));
  const ferns = new THREE.InstancedMesh(fernGeo, fernMaterial(), fernSpots.length);
  {
    const d = new THREE.Object3D(); const c = new THREE.Color();
    fernSpots.forEach(([x, z, s], i) => {
      d.position.set(x, H(x, z) - 0.03, z);
      d.rotation.set(0, rng() * Math.PI * 2, 0);
      d.scale.setScalar(s);
      d.updateMatrix();
      ferns.setMatrixAt(i, d.matrix);
      const k = 0.8 + rng() * 0.45;
      ferns.setColorAt(i, c.setRGB(k * 0.92, k, k * 0.88));
    });
  }
  ferns.receiveShadow = true;
  ferns.computeBoundingSphere();
  group.add(ferns);
  stats.ferns = fernSpots.length;

  const vineGeos = [];
  const vine = (x, y, z, w, h, ry = 0) => {
    const g = new THREE.PlaneGeometry(w, h);
    g.translate(0, -h / 2, 0); g.rotateY(ry); g.translate(x, y, z);
    vineGeos.push(g); stats.vines++;
  };
  for (let i = 0; i < 7; i++) vine(falls.x - 6.2 + i * 2.05, fb + 9.3, falls.z + 2.05, 1.7, 3.4 + rng() * 3.2);
  for (let i = 0; i < 5; i++) vine(cave.x - 4.4 + i * 2.2, cb + 7.7, cave.z + 7.25, 1.8, 2.8 + rng() * 2.6);
  vine(lookout.x - 2.9, H(lookout.x, lookout.z) + 13.4, lookout.z + 2.95, 1.6, 4.2);
  vine(lookout.x + 2.9, H(lookout.x, lookout.z) + 13.4, lookout.z - 2.95, 1.6, 3.6, Math.PI);
  const vines = new THREE.Mesh(mergeGeometries(vineGeos), vineMaterial());
  vines.castShadow = false;
  group.add(vines);

  // ---- 7+8) waterfall sheet, flow pool/stream, planar-reflection pool ----
  const sheetGeo = new THREE.PlaneGeometry(5.3, 7.9, 20, 30);
  {
    const p = sheetGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = p.getY(i) / 7.9 + 0.5; // 0 bottom, 1 top
      p.setX(i, p.getX(i) * (0.84 + 0.2 * (1 - v)));
      p.setZ(i, Math.pow(1 - v, 2) * 1.2 - Math.pow(v, 3) * 0.6);
    }
    sheetGeo.computeVertexNormals();
  }
  const sheet = new THREE.Mesh(sheetGeo, flowMaterial({ falls: true, deep: 0x5fa8c8, foam: 0xeaf6fb, opacity: 0.92, foamBoost: 0.8 }));
  sheet.position.set(falls.x, fb + 3.92, falls.z + 1.15);
  sheet.renderOrder = 4;
  group.add(sheet);
  const sheet2 = new THREE.Mesh(sheetGeo.clone().scale(0.62, 0.97, 1),
    flowMaterial({ falls: true, deep: 0x9fd0e4, foam: 0xffffff, opacity: 0.7, foamBoost: 0.95 }));
  sheet2.position.set(falls.x, fb + 3.86, falls.z + 1.34);
  sheet2.renderOrder = 5;
  group.add(sheet2);

  const poolY = fb + 0.14;
  const flowPool = new THREE.Mesh(new THREE.CircleGeometry(4.35, 40).rotateX(-Math.PI / 2),
    flowMaterial({ deep: 0x175263, foam: 0xeaf6fb, foamBoost: 0.9 }));
  flowPool.position.set(falls.x, poolY, falls.z + 4.2);
  flowPool.renderOrder = 3;
  group.add(flowPool);
  const stream = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 15).rotateX(-Math.PI / 2),
    flowMaterial({ deep: 0x14424f, foam: 0xdff2f8, opacity: 0.55, foamBoost: 0.4 }));
  stream.position.set(falls.x + 3.6, fb - 0.12, falls.z + 12.5);
  stream.rotation.y = 0.42;
  stream.renderOrder = 3;
  group.add(stream);

  // Planar reflection: real mirrored render of the scene (Reflector),
  // flow-distorted in the fragment shader. High/Ultra + near the falls only.
  const reflector = new Reflector(new THREE.CircleGeometry(4.18, 40), {
    clipBias: 0.003, textureWidth: 640, textureHeight: 640, color: 0x9fc4cc,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.set(falls.x, poolY + 0.035, falls.z + 4.2);
  reflector.material.uniforms.btTime = gfxTime;
  reflector.material.uniforms.flowMap = { value: flowTexture() };
  reflector.material.vertexShader = `
    uniform mat4 textureMatrix;
    varying vec4 vUv; varying vec2 vLocal;
    void main(){
      vUv = textureMatrix * vec4(position, 1.0);
      vLocal = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  reflector.material.fragmentShader = `
    uniform vec3 color; uniform sampler2D tDiffuse; uniform sampler2D flowMap; uniform float btTime;
    varying vec4 vUv; varying vec2 vLocal;
    void main(){
      vec4 fm = texture2D(flowMap, vLocal * 2.4 + vec2(0.0, -btTime * 0.045));
      vec2 flow = fm.rg * 2.0 - 1.0;
      vec4 proj = vUv;
      proj.xy += flow * 0.016 * proj.w + vec2(sin(btTime * 1.7 + vLocal.y * 22.0), cos(btTime * 1.4 + vLocal.x * 19.0)) * 0.0035 * proj.w;
      vec3 refl = texture2DProj(tDiffuse, proj).rgb;
      float foam = smoothstep(0.66, 0.92, fm.b) * 0.35;
      vec3 deep = vec3(0.035, 0.16, 0.20);
      vec3 col = mix(deep, refl * color * 1.55, 0.78);
      col = mix(col, vec3(0.92, 0.97, 0.99), foam);
      float edge = smoothstep(0.5, 0.465, length(vLocal - 0.5));
      gl_FragColor = vec4(col, edge);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  reflector.material.transparent = true;
  reflector.material.needsUpdate = true;
  reflector.material.userData.own = true;
  reflector.visible = false;
  group.add(reflector);

  // ---- 11) emissive lanterns (+ real point lights at 3 POIs, bloom on High+) ----
  const lanternSpots = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    lanternSpots.push([camp.x + Math.cos(a) * 6.4, camp.z + Math.sin(a) * 6.4]);
  }
  lanternSpots.push(
    [falls.x - 6.6, falls.z + 6.2], [falls.x + 6.6, falls.z + 6.2],
    [falls.x - 6.2, falls.z - 1.5], [falls.x + 6.2, falls.z - 1.5],
    [cave.x - 4.6, cave.z + 8.2], [cave.x + 4.6, cave.z + 8.2],
    [lookout.x - 3.6, lookout.z + 3.6], [lookout.x + 3.6, lookout.z - 3.6],
    [cache.x - 3.4, cache.z + 3.2], [cache.x + 3.6, cache.z - 2.8],
  );
  const postGeos = [];
  const lanternTops = lanternSpots.map(([x, z]) => {
    const base = H(x, z);
    const post = new THREE.CylinderGeometry(0.055, 0.085, 2.35, 7);
    post.translate(x, base + 1.17, z);
    postGeos.push(post);
    const arm = new THREE.BoxGeometry(0.07, 0.07, 0.55);
    arm.translate(x, base + 2.32, z + 0.22);
    postGeos.push(arm);
    return [x, base + 2.02, z + 0.42];
  });
  const woodMat = mats?.wood?.clone?.() ?? new THREE.MeshStandardMaterial({ color: 0x6b4a2c, roughness: 0.9 });
  woodMat.vertexColors = false;
  woodMat.userData.own = true; woodMat.userData.keepMap = true;
  const posts = new THREE.Mesh(mergeGeometries(postGeos), woodMat);
  posts.castShadow = posts.receiveShadow = true;
  group.add(posts);

  const frameGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.05, 0.27, 0.16, 8).translate(0, 0.27, 0),
    new THREE.CylinderGeometry(0.24, 0.2, 0.07, 8).translate(0, -0.24, 0),
    ...[0, 1, 2, 3].map((i) => {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      return new THREE.BoxGeometry(0.035, 0.48, 0.035).translate(Math.cos(a) * 0.19, 0, Math.sin(a) * 0.19);
    }),
  ]);
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x23272b, roughness: 0.5, metalness: 0.7 });
  frameMat.userData.own = true;
  const frames = new THREE.InstancedMesh(frameGeo, frameMat, lanternTops.length);
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x2a1a08, emissive: new THREE.Color(0xffa63d), emissiveIntensity: 3.4, roughness: 0.4,
  });
  coreMat.userData.own = true;
  const cores = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.125, 0.125, 0.36, 10), coreMat, lanternTops.length);
  {
    const d = new THREE.Object3D();
    lanternTops.forEach(([x, y, z], i) => {
      d.position.set(x, y, z); d.rotation.set(0, i * 0.8, 0); d.scale.setScalar(1);
      d.updateMatrix();
      frames.setMatrixAt(i, d.matrix);
      cores.setMatrixAt(i, d.matrix);
    });
  }
  frames.castShadow = true;
  frames.computeBoundingSphere(); cores.computeBoundingSphere();
  group.add(frames, cores);
  stats.lanterns = lanternTops.length;

  const glowMat = new THREE.SpriteMaterial({
    map: glowTexture(), color: 0xffb45a, transparent: true, opacity: 0.32,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  glowMat.userData.own = true; glowMat.userData.keepMap = true;
  for (const [x, y, z] of lanternTops) {
    const s = new THREE.Sprite(glowMat);
    s.position.set(x, y, z);
    s.scale.setScalar(2.1);
    s.renderOrder = 7;
    group.add(s);
  }
  const lanternLights = [
    new THREE.PointLight(0xffa63d, 3, 21, 1.9),
    new THREE.PointLight(0xffa63d, 3, 21, 1.9),
    new THREE.PointLight(0xffa63d, 3, 19, 1.9),
  ];
  lanternLights[0].position.set(camp.x, kb + 2.4, camp.z);
  lanternLights[1].position.set(falls.x, fb + 2.4, falls.z + 5.5);
  lanternLights[2].position.set(cave.x, cb + 2.4, cave.z + 7.5);
  group.add(...lanternLights);

  // ---- 9) mist / spray / smoke / embers particles + ground haze ----
  const spray = particleSystem({
    count: 750, origins: [[falls.x, poolY + 0.25, falls.z + 2.4], [falls.x - 1.6, poolY + 0.2, falls.z + 3.2], [falls.x + 1.6, poolY + 0.2, falls.z + 3.2]],
    spread: [3.6, 0.5, 2.2], rise: 2.9, drift: 1.1, size: 0.85, color: 0xeaf6fb, opacity: 0.26, life: 0.8,
  });
  const mist = particleSystem({
    count: 520, origins: [[falls.x, poolY + 0.4, falls.z + 4.4], [cave.x, cb + 0.8, cave.z + 7.8], [cache.x, H(cache.x, cache.z) + 0.7, cache.z], [camp.x, kb + 0.6, camp.z]],
    spread: [7.5, 0.8, 7.5], rise: 1.5, drift: 2.0, size: 3.4, color: 0xdfeaf2, opacity: 0.09, life: 1.8,
  });
  const smoke = particleSystem({
    count: 170, origins: [[camp.x, kb + 1.0, camp.z]],
    spread: [0.7, 0.3, 0.7], rise: 5.2, drift: 1.3, size: 1.5, color: 0x8d9299, opacity: 0.26, life: 1.3,
  });
  const embers = particleSystem({
    count: 100, origins: [[camp.x, kb + 0.75, camp.z]],
    spread: [0.8, 0.2, 0.8], rise: 2.4, drift: 0.55, size: 0.32, color: 0xffa63d, opacity: 0.95, additive: true, life: 0.7,
  });
  group.add(spray, mist, smoke, embers);
  const particleSets = [spray, mist, smoke, embers];

  const hazeMat = new THREE.SpriteMaterial({
    map: puffTexture(), color: 0xe8f0f4, transparent: true, opacity: 0.055, depthWrite: false,
  });
  hazeMat.userData.own = true; hazeMat.userData.keepMap = true;
  const haze = [];
  const trees = map.trees ?? [];
  for (let i = 0; i < trees.length && haze.length < 24; i += 61) {
    const t = trees[i];
    const s = new THREE.Sprite(hazeMat);
    s.position.set(t.x, t.y + 2.1, t.z);
    s.scale.set(19 + rng() * 13, 6.5 + rng() * 3.5, 1);
    s.renderOrder = 5;
    s.userData.baseX = t.x; s.userData.phase = rng() * 6.28;
    group.add(s); haze.push(s);
  }

  // ---- 10) volumetric light shafts through the canopy ----
  const shaftMat = shaftMaterial();
  const shafts = new THREE.Group();
  const shaftSpots = [
    [falls.x - 2.5, fb, falls.z + 5.5, 1.15], [falls.x + 3.2, fb, falls.z + 3.4, 0.85],
    [camp.x - 3.5, kb, camp.z - 2.5, 1.0], [camp.x + 4.2, kb, camp.z + 3.6, 0.8],
    [cache.x - 2.0, H(cache.x, cache.z), cache.z - 1.5, 0.95],
    [cave.x, cb, cave.z + 8.6, 0.9],
    [lookout.x + 5.5, H(lookout.x, lookout.z), lookout.z + 4.5, 0.8],
  ];
  const shaftGeo = new THREE.CylinderGeometry(0.85, 3.1, 17, 18, 1, true);
  for (const [x, y, z, s] of shaftSpots) {
    const m = new THREE.Mesh(shaftGeo, shaftMat);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunDir.clone().normalize());
    m.position.set(x + sunDir.x * 8.5, y + sunDir.y * 8.5, z + sunDir.z * 8.5);
    m.scale.set(s, 1, s);
    m.renderOrder = 8;
    shafts.add(m);
    stats.shafts++;
  }
  shafts.visible = false;
  group.add(shafts);

  // ---- quality gating + per-frame update ----
  let quality = 2;
  let nightF = 0;
  const poolCenter = new THREE.Vector3(falls.x, poolY, falls.z + 4.2);
  return {
    group, stats,
    setQuality(q) {
      quality = q;
      shafts.visible = q >= 2;
      const frac = [0.35, 0.6, 1, 1][q] ?? 1;
      for (const p of particleSets) {
        const total = p.geometry.attributes.position.count;
        p.geometry.setDrawRange(0, Math.floor(total * frac));
      }
      for (const s of haze) s.visible = q >= 1;
      if (q < 2) { reflector.visible = false; flowPool.visible = true; }
    },
    update(t, camera, nightTarget = 0) {
      gfxTime.value = t;
      nightF += (nightTarget - nightF) * 0.03;
      const nearPool = camera.position.distanceTo(poolCenter) < 85;
      reflector.visible = quality >= 2 && nearPool;
      flowPool.visible = !reflector.visible;
      shaftMat.uniforms.uIntensity.value = (1 - nightF * 0.82) * (quality >= 3 ? 0.62 : 0.45);
      shaftMat.uniforms.uColor.value.setHex(nightF > 0.5 ? 0xbdd4ff : 0xffe3b0);
      coreMat.emissiveIntensity = 2.6 + nightF * 2.6;
      glowMat.opacity = 0.20 + nightF * 0.5;
      for (const l of lanternLights) l.intensity = 2.5 + nightF * 30;
      hazeMat.opacity = 0.05 + nightF * 0.035;
      for (const s of haze) s.position.x = s.userData.baseX + Math.sin(t * 0.05 + s.userData.phase) * 3.2;
    },
  };
}
