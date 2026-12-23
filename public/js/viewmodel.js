// First-person arms and weapon, rendered in their own scene so they never clip into walls.
import * as THREE from 'three';
import { viewParts, rig } from './models.js';
import { makeModel, solveLimb, rollTo, slimFingers } from './rig.js';
import { flashTexture, puffTexture } from './textures.js';
import { plateViewMesh } from './props.js';
import { SUN_DIR } from './scene.js';
import { RARITY } from '../../shared/config.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const approach = (v, target, rate, dt) => v + (target - v) * Math.min(1, rate * dt);
const ramp = (k, a, b) => Math.max(0, Math.min(1, (k - a) / (b - a)));
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Per-weapon finish: tint multiplies the vertex colours, camo colours are blended
// in procedurally (the merged gun geometry has no UVs, so a texture map cannot work).
const SKIN = {
  pistol: { tint: 0xd8dde3, camo: [0x3a4048, 0x22262c], metal: 0.78, rough: 0.34, env: 1.25 },
  smg: { tint: 0xf2e3c8, camo: [0x8a764f, 0x5c4c30], metal: 0.62, rough: 0.46, env: 1.0 },
  ar: { tint: 0xffffff, camo: [0x4a5238, 0x2c3122], metal: 0.7, rough: 0.4, env: 1.15 },
  lmg: { tint: 0xe6e0cc, camo: [0x565038, 0x33301f], metal: 0.66, rough: 0.48, env: 1.0 },
  autosg: { tint: 0xe8c9a8, camo: [0x4a3a28, 0x2c2118], metal: 0.62, rough: 0.46, env: 1.0 },
  burst: { tint: 0xe8f0e2, camo: [0x3d4a34, 0x232b1e], metal: 0.7, rough: 0.4, env: 1.15 },
  tacsmg: { tint: 0xd8dde3, camo: [0x2c3138, 0x171a1e], metal: 0.66, rough: 0.42, env: 1.05 },
  dmr: { tint: 0xe2e8d8, camo: [0x4c5238, 0x2c301f], metal: 0.72, rough: 0.38, env: 1.2 },
  shotgun: { tint: 0xf5ddc4, camo: [0x6e4a2a, 0x45301c], metal: 0.58, rough: 0.5, env: 0.95 },
  sniper: { tint: 0xdfe8f2, camo: [0x44586a, 0x27333f], metal: 0.74, rough: 0.36, env: 1.3 },
};

// PBR-ish clone of the shared gun material: the world copies keep the cheap shared
// material, only the gun in your face gets clearcoat, env intensity and camo.
function viewGunMaterial(id, rarity) {
  const skin = SKIN[id] ?? SKIN.ar;
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    metalness: Math.min(0.92, skin.metal + rarity * 0.03),
    roughness: Math.max(0.24, skin.rough - rarity * 0.025),
    envMapIntensity: skin.env + rarity * 0.14,
    clearcoat: 0.1 + rarity * 0.13,
    clearcoatRoughness: 0.42,
    emissive: new THREE.Color(RARITY[rarity]?.color ?? '#000000'),
    emissiveIntensity: rarity >= 3 ? 0.055 : rarity === 2 ? 0.022 : 0,
  });
  mat.color.set(skin.tint).lerp(new THREE.Color(RARITY[rarity]?.color ?? '#ffffff'), rarity * 0.055);
  const camoA = new THREE.Color(skin.camo[0]), camoB = new THREE.Color(skin.camo[1]);
  const strength = 0.17 + rarity * 0.085;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCamoA = { value: camoA };
    sh.uniforms.uCamoB = { value: camoB };
    sh.uniforms.uCamoK = { value: strength };
    sh.vertexShader = 'varying vec3 vLocal;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vLocal = position;');
    sh.fragmentShader = `varying vec3 vLocal; uniform vec3 uCamoA; uniform vec3 uCamoB; uniform float uCamoK;
      float btHash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      float btNoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(btHash(i), btHash(i + vec3(1,0,0)), f.x), mix(btHash(i + vec3(0,1,0)), btHash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(btHash(i + vec3(0,0,1)), btHash(i + vec3(1,0,1)), f.x), mix(btHash(i + vec3(0,1,1)), btHash(i + vec3(1,1,1)), f.x), f.y), f.z); }\n`
      + sh.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          float btN = btNoise(vLocal * vec3(26.0, 34.0, 9.0)) * 0.65 + btNoise(vLocal * vec3(70.0, 90.0, 26.0)) * 0.35;
          float btCamo = smoothstep(0.44, 0.64, btN) * uCamoK;
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(uCamoA, uCamoB, smoothstep(0.25, 0.9, btN)), btCamo);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor + (btN - 0.5) * 0.22 + btCamo * 0.18, 0.12, 0.95);`);
  };
  mat.customProgramCacheKey = () => 'bt-view-gun';
  return mat;
}

// scope / reflex glass: radial tint, a glint streak that moves with sway, optional dot
const lensUniforms = { uGlint: { value: 0 }, uDot: { value: 0 }, uAds: { value: 0 } };
const lensMaterial = new THREE.ShaderMaterial({
  uniforms: lensUniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `varying vec2 vUv; uniform float uGlint; uniform float uDot; uniform float uAds;
    void main(){ vec2 c = vUv - 0.5; float r = length(c) * 2.0;
      vec3 col = mix(vec3(0.05, 0.16, 0.24), vec3(0.35, 0.72, 0.85), smoothstep(1.0, 0.1, r));
      float streak = smoothstep(0.16, 0.0, abs(c.x + c.y * 0.7 - uGlint)) * (0.35 + uAds * 0.5);
      col += streak * vec3(0.7, 0.85, 0.95);
      float a = 0.34 + smoothstep(0.72, 1.0, r) * 0.5 + streak * 0.35;
      if (uDot > 0.5) { float d = smoothstep(0.055, 0.02, r); col = mix(col, vec3(1.0, 0.16, 0.1), d); a = max(a * 0.55, d); }
      gl_FragColor = vec4(col, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const lensGeo = new THREE.CircleGeometry(1, 28);
const lensRingGeo = new THREE.TorusGeometry(1, 0.09, 8, 28);
const ringMaterial = new THREE.MeshStandardMaterial({ color: 0x1d2024, metalness: 0.75, roughness: 0.38, envMapIntensity: 1.1 });
const actionMaterial = new THREE.MeshStandardMaterial({ color: 0x2b2f35, metalness: 0.85, roughness: 0.3, envMapIntensity: 1.25 });
const pumpMaterial = new THREE.MeshStandardMaterial({ color: 0x5a3d22, metalness: 0.05, roughness: 0.82, envMapIntensity: 0.5 });

// glove / sleeve overlays, unit geometry scaled into forearm-bone space
const cuffGeo = new THREE.CylinderGeometry(1, 1.1, 1, 14, 1, true);
const strapGeo = new THREE.TorusGeometry(1, 0.075, 8, 22);
const watchGeo = new THREE.CylinderGeometry(1, 1, 0.34, 18);
const strapMaterial = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, metalness: 0.15, roughness: 0.85, side: THREE.DoubleSide });
const stitchMaterial = new THREE.MeshStandardMaterial({ color: 0x8a764f, metalness: 0.05, roughness: 0.9 });
const watchMaterial = new THREE.MeshStandardMaterial({ color: 0x14181d, metalness: 0.6, roughness: 0.35, envMapIntensity: 1.2 });
const SLEEVES = [0x3a3d2c, 0x4a4030, 0x2e333b, 0x38302a];

// direction from each hand back to its shoulder, and where the elbow pushes out to
const ARMS = {
  R: { long: V(0.2, -0.46, 0.86), pistol: V(0.3, -0.5, 0.81), pole: V(0.6, -0.55, 0.2), thumb: V(-0.25, 1, -0.45) },
  L: { long: V(-0.5, -0.52, 0.69), pistol: V(-0.45, -0.5, 0.74), pole: V(-0.55, -0.65, 0), thumb: V(-0.3, 0.45, -0.85) },
};
// how far out each gun is held while aiming
const AIM_Z = { pistol: -0.68, shotgun: -0.54, sniper: -0.52 };
const _t = new THREE.Vector3(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _w = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class ViewModel {
  constructor(environment) {
    this.scene = new THREE.Scene();
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.55;
    this.camera = new THREE.PerspectiveCamera(56, 1, 0.01, 10);
    this.sun = new THREE.DirectionalLight(0xffe9c8, 2.1);
    // soft fill from over the player's shoulder keeps the weapon's shape readable
    const fill = new THREE.DirectionalLight(0xbfd4ff, 0.9);
    fill.position.set(-0.6, 0.5, 1);
    this.scene.add(this.sun, fill, new THREE.HemisphereLight(0xcfe0ff, 0x6b5c48, 1.3));
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.holder = new THREE.Group();
    this.root.add(this.holder);

    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.visible = false;
    this.holder.add(this.flash);
    this.flashCore = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), color: 0xfff6dd, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flashCore.visible = false;
    this.holder.add(this.flashCore);
    this.flashLight = new THREE.PointLight(0xffb860, 0, 2.4, 2);
    this.holder.add(this.flashLight);

    // pooled ejected brass, simulated in view space so it arcs past the camera
    // instead of being glued to the kicking gun
    this.shellGeo = new THREE.CylinderGeometry(0.0042, 0.0048, 0.021, 8);
    this.shotShellGeo = new THREE.CylinderGeometry(0.0072, 0.0072, 0.034, 10);
    this.brassMat = new THREE.MeshStandardMaterial({ color: 0xd8a84a, metalness: 0.92, roughness: 0.24, envMapIntensity: 1.5, emissive: 0x3a2405, emissiveIntensity: 0.6 });
    this.shotShellMat = new THREE.MeshStandardMaterial({ color: 0xb03024, metalness: 0.1, roughness: 0.55, envMapIntensity: 0.7 });
    this.shells = Array.from({ length: 24 }, () => {
      const m = new THREE.Mesh(this.shellGeo, this.brassMat);
      m.visible = false;
      m.frustumCulled = false;
      this.scene.add(m);
      return { m, t: 0, life: 0, vel: new THREE.Vector3(), spin: new THREE.Vector3() };
    });
    this.shellI = 0;
    this.shellDelay = 0;

    // pooled muzzle smoke wisps, also in view space
    const puff = puffTexture();
    this.smoke = Array.from({ length: 16 }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, color: 0xa8adb0, transparent: true, opacity: 0, depthWrite: false }));
      s.visible = false;
      this.scene.add(s);
      return { s, t: 0, life: 0, vel: new THREE.Vector3(), grow: 0, spin: 0 };
    });
    this.smokeI = 0;

    this.plateMesh = plateViewMesh();
    this.plateMesh.visible = false;
    this.root.add(this.plateMesh);

    this.palette = 0;
    this.weapon = null;
    this.parts = null;
    this.arms = null;
    this.gunGroup = new THREE.Group();
    this.holder.add(this.gunGroup);
    // kick / kickRot / camKick are spring states (position + velocity) so recoil
    // snaps back with a slight overshoot instead of easing out flat
    this.t = { ads: 0, sprint: 0, raise: 0, kick: 0, kickV: 0, kickRot: 0, kickRotV: 0, camKick: 0, camKickV: 0, camRoll: 0, camRollV: 0, flash: 0, throwT: 0, meleeT: 0, inspectT: 0, swayX: 0, swayY: 0, bob: 0, plate: 0, land: 0, cycle: 0, cycleDur: 0.06 };
    this.gunMat = null;
    this.action = null;
    this.lens = null;
  }

  buildArms() {
    this.arms?.mesh.skeleton.dispose();
    const a = makeModel(this.palette, rig.armGeo);
    const root = new THREE.Group();
    root.rotation.y = Math.PI;
    root.scale.setScalar(rig.scale);
    root.add(a.model);
    a.mesh.frustumCulled = false;
    for (const s of ['L', 'R']) for (const f of ['Pinky1', 'Middle1', 'Index1', 'Thumb1']) a.bones[f + s].scale.setScalar(0.5);
    slimFingers(a.bones);
    const rest = Object.values(a.bones).map((b) => ({ b, p: b.position.clone(), q: b.quaternion.clone() }));
    // arm length, shoulder to palm, at rest
    this.root.position.set(0, 0, 0);
    root.updateMatrixWorld(true);
    const len = {};
    for (const s of ['L', 'R']) {
      const up = a.bones['UpperArm' + s].getWorldPosition(V(0, 0, 0)), el = a.bones['LowerArm' + s].getWorldPosition(V(0, 0, 0));
      len[s] = up.distanceTo(el) + el.distanceTo(a.bones['LowerArm' + s].localToWorld(rig.palm[s].clone()));
    }
    this.arms = { root, mesh: a.mesh, bones: a.bones, rest, len };
    this.addGloveDetail(a.bones);
  }

  // sleeve cuff, wrist strap and (left wrist) a watch, parented to each forearm bone
  // so they follow the IK exactly. Sizes are fractions of the forearm length, which
  // makes them correct whatever units the rig is in.
  addGloveDetail(bones) {
    const sleeveMat = new THREE.MeshStandardMaterial({ color: SLEEVES[this.palette % SLEEVES.length], metalness: 0.02, roughness: 0.95, side: THREE.DoubleSide });
    for (const side of ['L', 'R']) {
      const bone = bones['LowerArm' + side];
      if (!bone || !rig.palm[side]) continue;
      const palm = rig.palm[side], len = palm.length();
      const axis = palm.clone().divideScalar(len);
      const thumb = rig.thumb[side].clone().addScaledVector(axis, -rig.thumb[side].dot(axis)).normalize();
      const sideV = new THREE.Vector3().crossVectors(thumb, axis);
      const g = new THREE.Group();
      g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(thumb, axis, sideV));
      const cuff = new THREE.Mesh(cuffGeo, sleeveMat);
      cuff.position.y = len * 0.4;
      cuff.scale.set(len * 0.2, len * 0.36, len * 0.17);
      const strap = new THREE.Mesh(strapGeo, strapMaterial);
      strap.rotation.x = Math.PI / 2;
      strap.position.y = len * 0.63;
      strap.scale.set(len * 0.185, len * 0.16, len * 0.185);
      const stitch = new THREE.Mesh(strapGeo, stitchMaterial);
      stitch.rotation.x = Math.PI / 2;
      stitch.position.y = len * 0.56;
      stitch.scale.set(len * 0.19, len * 0.165, len * 0.19);
      const gloveCuff = new THREE.Mesh(strapGeo, strapMaterial);
      gloveCuff.rotation.x = Math.PI / 2;
      gloveCuff.position.y = len * 0.84;
      gloveCuff.scale.set(len * 0.155, len * 0.135, len * 0.155);
      g.add(cuff, strap, stitch, gloveCuff);
      if (side === 'L') {
        const watch = new THREE.Mesh(watchGeo, watchMaterial);
        watch.rotation.x = Math.PI / 2;
        watch.position.set(0, len * 0.63, -len * 0.185);
        watch.scale.setScalar(len * 0.105);
        g.add(watch);
      }
      for (const m of g.children) m.frustumCulled = false;
      bone.add(g);
    }
  }

  // put one hand on `target` (gun space), with the arm running back towards the shoulder
  placeArm(side, target, pistol) {
    const { root, bones, rest, len } = this.arms, cfg = ARMS[side];
    const upper = bones['UpperArm' + side], lower = bones['LowerArm' + side];
    for (const r of rest) if (r.b === upper || r.b === lower) { r.b.position.copy(r.p); r.b.quaternion.copy(r.q); }
    root.updateWorldMatrix(true, true);
    const g = this.gunGroup;
    _s.copy(pistol ? cfg.pistol : cfg.long).normalize().multiplyScalar(len[side] * 0.9).add(target);
    g.localToWorld(_w.copy(_s));
    upper.position.copy(upper.parent.worldToLocal(_w));
    upper.updateMatrixWorld(true);
    g.localToWorld(_t.copy(target));
    g.localToWorld(_p.copy(_s).add(cfg.pole));
    solveLimb(upper, lower, rig.palm[side], _t, _p);
    g.getWorldQuaternion(_q);
    rollTo(lower, rig.palm[side], rig.thumb[side], _w.copy(cfg.thumb).normalize().applyQuaternion(_q));
  }

  setWeapon(id, rarity, att = []) {
    const key = id ? `${id}${rarity}:${this.palette}:${att.join(',')}` : null;
    if (key === this.weapon) return;
    this.weapon = key;
    this.gunGroup.clear();
    this.parts = null;
    this.action = null;
    this.lens = null;
    if (!id) { this.gunMat?.dispose(); this.gunMat = null; return; }
    const p = (this.parts = viewParts(id, rarity));
    this.id = id;
    this.rarity = rarity;
    this.pistol = id === 'pistol';
    this.gunMat?.dispose();
    const mat = (this.gunMat = viewGunMaterial(id, rarity));
    this.gunGroup.add(new THREE.Mesh(p.body, mat));
    this.buildAction(id, p);
    this.buildLens(id, p);
    this.buildAttachments(att, p);
    this.mag = null;
    if (p.mag) {
      this.mag = new THREE.Mesh(p.mag, mat);
      this.gunGroup.add(this.mag);
      p.mag.computeBoundingBox();
      this.magAt = p.mag.boundingBox.getCenter(V(0, 0, 0)).add(V(-0.02, -0.02, 0));
    } else {
      this.magAt = this.pistol ? V(-0.01, -0.09, 0.02) : V(-0.02, p.fore.y - 0.02, -0.1); // loading port
    }
    // where the left hand rests: under the fore-end, or cupping the pistol grip
    this.foreAt = this.pistol ? V(-0.028, p.fore.y - 0.008, p.fore.z) : V(p.fore.x - 0.012, p.fore.y - 0.028, p.fore.z);
    if (!this.arms || this.arms.palette !== this.palette) {
      this.buildArms();
      this.arms.palette = this.palette;
    }
    this.gunGroup.add(this.arms.root);
    this.holder.position.set(0, 0, 0);
    this.holder.rotation.set(0, 0, 0);
    this.holder.updateMatrixWorld(true);
    this.placeArm('R', V(0.006, -0.014, 0.014), this.pistol);
    this.placeArm('L', this.foreAt, this.pistol);
    this.reloading = false;
    this.flash.position.set(0, p.muzzle.y, p.muzzle.z - 0.03);
    this.flashCore.position.copy(this.flash.position);
    this.flashLight.position.copy(this.flash.position);
    this.t.raise = 1;
  }

  // Visible attachment hardware: optic housing, suppressor/compensator,
  // barrel extension, foregrip and extended magazine cues.
  buildAttachments(att, p) {
    if (!att?.length) return;
    const g = new THREE.Group();
    const box = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ringMaterial); m.position.set(x, y, z); g.add(m); };
    const cyl = (r, len, x, y, z) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 14), ringMaterial); m.rotation.x = Math.PI / 2; m.position.set(x, y, z); g.add(m); };
    const mz = p.muzzle, sight = p.sight, fore = p.fore;
    if (att.some((a) => ['reddot','holo','scope2','scope','scope4'].includes(a))) {
      const big = att.includes('scope') || att.includes('scope4');
      cyl(big ? 0.026 : 0.019, big ? 0.17 : 0.07, 0, sight.y + 0.035, sight.z);
      box(0.018, 0.035, 0.025, 0, sight.y + 0.005, sight.z);
    }
    if (att.includes('suppressor')) cyl(0.024, 0.19, 0, mz.y, mz.z - 0.09);
    if (att.includes('compensator')) { cyl(0.019, 0.07, 0, mz.y, mz.z - 0.03); box(0.045, 0.01, 0.045, 0, mz.y + 0.018, mz.z - 0.03); }
    if (att.includes('barrelLong')) cyl(0.011, 0.16, 0, mz.y, mz.z - 0.05);
    if (att.includes('foregrip') || att.includes('grip')) box(0.026, 0.085, 0.04, 0, mz.y - 0.095, fore.z + 0.01);
    if (att.includes('magExt')) box(0.034, 0.16, 0.055, 0, -0.13, -0.06);
    this.gunGroup.add(g);
  }

  // the moving part of the action, laid over the static detail in the gun body:
  // pistol slide, shotgun pump, sniper bolt, or bolt + charging handle on the rest
  buildAction(id, p) {
    const g = new THREE.Group();
    const mz = p.muzzle, sight = p.sight;
    const box = (w, h, d, x, y, z, m = actionMaterial) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      g.add(mesh);
      return mesh;
    };
    let kind = 'bolt';
    if (id === 'pistol') {
      kind = 'slide';
      const z0 = mz.z + 0.01, z1 = 0.095;
      box(0.033, 0.042, z1 - z0, 0, mz.y + 0.008, (z0 + z1) / 2);
      for (let i = 0; i < 4; i++) box(0.037, 0.03, 0.006, 0, mz.y + 0.006, 0.045 + i * 0.013);
    } else if (id === 'shotgun' || id === 'autosg') {
      kind = 'pump';
      box(0.058, 0.062, 0.18, 0, mz.y - 0.028, p.fore.z, pumpMaterial);
      for (let i = 0; i < 5; i++) box(0.062, 0.066, 0.012, 0, mz.y - 0.028, p.fore.z - 0.06 + i * 0.03, pumpMaterial);
    } else if (id === 'sniper' || id === 'dmr') {
      kind = 'boltHandle';
      g.position.set(0, mz.y, 0.09);
      box(0.05, 0.011, 0.013, 0.038, -0.012, 0);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 8), actionMaterial);
      knob.position.set(0.066, -0.028, 0.01);
      g.add(knob);
    } else {
      box(0.014, 0.026, 0.06, 0.027, mz.y + 0.005, sight.z + 0.05); // bolt in the ejection port
      box(0.054, 0.014, 0.03, 0, sight.y - 0.01, sight.z + 0.16); // charging handle
    }
    this.action = { g, kind, baseZ: g.position.z };
    this.gunGroup.add(g);
    // where brass leaves the gun, in gun space
    this.ejectAt = id === 'pistol' ? V(0.02, mz.y + 0.012, 0.02)
      : id === 'shotgun' || id === 'autosg' ? V(0.032, mz.y - 0.01, 0.03)
      : id === 'sniper' || id === 'dmr' ? V(0.03, mz.y, 0.06)
      : V(0.034, mz.y + 0.008, sight.z + 0.05);
  }

  buildLens(id, p) {
    this.lens = null;
    let r, x = 0, y, z, dot = 0;
    if (id === 'sniper' || id === 'dmr') { r = 0.0195; y = p.sight.y + 0.035; z = p.sight.z + 0.204; }
    else if (['ar','burst','smg','tacsmg','lmg'].includes(id)) { r = 0.015; y = p.sight.y + 0.004; z = p.sight.z + 0.055; dot = 1; }
    else return;
    const g = new THREE.Group();
    const glass = new THREE.Mesh(lensGeo, lensMaterial);
    glass.scale.setScalar(r);
    const ring = new THREE.Mesh(lensRingGeo, ringMaterial);
    ring.scale.setScalar(r * 1.04);
    g.add(glass, ring);
    if (dot) { // mount post down to the rail so the reflex glass does not float
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.045, 0.03), ringMaterial);
      post.position.set(0, -r - 0.014, 0);
      g.add(post);
    }
    g.position.set(x, y, z);
    this.lens = g;
    this.lensDot = dot;
    this.gunGroup.add(g);
  }

  ejectShell() {
    if (!this.parts) return;
    const sh = this.shells[this.shellI++ % this.shells.length];
    const shotgun = this.id === 'shotgun' || this.id === 'autosg';
    sh.m.geometry = shotgun ? this.shotShellGeo : this.shellGeo;
    sh.m.material = shotgun ? this.shotShellMat : this.brassMat;
    this.holder.updateMatrixWorld(true);
    sh.m.position.copy(this.ejectAt);
    this.gunGroup.localToWorld(sh.m.position);
    // out to the right, up and back towards the shooter, in holder orientation
    sh.vel.set(0.85 + Math.random() * 0.5, 1.25 + Math.random() * 0.55, 0.45 + Math.random() * 0.35)
      .applyQuaternion(this.holder.getWorldQuaternion(_q));
    sh.spin.set((Math.random() - 0.5) * 26, (Math.random() - 0.5) * 26, (Math.random() - 0.5) * 26);
    sh.m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    sh.m.scale.setScalar(1);
    sh.t = 0;
    sh.life = 0.85;
    sh.m.visible = true;
  }

  muzzlePuff(strength) {
    if (!this.parts) return;
    const p = this.parts;
    for (let i = 0; i < 2; i++) {
      const w = this.smoke[this.smokeI++ % this.smoke.length];
      w.s.position.set((Math.random() - 0.5) * 0.02, p.muzzle.y + (Math.random() - 0.5) * 0.02, p.muzzle.z - 0.05);
      this.holder.localToWorld(w.s.position);
      w.vel.set((Math.random() - 0.5) * 0.16, 0.1 + Math.random() * 0.14, -0.5 - Math.random() * 0.3 - strength * 0.05)
        .applyQuaternion(this.holder.getWorldQuaternion(_q));
      w.t = 0;
      w.life = 0.55 + Math.random() * 0.4;
      w.grow = 0.16 + Math.random() * 0.12 + strength * 0.02;
      w.spin = (Math.random() - 0.5) * 2.4;
      w.s.material.rotation = Math.random() * 6.28;
      w.s.scale.setScalar(0.045);
      w.s.visible = true;
    }
  }

  fire(strength) {
    const t = this.t;
    // impulses into the recoil springs; peak travel lands near the old fixed kick
    t.kickV += 0.42 + strength * 0.34;
    t.kickRotV += 0.62 + strength * 0.62;
    t.camKickV += Math.min(0.2, 0.06 + Math.sqrt(strength) * 0.07);
    t.camRollV += (Math.random() - 0.5) * 0.05 * Math.min(2, strength);
    t.flash = 0.045;
    this.flash.material.rotation = Math.random() * 6.28;
    this.flash.material.opacity = 1;
    this.flash.scale.setScalar(0.13 + Math.random() * 0.09 + strength * 0.02);
    this.flashCore.material.rotation = Math.random() * 6.28;
    this.flashCore.material.opacity = 0.95;
    this.flashCore.scale.setScalar(0.055 + strength * 0.012);
    this.flashLight.intensity = 2.4 + strength * 0.9;
    // action cycle: fast for autos, a pump stroke / bolt throw for the slow guns,
    // with the shell leaving when the action actually opens
    t.cycleDur = this.id === 'shotgun' || this.id === 'autosg' ? 0.5 : this.id === 'sniper' || this.id === 'dmr' ? 0.85 : this.id === 'pistol' ? 0.075 : 0.055;
    t.cycle = t.cycleDur;
    if (this.id === 'shotgun' || this.id === 'autosg') this.shellDelay = 0.22;
    else if (this.id === 'sniper' || this.id === 'dmr') this.shellDelay = 0.34;
    else this.ejectShell();
    this.muzzlePuff(strength);
  }

  throwGrenade() { this.t.throwT = 0.55; }
  melee() { this.t.meleeT = 0.4; }
  inspect() { this.t.inspectT = 1.6; }
  land(speed) { this.t.land = Math.min(0.08, speed * 0.005); }

  // world position of the muzzle, used as the start of our own tracers
  muzzleWorld(mainCamera, out) {
    if (this.parts) out.set(0, this.parts.muzzle.y, this.parts.muzzle.z);
    else out.set(0, 0, -0.4);
    this.holder.localToWorld(out);
    // the viewmodel camera sits at the origin, so this is a camera-space point
    return mainCamera.localToWorld(out);
  }

  setAspect(a) {
    this.camera.aspect = a;
    this.camera.updateProjectionMatrix();
  }

  // s: { ads, sprint, speed, grounded, reload (0..1 | null), plating, dx, dy, camera }
  update(dt, s) {
    const t = this.t;
    t.ads = approach(t.ads, s.ads ? 1 : 0, 16, dt);
    t.sprint = approach(t.sprint, s.sprint && !s.ads ? 1 : 0, 10, dt);
    t.plate = approach(t.plate, s.plating ? 1 : 0, 12, dt);
    t.raise = Math.max(0, t.raise - dt * 3.2);
    // recoil springs: underdamped, so the gun snaps back and settles with a bounce.
    // Sub-stepped so a long frame cannot make them explode.
    const steps = Math.max(1, Math.ceil(dt / 0.008)), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      t.kickV += (-170 * t.kick - 14.5 * t.kickV) * h; t.kick += t.kickV * h;
      t.kickRotV += (-120 * t.kickRot - 11.5 * t.kickRotV) * h; t.kickRot += t.kickRotV * h;
      t.camKickV += (-150 * t.camKick - 15 * t.camKickV) * h; t.camKick += t.camKickV * h;
      t.camRollV += (-150 * t.camRoll - 15 * t.camRollV) * h; t.camRoll += t.camRollV * h;
    }
    t.kick = Math.max(-0.02, Math.min(0.09, t.kick));
    t.kickRot = Math.max(-0.05, Math.min(0.24, t.kickRot));
    // main resets the camera rotation every frame before calling us, so this small
    // smoothed offset rides on top of its own recoil for exactly one frame
    if (s.camera) { s.camera.rotation.x += t.camKick; s.camera.rotation.z += t.camRoll; }
    t.land = approach(t.land, 0, 8, dt);
    t.throwT = Math.max(0, t.throwT - dt);
    t.meleeT = Math.max(0, t.meleeT - dt);
    t.inspectT = Math.max(0, t.inspectT - dt);
    t.cycle = Math.max(0, t.cycle - dt);
    if (this.shellDelay > 0 && (this.shellDelay -= dt) <= 0) this.ejectShell();
    t.flash -= dt;
    this.flash.visible = this.flashCore.visible = t.flash > 0;
    if (t.flash > 0) {
      const f = t.flash / 0.045;
      this.flash.material.opacity = f;
      this.flashCore.material.opacity = f * 0.95;
    }
    this.flashLight.intensity *= Math.exp(-dt * 60);
    if (this.flashLight.intensity < 0.01) this.flashLight.intensity = 0;
    // ejected brass arcs and tumbles past the camera
    for (const sh of this.shells) {
      if (!sh.m.visible) continue;
      sh.t += dt;
      if (sh.t >= sh.life) { sh.m.visible = false; continue; }
      sh.vel.y -= 4.4 * dt;
      sh.m.position.addScaledVector(sh.vel, dt);
      sh.m.rotation.x += sh.spin.x * dt;
      sh.m.rotation.y += sh.spin.y * dt;
      sh.m.rotation.z += sh.spin.z * dt;
      const fade = Math.min(1, (sh.life - sh.t) / 0.15);
      sh.m.scale.setScalar(Math.max(0.01, fade));
    }
    // muzzle smoke drifts forward, rises and thins out
    for (const w of this.smoke) {
      if (!w.s.visible) continue;
      w.t += dt;
      if (w.t >= w.life) { w.s.visible = false; continue; }
      const k = w.t / w.life;
      w.vel.multiplyScalar(Math.exp(-dt * 3.2));
      w.vel.y += dt * 0.22;
      w.s.position.addScaledVector(w.vel, dt);
      w.s.scale.setScalar(0.045 + w.grow * k);
      w.s.material.rotation += w.spin * dt;
      w.s.material.opacity = 0.26 * (1 - k) * Math.min(1, k * 9);
    }
    t.swayX = approach(t.swayX, Math.max(-0.05, Math.min(0.05, -s.dx * 0.00035)), 9, dt);
    t.swayY = approach(t.swayY, Math.max(-0.05, Math.min(0.05, s.dy * 0.00035)), 9, dt);
    const moving = s.grounded ? Math.min(1, s.speed / 5) : 0;
    t.bob += dt * (s.sprint ? 12.5 : 9) * (moving > 0.1 ? 1 : 0);
    const bobScale = moving * (1 - t.ads * 0.85) * (s.sprint ? 1.7 : 1);
    const bx = Math.cos(t.bob * 0.5) * 0.008 * bobScale, by = Math.abs(Math.sin(t.bob * 0.5)) * -0.01 * bobScale;

    this.sun.position.copy(SUN_DIR).applyQuaternion(s.camera.quaternion.clone().invert());

    const p = this.parts;
    this.holder.visible = !!p;
    if (p) {
      const hip = this.pistol ? V(0.125, -0.18, -0.58) : V(0.14, -0.19, -0.38);
      const aim = V(-p.sight.x, -p.sight.y, AIM_Z[this.id] ?? -0.43);
      const pos = this.holder.position.lerpVectors(hip, aim, t.ads);
      const calm = 1 - t.ads * 0.75;
      pos.x += bx + t.swayX * calm * 0.6;
      pos.y += by + t.swayY * calm * 0.6 - t.land;
      pos.z += t.kick * (1 - t.ads * 0.35);
      let rx = t.kickRot * (1 - t.ads * 0.7) + t.swayY * calm;
      let ry = (this.pistol ? 0.14 : 0.035) * (1 - t.ads) + t.swayX * calm * 1.4;
      let rz = t.swayX * calm * 0.8;
      // sprinting: weapon carried across the body
      pos.x -= t.sprint * 0.05;
      pos.y -= t.sprint * 0.03;
      ry += t.sprint * 0.75;
      rx -= t.sprint * 0.22;
      // reload: tip the weapon, pull the magazine with the left hand and seat a new one
      let magDrop = 0, reach = 0;
      if (s.reload !== null) {
        const k = s.reload;
        const tip = Math.min(1, Math.min(k, 1 - k) * 5);
        rz += tip * 0.45;
        rx += tip * 0.12;
        pos.y += tip * 0.01;
        reach = ramp(k, 0.02, 0.18) * (1 - ramp(k, 0.72, 0.9));
        magDrop = Math.sin(ramp(k, 0.2, 0.7) * Math.PI) * 0.22;
      }
      if (this.mag) this.mag.position.y = -magDrop;
      // action cycle on fire, plus a charging-handle / slide rack at the end of a reload
      if (this.action) {
        const a = this.action;
        let open = 0;
        if (t.cycle > 0) {
          const k = 1 - t.cycle / t.cycleDur;
          open = a.kind === 'pump' || a.kind === 'boltHandle'
            ? Math.sin(Math.PI * clamp01((k - 0.22) / 0.78))
            : Math.sin(Math.PI * k);
        }
        if (s.reload !== null) open = Math.max(open, Math.sin(Math.PI * clamp01((s.reload - 0.76) / 0.2)));
        if (a.kind === 'slide') a.g.position.z = open * 0.045;
        else if (a.kind === 'pump') a.g.position.z = open * 0.085;
        else if (a.kind === 'boltHandle') { a.g.position.z = a.baseZ + open * 0.075; a.g.rotation.z = -open * 0.65; }
        else a.g.position.z = open * 0.04;
      }
      if (this.lens) {
        lensUniforms.uDot.value = this.lensDot;
        lensUniforms.uAds.value = t.ads;
        lensUniforms.uGlint.value = Math.max(-0.45, Math.min(0.45, t.swayX * 7 + t.kickRot * 0.9));
      }
      // weapon swap / throw / melee / plating
      pos.y -= t.raise * t.raise * 0.25;
      rx -= t.raise * 0.6;
      if (t.throwT > 0) {
        const k = Math.sin((1 - t.throwT / 0.55) * Math.PI);
        pos.y -= k * 0.18;
        rz += k * 0.5;
      }
      if (t.meleeT > 0) {
        const k = Math.sin((1 - t.meleeT / 0.4) * Math.PI);
        pos.z -= k * 0.2;
        pos.x -= k * 0.1;
        ry += k * 1.0;
      }
      if (t.inspectT > 0) { const k = Math.sin((1 - t.inspectT / 1.6) * Math.PI); ry += k * 0.85; rx -= k * 0.28; pos.x -= k * 0.05; pos.y += k * 0.03; }
      pos.y -= t.plate * 0.17;
      rx -= t.plate * 0.4;
      this.holder.rotation.set(rx, ry, rz);
      if (reach > 0 || this.reloading) {
        this.reloading = reach > 0;
        this.holder.updateMatrixWorld(true);
        const hand = V(0, 0, 0).lerpVectors(this.foreAt, this.magAt, reach);
        hand.y -= magDrop * reach;
        this.placeArm('L', hand, this.pistol);
      }
    }
    this.plateMesh.visible = t.plate > 0.05;
    this.plateMesh.position.set(0, -0.32 + t.plate * 0.19 + Math.sin(performance.now() * 0.012) * 0.006, -0.4);
    this.plateMesh.rotation.x = -0.35;
  }
}
