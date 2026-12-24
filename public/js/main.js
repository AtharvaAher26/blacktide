// BLACKTIDE client: boot, menus, networking and the game loop.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { ST, PLAYER, WEAPONS, AMMO_TYPES, RARITY, STREAKS, ATTACHMENTS, LOADOUTS, COSTUMES, CHUTES, weaponStats } from '../../shared/config.js';
import { generateMap, MAPS } from '../../shared/map.js';
import { World } from '../../shared/physics.js';
import { buildWorld, createEnvironment } from './scene.js';
import { installPCSS, createGTAOPass } from './graphics.js';
import { Soldier, loadRig } from './models.js';
import { loadCars } from './vehicles.js';
import { Cars, CAR_NAMES } from './cars.js';
import { ticket } from './ticket.js';
import { CAR, seatPos } from '../../shared/vehicle.js';
import { Effects } from './effects.js';
import { Sound, surfaceAt } from './audio.js';
import { Input } from './input.js';
import { LocalPlayer } from './player.js';
import { HUD } from './hud.js';
import { Entities } from './entities.js';
import { ViewModel } from './viewmodel.js';
import { dailyMutator, mutatorById, xpForMatch, levelForXp } from '../../shared/design.js';

const $ = (id) => document.getElementById(id);
const V3 = THREE.Vector3;
const DEG = Math.PI / 180;
let BASE_FOV = 72;
const INTERP = 0.1;
const now = () => performance.now() / 1000;
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

// ---------- settings ----------
const store = {
  get() { try { return JSON.parse(localStorage.getItem('blacktide') || '{}'); } catch { return {}; } },
  set(v) { try { localStorage.setItem('blacktide', JSON.stringify(v)); } catch { /* storage can be blocked */ } },
};
const params = new URLSearchParams(location.search);
const settings = { name: '', mode: 'solo', diff: 'regular', variant: 'br', mapId: 'kestrel', room: '', quality: 'auto', weather: 'auto', sens: 1, adsSens: 0.75, vol: 0.7, voice: true, fov: 72, colorblind: false, bright: 1, mute: false, touchScale: 1, touchOpacity: 0.9, aimAssist: 0.4, leftHand: false, gyro: false, onboarded: false, charType: 'male', costume: 0, chute: 0, ...store.get() };
for (const k of ['room', 'mode', 'diff', 'quality', 'name', 'variant', 'mapId', 'weather']) if (params.has(k)) settings[k] = params.get(k);
if (!MAPS[settings.mapId]) settings.mapId = 'kestrel';
if (!settings.name) settings.name = 'Operator' + Math.floor(100 + Math.random() * 900);
let saveTimer = 0;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.set(settings), 150); };
const saveNow = () => { clearTimeout(saveTimer); store.set(settings); };
let lastUiInput = performance.now();
addEventListener('pointerdown', () => { lastUiInput = performance.now(); }, { passive: true });
addEventListener('keydown', () => { lastUiInput = performance.now(); });

// ---------- state ----------
const G = { screen: 'loading', overlay: null, me: null, squad: [], pings: [], dead: false, offset: 0, mvAcc: 0, pendingFall: 0, mapAcc: 0, car: null };
const gun = { burstLeft: 0, key: '', id: null, rarity: 0, cur: 0, ammo: 0, nextShot: 0, reloadUntil: 0, reloadStart: 0, switchUntil: 0, lastShot: -9, bloom: 0, lockCurUntil: 0, noSprintUntil: 0, meleeUntil: 0, kick: 0, kickYaw: 0, shots: 0, fovKick: 0 };

let renderer, scene, camera, composer, vmPass, bloomPass, gtaoPass, map, world, env, built, effects, sound, input, local, hud, entities, cars, vm, selfSoldier;
let ws = null;
let level = 2;
const fwd = new V3(), tmp = new V3(), tmp2 = new V3();

// ---------- boot ----------
function bootProgress(pct, label) {
  const bar = $('loadbar'); if (bar) { bar.style.animation = 'none'; bar.style.width = pct + '%'; }
  const text = $('loadtext'); if (text) text.textContent = `${label} ${pct}%`;
}
async function boot() {
  bootProgress(8, 'Loading operators and vehicles…');
  await new Promise((r) => setTimeout(r, 80));
  await Promise.all([loadRig(), loadCars()]);
  bootProgress(38, 'Starting renderer…');
  installPCSS(); // Ultra soft shadows (blocker-search PCSS chunk)
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.tabIndex = 0;
  $('game').append(renderer.domElement);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(BASE_FOV, innerWidth / innerHeight, 0.08, 1900);
  camera.rotation.order = 'YXZ';

  bootProgress(55, 'Building map…');
  const entry = getMapEntry(settings.mapId);
  map = entry.map; world = entry.world; built = entry.built;
  env = createEnvironment(scene, renderer, map.theme);
  applyWeather();
  scene.add(built.group);
  effects = new Effects(scene);
  cars = new Cars(scene, map, world, effects);
  sound = new Sound();
  sound.setVolume(Number(settings.vol));
  sound.voice = !!settings.voice;
  input = new Input(renderer.domElement);
  local = new LocalPlayer(world);
  hud = new HUD(map, built.groundCanvas);
  entry.hudImage = hud.mapImage;
  entities = new Entities(scene, map, world, effects, sound);
  vm = new ViewModel(scene.environment);

  bootProgress(82, 'Preparing HUD and effects…');
  applyQuality(settings.quality === 'auto' ? autoLevel() : { ultra: 3, high: 2, medium: 1, low: 0 }[settings.quality] ?? 2);
  addEventListener('resize', resize);
  addEventListener('orientationchange', () => setTimeout(resize, 60));
  window.visualViewport?.addEventListener('resize', resize);
  bootProgress(96, 'Opening menu…');
  bindMenus();
  setScreen('menu');
  if (params.has('cam')) { $('menu')?.classList.add('hidden'); document.body.classList.add('bt-qa-cam'); }
  schedulePreload();
  $('loading').classList.add('hidden');
  window.__bt = { G, gun, local, entities, cars, effects, input, camera, settings, send, renderer, sound, map, setMap, get built() { return built; }, get level() { return level; }, scene, get composer() { return composer; }, get env() { return env; } };
  requestAnimationFrame(frame);
}

// High-only colour grade (linear HDR, before OutputPass tone mapping):
// gentle saturation lift, warm highlights / cool shadows split-tone and a
// vignette. One full-screen pass, no extra render targets.
const GRADE_SHADER = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(lum), c.rgb, 1.22); // saturation
      c.rgb = (c.rgb - 0.42) * 1.14 + 0.42; // contrast S-curve pivot
      c.rgb += vec3(0.004, 0.014, 0.026) * (1.0 - smoothstep(0.0, 0.28, lum)); // teal shadows
      c.rgb = mix(c.rgb, c.rgb * vec3(1.07, 1.0, 0.90), smoothstep(0.35, 0.95, lum) * 0.55); // warm highlights
      c.rgb = mix(c.rgb, c.rgb * vec3(0.90, 0.98, 1.10), (1.0 - smoothstep(0.0, 0.35, lum)) * 0.5);
      float d = distance(vUv, vec2(0.5));
      c.rgb *= 1.0 - 0.18 * smoothstep(0.58, 0.98, d);
      gl_FragColor = c;
    }`,
};

// AUTO: coarse-pointer phones get medium (low on weak hardware), desktops high
function autoLevel() {
  const cores = navigator.hardwareConcurrency || 8;
  if (matchMedia('(pointer: coarse)').matches) return (navigator.deviceMemory ?? 8) <= 3 || cores <= 4 ? 0 : 1;
  return cores <= 4 ? 1 : 2;
}

function chosenWeather() {
  if (settings.weather && settings.weather !== 'auto') return settings.weather;
  const day = Math.floor(Date.now() / 86400000);
  return ['clear', 'rain', 'fog', 'clear', 'dust'][(day + settings.mapId.length) % 5];
}
function applyWeather() { env?.setWeather?.(chosenWeather()); }
function applyQuality(q) {
  level = q;
  const cap = matchMedia('(pointer: coarse)').matches ? [0.75, 1, 1.25, 1.5][q] : [0.7, 1, 1.6, 2][q];
  renderer.setPixelRatio(Math.min(devicePixelRatio, cap));
  // high: 4096 shadow map over a tighter frustum (~2.3cm texels);
  // medium keeps a real shadow map but smaller; low drops shadows entirely
  env.setShadows(q >= 3 ? 4096 : q === 2 ? 4096 : q === 1 ? 1536 : 0, q >= 2 ? 47 : 55);
  // Ultra: PCSS soft shadows (BasicShadowMap path carries raw depth for the
  // blocker search; see graphics.js). High/Medium: PCF. Switching the type
  // recompiles shadow-receiving programs once.
  const wantShadowType = q >= 3 ? THREE.BasicShadowMap : THREE.PCFShadowMap;
  if (renderer.shadowMap.type !== wantShadowType) {
    renderer.shadowMap.type = wantShadowType;
    env.sun.shadow.map?.dispose(); env.sun.shadow.map = null;
    for (const root of [scene, vm.scene]) root.traverse((o) => {
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of ms) m.needsUpdate = true;
    });
    for (const e of mapCache.values()) e.built.group.traverse((o) => {
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of ms) m.needsUpdate = true;
    });
  }
  env.sun.shadow.radius = q >= 3 ? 6 : 2.5; // PCSS light size on Ultra
  built.grass.setRadius(q >= 3 ? 62 : q === 2 ? 46 : q === 1 ? 30 : 0);
  built.graphics?.setQuality(q);
  // anisotropy by quality across every live texture (ground, buildings,
  // water, models) — grazing-angle ground/walls stay sharp on high
  const aniso = Math.min(q >= 2 ? 16 : q === 1 ? 8 : 4, renderer.capabilities.getMaxAnisotropy());
  if (aniso !== applyQuality._aniso) { applyQuality._aniso = aniso;
  for (const root of [scene, vm.scene]) {
    root.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        for (const slot of ['map', 'bumpMap', 'roughnessMap', 'normalMap']) {
          const t = m[slot];
          if (t && t.anisotropy !== aniso) { t.anisotropy = aniso; t.needsUpdate = true; }
        }
      }
    });
  } }
  if (q >= 2 && !composer) {
    // depth texture on the composer buffers feeds the GTAO pass (Ultra)
    const target = new THREE.WebGLRenderTarget(innerWidth, innerHeight, {
      type: THREE.HalfFloatType, samples: 4,
      depthTexture: new THREE.DepthTexture(innerWidth, innerHeight),
    });
    composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(scene, camera));
    gtaoPass = createGTAOPass(camera); // horizon-integral AO, Ultra only
    composer.addPass(gtaoPass);
    vmPass = new RenderPass(vm.scene, vm.camera);
    vmPass.clear = false;
    vmPass.clearDepth = true;
    composer.addPass(vmPass);
    // threshold below the sun disc / muzzle flash / lantern cores, above lit walls
    bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.38, 0.55, 0.85);
    composer.addPass(bloomPass);
    composer.addPass(new ShaderPass(GRADE_SHADER));
    composer.addPass(new OutputPass());
  }
  if (composer) { // preset toggles are real: GTAO/bloom strength follow quality
    gtaoPass.enabled = q >= 3;
    bloomPass.strength = q >= 3 ? 0.52 : 0.38;
  }
  resize();
}

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  vm.setAspect(camera.aspect);
  if (composer) {
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(innerWidth, innerHeight);
  }
}

// Map/world cache: generateMap + buildWorld (ground canvas, merged
// geometry, vegetation) costs ~0.5-1.5s synchronously. Build each map
// once, keep its group detached, and switching back is a scene-graph
// toggle. Other maps preload one-by-one in idle time after the menu shows.
const mapCache = new Map();
let pendingMap = null, pendingTimer = 0;
function getMapEntry(mapId) {
  let e = mapCache.get(mapId);
  if (!e) {
    const m = generateMap(mapId);
    const w = new World(m);
    const b = buildWorld(scene, m);
    scene.remove(b.group); // detached until activated
    e = { map: m, world: w, built: b, hudImage: null };
    mapCache.set(mapId, e);
  }
  return e;
}
function activateMap(mapId) {
  const e = getMapEntry(mapId);
  if (built && built !== e.built) scene.remove(built.group);
  map = e.map; world = e.world; built = e.built;
  e.world.brokenWindows?.clear?.();
  built.windows.sync([]);
  scene.add(built.group);
  env?.setTheme?.(map.theme);
  if (local) local.world = world;
  if (hud) e.hudImage = hud.setMap(map, built.groundCanvas, e.hudImage);
  entities?.setMap?.(map, world);
  cars?.setMap?.(map, world);
  built.grass.setRadius(level >= 3 ? 62 : level === 2 ? 46 : level === 1 ? 30 : 0);
  built.graphics?.setQuality(level);
  if (window.__bt) window.__bt.map = map;
}
function mapLoading(on, label) {
  const el = $('maploading');
  if (!el) return;
  el.textContent = on ? `LOADING ${label}…` : '';
  el.classList.toggle('hidden', !on);
}
// Menu clicks: paint selection + loading pill instantly, build after the
// next frame, and debounce rapid clicks so only the last map builds.
// Network adoption (lobby/start) and deploy flush synchronously.
function setMap(mapId, immediate = false) {
  if (!MAPS[mapId]) mapId = 'kestrel';
  const label = MAPS[mapId].name;
  for (const id of ['servermap', 'kickermap']) { const el = $(id); if (el) el.textContent = label; }
  const dm = $('deploymap'); if (dm) dm.textContent = 'ENTER ' + label;
  if (map?.mapId === mapId && !pendingMap) { mapLoading(false); return; }
  if (immediate || mapCache.has(mapId)) {
    clearTimeout(pendingTimer); pendingMap = null;
    activateMap(mapId);
    mapLoading(false);
    return;
  }
  pendingMap = mapId;
  mapLoading(true, label);
  clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => requestAnimationFrame(() => {
    if (pendingMap !== mapId) return; // superseded by a newer click
    pendingMap = null;
    activateMap(mapId);
    mapLoading(false);
  }), 30);
}
function flushPendingMap() {
  if (pendingMap) { clearTimeout(pendingTimer); const id = pendingMap; pendingMap = null; activateMap(id); mapLoading(false); }
}
let preloadStarted = false;
function schedulePreload() {
  if (preloadStarted || level === 0) return; // weak devices: build on demand
  preloadStarted = true;
  const queue = Object.keys(MAPS).filter((id) => !mapCache.has(id));
  const step = (deadline) => {
    // Map builds are synchronous and heavy: only start one in a genuine idle
    // slot, well after the last click/keypress, so mode switching never waits
    // behind a preload the user did not ask for.
    if (G.screen !== 'menu' || pendingMap || performance.now() - lastUiInput < 4000 || (deadline && deadline.timeRemaining() < 20 && !deadline.didTimeout)) { idle(step); return; }
    const id = queue.shift();
    if (!id) return;
    getMapEntry(id);
    idle(step);
  };
  const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 20000 }) : setTimeout(() => fn(null), 3000));
  setTimeout(() => idle(step), 3000);
}

// ---------- networking ----------
function connect() {
  return new Promise((resolve, reject) => {
    if (ws && ws.readyState === 1) return resolve();
    const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws = s;
    const timer = setTimeout(() => { try { s.close(); } catch {} reject(new Error('Server is taking too long to wake. Try DEPLOY again.')); }, 20000);
    s.onopen = () => { clearTimeout(timer); resolve(); };
    s.onerror = () => { clearTimeout(timer); reject(new Error('Cannot reach the game server.')); };
    s.onclose = (e) => {
      if (ws !== s || G.screen === 'menu') return;
      // mid-match we try to get back in; unless it was us, from another tab, who took over
      if (e.code !== 4001 && ticket.get() && (G.screen === 'game' || G.lost)) { reconnect(); return; }
      leaveToMenu(false);
      $('menuerr').textContent = e.code === 4001 ? 'You rejoined this match somewhere else.' : 'Connection to the server was lost.';
    };
    s.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      onMessage(m);
    };
  });
}
function send(m) { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); }

function setLost(lost) {
  G.lost = lost;
  hud.show('lost', lost);
  if (lost) {
    closeOverlay(true);
    input.active = false;
    input.unlock();
    sound.motor(0, 0, 0);
    sound.motor(1, 0, 0);
  }
}

// keep knocking for a minute
async function reconnect() {
  if (!G.lost) setLost(true);
  if (G.retrying) return;
  G.retrying = true;
  for (let i = 0; i < 30 && G.lost; i++) {
    const lt = $('losttext'); if (lt) lt.textContent = `Reconnecting… attempt ${i + 1}/30. A bot is covering your soldier.`;
    await new Promise((done) => setTimeout(done, i ? 2000 : 600));
    if (!G.lost) break;
    try { await connect(); } catch { continue; }
    send({ t: 'resume', token: ticket.get() }); // answered with 'start' or 'resumeFailed'
    G.retrying = false;
    return;
  }
  G.retrying = false;
  if (!G.lost) return;
  leaveToMenu(false);
  $('menuerr').textContent = 'Could not reconnect. Try REJOIN when your connection is back.';
}

async function rejoin() {
  sound.unlock();
  $('menuerr').textContent = '';
  try { await connect(); } catch (err) { $('menuerr').textContent = err.message; return; }
  send({ t: 'resume', token: ticket.get() });
}

function onMessage(m) {
  switch (m.t) {
    case 'error': leaveToMenu(false); $('menuerr').textContent = m.msg; break;
    case 'latency': G.ping = Math.round(performance.now() - m.at); break;
    case 'chat': hud.chat(m.from, m.text); break;
    case 'lobby': onLobby(m); break;
    case 'busy': onBusy(m); break;
    case 'start': startGame(m); break;
    case 'resumeFailed':
      ticket.clear();
      leaveToMenu(false);
      $('menuerr').textContent = 'That match is over.';
      break;
    case 's': if (G.screen === 'game') onSnapshot(m); break;
    case 'ev': if (G.screen === 'game') for (const e of m.l) onEvent(e); break;
    case 'end': if (G.screen === 'game') onEnd(m); break;
    default: break;
  }
}

// ---------- screens ----------
function setScreen(name) {
  G.screen = name;
  if (name === 'menu') hud.show('rejoin', !!ticket.get());
  hud.show('menu', name === 'menu');
  hud.show('lobby', name === 'lobby');
  hud.show('hud', name === 'game');
  hud.show('endscreen', name === 'end');
  if (name === 'game') input.active = true;
  else {
    closeOverlay(true);
    hideDeath();
    input.active = false;
    input.unlock();
    sound.loops(0, 0, 0);
    sound.motor(0, 0, 0);
    sound.motor(1, 0, 0);
  }
}

function leaveToMenu(notify = true) {
  if (notify) {
    send({ t: 'leave' });
    ticket.clear(); // leaving on purpose: there is nothing to come back to
  }
  setLost(false);
  G.me = null;
  G.car = null;
  entities.reset();
  cars.reset();
  effects.clear();
  if (selfSoldier) selfSoldier.root.visible = false;
  setScreen('menu');
}

async function deploy(fresh = false) {
  flushPendingMap();
  sound.unlock();
  $('menuerr').textContent = '';
  const btn = $('deploy');
  const oldLabel = btn.textContent;
  btn.disabled = true; btn.textContent = 'CONNECTING…';
  const wakeTimer = setTimeout(() => { btn.textContent = 'WAKING SERVER…'; }, 2500);
  const restore = () => { clearTimeout(wakeTimer); btn.disabled = false; btn.textContent = oldLabel; };
  settings.name = $('name').value.trim() || settings.name;
  settings.room = $('room').value.trim().toLowerCase();
  saveNow();
  try { await connect(); } catch (err) { restore(); $('menuerr').textContent = err.message; return; }
  restore();
  send({ t: 'join', name: settings.name, room: settings.room, mode: settings.mode, diff: settings.diff, variant: settings.variant, mapId: settings.mapId, charType: settings.charType, costume: Number(settings.costume) || 0, chute: Number(settings.chute) || 0, fresh });
}

function onLobby(m) {
  if (m.mapId) { settings.mapId = m.mapId; setMap(m.mapId, true); }
  G.lobby = m;
  G.busy = false;
  if (G.screen !== 'lobby') {
    G.car = null;
    entities.reset();
    cars.reset();
    effects.clear();
    setScreen('lobby');
    $('invite').classList.add('hidden');
    $('copylink').textContent = 'COPY INVITE LINK';
  }
  $('startnow').textContent = 'START NOW';
  hud.lobby(m);
}

function onBusy(m) {
  G.busy = true;
  setScreen('lobby');
  $('lobbyinfo').textContent = `ROOM “${m.room.toUpperCase()}” · MATCH IN PROGRESS`;
  $('lobbycount').textContent = 'YOU JOIN THE NEXT ONE';
  $('lobbyplayers').innerHTML = '';
  $('startnow').textContent = 'START A NEW MATCH';
}

// Operator preview: tiny dedicated renderer, one static frame per change
// (zero per-frame cost, no UI lag). Soldier + parachute canopy above.
let opRenderer = null, opSoldier = null;
function drawOperatorPreview() {
  const canvas = $('oppreview');
  if (!canvas) return;
  const type = settings.charType, costume = Number(settings.costume) || 0, chute = Number(settings.chute) || 0;
  $('oplabel').textContent = `${type[0].toUpperCase() + type.slice(1)} · ${COSTUMES[costume]} · ${CHUTES[chute].name} chute`;
  try {
    if (!opRenderer) {
      opRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      opRenderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
      opRenderer.scene = new THREE.Scene();
      opRenderer.camera = new THREE.PerspectiveCamera(38, 220 / 270, 0.1, 50);
      opRenderer.camera.position.set(2.6, 2.0, 5.2);
      opRenderer.camera.lookAt(0, 1.55, 0);
      opRenderer.scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x554a38, 1.15));
      const sun = new THREE.DirectionalLight(0xffe2b0, 2.4);
      sun.position.set(3, 5, 4);
      opRenderer.scene.add(sun);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.15, 0.09, 28), new THREE.MeshStandardMaterial({ color: 0x232a31, roughness: 0.6, metalness: 0.4 }));
      disc.position.y = -0.045;
      opRenderer.scene.add(disc);
    }
    if (opSoldier) { opRenderer.scene.remove(opSoldier.root); opSoldier.dispose(); }
    opSoldier = new Soldier(costume, { type, chute });
    opSoldier.setWeapon('ar');
    opSoldier.pose(1, { state: ST.GROUND, crouch: false, sprint: false, ads: false, pitch: 0, speed: 0 });
    opSoldier.showChute(true);
    if (opSoldier.chute) { opSoldier.chute.scale.setScalar(0.7); opSoldier.chute.position.y = -1.15; }
    opSoldier.root.rotation.y = Math.PI + 0.45; // face the preview camera
    opRenderer.scene.add(opSoldier.root);
    opRenderer.render(opRenderer.scene, opRenderer.camera);
  } catch { /* preview is cosmetic; menu must never break */ }
}

function renderCareer() {
  const el = $('career'); if (!el) return;
  try {
    const st = JSON.parse(localStorage.getItem('blacktide-stats') || '{}');
    if (!st.matches) return;
    const mastery = Object.entries(st.mastery ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([id, kills]) => `${WEAPONS[id]?.name ?? id} ${kills}`).join(' · ');
    el.innerHTML = `<b>Level ${st.level ?? 1}</b> · ${st.xp ?? 0} XP<br>${st.matches} matches · ${st.wins ?? 0} wins · ${st.kills ?? 0} kills · ${st.damage ?? 0} damage${mastery ? `<br>Weapon mastery: ${mastery}` : ''}`;
  } catch {}
}

function applyTouchPrefs() {
  document.documentElement.style.setProperty('--touch-scale', settings.touchScale ?? 1);
  document.documentElement.style.setProperty('--touch-opacity', settings.touchOpacity ?? 0.9);
  document.body.classList.toggle('bt-left-handed', !!settings.leftHand);
}
function careerStats() { try { return JSON.parse(localStorage.getItem('blacktide-stats') || '{}'); } catch { return {}; } }
function renderSection(name = 'play') {
  const el = $('sectionpanel'); if (!el) return;
  document.querySelectorAll('#mainnav button').forEach((b) => b.classList.toggle('on', b.dataset.section === name));
  const st = careerStats();
  const daily = dailyMutator();
  const grid = (items) => `<div class="section-grid">${items.map(([b, small]) => `<div><b>${b}</b><small>${small}</small></div>`).join('')}</div>`;
  if (name === 'operators') el.innerHTML = `<h3>OPERATORS</h3>${grid([[settings.name, `${settings.charType} · ${COSTUMES[Number(settings.costume)||0]} costume`], ['Parachute', CHUTES[Number(settings.chute)||0].name], ['Preview', 'Live operator card below updates instantly'], ['Squad role', settings.mode.toUpperCase()]])}<p>Change type, costume and parachute on the left. Preview is real game model.</p>`;
  else if (name === 'loadout') el.innerHTML = `<h3>LOADOUT</h3>${grid(LOADOUTS.map((l) => [l.name, l.desc]))}<p>Buy a Loadout Drop in match, then choose class. Attachments change real stats.</p>`;
  else if (name === 'armory') el.innerHTML = `<h3>ARMORY · ${Object.keys(WEAPONS).length} WEAPONS</h3>${grid(Object.values(WEAPONS).map((w) => [w.name, `${w.cls} · ${w.dmg} dmg · ${w.rpm} RPM · ${w.mag} mag`]))}`;
  else if (name === 'missions') {
    const kills = Math.min(10, st.dailyKills ?? 0);
    el.innerHTML = `<h3>MISSIONS</h3><div class="mission-row"><span><b>Daily eliminations</b><br><small>Defeat operators in any mode</small></span><strong>${kills}/10</strong></div><div class="mission-row"><span><b>${daily.name}</b><br><small>${daily.desc}</small></span><strong>TODAY</strong></div><div class="mission-row"><span><b>Training discipline</b><br><small>Use Training Range to test recoil and attachments</small></span><strong>OPEN</strong></div>`;
  } else if (name === 'profile') el.innerHTML = `<h3>PROFILE</h3>${grid([[settings.name, `Level ${st.level ?? 1} · ${st.xp ?? 0} XP`], ['Matches', `${st.matches ?? 0} played · ${st.wins ?? 0} wins`], ['Combat', `${st.kills ?? 0} kills · ${st.damage ?? 0} damage`], ['Storage', 'Local browser profile, no account']])}`;
  else if (name === 'settings') el.innerHTML = `<h3>SETTINGS</h3>${grid([['Graphics', settings.quality.toUpperCase() + ' preset'], ['Weather', settings.weather.toUpperCase()], ['Sensitivity', `Hip ${settings.sens} · ADS ${settings.adsSens}`], ['Mobile', `Buttons ${Math.round((settings.touchScale??1)*100)}% · Aim assist ${Math.round((settings.aimAssist??0.4)*100)}%`]])}<p>Graphics: LOW/MEDIUM = fractal forest, cliffs, flow water, mist, lanterns. HIGH adds bloom, planar-reflection pool, volumetric shafts. ULTRA adds PCSS soft shadows + GTAO. Weather on left. Pause in match for sensitivity, audio, touch size/opacity, left-handed and gyro.</p>`;
  else el.innerHTML = `<h3>PLAY · OPERATIONS CENTER</h3>${grid([['Deploy', `${settings.variant.toUpperCase()} · ${MAPS[settings.mapId]?.name ?? ''}`], ['Squad', settings.mode.toUpperCase()], ['Room', settings.room || 'Public matchmaking'], ['Daily event', daily.name]])}<p><b>DEPLOY</b> is fastest route into match. Same room code joins friends.</p>`;
}
function bindMenus() {
  const daily = dailyMutator();
  const dailyEl = $('dailyevent');
  if (dailyEl) dailyEl.innerHTML = `<b>${daily.icon} ${daily.name}</b><br><span>${daily.desc}</span>`;
  const seg = (id, key, after) => {
    const el = $(id);
    const paint = () => el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(settings[key])));
    el.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest?.('button[data-v]');
      const v = btn?.dataset?.v;
      if (!v || String(settings[key]) === v) return;
      settings[key] = v;
      save();
      paint(); // instant feedback first, heavy work next frame
      try { sound.unlock(); sound.click(2100, 0, 0.12); } catch {}
      if (after) requestAnimationFrame(() => after(v));
    });
    paint();
  };
  seg('chartype', 'charType', () => drawOperatorPreview());
  seg('costume', 'costume', () => drawOperatorPreview());
  seg('chute', 'chute', () => drawOperatorPreview());
  drawOperatorPreview();
  seg('mode', 'mode');
  seg('variant', 'variant', (v) => { env?.setNight?.(v === 'night'); mapLoading(true, v === 'night' ? 'NIGHT OPS READY · L = WEAPON LIGHT' : v.toUpperCase() + ' READY'); setTimeout(() => { if (!pendingMap) mapLoading(false); }, 900); });
  seg('mapsel', 'mapId', (v) => setMap(v));
  setMap(settings.mapId);
  if (settings.variant === 'night') env?.setNight?.(true);
  seg('diff', 'diff');
  seg('weather', 'weather', () => applyWeather());
  renderCareer();
  applyTouchPrefs(); renderSection('play');
  $('mainnav')?.addEventListener('click', (e) => { const b = e.target.closest('button[data-section]'); if (b) { renderSection(b.dataset.section); try { sound.unlock(); sound.click(1800, 0, 0.1); } catch {} } });
  seg('quality', 'quality', (v) => applyQuality(v === 'auto' ? autoLevel() : { ultra: 3, high: 2, medium: 1, low: 0 }[v] ?? 2));
  $('name').value = settings.name;
  $('room').value = settings.room;
  $('name').addEventListener('change', () => { settings.name = $('name').value.trim() || settings.name; save(); });
  for (const id of ['name', 'room']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') deploy(); });
  $('deploy').onclick = () => deploy();
  $('rejoin').onclick = () => rejoin();
  const confirmLeave = (btn) => {
    if (btn.dataset.confirm === '1') { btn.dataset.confirm = ''; btn.textContent = btn.dataset.label; leaveToMenu(); return; }
    btn.dataset.label = btn.textContent; btn.dataset.confirm = '1'; btn.textContent = 'CONFIRM LEAVE?';
    setTimeout(() => { if (btn.dataset.confirm === '1') { btn.dataset.confirm = ''; btn.textContent = btn.dataset.label; } }, 3500);
  };
  $('giveup').onclick = (e) => confirmLeave(e.currentTarget);
  $('readybtn').onclick = () => { const on = !$('readybtn').classList.contains('on'); $('readybtn').classList.toggle('on', on); $('readybtn').textContent = on ? 'READY ✓' : 'READY'; send({ t: 'ready', ready: on }); };
  $('startnow').onclick = () => (G.busy ? deploy(true) : send({ t: 'start' }));
  $('leavelobby').onclick = () => leaveToMenu();
  $('copylink').onclick = () => {
    const url = new URL(location.href);
    url.search = '';
    const l = G.lobby;
    if (l) for (const [k, v] of [['room', l.room], ['mode', l.mode], ['diff', l.diff], ['variant', l.variant ?? 'br'], ['mapId', l.mapId ?? 'kestrel']]) url.searchParams.set(k, v);
    const field = $('invite');
    field.value = url.toString();
    field.classList.remove('hidden');
    field.select();
    navigator.clipboard?.writeText(field.value).then(() => { $('copylink').textContent = 'LINK COPIED'; }, () => {});
  };
  $('again').onclick = () => deploy();
  $('tomenu').onclick = () => leaveToMenu();

  $('sens').value = settings.sens;
  $('vol').value = settings.vol;
  $('voice').checked = settings.voice;
  $('sens').oninput = (e) => { settings.sens = Number(e.target.value); save(); };
  $('adssens').value = settings.adsSens;
  $('adssens').oninput = (e) => { settings.adsSens = Number(e.target.value); save(); };
  $('vol').oninput = (e) => { settings.vol = Number(e.target.value); if (!settings.mute) sound.setVolume(settings.vol); save(); };
  $('voice').onchange = (e) => { settings.voice = e.target.checked; sound.voice = settings.voice; save(); };
  $('fov').value = settings.fov; BASE_FOV = settings.fov;
  $('fov').oninput = (e) => { settings.fov = Number(e.target.value); BASE_FOV = settings.fov; save(); };
  $('bright').value = settings.bright; window.__btBright = settings.bright;
  $('bright').oninput = (e) => { settings.bright = Number(e.target.value); window.__btBright = settings.bright; env?.refreshLight?.(); save(); };
  $('mute').checked = settings.mute; sound.setVolume(settings.mute ? 0 : settings.vol);
  $('mute').onchange = (e) => { settings.mute = e.target.checked; sound.setVolume(settings.mute ? 0 : settings.vol); save(); };
  for (const [id, key] of [['touchscale','touchScale'],['touchopacity','touchOpacity'],['aimassist','aimAssist']]) { $(id).value = settings[key]; $(id).oninput = (e) => { settings[key] = Number(e.target.value); applyTouchPrefs(); save(); }; }
  for (const [id, key] of [['lefthand','leftHand'],['gyro','gyro']]) { $(id).checked = !!settings[key]; $(id).onchange = async (e) => { settings[key] = e.target.checked; applyTouchPrefs(); save(); if (key === 'gyro' && e.target.checked && typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) { try { await DeviceOrientationEvent.requestPermission(); } catch {} } }; }
  if (!settings.onboarded) $('onboard').classList.remove('hidden');
  $('onboardok').onclick = () => { settings.onboarded = true; saveNow(); $('onboard').classList.add('hidden'); };
  let gyroPrev = null;
  addEventListener('deviceorientation', (e) => {
    if (!settings.gyro || G.screen !== 'game' || G.overlay || e.alpha == null) { gyroPrev = null; return; }
    if (gyroPrev) {
      let da = e.alpha - gyroPrev.alpha; if (da > 180) da -= 360; if (da < -180) da += 360;
      const db = (e.beta ?? 0) - (gyroPrev.beta ?? 0);
      input.dx += da * 7; input.dy += db * 7;
    }
    gyroPrev = { alpha: e.alpha, beta: e.beta };
  });
  addEventListener('offline', () => { $('menuerr').textContent = 'You are offline. Reconnect, then DEPLOY.'; });
  addEventListener('online', () => { $('menuerr').textContent = ''; });
  $('colorblind').checked = settings.colorblind;
  document.body.classList.toggle('colorblind', settings.colorblind);
  $('colorblind').onchange = (e) => { settings.colorblind = e.target.checked; document.body.classList.toggle('colorblind', settings.colorblind); save(); };
  $('resume').onclick = () => closeOverlay();
  $('quit1').onclick = (e) => confirmLeave(e.currentTarget);
  $('quit2').onclick = (e) => confirmLeave(e.currentTarget);
  $('specnext').onclick = () => nextSpectate();

  input.onUnlock = () => {
    if (input.expectUnlock) { input.expectUnlock = false; return; }
    if (G.screen === 'game' && !G.overlay && !G.dead && !G.lost) openOverlay('pause');
  };
  const chat = $('chatinput');
  chat.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const text = chat.value.trim();
      if (text) send({ t: 'chat', text });
      closeOverlay();
    } else if (e.key === 'Escape') closeOverlay();
    e.stopPropagation();
  });
  hud.bigCanvas.addEventListener('click', (e) => {
    const [x, z] = hud.bigMapPoint(e);
    send({ t: 'ping', p: [r2(x), r2(Math.max(0, map.height(x, z)) + 1), r2(z)], kind: 'loc', label: '' });
  });
}

// ---------- overlays ----------
function openOverlay(name) {
  closeOverlay(true);
  G.overlay = name;
  document.body.classList.add('bt-overlay');
  G.overlayAt = now();
  G.targeting = null;
  if (name !== 'chat') input.unlock();
  if (name === 'buy') {
    $('buymenu').querySelector('.grid').dataset.key = '';
    hud.buyMenu(G.me, G.squad, buy, G.mutator);
    hud.show('buymenu', true);
  } else if (name === 'loadout') {
    hud.loadoutMenu(pickLoadout);
    hud.show('loadoutmenu', true);
  } else if (name === 'npc') { hud.show('npcmenu', true); send({ t: 'npc', choice: 'greet' }); }
  else if (name === 'bag') { hud.bagMenu(G.me, (i) => send({ t: 'baguse', i }), (i) => send({ t: 'bagdrop', i })); hud.show('bagmenu', true); }
  else if (name === 'map') hud.show('bigmap', true);
  else if (name === 'pause') hud.show('pause', true);
  else if (name === 'chat') {
    input.keys.clear();
    const c = $('chatinput');
    c.value = '';
    c.classList.remove('hidden');
    c.focus();
  }
}

function closeOverlay(silent) {
  const open = G.overlay;
  if (!open) return;
  G.overlay = null;
  document.body.classList.remove('bt-overlay');
  for (const id of ['buymenu', 'loadoutmenu', 'bigmap', 'pause', 'bagmenu', 'npcmenu']) hud.show(id, false);
  if (open === 'chat') {
    $('chatinput').classList.add('hidden');
    $('chatinput').blur();
  }
  renderer.domElement.focus();
  if (!silent && G.screen === 'game' && !G.dead) input.lock();
}

const buy = (item) => send({ t: 'buy', item });
function pickLoadout(idx) {
  send({ t: 'loadout', drop: G.loadoutDrop, idx });
  const d = entities.drops.find((x) => x.id === G.loadoutDrop);
  if (d) d.used = true;
  gun.lockCurUntil = 0;
  closeOverlay();
}

// ---------- match ----------
function startGame(m) {
  G.busy = false;
  G.myId = m.id;
  G.squadId = m.squad;
  G.plane = m.plane;
  G.variant = m.variant ?? 'br';
  G.mutator = m.mutator ? mutatorById(m.mutator.id) : dailyMutator();
  G.mapId = m.mapId ?? settings.mapId;
  settings.mapId = G.mapId;
  setMap(G.mapId, true);
  window.__blacktideNight = G.variant === 'night';
  env?.setNight?.(window.__blacktideNight);
  applyWeather();
  G.offset = m.time - now();
  Object.assign(G, { car: null, camIdle: 0, carYaw: 0, carHit: 0, me: null, squad: [], zone: null, contract: null, gul: null, view: null, uav: null, pings: [], dead: false, targeting: null, holding: null, interaction: null, deathPos: null, pendingFall: 0, placement: 0, specIdx: -1, lockHintT: 0 });
  Object.assign(gun, { key: '', id: null, ammo: 0, reloadUntil: 0, lastShot: -9, nextShot: 0, lockCurUntil: 0, kick: 0, kickYaw: 0 });
  entities.reset(m);
  for (const id of m.brokenWindows ?? []) world.breakWindow(id);
  built.windows.sync(m.brokenWindows ?? []);
  effects.clear();
  cars.reset(m.cars);
  hud.reset();
  for (const [id, x, y, z, eta, used] of m.drops ?? []) {
    entities.addDrop(id, [x, y, z], eta);
    if (used) entities.drops[entities.drops.length - 1].used = true;
  }
  ticket.save(m.resume);
  G.token = m.resume;
  setLost(false);
  const meInfo = entities.roster.get(m.id);
  const palette = meInfo?.palette ?? 0;
  if (selfSoldier) { scene.remove(selfSoldier.root); selfSoldier.dispose(); }
  selfSoldier = new Soldier(palette, { type: meInfo?.charType, chute: meInfo?.chute });
  selfSoldier.root.visible = false;
  scene.add(selfSoldier.root);
  vm.palette = palette;
  vm.weapon = null;
  if (m.pos) { local.reset(m.pos[0], m.pos[1], m.pos[2], m.state ?? ST.GROUND); local.yaw = m.yaw ?? 0; local.pitch = 0; }
  else local.reset(...m.plane.from, ST.PLANE);
  local.seq = 0;
  if (!m.pos) { local.yaw = Math.atan2(-(m.plane.to[0] - m.plane.from[0]), -(m.plane.to[2] - m.plane.from[2])); local.pitch = -0.32; }
  setScreen('game');
  if (m.resumed) hud.announce('RECONNECTED', 'You are back in the fight');
  else {
    hud.announce(G.variant === 'training' ? 'TRAINING RANGE' : G.variant === 'arena' ? 'ARENA 4V4' : G.variant === 'tdm' ? 'DOWNTOWN TDM' : G.variant === 'night' ? (MAPS[G.mapId]?.name ?? 'KESTREL ISLAND') + ' — NIGHT' : G.variant === 'fast' ? 'FAST MATCH — 24 OPERATORS' : (MAPS[G.mapId]?.name ?? 'KESTREL ISLAND'), G.variant === 'training' ? '12 respawning targets · unlimited ammo · test recoil, attachments and vehicles' : G.variant === 'arena' ? 'First team to 30 kills · respawn rounds' : G.variant === 'tdm' ? 'First team to 50 kills' : G.variant === 'night' ? 'Weapon light ON · L toggles it · M for the map' : 'Press SPACE to jump · M for the map');
    sound.say(G.variant === 'training' ? 'Training range. Targets respawn.' : 'Welcome to ' + (MAPS[G.mapId]?.name ?? 'Kestrel Island') + '. Jump when ready.');
    setTimeout(() => hud.announce('TIP', 'Z ping · 5-8 quick chat · ' + (map.pois[1]?.name ?? 'Downtown') + ' has best loot'), 45000);
  }
  input.lock();
}

function onSnapshot(m) {
  const sample = m.now - now();
  if (Math.abs(sample - G.offset) > 0.35) G.offset = sample;
  else G.offset += (sample - G.offset) * 0.08;
  // keep the ticket fresh
  if (performance.now() - (G.stamped ?? 0) > 3000) { G.stamped = performance.now(); ticket.save(G.token); }
  const me = m.me;
  G.me = me;
  G.squad = m.squad;
  G.zone = m.z; G.redZone = m.rz ?? null;
  if (G.redZone && G.me) {
    const inside = Math.hypot(local.body.x - G.redZone[0], local.body.z - G.redZone[1]) < G.redZone[2];
    if (inside && !G.inRedZone) hud.announce('⚠ RED ZONE', 'Artillery incoming — get out of the red circle');
    G.inRedZone = inside;
  } else G.inRedZone = false;
  G.contract = m.k ?? null;
  G.gul = m.g ?? null;
  G.view = m.view ?? null;
  hud.set('alive', String(m.alive));
  hud.set('squadsleft', String(m.squads));
  entities.push(m.now, m.e);
  for (const row of m.cars ?? []) cars.apply(row, m.now);
  // the server says who sits where
  const seat = me.car;
  if (seat && (G.car?.id !== seat[0] || G.car.seat !== seat[1])) boardCar(seat[0], seat[1]);
  else if (!seat && G.car) quitCar();

  // the client owns movement; the server owns life state
  if (me.st === ST.DEAD || me.st === ST.GULAG_WAIT) {
    if (local.state !== me.st) {
      G.deathPos = [local.body.x, local.body.y, local.body.z];
      local.state = me.st;
    }
  } else if (me.st === ST.DOWNED && local.state !== ST.DOWNED) {
    local.state = ST.DOWNED;
    local.crouch = false;
    local.slideT = 0;
    local.mantle = null;
    sound.say('You are down.');
  } else if (me.st === ST.GROUND && local.state === ST.DOWNED) local.state = ST.GROUND;

  syncWeapons(me);
  hud.squadList(m.squad, G.myId, local.body);
  if (G.overlay === 'buy') hud.buyMenu(me, m.squad, buy, G.mutator);
  if (G.overlay === 'bag') hud.bagMenu(me, (i) => send({ t: 'baguse', i }), (i) => send({ t: 'bagdrop', i }));
}

function syncWeapons(me) {
  const t = now();
  const cur = t < gun.lockCurUntil && me.w[gun.cur] ? gun.cur : me.cur;
  const w = me.w[cur];
  const key = w ? `${cur}:${w[0]}:${w[1]}:${(w[3] ?? []).join(',')}` : '';
  if (key !== gun.key) {
    gun.key = key;
    gun.cur = cur;
    gun.id = w?.[0] ?? null;
    gun.rarity = w?.[1] ?? 0;
    gun.ammo = w?.[2] ?? 0;
    gun.att = w?.[3] ?? [];
    gun.reloadUntil = 0;
    sound.stopReload();
    gun.bloom = 0;
    gun.switchUntil = t + 0.25;
    vm.setWeapon(gun.id, gun.rarity, gun.att ?? []);
  } else if (w && me.reload === 0) {
    if (gun.reloadUntil && t - gun.reloadStart > 0.45) { gun.reloadUntil = 0; gun.ammo = w[2]; }
    else if (!gun.reloadUntil && t - gun.lastShot > 0.45) gun.ammo = w[2];
  }
}

// ---------- events ----------
const vec = (p) => new V3(p[0], p[1], p[2]);

function onEvent(e) {
  switch (e.e) {
    case 'loot+': entities.addLoot(e.l); break;
    case 'loot-': entities.removeLoot(e.id); break;
    case 'window': world.breakWindow(e.id); built.windows.break(e.id); effects.glassShards(vec(e.p)); sound.glass({ x: e.p[0], z: e.p[2] }); break;
    case 'barrel': entities.removeBarrel(e.id); effects.explosion(vec(e.p), 6, camera.position); sound.explosion({ x: e.p[0], z: e.p[2] }); break;
    case 'crate': entities.openCrate(e.id); break;
    case 'roster': entities.addRoster(e.r); break;
    case 'note': hud.note(e.text, e.kind); break;
    case 'npc': if (G.overlay !== 'npc') openOverlay('npc'); hud.npcMenu(e, (choice) => { if (choice === 'leave') closeOverlay(); else send({ t: 'npc', choice }); }); break;
    case 'pickup':
      hud.note(e.label, 'good');
      if (e.type === 'cash') sound.cash();
      else sound.pickup();
      break;
    case 'bought': sound.cash(); hud.note(`${e.label} purchased`, 'good'); gun.lockCurUntil = 0; break;
    case 'plated': sound.click(1700, 0, 0.5); break;
    case 'shot': onShot(e); break;
    case 'hit': onHit(e); break;
    case 'hurt':
      hud.hurt(e.from);
      sound.hurt(e.broke);
      effects.shake = Math.max(effects.shake, 0.22);
      break;
    case 'feed': hud.feed(e, G.myId, new Set(G.squad.map((m) => m[0]))); break;
    case 'death': entities.die(e.id, e.p); break;
    case 'tp': onTeleport(e); break;
    case 'carfix': cars.correct(e.s); break;
    case 'carhit': hud.hitmarker('armor'); sound.click(3400, 0, 0.5); break;
    case 'captured':
      showDeath('CAPTURED', 'Hauled off to the Gulag. Win the 1v1 to redeploy.', false);
      sound.say('You have been sent to the Gulag.');
      break;
    case 'died': if (e.by) { send({ t: 'spec', id: e.by }); hud.announce('KILLCAM', `${e.byName ?? 'Killer'} · ${WEAPONS[e.weapon]?.name ?? e.weapon ?? 'weapon'}${e.head ? ' · HEADSHOT' : ''}${e.dist ? ` · ${e.dist} m` : ''} · SPACE next · V free-cam`); }
      showDeath(e.gulag ? 'GULAG LOST' : 'ELIMINATED', e.byName ? `by ${e.byName}` : 'by the gas', true);
      break;
    case 'eliminated':
      G.placement = e.placement;
      hud.announce('SQUAD ELIMINATED', `You placed #${e.placement}`);
      if (G.dead) $('death').querySelector('p').textContent = `Your squad placed #${e.placement}`;
      break;
    case 'redeployed': hideDeath(); hud.announce('REDEPLOYING', 'Your squad bought you back'); break;
    case 'gulag':
      hideDeath();
      hud.announce('THE GULAG', `1v1 against ${e.vs} · ${e.w}`);
      sound.say('Welcome to the Gulag. Fight for your freedom.');
      break;
    case 'announce':
      hud.announce(e.text, e.sub);
      sound.jingle([520, 780], 0.1);
      sound.say(e.voice);
      break;
    case 'uav': G.uav = { pts: e.pts, until: now() + 2.4 }; break;
    case 'contractGone': entities.removeContract(e.id); break;
    case 'drop': entities.addDrop(e.id, e.p, e.eta); break;
    case 'strike':
      effects.airstrike(e);
      sound.jet({ x: e.p[0], z: e.p[2] });
      if (e.sq !== G.squadId && local.state !== ST.DEAD && e.pts.some(([x, , z]) => Math.hypot(x - local.body.x, z - local.body.z) < 18)) {
        hud.announce(e.kind === 'airstrike' ? 'INCOMING AIRSTRIKE' : 'INCOMING CLUSTER STRIKE', 'Get clear of the red smoke');
        sound.jingle([880, 620, 880, 620], 0.14);
        sound.say('Incoming! Move!');
      }
      break;
    case 'boom':
      effects.explosion(vec(e.p), e.r, camera.position);
      sound.explosion({ x: e.p[0], z: e.p[2] });
      break;
    case 'nade': entities.addNade(e.o, e.v, e.fuse); break;
    case 'smoke': effects.smoke(vec(e.p).x, vec(e.p).y + 0.5, vec(e.p).z, [0.75,0.78,0.8], 18); break;
    case 'stun': effects.explosion(vec(e.p), 3, camera.position); sound.beep(1800); break;
    case 'stunned': hud.announce('STUNNED', 'Movement slowed'); effects.shake = Math.max(effects.shake, 0.5); break;
    case 'sensor': G.uav = { pts: e.pts, until: now() + 3 }; for (const [x,z,d] of e.pts) G.pings.push({ p:new V3(x,local.body.y+1.5,z), kind:'enemy', label:`PULSE ${d}m`, until:now()+3, color:'#ff4d3d' }); break;
    case 'knife': effects.tracer(vec(e.o), vec(e.end)); sound.click(2400,0,0.5); break;
    case 'ping':
      G.pings.push({ p: vec(e.p), kind: e.kind, label: e.label || e.from, until: now() + 8, color: e.kind === 'enemy' ? '#ff4d3d' : e.kind === 'loot' ? '#f4c13d' : e.kind === 'order' ? '#5fe0c8' : '#ffffff' });
      if (G.pings.length > 8) G.pings.shift();
      sound.beep(e.kind === 'enemy' ? 620 : 990);
      break;
    default: break;
  }
}

function onShot(e) {
  const o = vec(e.o);
  sound.gun(e.w, { x: o.x, z: o.z });
  if (!e.ends.length) return;
  const dir = vec(e.ends[0]).sub(o).normalize();
  let muzzle = entities.shot(e.id, new V3());
  if (!muzzle) {
    muzzle = o.clone().addScaledVector(dir, 0.75);
    muzzle.y -= 0.17;
  }
  if (muzzle.distanceTo(camera.position) < 260) effects.flash(muzzle, e.w === 'sniper' || e.w === 'shotgun' ? 0.85 : 0.55);
  for (const [x, y, z, hit] of e.ends) {
    const p = new V3(x, y, z);
    effects.tracer(muzzle, p);
    if (p.distanceTo(camera.position) > 130) continue;
    if (hit === 2) { effects.impact(p, { x: -dir.x, y: -dir.y, z: -dir.z }, 'car'); continue; }
    if (hit) { effects.blood(p); continue; }
    const d = p.clone().sub(o);
    const len = d.length();
    d.divideScalar(len || 1);
    const h = world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, len + 0.4);
    if (h && Math.abs(h.t - len) < 0.4) effects.impact(p, { x: h.nx, y: h.ny, z: h.nz }, h.mat);
  }
}

function onHit(e) {
  if ((e.kill || e.knock) && e.weapon) {
    try { const st = JSON.parse(localStorage.getItem('blacktide-stats') || '{}'); st.mastery ??= {}; st.mastery[e.weapon] = (st.mastery[e.weapon] ?? 0) + 1; localStorage.setItem('blacktide-stats', JSON.stringify(st)); } catch {}
  }
  hud.hitmarker(e.kill || e.knock ? 'kill' : e.head ? 'head' : e.armor ? 'armor' : '');
  sound.hit(e.head, e.kill || e.knock, e.broke);
  const p = entities.position(e.id, new V3());
  if (!p) return;
  p.y += 1.75;
  hud.damageNumber(p, e.dmg, e.head ? '#f4c13d' : e.armor ? '#8fd0ff' : '#ffffff');
  if (e.broke) { p.y -= 0.6; effects.armorShards(p); }
}

function onTeleport(e) {
  const from = local.state;
  if (G.car) quitCar(); // thrown out, or stepping out
  local.teleport(e.p, e.yaw, e.st, e.seq);
  if (e.st === ST.DOWNED && from !== ST.DOWNED) sound.say('You are down.');
  if (from === ST.PLANE && e.st === ST.FREEFALL) {
    local.pitch = Math.min(local.pitch, -0.55);
    hud.annT = 0.05; // drop the "press space to jump" banner
  }
  if (e.st === ST.FREEFALL || e.st === ST.GROUND || e.st === ST.GULAG) hideDeath();
  if (e.st === ST.GULAG) {
    gun.lockCurUntil = 0;
    input.lock();
  }
}

function onEnd(m) {
  ticket.clear();
  try { const st = JSON.parse(localStorage.getItem('blacktide-stats') || '{"matches":0,"wins":0,"kills":0,"damage":0}'); st.matches++; st.wins += m.win ? 1 : 0; st.kills += m.kills; st.damage += m.damage; m.xpGain = xpForMatch(m); st.xp = (st.xp ?? 0) + m.xpGain; st.level = levelForXp(st.xp); const today = new Date().toDateString(); if (st.dailyDay !== today) { st.dailyDay = today; st.dailyKills = 0; } st.dailyKills = (st.dailyKills ?? 0) + m.kills; localStorage.setItem('blacktide-stats', JSON.stringify(st)); m.career = st; } catch {}
  setScreen('end');
  hud.endScreen(m);
  sound.say(m.win ? 'Victory. Your squad is the last one standing.' : `Match over. You placed number ${m.placement}.`);
  if (m.win) sound.jingle([523, 659, 784, 1046], 0.16, 'triangle', 0.3);
}

// ---------- death & spectating ----------
function showDeath(title, sub, canSpectate) {
  G.dead = true;
  G.targeting = null;
  input.active = false;
  closeOverlay(true);
  // only a real death needs the cursor; on the way to the Gulag the mouse stays captured
  if (canSpectate) input.unlock();
  const d = $('death');
  d.querySelector('h2').textContent = title;
  const mates = G.squad.filter((m) => m[0] !== G.myId && m[4] !== ST.DEAD);
  d.querySelector('p').textContent = canSpectate && mates.length ? `${sub} · Your squad can buy you back at a Buy Station` : sub;
  $('specnext').style.display = canSpectate ? '' : 'none';
  d.classList.remove('hidden');
}

function hideDeath() {
  G.dead = false;
  if (G.screen === 'game') input.active = true;
  $('death').classList.add('hidden');
}

function nextSpectate(dir = 1) {
  const mates = G.squad.filter((m) => m[0] !== G.myId && m[4] !== ST.DEAD && m[4] !== ST.GULAG_WAIT).map((m) => m[0]);
  const list = mates.length ? mates : [...entities.actors.keys()];
  if (!list.length) return;
  G.specIdx = (G.specIdx + dir + list.length) % list.length;
  send({ t: 'spec', id: list[G.specIdx] });
}

// ---------- vehicles ----------
function boardCar(id, seat) {
  if (G.car) quitCar();
  const c = cars.list[id];
  G.car = { id, seat };
  if (seat === 0) cars.take(id);
  Object.assign(local, { ads: false, sprint: false, crouch: false, slideT: 0, mantle: null });
  gun.reloadUntil = 0;
  sound.stopReload();
  G.targeting = G.holding = null;
  G.carHit = 0;
  // swing the view in behind the car
  G.carYaw = c.yaw;
  G.camIdle = 9;
  local.yaw = c.yaw + Math.PI;
  local.pitch = -0.2;
  sound.door();
}

function quitCar() {
  if (G.car.seat === 0) cars.release(G.car.id);
  G.car = null;
  sound.door();
}

// yours is simulated here as you steer it; the server checks what you report
function driveCar(dt) {
  if (G.lost || G.car?.seat !== 0 || local.state !== ST.GROUND) return;
  const on = !G.overlay;
  const key = (code) => (on && input.down(code) ? 1 : 0);
  const impact = cars.drive(G.car.id, { throttle: key('KeyW') - key('KeyS'), steer: key('KeyD') - key('KeyA'), brake: !!key('Space') }, dt);
  if (impact > 4) {
    effects.shake = Math.max(effects.shake, Math.min(0.6, impact / 30));
    sound.crash(impact);
    G.carHit = Math.max(G.carHit, impact);
  }
}

function engineSounds() {
  // a little gearbox: the note climbs and drops back as you speed up
  const revs = (speed) => { const v = Math.abs(speed), gear = Math.min(3, Math.floor(v / 6)); return 0.05 + gear * 0.12 + ((v - gear * 6) / 6) * 0.55; };
  const mine = G.car && cars.list[G.car.id];
  const on = mine && !mine.dead && mine.seats[0];
  sound.motor(0, on ? revs(mine.speed) : 0, on ? 1 : 0);
  const near = cars.running(camera.position, G.car?.id);
  sound.motor(1, near ? revs(near.car.speed) : 0, near ? (1 - near.dist / 90) ** 2 : 0);
}

// ---------- actions ----------
const canAct = () => !G.car && (local.state === ST.GROUND || (local.state === ST.GULAG && (G.gul?.[0] ?? 0) > 3));

function startReload() {
  const me = G.me, def = weaponStats(gun.id, gun.att ?? []);
  if (!def || gun.reloadUntil || !canAct() || gun.ammo >= def.mag || me.res[AMMO_TYPES.indexOf(def.ammo)] <= 0) return;
  const t = now();
  gun.reloadStart = t;
  gun.reloadUntil = t + def.reload * (me.perk === 'quickhands' ? 0.72 : 1) + 0.04;
  send({ t: 'reload' });
  sound.reload(gun.id, def.reload);
}

function switchTo(slot) {
  const me = G.me, w = me.w[slot];
  if (!w || slot === gun.cur || !canAct()) return;
  send({ t: 'switch', slot });
  gun.cur = slot;
  gun.lockCurUntil = now() + 0.6;
  gun.key = `${slot}:${w[0]}:${w[1]}`;
  gun.id = w[0];
  gun.rarity = w[1];
  gun.ammo = w[2];
  gun.reloadUntil = 0;
  sound.stopReload();
  gun.switchUntil = now() + 0.35;
  vm.setWeapon(gun.id, gun.rarity, gun.att ?? []);
  sound.click(1200, 0, 0.3);
}

function aimPoint(maxDist, out) {
  camera.getWorldDirection(fwd);
  const p = camera.position;
  const hit = world.raycast(p.x, p.y, p.z, fwd.x, fwd.y, fwd.z, maxDist);
  out.copy(p).addScaledVector(fwd, hit ? hit.t : Math.min(maxDist, 130));
  if (!hit) out.y = Math.max(0, map.height(out.x, out.z));
  out.x = Math.max(-314, Math.min(314, out.x));
  out.z = Math.max(-314, Math.min(314, out.z));
  return out;
}

function lootName(l) {
  if (l.type === 'w') return `${RARITY[l.extra[1]].name} ${WEAPONS[l.extra[0]].name}`;
  if (l.type === 'cash') return `$${l.extra}`;
  if (l.type === 'ammo') return `${l.extra} ammo`;
  if (l.type === 'streak') return STREAKS[l.extra];
  if (l.type === 'att') return ATTACHMENTS[l.extra]?.name ?? 'Attachment';
  if (l.type === 'equip') return { stun:'Stun grenade', smoke:'Smoke grenade', knife:'Throwing knife' }[l.extra] ?? 'Equipment';
  if (l.type === 'bag') return `Lv${l.extra} Bag`;
  return { plates: 'Armor plates', nade: 'Frag', revive: 'Self-revive', med: 'Medkit', mask: 'Gas mask', satchel:'Armor Satchel', sensor:'Pulse Sensor', token:'Redeploy Token' }[l.type] ?? 'Loot';
}

function ping() {
  camera.getWorldDirection(fwd);
  const o = camera.position;
  const wall = world.raycast(o.x, o.y, o.z, fwd.x, fwd.y, fwd.z, 350);
  const enemy = entities.raycast(o, fwd, (wall?.t ?? 350) + 0.5, G.squadId);
  const ride = cars.raycast(o, fwd, enemy?.t ?? wall?.t ?? 350, G.car?.id);
  let p, kind = 'loc', label = '';
  if (ride) {
    const foe = ride.car.seats.some((id) => id && entities.roster.get(id)?.squad !== G.squadId);
    p = new V3(ride.car.x, ride.car.y + 2.2, ride.car.z);
    kind = foe ? 'enemy' : 'loc';
    label = foe ? 'ENEMY VEHICLE' : 'VEHICLE';
  } else if (enemy && entities.position(enemy.id, tmp)) {
    p = tmp.clone().setY(tmp.y + 1.9);
    kind = 'enemy';
    label = 'ENEMY';
  } else {
    p = aimPoint(350, new V3());
    for (const l of entities.loot.values()) {
      if (Math.abs(l.x - p.x) < 1.2 && Math.abs(l.z - p.z) < 1.2 && Math.abs(l.y - p.y) < 1.2) {
        kind = 'loot';
        label = lootName(l);
        p.set(l.x, l.y + 0.4, l.z);
        break;
      }
    }
  }
  send({ t: 'ping', p: [r2(p.x), r2(p.y), r2(p.z)], kind, label });
}

function findInteraction() {
  const b = local.body;
  const near = (x, y, z, r) => Math.hypot(b.x - x, b.z - z) <= r && Math.abs(b.y - y) < 2.4;
  if (local.state === ST.DOWNED) return G.me.sr ? { type: 'self', hold: true, label: 'Hold to use your Self-Revive Kit' } : null;
  if (local.state !== ST.GROUND) return null;
  if (G.car) return { type: 'exit', label: 'Get out' };
  for (const [id, name, , , st, , , x, z, y] of G.squad) {
    if (id !== G.myId && st === ST.DOWNED && near(x, y, z, 2.6)) return { type: 'revive', id, hold: true, label: `Hold to revive ${name}` };
  }
  for (const a of entities.actors.values()) if (a.state === ST.DOWNED && entities.roster.get(a.id)?.squad !== G.squadId && near(a.x,a.y,a.z,2.3)) return { type:'finisher', id:a.id, label:'FINISHER' };
  for (const s of map.buyStations) if (near(s[0], s[1], s[2], 3.6)) return { type: 'buy', label: 'Buy Station · <b>Y</b> Talk to broker' };
  const camp = (map.adventure ?? []).find((p) => p.id === 'camp');
  if (camp && Math.hypot(b.x - camp.x, b.z - camp.z) < 7) return { type: 'npc', label: 'Talk to Old Sol' };
  for (const d of entities.drops) if (d.landed && !d.used && near(d.x, d.y, d.z, 3.6)) return { type: 'loadout', id: d.id, label: 'Loadout Drop' };
  for (const c of entities.crates.values()) if (!c.open && near(c.x, c.y, c.z, 2.9)) return { type: 'crate', id: c.id, label: 'Open supply crate' };
  for (const k of entities.contracts.values()) {
    if (near(k.x, k.y, k.z, 2.9) && !G.contract) return { type: 'contract', id: k.id, label: `Accept ${k.type.toUpperCase()} contract` };
  }
  for (const [zx, zy, zz, tx, ty, tz] of (map.ziplines ?? [])) {
    if (Math.hypot(b.x - zx, b.z - zz) < 3 && Math.abs(b.y - zy) < 4) return { type: 'zipline', to: [tx, ty, tz], label: 'Ride zipline' };
  }
  const wv = local.windowVault();
  if (wv) return { type: 'window', vault: wv, label: wv.broken ? 'Vault through window' : 'Break window glass' };
  camera.getWorldDirection(fwd);
  let best = null, score = -1e9;
  for (const l of entities.loot.values()) {
    if ((l.type !== 'w' && l.type !== 'att' && !(l.type === 'streak' && G.me.streak)) || !near(l.x, l.y, l.z, 3)) continue;
    tmp.set(l.x, l.y + 0.1, l.z).sub(camera.position);
    const d = tmp.length();
    const s = tmp.dot(fwd) / d - d * 0.09;
    if (s > score) { score = s; best = l; }
  }
  if (!best) {
    const c = cars.enterable(b, (id) => entities.roster.get(id)?.squad === G.squadId);
    if (c && (c.hp < CAR.hp * 0.7 || (c.fuel ?? 100) < 25)) return { type: 'repair', id: c.id, label: `Repair + refuel ${CAR_NAMES[c.type]} ($500)` };
    return c && { type: 'car', id: c.id, label: c.seats[0] ? `Get in the ${CAR_NAMES[c.type]} · Fuel ${Math.round(c.fuel ?? 100)}%` : `Drive the ${CAR_NAMES[c.type]} · Fuel ${Math.round(c.fuel ?? 100)}%` };
  }
  const color = best.type === 'w' ? RARITY[best.extra[1]].color : '#f4c13d';
  return { type: 'loot', id: best.id, label: `${best.type === 'w' ? 'Pick up' : 'Swap for'} <b style="color:${color}">${lootName(best)}</b>` };
}

function interact(it) {
  if (it.hold) {
    const id = it.type === 'self' ? G.myId : it.id;
    G.holding = { type: it.type, id, start: now() };
    send({ t: 'revive', id, on: true });
  } else if (it.type === 'window') {
    if (it.vault.broken) local.startWindowVault(it.vault);
    else { send({ t: 'melee' }); vm.melee(); gun.meleeUntil = now() + 0.7; }
  } else if (it.type === 'zipline') { G.zip = { from: [local.body.x, local.body.y, local.body.z], to: it.to, t: 0 }; }
  else if (it.type === 'finisher') send({ t:'finisher', id:it.id });
  else if (it.type === 'buy') openOverlay('buy');
  else if (it.type === 'npc') openOverlay('npc');
  else if (it.type === 'car') send({ t: 'car', a: 'enter', id: it.id });
  else if (it.type === 'exit') send({ t: 'car', a: 'exit' });
  else if (it.type === 'loadout') { G.loadoutDrop = it.id; openOverlay('loadout'); }
  else {
    send({ t: 'use', kind: it.type, id: it.id });
    gun.lockCurUntil = 0;
    sound.click(520, 0, 0.5);
    sound.click(900, 0.09, 0.4);
  }
}

function handleKeys() {
  const me = G.me, t = now();
  if (G.overlay) {
    const close = (input.hit('Escape') && t - G.overlayAt > 0.25) || (G.overlay === 'map' && input.hit('KeyM')) || (G.overlay === 'bag' && (input.hit('Tab') || input.hit('KeyB'))) || ((G.overlay === 'buy' || G.overlay === 'loadout') && input.hit('KeyF')) || (G.overlay === 'npc' && input.hit('KeyY'));
    if (close) closeOverlay();
    else if (G.overlay === 'buy') {
      const grid = $('buymenu').querySelectorAll('.item');
      grid.forEach((b, i) => { if (input.hit('Digit' + (i + 1))) b.click(); });
      if (!map.buyStations.some((s) => Math.hypot(s[0] - local.body.x, s[2] - local.body.z) < 5)) closeOverlay();
    } else if (G.overlay === 'loadout') {
      for (let i = 0; i < 4; i++) if (input.hit('Digit' + (i + 1))) { pickLoadout(i); break; }
    }
    return;
  }
  if (input.hit('Escape') && !input.locked) { openOverlay('pause'); return; }
  if (input.hit('Tab') || input.hit('KeyB')) { openOverlay('bag'); return; }
  if (input.hit('KeyM')) { openOverlay('map'); return; }
  if (input.hit('KeyY') && local.state === ST.GROUND && !G.car) { openOverlay('npc'); return; }
  if (input.hit('Enter')) { openOverlay('chat'); return; }
  if (local.state === ST.PLANE && input.hit('Space') && !G.dead) send({ t: 'jump' });
  if (G.dead) {
    if (input.hit('Space') || input.hit('BracketRight')) nextSpectate();
    if (input.hit('BracketLeft')) nextSpectate(-1);
    if (input.hit('KeyV')) { G.freeCam = !G.freeCam; G.freePos = camera.position.clone(); }
    return;
  }
  if (input.hit('KeyZ') || input.hit('Mouse1')) ping();
  const QC = { Digit5: 'Enemy here!', Digit6: 'Loot here', Digit7: 'Need plates', Digit8: 'Push with me!', Digit9: 'Need cash for buyback', Digit0: 'Regroup on me' };
  for (const [k, text] of Object.entries(QC)) if (input.hit(k)) send({ t: 'chat', text, squad: true });
  if (input.hit('KeyL')) hud.note(env.toggleFlashlight() ? 'Weapon light ON' : 'Weapon light OFF', 'good');
  if (input.hit('KeyU')) { camera.getWorldDirection(fwd); const p = aimPoint(220, tmp2); send({ t:'order', order: input.down('ShiftLeft') ? 'push' : 'move', p:[r2(p.x),r2(p.y),r2(p.z)] }); }

  // interaction, including press-and-hold revives
  const it = (G.interaction = findInteraction());
  if (G.holding) {
    const h = G.holding;
    const still = input.down('KeyF') && it?.hold && (h.type === 'self' ? it.type === 'self' : it.id === h.id);
    if (!still) {
      send({ t: 'revive', id: h.id, on: false });
      G.holding = null;
    }
  } else if (it && input.hit('KeyF')) interact(it);

  if (G.car) {
    // from a seat: plates and the UAV, no shooting
    if ((input.hit('Digit4')) && me.pl > 0 && me.ar < PLAYER.maxArmor && me.plate === 0) {
      send({ t: 'plate' });
      sound.plate();
    }
    if (input.hit('Digit3') && (input.down('ShiftLeft') || input.down('ShiftRight')) && me.streaks?.length > 1) send({ t:'streakCycle' });
    else if (input.hit('Digit3') && me.streak) {
      if (me.streak === 'uav') send({ t: 'streak', p: [0, 0, 0] });
      else hud.note('Get out of the car to call that in', 'warn');
    }
    return;
  }

  if (local.state !== ST.GROUND && local.state !== ST.GULAG) return;
  if (input.hit('KeyR')) startReload();
  if (input.hit('Digit1')) switchTo(0);
  if (input.hit('Digit2')) switchTo(1);
  if (input.wheel) switchTo(1 - gun.cur);
  if (!canAct()) return;
  if ((input.hit('Digit4')) && me.pl > 0 && me.ar < PLAYER.maxArmor && me.plate === 0) {
    send({ t: 'plate' });
    gun.reloadUntil = 0;
    sound.stopReload();
    sound.plate();
  }
  if (input.hit('KeyG') && me.nades > 0 && t > gun.switchUntil) {
    camera.getWorldDirection(fwd);
    send({ t: 'nade', d: [r3(fwd.x), r3(fwd.y), r3(fwd.z)] });
    vm.throwGrenade();
    gun.switchUntil = t + 0.55;
    sound.click(1800, 0, 0.4);
  }
  for (const [code, kind, count] of [['KeyH','stun',me.stuns],['KeyJ','smoke',me.smokes]]) if (input.hit(code) && count > 0 && t > gun.switchUntil) { camera.getWorldDirection(fwd); send({ t:'equip', kind, d:[r3(fwd.x),r3(fwd.y),r3(fwd.z)] }); vm.throwGrenade(); gun.switchUntil = t + 0.55; }
  if (input.hit('KeyT') && me.knives > 0 && t > gun.switchUntil) { camera.getWorldDirection(fwd); send({ t:'knife', d:[r3(fwd.x),r3(fwd.y),r3(fwd.z)] }); vm.melee(); gun.switchUntil = t + 0.45; }
  if (input.hit('KeyN') && me.sensor) send({ t:'sensor' });
  if (input.hit('KeyI')) vm.inspect();
  if (input.hit('KeyV') && t > gun.meleeUntil) {
    send({ t: 'melee' });
    vm.melee();
    gun.meleeUntil = t + 0.7;
    gun.switchUntil = t + 0.4;
    sound.click(300, 0.08, 0.8);
  }
  if (input.hit('Digit3') && (input.down('ShiftLeft') || input.down('ShiftRight')) && me.streaks?.length > 1) send({ t:'streakCycle' });
    else if (input.hit('Digit3') && me.streak) {
    if (me.streak === 'uav') send({ t: 'streak', p: [0, 0, 0] });
    else G.targeting = G.targeting ? null : me.streak;
    sound.beep(1200);
  }
}

function updateFire(dt) {
  const me = G.me, t = now();
  const def = weaponStats(gun.id, gun.att ?? []);
  if (!def) return;
  gun.bloom = Math.max(0, gun.bloom - dt * (def.spread * 1.8 + 1));
  if (gun.reloadUntil && t >= gun.reloadUntil) {
    gun.reloadUntil = 0;
    gun.ammo = Math.min(def.mag, gun.ammo + me.res[AMMO_TYPES.indexOf(def.ammo)]);
    gun.lastShot = t;
  }
  if (G.overlay || G.dead || !canAct()) return;
  if (G.targeting) {
    if (input.hit('Mouse0')) {
      aimPoint(280, tmp2);
      send({ t: 'streak', p: [r2(tmp2.x), r2(tmp2.y), r2(tmp2.z)] });
      G.targeting = null;
      gun.nextShot = t + 0.4;
    } else if (input.hit('Mouse2')) G.targeting = null;
    return;
  }
  if (def.burst && input.hit('Mouse0')) gun.burstLeft = def.burst;
  const trigger = def.auto ? input.down('Mouse0') : def.burst ? gun.burstLeft > 0 : input.hit('Mouse0');
  if (!trigger) return;
  gun.noSprintUntil = t + 0.3;
  if (gun.reloadUntil || t < gun.switchUntil || t < gun.nextShot) return;
  if (gun.ammo <= 0) {
    if (input.hit('Mouse0')) sound.click(900, 0, 0.35);
    startReload();
    return;
  }
  if (def.burst) gun.burstLeft--;
  shoot(def, t, dt);
}

function shoot(def, t, dt) {
  gun.ammo--;
  gun.lastShot = t;
  gun.nextShot = Math.max(gun.nextShot, t - dt) + 60 / def.rpm;
  const ads = local.ads;
  const b = local.body;
  const speed = Math.hypot(b.vx, b.vz);
  let spread = ads ? def.adsSpread : def.spread;
  spread *= 1 + Math.min(1, speed / 7) * (ads ? 0.35 : 0.7);
  if (!b.onGround) spread = spread * 2 + 1.5;
  if (local.crouch) spread *= 0.62; // drop-shot / crouch accuracy
  if (local.slideT > 0) spread *= 0.8;
  if (Math.abs(local.lean) > 0.3) spread *= 0.85;
  spread += gun.bloom * (ads ? 0.25 : 1);
  if (t - gun.lastShot > 0.45) spread *= 0.45; // first shot of a burst is true
  gun.bloom = Math.min(def.spread * 0.9 + 0.6, gun.bloom + def.spread * 0.14 + 0.1);

  camera.updateMatrixWorld();
  const o = camera.position.clone();
  camera.getWorldDirection(fwd);
  const right = new V3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new V3().setFromMatrixColumn(camera.matrixWorld, 1);
  const muzzle = vm.muzzleWorld(camera, new V3());
  const dirs = [];
  const maxR = def.scope ? 700 : def.range[1] * 2.2;
  for (let i = 0; i < def.pellets; i++) {
    const r = Math.tan(Math.sqrt(Math.random()) * spread * DEG), a = Math.random() * Math.PI * 2;
    const d = fwd.clone().addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
    dirs.push([Math.round(d.x * 1e4) / 1e4, Math.round(d.y * 1e4) / 1e4, Math.round(d.z * 1e4) / 1e4]);
    const wall = world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, maxR);
    const hit = entities.raycast(o, d, wall?.t ?? maxR, G.squadId);
    const car = cars.raycast(o, d, hit?.t ?? wall?.t ?? maxR);
    const end = o.clone().addScaledVector(d, car?.t ?? hit?.t ?? wall?.t ?? maxR);
    effects.tracer(muzzle, end);
    if (car) effects.impact(end, { x: -d.x, y: -d.y, z: -d.z }, 'car');
    else if (hit) effects.blood(end);
    else if (wall) effects.impact(end, { x: wall.nx, y: wall.ny, z: wall.nz }, wall.mat);
  }
  // rt is the moment in match time that was on screen, so the server can rewind targets to it
  send({ t: 'fire', o: [r2(o.x), r2(o.y), r2(o.z)], d: dirs, rt: r3(G.renderTime ?? t + G.offset - INTERP) });

  const [kickP, kickY] = def.recoil;
  const k = ads ? 0.75 : 1;
  // learnable recoil pattern: climb grows through a burst, horizontal walk
  // follows a fixed sine per weapon so spraying can be pulled against
  gun.shots = t - gun.lastShot > 0.45 ? 0 : gun.shots + 1;
  const climb = 1 + Math.min(0.55, gun.shots * 0.045);
  gun.kick += kickP * DEG * k * 0.8 * climb;
  gun.kickYaw += (Math.sin(gun.shots * 0.9 + def.rpm * 0.01) * 0.8 + (Math.random() - 0.5) * 0.5) * kickY * DEG * k;
  gun.fovKick = Math.min(2.2, gun.fovKick + (def.cls === 'SHOTGUN' || def.cls === 'SNIPER' ? 1.6 : 0.35));
  effects.shake = Math.max(effects.shake, def.cls === 'SHOTGUN' || def.cls === 'SNIPER' ? 0.16 : 0.045);
  local.pitch = Math.min(1.5, local.pitch + kickP * DEG * k * 0.35);
  vm.fire(kickP);
  sound.gun(gun.id);
  effects.light(muzzle, 0xffb860, 10, 0.06);
  if (gun.ammo <= 0) startReload();
}

// ---------- frame ----------
function updateCamera(dt, t) {
  const b = local.body;
  const s = local.state;
  const shake = effects.shake;
  let fov = BASE_FOV;
  if (G.car && s === ST.GROUND) {
    const c = cars.list[G.car.id];
    const pitch = Math.max(-1.1, Math.min(0.3, local.pitch));
    fwd.set(-Math.sin(local.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(local.yaw) * Math.cos(pitch));
    tmp.set(c.x, c.y + 2.1, c.z);
    const dist = 7.2 + Math.abs(c.speed) * 0.07;
    const hit = world.raycast(tmp.x, tmp.y, tmp.z, -fwd.x, -fwd.y, -fwd.z, dist);
    camera.position.copy(tmp).addScaledVector(fwd, -(hit ? Math.max(1.2, hit.t - 0.3) : dist));
    camera.position.y = Math.max(camera.position.y, map.height(camera.position.x, camera.position.z) + 0.4, 0.6);
    camera.lookAt(tmp2.copy(tmp).addScaledVector(fwd, 12));
    camera.position.x += (Math.random() - 0.5) * shake * 0.25;
    camera.position.y += (Math.random() - 0.5) * shake * 0.25;
    fov += Math.min(10, Math.abs(c.speed) * 0.45);
  } else if (s === ST.GROUND || s === ST.GULAG || s === ST.DOWNED) {
    const def = weaponStats(gun.id, gun.att ?? []);
    if (local.ads && def) fov = (2 * Math.atan(Math.tan((BASE_FOV * DEG) / 2) / def.zoom)) / DEG;
    else if (local.tacT > 0) fov += 9; else if (local.sprint || local.slideT > 0) fov += 6;
    G.bobT = (G.bobT ?? 0) + dt * (local.sprint ? 11.5 : 8.5) * (b.onGround && Math.hypot(b.vx, b.vz) > 1.2 && !local.ads ? 1 : 0);
    const bob = Math.sin(G.bobT) * (local.tacT > 0 ? 0.045 : local.sprint ? 0.036 : 0.022);
    G.landDip = Math.max(0, (G.landDip ?? 0) - dt * 0.55);
    camera.position.set(b.x + Math.cos(local.yaw) * local.lean * 0.42, local.eyeY(dt) + bob - G.landDip, b.z - Math.sin(local.yaw) * local.lean * 0.42);
    camera.rotation.set(
      local.pitch + gun.kick + (Math.random() - 0.5) * shake * 0.07,
      local.yaw + gun.kickYaw + (Math.random() - 0.5) * shake * 0.07,
      s === ST.DOWNED ? 0.14 : local.vault ? 0.1 : local.slideT > 0 ? 0.085 : -local.lean * 0.16 + Math.sin(G.bobT * 0.5) * 0.006,
    );
    gun.fovKick = Math.max(0, gun.fovKick - dt * 9);
    fov += gun.fovKick;
  } else if (s === ST.PLANE) {
    const info = G.plane, k = Math.max(0, (t + G.offset) / info.dur);
    tmp.set(info.from[0] + (info.to[0] - info.from[0]) * k, info.from[1], info.from[2] + (info.to[2] - info.from[2]) * k);
    b.x = tmp.x; b.y = tmp.y; b.z = tmp.z;
    const pitch = Math.max(-1.2, Math.min(0.2, local.pitch));
    camera.position.set(tmp.x + Math.sin(local.yaw) * Math.cos(pitch) * 46, tmp.y + 6 - Math.sin(pitch) * 46, tmp.z + Math.cos(local.yaw) * Math.cos(pitch) * 46);
    camera.lookAt(tmp.x, tmp.y + 3, tmp.z);
  } else if (s === ST.FREEFALL || s === ST.CHUTE) {
    fov += 8;
    const pitch = Math.max(-1.25, Math.min(0.35, local.pitch));
    fwd.set(-Math.sin(local.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(local.yaw) * Math.cos(pitch));
    tmp.set(b.x, b.y + (s === ST.CHUTE ? 2.2 : 1.2), b.z);
    const dist = s === ST.CHUTE ? 9 : 6.5;
    camera.position.copy(tmp).addScaledVector(fwd, -dist);
    camera.position.y += 1.4;
    const ground = map.height(camera.position.x, camera.position.z) + 0.4;
    camera.position.y = Math.max(camera.position.y, ground, 0.6);
    camera.lookAt(tmp2.copy(tmp).addScaledVector(fwd, 8));
    if (s === ST.FREEFALL) {
      camera.position.x += (Math.random() - 0.5) * 0.05;
      camera.position.y += (Math.random() - 0.5) * 0.05;
    }
  } else {
    if (G.freeCam) {
      G.freePos ??= camera.position.clone();
      const sp = 28 * dt, fx = -Math.sin(local.yaw), fz = -Math.cos(local.yaw);
      if (input.down('KeyW')) { G.freePos.x += fx * sp; G.freePos.z += fz * sp; }
      if (input.down('KeyS')) { G.freePos.x -= fx * sp; G.freePos.z -= fz * sp; }
      if (input.down('KeyA')) { G.freePos.x += fz * sp; G.freePos.z -= fx * sp; }
      if (input.down('KeyD')) { G.freePos.x -= fz * sp; G.freePos.z += fx * sp; }
      if (input.down('Space')) G.freePos.y += sp;
      if (input.down('ShiftLeft')) G.freePos.y -= sp;
      camera.position.copy(G.freePos);
      camera.lookAt(G.freePos.x + fx * 10, G.freePos.y + Math.sin(local.pitch) * 10, G.freePos.z + fz * 10);
      return;
    }
    // spectating: follow the target from behind, or circle the spot where we fell
    const target = G.view && entities.actors.get(G.view);
    let yaw;
    if (target) { tmp.set(target.x, target.y + 1.4, target.z); yaw = target.yaw; }
    else { tmp.set(...(G.deathPos ?? [b.x, b.y, b.z])); tmp.y += 1; yaw = t * 0.25; }
    fwd.set(Math.sin(yaw), 0.42, Math.cos(yaw)).normalize();
    const hit = world.raycast(tmp.x, tmp.y, tmp.z, fwd.x, fwd.y, fwd.z, 6);
    camera.position.copy(tmp).addScaledVector(fwd, hit ? Math.max(0.6, hit.t - 0.3) : 6);
    camera.lookAt(tmp);
  }
  const next = camera.fov + (fov - camera.fov) * Math.min(1, dt * 13);
  if (Math.abs(next - camera.fov) > 0.01) {
    camera.fov = next;
    camera.updateProjectionMatrix();
  }
}

function updateHud(dt, t, inGas, firstPerson) {
  const me = G.me, b = local.body, s = local.state;
  const def = weaponStats(gun.id, gun.att ?? []);
  const scoped = firstPerson && local.ads && def?.scope && !gun.reloadUntil && camera.fov < 30;
  G.scoped = !!scoped;
  hud.set('scope', scoped ? 'display:block' : 'display:none', 'style');
  hud.show('reddot', firstPerson && local.ads && vm.t.ads > 0.85 && !!def && !def.scope && def.cls !== 'SHOTGUN' && !gun.reloadUntil && s !== ST.DOWNED);
  hud.vitals(me, gun);
  hud.show('vitals', s !== ST.DEAD && s !== ST.GULAG_WAIT);
  hud.show('weapon', firstPerson || !!G.car);
  if (G.car) {
    const c = cars.list[G.car.id];
    hud.vehicle(CAR_NAMES[c.type], Math.round(Math.abs(c.speed) * 3.6), Math.ceil((c.hp / CAR.hp) * 100));
  }
  hud.zoneText(G.zone, inGas);
  hud.contract(G.contract, b);
  if (def) {
    const spread = (local.ads ? def.adsSpread : def.spread) + gun.bloom * (local.ads ? 0.25 : 1);
    hud.crosshair(Math.max(3, (Math.tan(spread * DEG) * innerHeight * 0.5) / Math.tan((camera.fov * DEG) / 2)), firstPerson && !scoped && s !== ST.DOWNED && !(local.ads && def.cls !== 'SHOTGUN') && !local.sprint);
  } else hud.crosshair(8, false);

  // contextual prompt and progress bars
  const it = G.dead || G.car ? null : G.interaction; // in a car the hint is in the corner
  hud.prompt(it && !G.holding && !G.overlay ? `<kbd>F</kbd>${it.label}` : G.targeting ? `${input.touchMode ? 'Tap FIRE' : 'Click'} to call in the ${STREAKS[G.targeting]} · <b>3</b> cancels` : '');
  if (s === ST.DOWNED && me.rev > 0) hud.progress(me.revBy ? `${me.revBy} IS REVIVING YOU` : 'REVIVING', me.rev);
  else if (G.holding?.type === 'revive') hud.progress('REVIVING', (t - G.holding.start) / PLAYER.reviveTime);
  else if (gun.reloadUntil && def) hud.progress('RELOADING', (t - gun.reloadStart) / def.reload);
  else if (me.plate > 0) hud.progress('PLATING', 1 - me.plate / PLAYER.plateTime);
  else hud.progress(null);

  // drop, parachute and gulag banner
  let drop = '';
  const alt = Math.max(0, Math.round(b.y - Math.max(0, map.height(b.x, b.z))));
  const jumpWord = input.touchMode ? 'TAP JUMP' : 'SPACE';
  if (s === ST.PLANE) drop = (t + G.offset) / G.plane.dur > 0.08 ? `<big>${jumpWord}</big>TO JUMP` : 'APPROACHING ' + (MAPS[G.mapId]?.name ?? 'KESTREL ISLAND');
  else if (s === ST.FREEFALL) drop = `<big>${alt} m</big>${alt < 175 ? `${jumpWord} OPENS THE CHUTE` : 'LOOK DOWN TO DIVE'}`;
  else if (s === ST.CHUTE) drop = `<big>${alt} m</big>`;
  else if (s === ST.DOWNED) drop = `DOWNED · ${me.downHp}`;
  else if (s === ST.GULAG && G.gul) {
    const [gt, mine, theirs] = G.gul;
    if (gt < 3) drop = `<big>${Math.ceil(3 - gt)}</big>GET READY`;
    else if (gt < 4.2) drop = '<big>FIGHT</big>';
    else if (gt > 26) drop = `FLAG IS LIVE · YOU ${Math.round((mine / 3) * 100)}% · ENEMY ${Math.round((theirs / 3) * 100)}%`;
  }
  hud.set('drophud', drop, 'innerHTML');

  // world markers
  hud.beginMarkers();
  const dist = (p) => Math.round(Math.hypot(p.x - b.x, p.z - b.z));
  const mates = [];
  for (const [id, name, , , st, , , x, z, y] of G.squad) {
    if (id === G.myId || st === ST.DEAD || st === ST.GULAG_WAIT) continue;
    if (G.car && cars.list[G.car.id].seats.includes(id)) continue; // riding with you
    const a = entities.actors.get(id);
    tmp.set(a?.x ?? x, (a?.y ?? y) + 2.15, a?.z ?? z);
    mates.push({ x: tmp.x, z: tmp.z, color: '#5fe0c8' });
    const down = st === ST.DOWNED;
    hud.marker(camera, tmp, down ? `✚ ${name} ${dist(tmp)}m` : `${name} ${dist(tmp)}m`, down ? '#ff4d3d' : '#5fe0c8', down || dist(tmp) > 40);
  }
  G.pings = G.pings.filter((p) => p.until > t);
  for (const p of G.pings) hud.marker(camera, p.p, `${p.label} ${dist(p.p)}m`, p.color, true);
  const k = G.contract;
  if (k) {
    tmp.set(k[1], Math.max(0, map.height(k[1], k[2])) + 2.2, k[2]);
    hud.marker(camera, tmp, `${k[0].toUpperCase()} ${dist(tmp)}m`, '#f4c13d', true);
  }
  for (const [x, y, z] of map.buyStations) {
    tmp.set(x, y + 3.5, z);
    if (dist(tmp) < 60) hud.marker(camera, tmp, `BUY ${dist(tmp)}m`, '#6fe37a', false);
  }
  for (const d of entities.drops) {
    if (d.used) continue;
    tmp.set(d.x, d.y + 2.6, d.z);
    if (dist(tmp) < 300) hud.marker(camera, tmp, `LOADOUT ${dist(tmp)}m`, '#ff5a48', true);
  }
  if (s === ST.GULAG && G.gul?.[0] > 26) {
    const g = nearestGulag(b);
    hud.marker(camera, tmp.set(g.flag[0], g.flag[1] + 1.5, g.flag[2]), 'CAPTURE', '#f4c13d', true);
  }
  if (G.targeting) hud.marker(camera, aimPoint(280, tmp2), 'STRIKE TARGET', '#ff4d3d', false);
  hud.endMarkers();

  // compass, minimap and tactical map
  const objective = k ? { x: k[1], z: k[2], r: k[0] === 'recon' ? 7 : 10 } : null;
  const marks = [...mates, ...G.pings.map((p) => ({ x: p.p.x, z: p.p.z, color: p.color }))];
  if (objective) marks.push({ ...objective, color: '#f4c13d' });
  const view = s === ST.DEAD || s === ST.GULAG_WAIT ? camera.position : b;
  const yaw = s === ST.DEAD || s === ST.GULAG_WAIT ? camera.rotation.y : local.yaw;
  hud.compass(yaw, view, marks);
  G.mapAcc += dt;
  if (G.mapAcc > 0.033) {
    G.mapAcc = 0;
    const state = {
      pos: view, yaw, zone: G.zone, redZone: G.redZone, buys: map.buyStations, contracts: [...entities.contracts.values()], drops: entities.drops,
      uav: G.uav && t < G.uav.until ? G.uav.pts : [], pings: G.pings.map((p) => ({ x: p.p.x, z: p.p.z, color: p.color })), objective, mates,
      plane: s === ST.PLANE ? [b.x, b.y, b.z] : null, planeFrom: G.plane.from, planeTo: G.plane.to,
      // parked cars and your squad's; an enemy's car stays off the map
      cars: cars.list.filter((c) => !c.dead && c.id !== G.car?.id && c.seats.every((id) => !id || entities.roster.get(id)?.squad === G.squadId))
        .map((c) => ({ x: c.x, z: c.z, yaw: c.yaw, used: c.seats.some((id) => id) })),
    };
    hud.minimap(state);
    if (G.overlay === 'map') hud.bigMap(state);
  }
  hud.show('minimapwrap', s !== ST.GULAG);
  hud.update(dt, camera, b, local.yaw);
  hud.damageVignette(s === ST.DOWNED ? 30 : s === ST.DEAD || s === ST.GULAG_WAIT ? 150 : me.hp, inGas);

  // pointer lock hint (the blocked-frame explanation steps aside after a while)
  if (input.lockFailed) G.lockHintT = (G.lockHintT ?? 0) + dt;
  const hint = !input.touchMode && !input.locked && !G.overlay && !G.dead && !(input.lockFailed && G.lockHintT > 14);
  hud.show('lockhint', hint);
  if (hint) hud.set('lockhint', input.lockFailed ? 'Mouse lock is blocked in this frame: move the mouse or use the arrow keys to look. Open the game in a new tab for full control.' : 'CLICK TO TAKE CONTROL');
}

const nearestGulag = (p) => map.gulags.reduce((a, g) => (Math.abs(g.cx - p.x) < Math.abs(a.cx - p.x) ? g : a));

const footing = () => surfaceAt(map, local.body.x, local.body.y, local.body.z);
const moveCtx = {
  onStep: (loud) => sound.step(null, footing(), loud),
  onJump: () => sound.step(null, footing(), 1.4),
  onSlide: () => sound.step(null, footing(), 2.2),
  onLand: (speed) => { sound.step(null, footing(), Math.min(2.6, speed * 0.16)); vm.land(speed); G.landDip = Math.min(0.22, 0.05 + speed * 0.012); },
  onFall: (speed) => { G.pendingFall = r2(speed); effects.shake = Math.max(effects.shake, 0.4); },
};

function gameFrame(dt, t) {
  const me = G.me;
  if (!me) {
    camera.position.set(G.plane.from[0] * 0.9, 250, G.plane.from[2] * 0.9);
    camera.lookAt(0, 0, 0);
    env.update(dt, t, camera, camera.position, false);
    return;
  }
  const lookOk = !G.overlay && !G.dead && (input.locked || input.lockFailed);
  if (lookOk) {
    const zoom = Math.tan((BASE_FOV * DEG) / 2) / Math.tan((Math.min(camera.fov, BASE_FOV) * DEG) / 2);
    local.look(input.dx, input.dy, settings.sens * (local.ads ? settings.adsSens : 1), zoom);
    // Fair touch aim assist: gentle rotational pull only while ADS, capped by setting.
    if (input.touchMode && local.ads && settings.aimAssist > 0 && entities?.actors) {
      let best = null, bestScore = 0.09;
      for (const a of entities.actors.values()) {
        if (a.id === G.myId || entities.roster.get(a.id)?.squad === G.squadId || a.state !== ST.GROUND) continue;
        const dx = a.x - local.body.x, dz = a.z - local.body.z, dist = Math.hypot(dx, dz);
        if (dist < 3 || dist > 90) continue;
        const want = Math.atan2(-dx, -dz);
        const err = Math.atan2(Math.sin(want - local.yaw), Math.cos(want - local.yaw));
        if (Math.abs(err) < bestScore) { bestScore = Math.abs(err); best = err; }
      }
      if (best !== null) local.yaw += best * Math.min(1, dt * 5) * settings.aimAssist * 0.55;
    }
    if (input.lockFailed && input.edge) local.yaw -= input.edge * dt * 2.2;
  }
  if (!G.overlay) {
    const turn = (input.down('ArrowLeft') ? 1 : 0) - (input.down('ArrowRight') ? 1 : 0);
    const tilt = (input.down('ArrowUp') ? 1 : 0) - (input.down('ArrowDown') ? 1 : 0);
    local.yaw += turn * dt * 2.4;
    local.pitch = Math.max(-1.5, Math.min(1.5, local.pitch + tilt * dt * 1.6));
  }
  handleKeys();
  if (G.screen !== 'game') return;

  const s = local.state;
  const movable = !G.lost && (s === ST.FREEFALL || s === ST.CHUTE || s === ST.GROUND || s === ST.DOWNED || s === ST.GULAG);
  const serverTime = t + G.offset;
  driveCar(dt);
  // other people's cars trail by the same delay as their soldiers
  cars.update(dt, serverTime - INTERP);
  if (G.car) {
    const c = cars.list[G.car.id], b = local.body;
    [b.x, b.y, b.z] = seatPos(c, G.car.seat);
    b.vx = b.vy = b.vz = 0;
    b.onGround = true;
    // keep the view where you put it relative to the car, and settle it behind after a moment
    local.yaw += Math.atan2(Math.sin(c.yaw - G.carYaw), Math.cos(c.yaw - G.carYaw));
    G.carYaw = c.yaw;
    G.camIdle = lookOk && (input.dx || input.dy) ? 0 : G.camIdle + dt;
    if (G.camIdle > 1.2 && Math.abs(c.speed) > 2) {
      const d = c.yaw + Math.PI - local.yaw, k = Math.min(1, dt * 2.5);
      local.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * k;
      local.pitch += (-0.2 - local.pitch) * k;
    }
  } else if (movable) {
    const g = s === ST.GULAG ? nearestGulag(local.body) : null;
    if (G.zip) {
      G.zip.t += dt / 4;
      const k = Math.min(1, G.zip.t), [fx, fy, fz] = G.zip.from, [tx, ty, tz] = G.zip.to;
      local.body.x = fx + (tx - fx) * k; local.body.y = fy + (ty - fy) * k - Math.sin(k * Math.PI) * 2; local.body.z = fz + (tz - fz) * k;
      local.body.vx = local.body.vy = local.body.vz = 0;
      if (k >= 1) G.zip = null;
    } else local.update(dt, input, Object.assign(moveCtx, {
      control: !G.overlay,
      ads: !G.overlay && !G.targeting && input.down('Mouse2') && me.plate === 0,
      weapon: gun.id,
      plating: me.plate > 0,
      busy: t < gun.noSprintUntil, perk: me.perk, stunned: me.stunned > 0, bagSpeed: 1 - 0.07 * Math.min(1, (me.bagUsed ?? 0) / Math.max(1, me.bagCap ?? 8)),
      bounds: g ? [g.cx - 13.5, g.cx + 13.5, g.cz - 9.5, g.cz + 9.5] : null,
    }));
    if (!g) cars.collide(local.body);
  }
  if (movable) {
    G.mvAcc += dt;
    if (G.mvAcc >= 1 / 30 || local.landed) {
      G.mvAcc = 0;
      const b = local.body;
      const msg = { t: 'mv', seq: local.seq, p: [r2(b.x), r2(b.y), r2(b.z)], yaw: r3(local.yaw), pitch: r3(local.pitch), fl: local.flags() };
      if (G.car?.seat === 0) {
        const c = cars.list[G.car.id];
        msg.car = [r2(c.x), r2(c.y), r2(c.z), r3(c.yaw), r2(c.speed), r2(c.steer)];
        if (G.carHit) { msg.hit = r2(G.carHit); G.carHit = 0; }
      }
      if (local.state === ST.CHUTE) msg.chute = 1;
      if (local.state === ST.GROUND && (me.st === ST.FREEFALL || me.st === ST.CHUTE)) msg.land = 1;
      if (G.pendingFall && local.state === ST.GROUND) { msg.fall = G.pendingFall; G.pendingFall = 0; }
      send(msg);
    }
  }

  // recoil settles back
  const settle = Math.min(1, dt * 9);
  gun.kick -= gun.kick * settle;
  gun.kickYaw -= gun.kickYaw * settle;
  updateCamera(dt, t);
  camera.updateMatrixWorld();
  updateFire(dt);

  const st = local.state;
  const firstPerson = !G.car && (st === ST.GROUND || st === ST.GULAG || st === ST.DOWNED);
  selfSoldier.root.visible = st === ST.FREEFALL || st === ST.CHUTE;
  if (selfSoldier.root.visible) {
    const b = local.body;
    selfSoldier.root.position.set(b.x, b.y, b.z);
    selfSoldier.root.rotation.y = local.yaw;
    selfSoldier.pose(dt, { state: st, pitch: 0, speed: 0 });
  }
  entities.setPlane(G.plane, serverTime, dt);
  G.renderTime = serverTime - INTERP;
  entities.lodScale = Math.tan((camera.fov * DEG) / 2) / Math.tan((BASE_FOV * DEG) / 2);
  entities.update(dt, G.renderTime, camera.position, sound.listener);

  const z = G.zone;
  const inGas = !!z && z[6] >= 0 && st !== ST.GULAG && st !== ST.PLANE && st !== ST.DEAD && st !== ST.GULAG_WAIT && Math.hypot(local.body.x - z[0], local.body.z - z[1]) > z[2];
  if (z) effects.setZone(z[0], z[1], z[2], z[6] >= 0);
  env.update(dt, t, camera, firstPerson ? camera.position : tmp2.set(local.body.x, local.body.y, local.body.z), inGas);

  sound.listener.x = camera.position.x;
  sound.listener.z = camera.position.z;
  sound.listener.yaw = camera.rotation.y;
  const planeNear = st === ST.PLANE ? 1 : 0;
  sound.loops(st === ST.FREEFALL ? 1 : st === ST.CHUTE ? 0.4 : 0.08, planeNear, inGas ? 1 : 0);
  const indoor = st === ST.GROUND && footing() === 'floor' ? 1 : 0;
  sound.setIndoor(indoor);
  sound.ambience(dt, indoor ? 0.15 : 1);
  engineSounds();

  const b = local.body;
  vm.update(dt, {
    ads: local.ads, sprint: local.sprint, speed: Math.hypot(b.vx, b.vz), grounded: b.onGround,
    reload: gun.reloadUntil ? Math.min(1, (t - gun.reloadStart) / (weaponStats(gun.id, gun.att ?? [])?.reload ?? 1)) : null,
    plating: me.plate > 0, dx: lookOk ? input.dx : 0, dy: lookOk ? input.dy : 0, camera,
  });
  updateHud(dt, t, inGas, firstPerson);
}

const QA_CAM = params.has('cam') ? params.get('cam').split(',').map(Number) : null;
function menuFrame(dt, t) {
  if (QA_CAM && QA_CAM.length === 6 && QA_CAM.every(Number.isFinite)) {
    camera.position.set(QA_CAM[0], QA_CAM[1], QA_CAM[2]);
    camera.lookAt(QA_CAM[3], QA_CAM[4], QA_CAM[5]);
    if (camera.fov !== 68) { camera.fov = 68; camera.updateProjectionMatrix(); }
    env.update(dt, t, camera, tmp2.copy(camera.position), false);
    return;
  }
  if (G.screen !== 'end') {
    const a = t * 0.028 + 0.6;
    camera.position.set(Math.cos(a) * 250, 92 + Math.sin(t * 0.07) * 14, Math.sin(a) * 250);
    camera.lookAt(0, 6, 0);
    if (camera.fov !== 55) { camera.fov = 55; camera.updateProjectionMatrix(); }
  } else camera.rotation.y += dt * 0.04;
  env.update(dt, t, camera, tmp2.set(0, 8, 0), false);
}

let last = now(), frames = 0, fpsT = 0, slow = 0, uptime = 0, pingT = 0;
function frame() {
  requestAnimationFrame(frame);
  const t = now();
  const raw = t - last;
  let dt = Math.min(0.1, Math.max(0.0005, raw));
  last = t;
  frames++;
  fpsT += raw;
  uptime += raw;
  if (fpsT >= 1) {
    const fps = Math.round(frames / fpsT);
    frames = 0;
    fpsT = 0;
    $('fps').textContent = `${fps} FPS${G.ping !== undefined ? ` · ${G.ping} ms` : ''}`;
    // step quality down when auto mode cannot hold a playable frame rate
    slow = fps < 34 && !document.hidden ? slow + 1 : 0;
    if (settings.quality === 'auto' && slow >= 3 && level > 0 && uptime > 6) {
      slow = 0;
      applyQuality(level - 1);
    }
  }
  if ((pingT += raw) > 2) { pingT = 0; send({ t: 'latency', at: performance.now() }); }

  if (G.screen !== 'game') { // menu preview at 30fps: UI stays responsive, GPU rests
    frame._menuAcc = (frame._menuAcc ?? 0) + raw;
    if (frame._menuAcc < 1 / 30) { input.endFrame(); return; }
    dt = Math.min(0.1, frame._menuAcc); frame._menuAcc = 0;
  }
  if (G.screen === 'game') gameFrame(dt, t);
  else menuFrame(dt, t);
  built.birds?.update(t);
  built.graphics?.update(t, camera, env.night ? 1 : 0);
  effects.setScale((renderer.domElement.height / 2) / Math.tan((camera.fov * DEG) / 2));
  effects.update(dt, t, camera.position);
  built.grass.update(t, camera.position.y - map.height(camera.position.x, camera.position.z) < 40 ? camera.position : tmp2.set(1e5, 0, 1e5));

  const st = local.state;
  const showGun = G.screen === 'game' && !!G.me && !G.car && (st === ST.GROUND || st === ST.GULAG) && !G.scoped;
  if (level >= 2 && composer && (G.screen === 'game' || params.has('cam'))) {
    vmPass.enabled = showGun;
    composer.render(dt);
  } else {
    renderer.render(scene, camera);
    if (showGun) {
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(vm.scene, vm.camera);
      renderer.autoClear = true;
    }
  }
  input.endFrame();
}

boot().catch((err) => {
  console.error(err);
  $('loadtext').textContent = 'Could not start the game: ' + err.message + ' (WebGL2 is required).';
});
