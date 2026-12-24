// Environment (sky, sun, water) and the static world built from the shared map.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HALF, HM, HN, distToSeg } from '../../shared/map.js';
import { makeRng, fbm, noise2 } from '../../shared/rng.js';
import { createMaterials, detailTexture, waterNormal, grassTexture } from './textures.js';
import { buildParkedCars } from './vehicles.js';
import { buildGraphics, fractalTree, leafMaterial, displacedBoulderGeometry, displacedRockMaterial, flowTexture } from './graphics.js';

export const SUN_DIR = new THREE.Vector3(0.46, 0.55, 0.3).normalize();
const HORIZON = new THREE.Color(0xa9c4d8);
const NIGHT_HORIZON = new THREE.Color(0x2a4266);

// Night mode: set window.__blacktideNight = true before boot (or any time —
// createEnvironment's update() watches it and cross-fades), or load ?night=1.
const URL_NIGHT = typeof location !== 'undefined' && ['1', 'true'].includes(new URLSearchParams(location.search).get('night'));
export function nightMode() {
  return typeof window !== 'undefined' && window.__blacktideNight !== undefined ? !!window.__blacktideNight : URL_NIGHT;
}

function skyMaterial(night = 0) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sunDir: { value: SUN_DIR }, time: { value: 0 },
      horizon: { value: HORIZON.clone().lerp(NIGHT_HORIZON, night) },
      zenith: { value: new THREE.Color(0x2f66a8).lerp(new THREE.Color(0x10233f), night) },
      gas: { value: 0 }, night: { value: night },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 sunDir, horizon, zenith; uniform float time, gas, night; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      float fb(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*n(p); p*=2.03; a*=0.5; } return s; }
      float fb3(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<3;i++){ s+=a*n(p); p*=2.11; a*=0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        vec3 col = mix(horizon, zenith, pow(max(d.y, 0.0), 0.46));
        float s = max(dot(d, sunDir), 0.0);
        // warm haze banked around the sun's azimuth near the horizon
        float horiz = pow(1.0 - max(d.y, 0.0), 6.0);
        col += vec3(0.34, 0.20, 0.09) * horiz * pow(s, 3.0) * (1.0 - night);
        col += vec3(0.05, 0.07, 0.12) * horiz * pow(s, 2.0) * night;
        // sun disc + corona by day; the same direction is a pale moon at night
        col += vec3(1.0,0.84,0.58) * (pow(s, 3500.0)*12.0 + pow(s, 320.0)*1.15 + pow(s, 26.0)*0.26 + pow(s, 4.0)*0.09) * (1.0 - night);
        col += vec3(0.82,0.88,1.0) * (pow(s, 4000.0)*2.6 + pow(s, 220.0)*0.22 + pow(s, 8.0)*0.05) * night;
        if (night > 0.01 && d.y > 0.02) {
          // cheap star field: hashed cells on the view direction, twinkling
          vec3 cell = floor(d * 160.0);
          float star = step(0.997, h(cell.xy + cell.z * 17.0));
          col += vec3(0.9,0.93,1.0) * star * night * smoothstep(0.02, 0.35, d.y) * (0.55 + 0.45*sin(time*2.0 + cell.x));
        }
        if (d.y > 0.0) {
          // thin high cirrus, stretched and drifting against the cumulus
          vec2 uv2 = d.xz / (d.y + 0.28) * 0.55 + vec2(time*0.0022, -time*0.0011);
          float cir = smoothstep(0.56, 0.86, fb3(uv2 * vec2(1.0, 3.2))) * 0.20 * smoothstep(0.03, 0.3, d.y);
          col = mix(col, mix(vec3(0.92,0.94,0.97), vec3(0.07,0.09,0.13), night), cir * (1.0 - night * 0.55));
          vec2 uv = d.xz / (d.y + 0.12) * 1.3 + vec2(time*0.004, time*0.001);
          float c = fb(uv);
          float cover = smoothstep(0.46, 0.8, c) * (0.72 + 0.5 * fb3(uv * 3.1 + 7.3));
          // shaded bellies, sun-lit tops and rims toward the sun
          float lit = clamp(smoothstep(0.52, 0.95, c) * 0.62 + pow(s, 2.0) * 0.55, 0.0, 1.0);
          vec3 cc = mix(vec3(0.52,0.58,0.68), vec3(1.08,1.0,0.92), lit);
          cc = mix(cc, vec3(0.05,0.07,0.11), night * 0.92);
          col = mix(col, cc, clamp(cover, 0.0, 1.0) * smoothstep(0.0, 0.2, d.y) * mix(0.86, 0.55, night));
        } else col = mix(horizon, mix(vec3(0.2,0.27,0.3), vec3(0.02,0.04,0.07), night), min(-d.y*5.0, 1.0));
        col = mix(col, vec3(0.22,0.36,0.14), gas*0.55);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export function createEnvironment(scene, renderer, theme = null) {
  let nightTarget = nightMode() ? 1 : 0;
  let nightF = nightTarget; // 0 = day, 1 = night; cross-fades on toggle
  const skyMat = skyMaterial(nightF);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 20), skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);

  // image-based light from the sky itself; regenerated when night toggles
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envCache = new Map(); // PMREM bake is expensive; day/night only
  const bakeEnv = (night) => {
    const key = night ? 1 : 0;
    if (!envCache.has(key)) {
      const envScene = new THREE.Scene();
      envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 20), skyMaterial(night)));
      envCache.set(key, pmrem.fromScene(envScene, 0.02, 0.1, 500).texture);
    }
    scene.environment = envCache.get(key);
  };
  bakeEnv(nightF);

  scene.fog = new THREE.FogExp2(HORIZON.clone(), 0.00105);
  const sun = new THREE.DirectionalLight(0xffdfae, 3.65);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const cam = sun.shadow.camera;
  cam.left = cam.bottom = -55;
  cam.right = cam.top = 55;
  cam.near = 10;
  cam.far = 320;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 2.5; // soft edge (PCFSoft, set below)
  if (renderer.shadowMap.type !== THREE.PCFSoftShadowMap) renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xa9c8ee, 0x6b5a40, 0.5);
  scene.add(hemi);
  // warm ground bounce from the opposite side so shadowed faces keep shape
  const bounce = new THREE.DirectionalLight(0xffd9a8, 0.32);
  bounce.position.set(-SUN_DIR.x * 100, 38, -SUN_DIR.z * 100);
  scene.add(bounce);
  // Playable night: a soft weapon light follows the camera (toggle L in main).
  // It is local-only presentation, so it never changes server visibility rules.
  const flashlight = new THREE.SpotLight(0xffe2b8, 0, 42, 0.46, 0.62, 1.35);
  flashlight.castShadow = false;
  const flashTarget = new THREE.Object3D();
  scene.add(flashlight, flashTarget);
  flashlight.target = flashTarget;
  const cameraFill = new THREE.PointLight(0xa9c8ff, 0, 13, 1.7);
  scene.add(cameraFill);
  let flashlightOn = true;
  const lightFwd = new THREE.Vector3();

  const normal = waterNormal();
  normal.repeat.set(90, 90);
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x14424f, roughness: 0.07, metalness: 0.08, envMapIntensity: 1.55,
    normalMap: normal, normalScale: new THREE.Vector2(0.5, 0.5),
  });
  const waterUniforms = { time: { value: 0 } };
  waterMat.onBeforeCompile = (shader) => {
    shader.uniforms.waterTime = waterUniforms.time;
    shader.uniforms.btFlowMap = { value: flowTexture() };
    shader.fragmentShader = 'uniform float waterTime;\nuniform sampler2D btFlowMap;\n' + shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      // Flow-map advection: the chop normal field is carried along the
      // painted current (RG direction) with two-phase cross-fading, so
      // ripples curl with the flow instead of scrolling in a straight line.
      vec2 btFlow = texture2D(btFlowMap, vNormalMapUv * 0.055).rg * 2.0 - 1.0;
      float btPh0 = fract(waterTime * 0.055);
      float btPh1 = fract(waterTime * 0.055 + 0.5);
      vec2 btUv0 = vNormalMapUv * 3.7 + btFlow * btPh0 * 2.6 + vec2(waterTime * 0.012, -waterTime * 0.009);
      vec2 btUv1 = vNormalMapUv * 3.7 + btFlow * btPh1 * 2.6 + vec2(waterTime * 0.012, -waterTime * 0.009);
      vec3 btN0 = texture2D(normalMap, btUv0).xyz * 2.0 - 1.0;
      vec3 btN1 = texture2D(normalMap, btUv1).xyz * 2.0 - 1.0;
      vec3 wn = mix(btN0, btN1, abs(btPh0 * 2.0 - 1.0));
      normal = normalize(normal + (viewMatrix * vec4(wn.x, 0.0, wn.y, 0.0)).xyz * 0.38);`);
  };
  waterMat.customProgramCacheKey = () => 'bt-water-flow';
  const water = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0;
  water.receiveShadow = false;
  scene.add(water);

  // day <-> night palettes, lerped by nightF every frame
  const P = {
    horizon: [HORIZON.clone(), NIGHT_HORIZON], zenith: [new THREE.Color(0x2f66a8), new THREE.Color(0x10233f)],
    sunCol: [new THREE.Color(0xffe0b0), new THREE.Color(0x93b8ff)],
    hemiSky: [new THREE.Color(0xbcd6ff), new THREE.Color(0x6f91c4)],
    hemiGround: [new THREE.Color(0x77644c), new THREE.Color(0x334155)],
    water: [new THREE.Color(0x14424f), new THREE.Color(0x12334d)],
  };
  let fogBaseDensity = 0.00122;
  const applyTheme = (th) => {
    if (!th) return;
    P.horizon[0].set(th.sky[0]); P.zenith[0].set(th.sky[1]);
    P.sunCol[0].set(th.sun); P.water[0].set(th.water);
    fogBaseDensity = th.fog ?? 0.00122;
  };
  applyTheme(theme);
  const applyNight = () => {
    const n = nightF;
    skyMat.uniforms.night.value = n;
    skyMat.uniforms.horizon.value.lerpColors(P.horizon[0], P.horizon[1], n);
    skyMat.uniforms.zenith.value.lerpColors(P.zenith[0], P.zenith[1], n);
    sun.color.lerpColors(P.sunCol[0], P.sunCol[1], n);
    sun.intensity = 3.65 + (1.35 - 3.65) * n; // bright moonlight, still casts shadows
    hemi.color.lerpColors(P.hemiSky[0], P.hemiSky[1], n);
    hemi.groundColor.lerpColors(P.hemiGround[0], P.hemiGround[1], n);
    hemi.intensity = 0.5 + (0.95 - 0.5) * n;
    bounce.intensity = 0.32 * (1 - n) + 0.24 * n;
    scene.environmentIntensity = 0.5 + (0.46 - 0.5) * n;
    waterMat.color.lerpColors(P.water[0], P.water[1], n);
    renderer.toneMappingExposure = (1.04 + 0.24 * n) * (typeof window !== 'undefined' ? (window.__btBright ?? 1) : 1);
  };
  applyNight();

  let gas = 0;
  let shadowSpan = 55;
  let weather = 'clear';
  // Pooled weather particles around the camera: rain streaks or blowing
  // dust. One Points draw call, recycled in a 70 m box; fog is density-only.
  const weatherCount = 1400;
  const weatherPos = new Float32Array(weatherCount * 3);
  for (let i = 0; i < weatherCount; i++) weatherPos.set([(Math.random() - 0.5) * 70, Math.random() * 34, (Math.random() - 0.5) * 70], i * 3);
  const weatherGeo = new THREE.BufferGeometry();
  weatherGeo.setAttribute('position', new THREE.BufferAttribute(weatherPos, 3));
  const weatherMat = new THREE.PointsMaterial({ color: 0xbdd8ea, size: 0.16, transparent: true, opacity: 0.55, depthWrite: false });
  const weatherPts = new THREE.Points(weatherGeo, weatherMat);
  weatherPts.frustumCulled = false;
  weatherPts.visible = false;
  scene.add(weatherPts);
  const gasFog = new THREE.Color(0x5f7c3a);
  const warmHaze = new THREE.Color(0xd8c9a8);
  const fogBase = new THREE.Color();
  const env = {
    sun,
    hemi,
    get night() { return nightTarget > 0.5; },
    get flashlight() { return flashlightOn; },
    toggleFlashlight() { flashlightOn = !flashlightOn; return flashlightOn; },
    refreshLight() { applyNight(); },
    get weather() { return weather; },
    setWeather(kind) {
      weather = ['clear', 'rain', 'fog', 'dust'].includes(kind) ? kind : 'clear';
      weatherPts.visible = weather === 'rain' || weather === 'dust';
      weatherMat.color.set(weather === 'dust' ? 0xd8b47a : 0xbdd8ea);
      weatherMat.size = weather === 'dust' ? 0.24 : 0.14;
      weatherMat.opacity = weather === 'dust' ? 0.34 : 0.58;
      return weather;
    },
    // env.setNight(true/false): cross-fade + re-bake IBL. Also mirrors the
    // window flag so other code can read window.__blacktideNight.
    setTheme(th) { applyTheme(th); applyNight(); bakeEnv(nightTarget); },
    setNight(on) {
      const target = on ? 1 : 0;
      if (typeof window !== 'undefined') window.__blacktideNight = !!on;
      if (target === nightTarget) return;
      nightTarget = target;
      bakeEnv(target);
    },
    setShadows(size, span = 55) {
      sun.castShadow = size > 0;
      shadowSpan = span;
      if (size > 0) {
        cam.left = cam.bottom = -span;
        cam.right = cam.top = span;
        cam.updateProjectionMatrix();
        // finer texels need less bias to avoid peter-panning / acne trade-off
        sun.shadow.normalBias = size >= 4096 ? 0.02 : size >= 1536 ? 0.035 : 0.05;
        sun.shadow.bias = size >= 4096 ? -0.00025 : -0.0004;
      }
      if (size > 0 && sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    },
    update(dt, t, camera, focus, inGas) {
      // honour a window.__blacktideNight flip made outside setNight()
      const want = nightMode() ? 1 : 0;
      if (want !== nightTarget) env.setNight(!!want);
      if (nightF !== nightTarget) {
        nightF += Math.sign(nightTarget - nightF) * Math.min(Math.abs(nightTarget - nightF), dt * 0.45);
        applyNight();
      }
      gas += ((inGas ? 1 : 0) - gas) * Math.min(1, dt * 2.5);
      skyMat.uniforms.time.value = t;
      skyMat.uniforms.gas.value = gas;
      sky.position.copy(camera.position);
      const fwd = lightFwd;
      camera.getWorldDirection(fwd);
      flashlight.position.copy(camera.position).addScaledVector(fwd, 0.25);
      flashTarget.position.copy(camera.position).addScaledVector(fwd, 24);
      flashlight.intensity = flashlightOn ? 95 * nightF : 0;
      cameraFill.position.copy(camera.position).addScaledVector(fwd, 1.2);
      cameraFill.intensity = 7.5 * nightF;
      fogBase.lerpColors(P.horizon[0], P.horizon[1], nightF);
      // warm the day haze a little toward the sun tint; night stays blue
      scene.fog.color.copy(fogBase).lerp(warmHaze, 0.16 * (1 - nightF)).lerp(gasFog, gas);
      scene.fog.density = fogBaseDensity + nightF * 0.00018 + gas * 0.016 + (weather === 'fog' ? 0.0042 : weather === 'rain' ? 0.0011 : weather === 'dust' ? 0.0022 : 0);
      // snap the shadow frustum to texels so edges do not shimmer
      const texel = (shadowSpan * 2) / sun.shadow.mapSize.x * 4;
      const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
      sun.target.position.set(fx, focus.y, fz);
      sun.position.set(fx + SUN_DIR.x * 150, focus.y + SUN_DIR.y * 150, fz + SUN_DIR.z * 150);
      if (weatherPts.visible) {
        weatherPts.position.set(camera.position.x, camera.position.y - 4, camera.position.z);
        const arr = weatherGeo.attributes.position.array;
        const fall = weather === 'rain' ? 34 : 2.2, drift = weather === 'dust' ? 13 : 3;
        for (let i = 0; i < weatherCount; i++) {
          arr[i * 3] += drift * dt; arr[i * 3 + 1] -= fall * dt;
          if (arr[i * 3] > 35) arr[i * 3] -= 70;
          if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] += 34;
        }
        weatherGeo.attributes.position.needsUpdate = true;
      }
      normal.offset.set((t * 0.012) % 1, (t * 0.009) % 1);
      waterUniforms.time.value = t;
    },
  };
  return env;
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
      const gt = map.theme?.ground ?? 'green';
      let r, gg, b;
      if (gt === 'sand') { r = 188 + n1 * 42; gg = 154 + n1 * 34; b = 96 + n1 * 24; }
      else if (gt === 'mud') { r = 84 + n1 * 34; gg = 78 + n1 * 28; b = 54 + n1 * 18; }
      else if (gt === 'urban') { r = 86 + n1 * 30; gg = 94 + n1 * 28; b = 66 + n1 * 20; }
      else { r = 72 + n1 * 58; gg = 92 + n1 * 44; b = 42 + n1 * 26; }
      const dirt = Math.max(0, Math.min(1, (fbm(x / 26 + 5, z / 26, 31, 3) - 0.52) * 6));
      const dc = gt === 'sand' ? [168, 132, 80] : gt === 'mud' ? [74, 60, 42] : [128, 105, 74];
      r += (dc[0] - r) * dirt; gg += (dc[1] - gg) * dirt; b += (dc[2] - b) * dirt;
      const rock = Math.max(0, Math.min(1, (slope - 1.1) * 1.3));
      const rc = gt === 'sand' ? [168, 138, 96] : [112, 108, 100];
      r += (rc[0] - r) * rock; gg += (rc[1] - gg) * rock; b += (rc[2] - b) * rock;
      const sandH = gt === 'sand' ? 30 : 1.7;
      const sand = Math.max(0, Math.min(1, (sandH - h) * (gt === 'sand' ? 0.08 : 1.6)));
      r += (198 - r) * sand; gg += (170 - gg) * sand; b += (116 - b) * sand;
      // Terrain3D-style splat detail baked into the ground map: rock strata
      // on steep faces, scree speckle, wet shoreline, dry high ridges and
      // shallow erosion channels. No extra textures or draw calls.
      const strata = rock * (0.5 + 0.5 * Math.sin(h * 2.1 + n1 * 5.0));
      r += (86 - r) * strata * 0.35; gg += (82 - gg) * strata * 0.35; b += (76 - b) * strata * 0.35;
      const scree = rock * Math.max(0, noise2(x * 2.6, z * 2.6, 61) - 0.62) * 1.8;
      r += 34 * scree; gg += 32 * scree; b += 28 * scree;
      const wet = Math.max(0, Math.min(1, (0.55 - h) * 2.2));
      r *= 1 - wet * 0.38; gg *= 1 - wet * 0.34; b *= 1 - wet * 0.26;
      const ridge = Math.max(0, Math.min(1, (h - 17) / 14)) * (1 - rock * 0.5);
      r += (176 - r) * ridge * 0.28; gg += (164 - gg) * ridge * 0.28; b += (128 - b) * ridge * 0.28;
      const channel = Math.max(0, 1 - Math.abs(fbm(x / 18, z / 18, 71, 3) - 0.5) * 9) * Math.min(1, slope);
      r *= 1 - channel * 0.16; gg *= 1 - channel * 0.14; b *= 1 - channel * 0.1;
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
  road(9, map.theme?.ground === 'sand' ? 'rgba(176,146,96,0.8)' : 'rgba(120,104,76,0.75)');
  road(6, map.theme?.ground === 'sand' ? '#8a7350' : map.theme?.ground === 'mud' ? '#4a443c' : '#45464a');
  road(0.22, 'rgba(225,205,120,0.8)', [3 * K, 4 * K]);
  g.setLineDash([]);
  for (const f of map.footprints) {
    if (f[4] !== 'building') continue;
    g.fillStyle = 'rgba(105,100,92,0.75)';
    g.fillRect(P(f[0] - 0.8), P(f[1] - 0.8), (f[2] - f[0] + 1.6) * K, (f[3] - f[1] + 1.6) * K);
  }
  road(0.5, 'rgba(69,70,74,0.32)', [3 * K, 4 * K]); // worn-through centre dashes
  g.setLineDash([]);
  const rnd = makeRng(4);
  // expansion-joint grid on the paved pads, clipped to each pad
  for (const p of map.pois) {
    if (!['downtown', 'harbor', 'base', 'quarry'].includes(p.id)) continue;
    g.save();
    g.beginPath();
    g.arc(P(p.x), P(p.z), p.r * K * 0.8, 0, 7);
    g.clip();
    g.strokeStyle = 'rgba(40,38,34,0.16)';
    g.lineWidth = 1.6;
    const step = 8 * K, x0 = P(p.x - p.r), x1 = P(p.x + p.r), z0 = P(p.z - p.r), z1 = P(p.z + p.r);
    g.beginPath();
    for (let x = x0; x <= x1; x += step) { g.moveTo(x, z0); g.lineTo(x, z1); }
    for (let z = z0; z <= z1; z += step) { g.moveTo(x0, z); g.lineTo(x1, z); }
    g.stroke();
    g.restore();
  }
  for (let i = 0; i < 300; i++) { // broad dirt / dry-grass blotches
    const x = rnd() * S, y = rnd() * S, r = 14 + rnd() * 66;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const col = rnd() < 0.55 ? '96,80,50' : '52,66,34';
    gr.addColorStop(0, `rgba(${col},${0.05 + rnd() * 0.09})`);
    gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.lineWidth = 1.2;
  for (let i = 0; i < 240; i++) { // hairline cracks in pads and roads
    let x = rnd() * S, y = rnd() * S;
    g.strokeStyle = `rgba(28,26,22,${0.1 + rnd() * 0.16})`;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 5; k++) g.lineTo((x += (rnd() - 0.5) * 26), (y += (rnd() - 0.5) * 26));
    g.stroke();
  }
  for (let i = 0; i < 52000; i++) {
    const v = rnd() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${rnd() * 0.13})`;
    g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  return c;
}

// Terrain is split into frustum-culled chunks (Terrain3D/LOD concept), but
// normals are computed on the full grid first so chunk borders do not seam.
export function terrainChunkGeometries(map, chunksPerSide = 4) {
  const cells = HN - 1;
  const chunkCells = Math.max(1, Math.floor(cells / chunksPerSide));
  const fullPos = new Float32Array(HN * HN * 3);
  const fullUv = new Float32Array(HN * HN * 2);
  for (let iz = 0; iz < HN; iz++) {
    for (let ix = 0; ix < HN; ix++) {
      const i = iz * HN + ix;
      const x = -HALF + ix * HM, z = -HALF + iz * HM;
      fullPos.set([x, map.heights[i], z], i * 3);
      fullUv.set([(x + HALF) / (HALF * 2), 1 - (z + HALF) / (HALF * 2)], i * 2);
    }
  }
  const fullIdx = [];
  for (let iz = 0; iz < cells; iz++) {
    for (let ix = 0; ix < cells; ix++) {
      const a = iz * HN + ix, b = a + 1, c = a + HN, d = c + 1;
      fullIdx.push(a, c, b, b, c, d);
    }
  }
  const full = new THREE.BufferGeometry();
  full.setAttribute('position', new THREE.BufferAttribute(fullPos, 3));
  full.setIndex(fullIdx);
  full.computeVertexNormals();
  const fullNormal = full.attributes.normal.array;

  const geometries = [];
  for (let cz = 0; cz < chunksPerSide; cz++) {
    for (let cx = 0; cx < chunksPerSide; cx++) {
      const x0 = cx * chunkCells, z0 = cz * chunkCells;
      const x1 = cx === chunksPerSide - 1 ? cells : x0 + chunkCells;
      const z1 = cz === chunksPerSide - 1 ? cells : z0 + chunkCells;
      const w = x1 - x0 + 1, h = z1 - z0 + 1;
      const pos = new Float32Array(w * h * 3);
      const uv = new Float32Array(w * h * 2);
      const normal = new Float32Array(w * h * 3);
      for (let iz = 0; iz < h; iz++) {
        for (let ix = 0; ix < w; ix++) {
          const src = (z0 + iz) * HN + x0 + ix;
          const dst = iz * w + ix;
          pos.set(fullPos.subarray(src * 3, src * 3 + 3), dst * 3);
          uv.set(fullUv.subarray(src * 2, src * 2 + 2), dst * 2);
          normal.set(fullNormal.subarray(src * 3, src * 3 + 3), dst * 3);
        }
      }
      const idx = [];
      for (let iz = 0; iz < h - 1; iz++) {
        for (let ix = 0; ix < w - 1; ix++) {
          const a = iz * w + ix, b = a + 1, c = a + w, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
      geo.setIndex(idx); // Uint16 per chunk: smaller index buffer than one 26k-vertex mesh
      geo.computeBoundingSphere();
      geometries.push(geo);
    }
  }
  full.dispose();
  return geometries;
}

function buildTerrain(map, canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.97, metalness: 0 }); mat.userData.own = true;
  const detail = detailTexture();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.detailMap = { value: detail };
    shader.fragmentShader = 'uniform sampler2D detailMap;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float det = texture2D(detailMap, vMapUv * 260.0).r;
        float det2 = texture2D(detailMap, vMapUv * 41.0).r;
        float det3 = texture2D(detailMap, vMapUv * 7.0).r;
        diffuseColor.rgb *= (0.52 + det * 0.96) * (0.68 + det2 * 0.64);
        // macro warm/cool drift so big fields never read as one flat fill
        diffuseColor.rgb *= mix(vec3(0.94, 0.98, 1.05), vec3(1.07, 1.02, 0.92), det3);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * (0.84 + texture2D(detailMap, vMapUv * 260.0).r * 0.32), 0.6, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // normal-ish micro relief from the detail heightfield: gradient in
          // world XZ (terrain uv is world-aligned), rotated into view space
          float hC = texture2D(detailMap, vMapUv * 260.0).r;
          float hX = texture2D(detailMap, vMapUv * 260.0 + vec2(0.16, 0.0)).r;
          float hZ = texture2D(detailMap, vMapUv * 260.0 + vec2(0.0, 0.16)).r;
          float upness = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
          vec3 pert = vec3(hC - hX, 0.0, hZ - hC);
          normal = normalize(normal + (viewMatrix * vec4(pert, 0.0)).xyz * 0.6 * smoothstep(0.2, 0.9, upness));
        }`);
  };
  const group = new THREE.Group();
  for (const geo of terrainChunkGeometries(map, 4)) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return group;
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
      if (Array.isArray(s)) this.c.push(s[0], s[1], s[2]);
      else this.c.push(s, s, s);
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
  // baked directional tint: faces toward the sun run warm/bright, faces
  // away run cool/dim — reads as bounce light even where shadows fall
  const tint = (dx, dz) => {
    const d = dx * 0.84 + dz * 0.55; // SUN_DIR xz, normalised
    const k = 0.94 + 0.09 * Math.max(0, d) - 0.035 * Math.max(0, -d);
    const w = Math.max(0, d), c = Math.max(0, -d);
    return [k * (1 + 0.035 * w), k, k * (1 - 0.045 * w + 0.035 * c)];
  };
  const sh = (base, t) => [base * t[0], base * t[1], base * t[2]];
  const side = (dx, dz) => { const t = tint(dx, dz); return [sh(lo, t), sh(lo, t), sh(hi, t), sh(hi, t)]; };
  batch.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], 1, 0, 0, [[-z1 / s, y0 / s], [-z0 / s, y0 / s], [-z0 / s, y1 / s], [-z1 / s, y1 / s]], side(1, 0));
  batch.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], -1, 0, 0, [[z0 / s, y0 / s], [z1 / s, y0 / s], [z1 / s, y1 / s], [z0 / s, y1 / s]], side(-1, 0));
  const top = sh(Math.min(1.04, hi + 0.05), [1.02, 1, 0.97]);
  batch.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], 0, 1, 0, [[x0 / s, -z1 / s], [x1 / s, -z1 / s], [x1 / s, -z0 / s], [x0 / s, -z0 / s]], [top, top, top, top]);
  if (y0 > ground + 0.1) batch.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], 0, -1, 0, [[x0 / s, z0 / s], [x1 / s, z0 / s], [x1 / s, z1 / s], [x0 / s, z1 / s]], [lo * 0.82, lo * 0.82, lo * 0.82, lo * 0.82]);
  batch.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0, 0, 1, [[x0 / s, y0 / s], [x1 / s, y0 / s], [x1 / s, y1 / s], [x0 / s, y1 / s]], side(0, 1));
  batch.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], 0, 0, -1, [[-x1 / s, y0 / s], [-x0 / s, y0 / s], [-x0 / s, y1 / s], [-x1 / s, y1 / s]], side(0, -1));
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

function buildVegetation(map, mats) {
  const rnd = makeRng(12);
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0, flatShading: true, envMapIntensity: 0.5 }); mat.userData.own = true;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const instanced = (geo, items, fn, shadow = true, matOverride = null) => {
    // split into map quadrants so off-screen vegetation is culled
    for (let q = 0; q < 9; q++) {
      const sub = items.filter((t) => Math.min(2, Math.floor((t.x + HALF) / 214)) + 3 * Math.min(2, Math.floor((t.z + HALF) / 214)) === q);
      if (!sub.length) continue;
      const m = new THREE.InstancedMesh(geo, matOverride ?? mat, sub.length);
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
  // fuller canopies (same instanced draw calls / tree positions as the map's
  // colliders — extra foliage only, no fake walk-through trees)
  const pine = mergeGeometries([
    trunk(),
    ...[[2.25, 2.7, 2.7, 0x2a452a], [1.9, 2.5, 4.05, 0x2e4a2c], [1.5, 2.3, 5.3, 0x335432], [1.05, 2.0, 6.45, 0x3a5e37], [0.6, 1.5, 7.4, 0x42693d]].map(([r, h, y, c]) => paintGeo(new THREE.ConeGeometry(r, h, 9).translate(0, y, 0), c, 0.3, rnd)),
  ]);
  // Fractal broadleaf: recursive branch splitting + alpha leaf cards.
  // Two variants alternate so the forest does not read as one cloned tree.
  const broadVariants = [fractalTree(11, 4, true), fractalTree(47, 4, true)];
  const barkMat = mats?.bark ?? mat;
  const palm = mergeGeometries([
    paintGeo(new THREE.CylinderGeometry(0.13, 0.24, 5.6, 7).translate(0, 2.8, 0), 0x8a6f4d, 0.3, rnd),
    ...Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2;
      const frond = new THREE.ConeGeometry(0.32, 3.4, 5);
      frond.translate(0, 1.7, 0); frond.rotateX(1.95); frond.rotateY(a); frond.translate(0, 5.9, 0);
      return paintGeo(frond, i % 2 ? 0x4d7a35 : 0x5d8a3c, 0.3, rnd);
    }),
    paintGeo(lumpy(0.42, 0, 0.4, rnd).translate(0, 5.55, 0), 0x6b5a34, 0.3, rnd),
  ]);
  const deadTree = fractalTree(83, 5, false); // bare fractal snag
  deadTree.branchGeo.scale(0.74, 0.74, 0.74);
  const deadMat = new THREE.MeshStandardMaterial({ color: 0xe6dfd2, roughness: 0.98, vertexColors: true, envMapIntensity: 0.4 });
  deadMat.userData.own = true;
  instanced(pine, map.trees.filter((t) => t.t === 0), place);
  const broadTrees = map.trees.filter((t) => t.t === 1);
  broadVariants.forEach((variant, vi) => {
    const items = broadTrees.filter((_, i) => i % 2 === vi);
    instanced(variant.branchGeo, items, place, true, barkMat);
    if (variant.leafGeo) instanced(variant.leafGeo, items, place, false, leafMaterial());
  });
  instanced(palm, map.trees.filter((t) => t.t === 2), place);
  instanced(deadTree.branchGeo, map.trees.filter((t) => t.t === 3), place, true, deadMat);
  // displacement-mapped cracked boulders (same colliders as before)
  instanced(displacedBoulderGeometry(), map.rocks, (t, d) => {
    d.position.set(t.x, t.y + t.s * 0.12, t.z);
    d.rotation.set(0, t.a, 0);
    d.scale.setScalar(t.s);
  }, true, displacedRockMaterial(0.3));
  const bushCol = map.theme?.ground === 'sand' ? 0x8a7a42 : map.theme?.ground === 'mud' ? 0x55502f : 0x4c6a30;
  const bush = mergeGeometries([[0.68, 0, 0.38, 0], [0.5, 0.55, 0.27, 0.22], [0.48, -0.45, 0.27, -0.32], [0.42, 0.05, 0.62, -0.15], [0.38, -0.15, 0.3, 0.5]].map(([r, x, y, z]) => paintGeo(lumpy(r * 1.08, 0, 0.7, rnd).translate(x, y, z), bushCol, 0.45, rnd)));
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
  const mat = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, color: 0xffffff }); mat.userData.own = true; mat.userData.keepMap = true;
  const uniforms = { time: { value: 0 } };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.time = uniforms.time;
    // blades are lit like the ground from both sides, so no tuft turns black
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n      normal = normalize(vNormal);');
    shader.vertexShader = 'uniform float time;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 ip = instanceMatrix[3].xyz;
      float sway = sin(time*1.7 + ip.x*0.5 + ip.z*0.3) + 0.5*sin(time*3.1 + ip.z*0.9);
      transformed.x += sway * 0.055 * position.y * 2.0;
      transformed.z += cos(time*1.3 + ip.x*0.4) * 0.035 * position.y * 2.0;`);
  };
  const MAX = 9200; // one instanced draw; ~7-8k tufts at high radius, ~3k at medium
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
      const STEP = 0.92;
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
          if (patch < 0.3 + (1 - (map.theme?.grass ?? 1)) * 0.45) continue;
          const p = map.pois.find((q) => Math.hypot(x - q.x, z - q.z) < q.r * 0.8);
          if (p && h1 < sparse[p.id]) continue;
          dummy.position.set(x, y - 0.04, z);
          dummy.rotation.set(0, h2 * 6.28, 0);
          const s = 0.46 + patch * 0.5 + h1 * 0.2;
          dummy.scale.set(s, s * (0.8 + h2 * 0.5), s);
          dummy.updateMatrix();
          mesh.setMatrixAt(n, dummy.matrix);
          const k = 0.75 + h2 * 0.5;
          const dry = Math.max(0, patch - 0.62) * 0.35;
          const gt2 = map.theme?.ground;
          if (gt2 === 'sand') mesh.setColorAt(n, color.setRGB(0.42 * k, 0.34 * k, 0.16 * k));
          else if (gt2 === 'mud') mesh.setColorAt(n, color.setRGB(0.2 * k, 0.19 * k, 0.1 * k));
          else mesh.setColorAt(n, color.setRGB(0.14 * k + patch * 0.05 + dry, 0.21 * k + patch * 0.025 + dry * 0.55, 0.055 * k));
          n++;
        }
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}

function buildWindows(map) {
  const wins = map.windows ?? [];
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0x9fc8dc, transparent: true, opacity: 0.32, roughness: 0.08, metalness: 0.1,
    envMapIntensity: 1.6, emissive: 0xffb45a, emissiveIntensity: 0.22, depthWrite: false, side: THREE.DoubleSide,
  }); mat.userData.own = true;
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, wins.length));
  const dummy = new THREE.Object3D();
  const place = (w, hide) => {
    dummy.position.set(w.cx, w.cy, w.cz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(hide ? 0.0001 : Math.max(0.05, w.x1 - w.x0), hide ? 0.0001 : w.y1 - w.y0, hide ? 0.0001 : Math.max(0.05, w.z1 - w.z0));
    dummy.updateMatrix();
    mesh.setMatrixAt(w.id, dummy.matrix);
  };
  for (const w of wins) place(w, false);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 3;
  return {
    mesh,
    break(id) { const w = wins[id]; if (w) { place(w, true); mesh.instanceMatrix.needsUpdate = true; } },
    sync(broken) { for (const w of wins) place(w, broken?.includes?.(w.id)); mesh.instanceMatrix.needsUpdate = true; },
  };
}

// Street dressing: lamp posts at building corners + barriers/sandbags at buy
// stations. Two instanced meshes, visual only (thin poles, no fake cover).
function buildStreetProps(map) {
  const group = new THREE.Group();
  const spots = [];
  for (const b of map.interiors ?? []) {
    if ((b.x1 - b.x0) < 7) continue;
    spots.push([b.x0 - 1.6, b.base, b.z0 - 1.6, 0.8], [b.x1 + 1.6, b.base, b.z1 + 1.6, -2.3]);
  }
  if (spots.length) {
    const pole = new THREE.CylinderGeometry(0.07, 0.1, 5.6, 7).translate(0, 2.8, 0);
    const arm = new THREE.BoxGeometry(0.08, 0.08, 1.7).translate(0, 5.55, 0.8);
    const head = new THREE.BoxGeometry(0.34, 0.12, 0.62).translate(0, 5.48, 1.55);
    const geo = mergeGeometries([pole.toNonIndexed(), arm.toNonIndexed(), head.toNonIndexed()]);
    const mat = new THREE.MeshStandardMaterial({ color: 0x2c3136, roughness: 0.55, metalness: 0.6, emissive: 0xffc37a, emissiveIntensity: 0.12 });
    mat.userData.own = true;
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    const dummy = new THREE.Object3D();
    spots.forEach(([x, y, z, ry], i) => {
      dummy.position.set(x, y, z); dummy.rotation.set(0, ry, 0); dummy.scale.setScalar(1);
      dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.castShadow = true;
    group.add(mesh);
  }
  const bags = [];
  for (const [x, y, z] of map.buyStations ?? []) {
    for (let i = 0; i < 5; i++) bags.push([x - 2.4 + i * 1.2, y, z + 2.6, i % 2]);
    for (let i = 0; i < 4; i++) bags.push([x - 1.8 + i * 1.2, y + 0.42, z + 2.6, (i + 1) % 2]);
  }
  if (bags.length) {
    const geo = new THREE.SphereGeometry(0.62, 9, 7).scale(1, 0.42, 0.62);
    const mat = new THREE.MeshStandardMaterial({ color: 0x6d6248, roughness: 0.95 });
    mat.userData.own = true;
    const mesh = new THREE.InstancedMesh(geo, mat, bags.length);
    const dummy = new THREE.Object3D();
    bags.forEach(([x, y, z, r], i) => {
      dummy.position.set(x, y + 0.24, z); dummy.rotation.set(0, r * 0.35, 0); dummy.scale.setScalar(1);
      dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  // Road-edge reflectors + scattered rubble: instanced, visual detail only.
  const reflectors = [];
  for (const road of map.roads ?? []) for (let i = 1; i < road.length; i++) {
    const [ax, az] = road[i - 1], [bx, bz] = road[i];
    const len = Math.hypot(bx - ax, bz - az), steps = Math.floor(len / 18);
    for (let k = 1; k <= steps; k++) {
      const t = k / (steps + 1), x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const nx = -(bz - az) / (len || 1), nz = (bx - ax) / (len || 1);
      reflectors.push([x + nx * 4.6, z + nz * 4.6], [x - nx * 4.6, z - nz * 4.6]);
    }
  }
  if (reflectors.length) {
    const geo = mergeGeometries([
      new THREE.CylinderGeometry(0.035, 0.045, 0.75, 6).translate(0, 0.38, 0).toNonIndexed(),
      new THREE.BoxGeometry(0.16, 0.1, 0.05).translate(0, 0.72, 0).toNonIndexed(),
    ]);
    const mat = new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.45, emissive: 0xff8c2e, emissiveIntensity: 0.35 });
    mat.userData.own = true;
    const mesh = new THREE.InstancedMesh(geo, mat, reflectors.length);
    const dummy = new THREE.Object3D();
    reflectors.forEach(([x, z], i) => { dummy.position.set(x, map.height(x, z), z); dummy.rotation.set(0, i * 0.7, 0); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); });
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  const rubble = [];
  for (const b of map.interiors ?? []) for (let i = 0; i < 5; i++) {
    const x = b.x0 - 2 + ((i * 37) % Math.max(2, Math.floor(b.x1 - b.x0 + 4)));
    const z = i % 2 ? b.z1 + 1.4 : b.z0 - 1.4;
    rubble.push([x, z, 0.25 + (i % 3) * 0.16]);
  }
  if (rubble.length) {
    const geo = new THREE.DodecahedronGeometry(0.42, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x77716a, roughness: 1, flatShading: true });
    mat.userData.own = true;
    const mesh = new THREE.InstancedMesh(geo, mat, rubble.length);
    const dummy = new THREE.Object3D();
    rubble.forEach(([x, z, sc], i) => { dummy.position.set(x, map.height(x, z) + sc * 0.35, z); dummy.rotation.set(i, i * 1.7, i * 0.4); dummy.scale.setScalar(sc / 0.42); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

let SHARED_MATS = null; // painted canvas textures are map-independent: build once
export function buildWorld(scene, map) {
  const mats = SHARED_MATS ??= createMaterials();
  const groundCanvas = groundTexture(map);
  const group = new THREE.Group();
  group.add(buildTerrain(map, groundCanvas));
  group.add(buildStructures(map, mats));
  const windows = buildWindows(map);
  group.add(windows.mesh);
  group.add(buildParkedCars(map));
  group.add(buildStreetProps(map));
  group.add(buildVegetation(map, mats));
  const grass = createGrass(map);
  group.add(grass.mesh);
  const birds = createBirds();
  group.add(birds.mesh);
  const graphics = buildGraphics(map, SUN_DIR, mats);
  group.add(graphics.group);
  scene.add(group);
  const dispose = () => {
    scene.remove(group);
    group.traverse((o) => {
      o.geometry?.dispose?.();
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      // shared materials/textures (building set, cars, grass/detail) survive
      for (const m of ms) if (m.userData.own) { if (!m.userData.keepMap) m.map?.dispose?.(); m.dispose?.(); }
    });
  };
  return { grass, groundCanvas, mats, group, dispose, windows, birds, graphics };
}

// Ambient birds: one instanced mesh, 26 birds circling in 3 flocks.
// Matrix update per frame is trivial; no per-bird draw calls.
function createBirds() {
  const body = new THREE.ConeGeometry(0.16, 0.85, 5).rotateX(Math.PI / 2);
  const wingL = new THREE.PlaneGeometry(1.15, 0.34).translate(-0.58, 0, 0);
  const wingR = new THREE.PlaneGeometry(1.15, 0.34).translate(0.58, 0, 0);
  const geo = mergeGeometries([body.toNonIndexed(), wingL.toNonIndexed(), wingR.toNonIndexed()]);
  const mat = new THREE.MeshBasicMaterial({ color: 0x1c242c, side: THREE.DoubleSide });
  mat.userData.own = true;
  const N = 26;
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false;
  const flocks = [
    { cx: -120, cy: 62, cz: 60, r: 95, sp: 0.045, n: 10 },
    { cx: 90, cy: 74, cz: -70, r: 120, sp: -0.036, n: 9 },
    { cx: 10, cy: 55, cz: 170, r: 80, sp: 0.055, n: 7 },
  ];
  const dummy = new THREE.Object3D();
  let lastT = -1;
  return {
    mesh,
    update(t) {
      if (Math.abs(t - lastT) < 0.033) return; // 30 Hz is plenty for birds
      lastT = t;
      let i = 0;
      for (const f of flocks) for (let k = 0; k < f.n; k++, i++) {
        const a = t * f.sp * 6.28 + k * 0.55;
        const r = f.r + Math.sin(k * 2.7) * 14;
        dummy.position.set(f.cx + Math.cos(a) * r, f.cy + Math.sin(t * 0.7 + k) * 3.2, f.cz + Math.sin(a) * r);
        dummy.rotation.set(0, -a + (f.sp > 0 ? 0 : Math.PI), Math.sin(t * 7 + k * 1.7) * 0.45); // flap roll
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
