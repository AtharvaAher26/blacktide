// First-person arms and weapon, rendered in their own scene so they never clip into walls.
import * as THREE from 'three';
import { viewParts, gunMaterial, rig } from './models.js';
import { makeModel, solveLimb, rollTo, slimFingers } from './rig.js';
import { flashTexture } from './textures.js';
import { plateViewMesh } from './props.js';
import { SUN_DIR } from './scene.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const approach = (v, target, rate, dt) => v + (target - v) * Math.min(1, rate * dt);
const ramp = (k, a, b) => Math.max(0, Math.min(1, (k - a) / (b - a)));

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
    this.flashLight = new THREE.PointLight(0xffb860, 0, 2, 2);
    this.holder.add(this.flashLight);

    this.plateMesh = plateViewMesh();
    this.plateMesh.visible = false;
    this.root.add(this.plateMesh);

    this.palette = 0;
    this.weapon = null;
    this.parts = null;
    this.arms = null;
    this.gunGroup = new THREE.Group();
    this.holder.add(this.gunGroup);
    this.t = { ads: 0, sprint: 0, raise: 0, kick: 0, kickRot: 0, flash: 0, throwT: 0, meleeT: 0, inspectT: 0, swayX: 0, swayY: 0, bob: 0, plate: 0, land: 0 };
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

  setWeapon(id, rarity) {
    const key = id ? `${id}${rarity}:${this.palette}` : null;
    if (key === this.weapon) return;
    this.weapon = key;
    this.gunGroup.clear();
    this.parts = null;
    if (!id) return;
    const p = (this.parts = viewParts(id, rarity));
    this.id = id;
    this.pistol = id === 'pistol';
    this.gunGroup.add(new THREE.Mesh(p.body, gunMaterial));
    this.mag = null;
    if (p.mag) {
      this.mag = new THREE.Mesh(p.mag, gunMaterial);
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
    this.flashLight.position.copy(this.flash.position);
    this.t.raise = 1;
  }

  fire(strength) {
    this.t.kick = Math.min(0.09, this.t.kick + 0.014 + strength * 0.012);
    this.t.kickRot = Math.min(0.22, this.t.kickRot + 0.02 + strength * 0.03);
    this.t.flash = 0.045;
    this.flash.material.rotation = Math.random() * 6.28;
    this.flash.scale.setScalar(0.13 + Math.random() * 0.09 + strength * 0.02);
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
    t.kick = approach(t.kick, 0, 14, dt);
    t.kickRot = approach(t.kickRot, 0, 11, dt);
    t.land = approach(t.land, 0, 8, dt);
    t.throwT = Math.max(0, t.throwT - dt);
    t.meleeT = Math.max(0, t.meleeT - dt);
    t.inspectT = Math.max(0, t.inspectT - dt);
    t.flash -= dt;
    this.flash.visible = t.flash > 0;
    this.flashLight.intensity = t.flash > 0 ? 1.6 : 0;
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
