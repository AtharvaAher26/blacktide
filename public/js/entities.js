// Everything dynamic in the world: other soldiers, loot, crates, the transport, drops and grenades.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ST, FL, PLAYER, RARITY } from '../../shared/config.js';
import { hitActor, stepNade } from '../../shared/physics.js';
import { Soldier, gunMesh, planeModel } from './models.js';
import { glowTexture, iconTexture } from './textures.js';
import { surfaceAt } from './audio.js';
import { grenadeGeometry, carMaterial } from './vehicles.js';
import { lootGeometry, propMaterial, buyStationProps } from './props.js';

const lerp = (a, b, k) => a + (b - a) * k;
const angLerp = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
const std = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.2, ...extra });
const glowing = (color, intensity = 1.6) => std(color, { emissive: color, emissiveIntensity: intensity });

function beamMaterial(color, opacity) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { color: { value: new THREE.Color(color) }, opacity: { value: opacity } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 color; uniform float opacity; varying vec2 vUv;
      void main(){ gl_FragColor = vec4(color, opacity * pow(1.0 - vUv.y, 1.6));
      #include <colorspace_fragment>
      }`,
  });
}

const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

export class Entities {
  constructor(scene, map, world, effects, sound) {
    this.scene = scene;
    this.map = map;
    this.world = world;
    this.effects = effects;
    this.sound = sound;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.actors = new Map();
    this.corpses = [];
    this.loot = new Map();
    this.lootMeshes = new Map();
    this.crates = new Map();
    this.contracts = new Map();
    this.drops = [];
    this.nades = [];
    this.roster = new Map();
    this.lootAcc = 1;
    this.latest = 0;
    this.plane = planeModel();
    this.plane.group.visible = false;
    scene.add(this.plane.group);
    this.buildShared();
    this.buildStations();
  }

  buildShared() {
    const beam = new THREE.CylinderGeometry(0.06, 0.06, 1.7, 8, 1, true).translate(0, 0.85, 0);
    const glow = (rgb) => new THREE.SpriteMaterial({ map: glowTexture(`rgba(${rgb},0.75)`, `rgba(${rgb},0.22)`), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.geo = {
      beam,
      cash: mergeGeometries([box(0.3, 0.07, 0.16, 0, 0.04, 0), box(0.3, 0.07, 0.16, 0.05, 0.11, 0.03)]),
      plates: mergeGeometries([box(0.34, 0.06, 0.4, 0, 0.05, 0), box(0.34, 0.06, 0.4, 0.04, 0.12, -0.03)]),
      ammo: box(0.3, 0.2, 0.18, 0, 0.11, 0),
      lid: box(0.31, 0.05, 0.19, 0, 0.22, 0),
      nade: grenadeGeometry().clone().translate(0, 0.11, 0),
      mask: mergeGeometries([box(0.24, 0.22, 0.14, 0, 0.13, 0), new THREE.CylinderGeometry(0.07, 0.07, 0.12, 10).rotateX(Math.PI / 2).translate(0, 0.09, -0.12)]),
      kit: box(0.34, 0.2, 0.26, 0, 0.11, 0),
      cross: mergeGeometries([box(0.18, 0.012, 0.055, 0, 0.215, 0), box(0.055, 0.012, 0.18, 0, 0.215, 0)]),
      case: box(0.42, 0.16, 0.28, 0, 0.09, 0),
      band: box(0.44, 0.04, 0.3, 0, 0.1, 0),
    };
    this.mat = {
      cash: std(0x3f9c4a, { emissive: 0x1d6b28, emissiveIntensity: 0.7 }),
      plates: std(0x2f6fb5, { emissive: 0x153a66, emissiveIntensity: 0.9 }),
      olive: std(0x3d4630),
      light: glowing(0xe8c34a, 0.5), rifle: glowing(0xd8772f, 0.5), shell: glowing(0xc4392d, 0.5), sniper: glowing(0x6fb0d8, 0.5),
      dark: std(0x20262a, { metalness: 0.5 }),
      white: std(0xe8e8e8, { emissive: 0x555555 }),
      red: glowing(0xd4271d, 0.8),
      gold: glowing(0xe6a624, 1.2),
    };
    this.glows = { cash: glow('110,230,120'), plates: glow('90,170,255'), ammo: glow('230,200,120'), nade: glow('200,220,140'), mask: glow('210,210,210'), revive: glow('255,120,110'), streak: glow('255,180,40') };
    this.beams = RARITY.map((r, i) => beamMaterial(r.color, 0.28 + i * 0.08));
    this.streakBeam = beamMaterial('#ffb21f', 0.7);
  }

  setMap(map, world) {
    this.map = map; this.world = world;
    this.stationCache ??= new Map();
    if (this.stationRoot) this.scene.remove(this.stationRoot);
    if (this.stationCache.has(map.mapId)) {
      this.stationRoot = this.stationCache.get(map.mapId);
      this.scene.add(this.stationRoot);
    } else {
      this.buildStations();
      this.stationCache.set(map.mapId, this.stationRoot);
    }
  }
  buildStations() {
    this.stationRoot = new THREE.Group();
    this.scene.add(this.stationRoot);
    const body = std(0x2b3238, { metalness: 0.5, roughness: 0.5 });
    const screen = glowing(0x35d06a, 1.3);
    const dollar = new THREE.SpriteMaterial({ map: iconTexture('$', '#6fe37a'), transparent: true, depthWrite: false });
    const beam = beamMaterial('#4dff8a', 0.35);
    for (const [x, y, z] of this.map.buyStations) {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const stand = new THREE.Mesh(mergeGeometries([box(1.3, 1.25, 0.8, 0, 0.62, 0), box(1.45, 0.16, 0.95, 0, 1.32, 0), box(0.16, 0.9, 0.16, -0.6, 1.8, -0.3), box(0.16, 0.9, 0.16, 0.6, 1.8, -0.3), box(1.45, 0.14, 0.5, 0, 2.3, -0.2)]), body);
      stand.castShadow = stand.receiveShadow = true;
      const scr = new THREE.Mesh(mergeGeometries([box(0.85, 0.55, 0.05, 0, 1.78, -0.28), box(0.8, 0.45, 0.03, 0, 0.75, 0.41), box(0.8, 0.45, 0.03, 0, 0.75, -0.41)]), screen);
      const sprite = new THREE.Sprite(dollar);
      sprite.position.y = 3.1;
      sprite.scale.setScalar(0.9);
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 26, 10, 1, true).translate(0, 16, 0), beam);
      g.add(stand, scr, sprite, b, buyStationProps());
      this.stationRoot.add(g);
    }
  }

  reset(start) {
    for (const a of this.actors.values()) this.dropSoldier(a.soldier);
    for (const c of this.corpses) this.dropSoldier(c.soldier);
    for (const m of this.lootMeshes.values()) this.root.remove(m);
    for (const c of this.crates.values()) this.root.remove(c.group);
    for (const c of this.contracts.values()) this.root.remove(c.group);
    for (const d of this.drops) this.root.remove(d.group);
    for (const n of this.nades) this.root.remove(n.mesh);
    this.actors.clear();
    this.lootMeshes.clear();
    this.loot.clear();
    this.crates.clear();
    this.contracts.clear();
    this.roster.clear();
    this.corpses.length = this.drops.length = this.nades.length = 0;
    this.latest = 0;
    this.lootAcc = 1;
    this.lodScale = 1;
    this.plane.group.visible = false;
    if (!start) return;
    for (const r of start.roster) this.addRoster(r);
    for (const l of start.loot) this.addLoot(l);
    this.barrels = new Map();
    for (const [id, x, y, z] of start.barrels ?? []) { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.95, 14), new THREE.MeshStandardMaterial({ color: 0xc4392d, roughness: 0.6 })); m.position.set(x, y + 0.48, z); m.castShadow = true; this.root.add(m); this.barrels.set(id, m); }
    for (const c of start.crates) this.addCrate(c);
    for (const c of start.contracts) this.addContract(c);
  }

  addRoster([id, name, squad, palette, bot, charType, chute]) { this.roster.set(id, { id, name, squad, palette, bot, charType: charType ?? 'male', chute: chute ?? 0 }); }

  // ---------- soldiers ----------
  push(time, list) {
    this.latest = time;
    for (const d of list) {
      const [id, x, y, z, yaw, pitch, state, flags, wid] = d;
      if (state === ST.DEAD) continue;
      let a = this.actors.get(id);
      if (!a) {
        const info = this.roster.get(id);
        a = { id, soldier: new Soldier(info?.palette ?? 0, { type: info?.charType, chute: info?.chute }), buf: [], x, y, z, yaw, pitch, state, flags, wid, speed: 0, step: 0, lastSeen: time };
        a.soldier.root.position.set(x, y, z);
        this.root.add(a.soldier.root);
        this.actors.set(id, a);
      }
      a.lastSeen = time;
      const last = a.buf[a.buf.length - 1];
      // a redeploy or gulag teleport must not be interpolated
      if (last && Math.hypot(x - last.x, z - last.z) > 25) a.buf.length = 0;
      a.buf.push({ t: time, x, y, z, yaw, pitch, state, flags, wid });
      if (a.buf.length > 30) a.buf.shift();
    }
  }

  removeActor(id) {
    const a = this.actors.get(id);
    if (!a) return;
    this.dropSoldier(a.soldier);
    this.actors.delete(id);
  }

  dropSoldier(soldier) {
    this.root.remove(soldier.root);
    soldier.dispose();
  }

  // kick the shooter's weapon and return where its muzzle is, if they are drawn in detail
  shot(id, out) {
    const a = this.actors.get(id);
    if (!a) return null;
    a.soldier.shot();
    return a.soldier.muzzleWorld(out);
  }

  die(id, p) {
    let a = this.actors.get(id);
    let soldier, yaw = 0;
    if (a) {
      soldier = a.soldier;
      yaw = a.yaw;
      this.actors.delete(id);
    } else {
      const ri = this.roster.get(id); soldier = new Soldier(ri?.palette ?? 0, { type: ri?.charType, chute: ri?.chute });
      this.root.add(soldier.root);
    }
    soldier.root.position.set(p[0], p[1], p[2]);
    soldier.root.rotation.y = yaw;
    soldier.root.visible = true;
    soldier.deadT = 0;
    this.corpses.push({ soldier, t: 0 });
    if (this.corpses.length > 24) this.dropSoldier(this.corpses.shift().soldier);
  }

  position(id, out) {
    const a = this.actors.get(id);
    if (!a) return null;
    return out.set(a.x, a.y, a.z);
  }

  updateActors(dt, renderTime, cam, listener) {
    for (const a of this.actors.values()) {
      if (this.latest - a.lastSeen > 0.3) { this.removeActor(a.id); continue; }
      const buf = a.buf;
      if (!buf.length) continue;
      let i = buf.length - 1;
      while (i > 0 && buf[i].t > renderTime) i--;
      const p = buf[i], q = buf[i + 1] ?? p;
      const k = q === p ? 0 : Math.max(0, Math.min(1, (renderTime - p.t) / (q.t - p.t)));
      const x = lerp(p.x, q.x, k), y = lerp(p.y, q.y, k), z = lerp(p.z, q.z, k);
      const moved = Math.hypot(x - a.x, z - a.z);
      a.speed = dt > 0 && moved < 8 ? lerp(a.speed, moved / dt, Math.min(1, dt * 10)) : 0;
      // direction of travel relative to where they face, for the leg animation
      if (moved > 0.004 && moved < 8) {
        const rel = Math.atan2(-(x - a.x), -(z - a.z)) - a.yaw;
        a.move = angLerp(a.move ?? 0, Math.atan2(Math.sin(rel), Math.cos(rel)), Math.min(1, dt * 9));
      }
      a.x = x; a.y = y; a.z = z;
      a.yaw = angLerp(p.yaw, q.yaw, k);
      a.pitch = lerp(p.pitch, q.pitch, k);
      const cur = k < 0.5 ? p : q;
      a.state = cur.state;
      a.flags = cur.flags;
      a.wid = cur.wid;
      const s = a.soldier;
      s.root.position.set(x, y, z);
      s.root.rotation.y = a.yaw;
      s.setWeapon(a.wid || null);
      const dist = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
      s.root.visible = dist < 340 && !(a.flags & FL.VEHICLE); // riders are behind the bodywork
      const crouch = !!(a.flags & (FL.CROUCH | FL.SLIDE));
      const lean = (a.flags & FL.LEANR ? 1 : 0) - (a.flags & FL.LEANL ? 1 : 0);
      // beyond ~80 m (more through a scope) a soldier is drawn as one baked mesh
      const far = a.state === ST.GROUND && dist * this.lodScale > 80;
      s.setLod(far);
      if (far) {
        s.far.scale.y = crouch ? 0.72 : 1;
        s.far.rotation.z = -lean * 0.16;
      } else if (dist <= 130 || (this.frame + a.id) % 3 === 0) {
        s.pose(dist > 130 ? dt * 3 : dt, { state: a.state, crouch, sprint: !!(a.flags & FL.SPRINT), ads: !!(a.flags & FL.ADS), pitch: a.pitch, speed: a.speed, move: a.move, lean, slide: !!(a.flags & FL.SLIDE), reload: !!(a.flags & FL.RELOADING) });
      }
      const shadows = dist < 60;
      if (s.shadows !== shadows) {
        s.shadows = shadows;
        s.root.traverse((o) => { if (o.isMesh) o.castShadow = shadows; });
      }
      if (a.state === ST.GROUND && a.speed > 3 && !crouch && !(a.flags & (FL.AIR | FL.VEHICLE))) {
        a.step += a.speed * dt;
        if (a.step > 2.3) {
          a.step = 0;
          if (Math.hypot(x - listener.x, z - listener.z) < 34) this.sound.step({ x, z }, surfaceAt(this.map, x, y, z), a.flags & FL.SPRINT ? 1.3 : 0.8);
        }
      }
    }
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      c.t += dt;
      c.soldier.die(dt);
      if (c.t > 30) { this.dropSoldier(c.soldier); this.corpses.splice(i, 1); }
    }
  }

  // nearest soldier hit along a ray; used for local impact effects, pings and aim assist
  raycast(o, d, maxT, skipSquad) {
    let best = maxT, hit = null;
    for (const a of this.actors.values()) {
      if (a.flags & FL.VEHICLE || (skipSquad && this.roster.get(a.id)?.squad === skipSquad)) continue;
      const h = hitActor(o.x, o.y, o.z, d.x, d.y, d.z, a.x, a.y, a.z, a.flags & (FL.CROUCH | FL.SLIDE) ? PLAYER.crouchH : PLAYER.standH, a.state === ST.DOWNED);
      if (h && h.t < best) { best = h.t; hit = { t: h.t, id: a.id, head: h.head }; }
    }
    return hit;
  }

  // ---------- loot ----------
  addLoot([id, type, x, y, z, extra]) { this.loot.set(id, { id, type, x, y, z, extra }); this.lootAcc = 1; }

  removeBarrel(id) { const m = this.barrels?.get(id); if (m) { this.root.remove(m); this.barrels.delete(id); } }
  removeLoot(id) {
    this.loot.delete(id);
    const m = this.lootMeshes.get(id);
    if (m) { this.root.remove(m); this.lootMeshes.delete(id); }
  }

  lootMesh(l) {
    const g = new THREE.Group();
    g.position.set(l.x, l.y, l.z);
    const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); g.add(m); return m; };
    let glow = this.glows.ammo, gs = 0.75;
    if (l.type === 'w') {
      const [wid, rarity] = l.extra;
      const gun = gunMesh(wid, rarity);
      gun.scale.setScalar(1.15);
      gun.rotation.set(0, (l.id * 2.4) % 6.28, Math.PI / 2, 'YXZ');
      gun.position.y = 0.07;
      g.add(gun);
      add(this.geo.beam, this.beams[rarity]);
      glow = null;
    } else {
      g.rotation.y = (l.id * 2.4) % 6.28;
      // detailed procedural props (props.js): cash bundles, plate stack, ammo can
      // with loose rounds, medkit, gas mask, streak tablet case — one draw call each
      if (l.type === 'nade') { add(this.geo.nade, carMaterial); glow = this.glows.nade; }
      else {
        const m = add(lootGeometry(l.type, l.extra), propMaterial);
        m.castShadow = m.receiveShadow = true;
        glow = this.glows[l.type] ?? this.glows.ammo;
        if (l.type === 'streak') { add(this.geo.beam, this.streakBeam); gs = 1.2; }
      }
    }
    if (glow) {
      const s = new THREE.Sprite(glow);
      s.position.y = 0.16;
      s.scale.setScalar(gs);
      g.add(s);
    }
    return g;
  }

  updateLoot(dt, cam) {
    this.lootAcc += dt;
    if (this.lootAcc < 0.3) return;
    this.lootAcc = 0;
    for (const l of this.loot.values()) {
      const d = Math.hypot(l.x - cam.x, l.y - cam.y, l.z - cam.z);
      const m = this.lootMeshes.get(l.id);
      if (d < 65 && !m) {
        const mesh = this.lootMesh(l);
        this.root.add(mesh);
        this.lootMeshes.set(l.id, mesh);
      } else if (d > 75 && m) {
        this.root.remove(m);
        this.lootMeshes.delete(l.id);
      }
    }
    for (const c of this.crates.values()) c.group.visible = Math.hypot(c.x - cam.x, c.z - cam.z) < 140;
  }

  // ---------- crates & contracts ----------
  addCrate([id, x, y, z, open]) {
    if (!this.crateGeo) {
      this.crateGeo = {
        base: mergeGeometries([box(1.1, 0.5, 0.65, 0, 0.26, 0), box(0.1, 0.54, 0.69, -0.4, 0.27, 0), box(0.1, 0.54, 0.69, 0.4, 0.27, 0)]),
        lid: box(1.12, 0.14, 0.67, 0, 0.07, 0.33),
        latch: mergeGeometries([box(0.2, 0.1, 0.03, 0, 0.45, 0.34), box(0.2, 0.1, 0.03, 0, 0.45, -0.34), box(0.5, 0.02, 0.1, 0, 0.67, 0)]),
      };
      this.crateMat = { body: std(0x46523a, { roughness: 0.6, metalness: 0.35 }), trim: glowing(0xf4c13d, 0.9), used: std(0x2c3128) };
      this.crateGlow = new THREE.SpriteMaterial({ map: glowTexture('rgba(255,200,70,0.5)', 'rgba(255,170,30,0.14)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    }
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = (id % 4) * 0.21 - 0.3;
    const body = new THREE.Mesh(this.crateGeo.base, this.crateMat.body);
    body.castShadow = body.receiveShadow = true;
    const lid = new THREE.Group();
    lid.position.set(0, 0.52, -0.33);
    const lidMesh = new THREE.Mesh(this.crateGeo.lid, this.crateMat.body);
    lidMesh.castShadow = true;
    lid.add(lidMesh);
    const latch = new THREE.Mesh(this.crateGeo.latch, this.crateMat.trim);
    const glow = new THREE.Sprite(this.crateGlow);
    glow.position.y = 0.6;
    glow.scale.setScalar(1.9);
    group.add(body, lid, latch, glow);
    group.visible = false;
    this.root.add(group);
    const c = { id, x, y, z, open: false, group, lid, latch, glow };
    this.crates.set(id, c);
    if (open) this.openCrate(id);
  }

  openCrate(id) {
    const c = this.crates.get(id);
    if (!c || c.open) return false;
    c.open = true;
    c.lid.rotation.x = -1.9;
    c.latch.visible = false;
    c.glow.visible = false;
    return true;
  }

  addContract([id, x, y, z, type]) {
    if (!this.contractMat) {
      this.contractMat = { stand: std(0x2b2f33, { metalness: 0.6 }), screen: glowing(0xf4c13d, 1.3), beam: beamMaterial('#ffc93d', 0.4), icon: new THREE.SpriteMaterial({ map: iconTexture('!', '#f4c13d'), transparent: true, depthWrite: false }) };
    }
    const group = new THREE.Group();
    group.position.set(x, y, z);
    const stand = new THREE.Mesh(mergeGeometries([box(0.08, 0.85, 0.08, 0, 0.42, 0), box(0.6, 0.06, 0.45, 0, 0.87, 0), box(0.45, 0.04, 0.35, 0, 0.02, 0)]), this.contractMat.stand);
    stand.castShadow = true;
    const screen = new THREE.Mesh(box(0.46, 0.03, 0.32, 0, 0.91, 0), this.contractMat.screen);
    const icon = new THREE.Sprite(this.contractMat.icon);
    icon.position.y = 1.75;
    icon.scale.setScalar(0.55);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 9, 8, 1, true).translate(0, 5.5, 0), this.contractMat.beam);
    group.add(stand, screen, icon, beam);
    this.root.add(group);
    this.contracts.set(id, { id, x, y, z, type, group });
  }

  removeContract(id) {
    const c = this.contracts.get(id);
    if (!c) return;
    this.root.remove(c.group);
    this.contracts.delete(id);
  }

  // ---------- loadout drops ----------
  addDrop(id, [x, y, z], eta) {
    const group = new THREE.Group();
    const crate = new THREE.Mesh(box(1.5, 1.1, 1.1, 0, 0.55, 0), std(0x33402c, { metalness: 0.4 }));
    crate.castShadow = true;
    const trim = new THREE.Mesh(mergeGeometries([box(1.54, 0.12, 1.14, 0, 0.75, 0), box(0.14, 1.14, 1.14, 0, 0.55, 0)]), glowing(0xd4271d, 0.9));
    const chute = new THREE.Mesh(new THREE.SphereGeometry(1.9, 16, 6, 0, Math.PI * 2, 0, Math.PI * 0.36), std(0x9c2f27, { side: THREE.DoubleSide, roughness: 0.9 }));
    chute.position.y = 2.4;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 40, 10, 1, true).translate(0, 21, 0), beamMaterial('#ff4332', 0.4));
    group.add(crate, trim, chute, beam);
    group.position.set(x, y + 110, z);
    this.root.add(group);
    this.drops.push({ id, x, y, z, eta, t: 0, group, chute, landed: false });
    this.effects.smoke(x, y, z, [0.8, 0.12, 0.08], eta + 25);
  }

  // ---------- grenades ----------
  addNade(o, v, fuse) {
    const mesh = new THREE.Mesh(grenadeGeometry(), carMaterial);
    mesh.position.set(...o);
    this.root.add(mesh);
    this.nades.push({ x: o[0], y: o[1], z: o[2], vx: v[0], vy: v[1], vz: v[2], fuse, mesh });
  }

  // ---------- per frame ----------
  setPlane(info, time, dt) {
    if (!info) { this.plane.group.visible = false; return; }
    const k = time / info.dur;
    const g = this.plane.group;
    g.visible = k < 1.45;
    if (!g.visible) return;
    g.position.set(lerp(info.from[0], info.to[0], k), info.from[1] + 1.5, lerp(info.from[2], info.to[2], k));
    g.rotation.y = Math.atan2(-(info.to[0] - info.from[0]), -(info.to[2] - info.from[2]));
    for (const p of this.plane.props) p.rotation.z += dt * 40;
  }

  update(dt, renderTime, cam, listener) {
    this.frame = (this.frame ?? 0) + 1;
    this.updateActors(dt, renderTime, cam, listener);
    this.updateLoot(dt, cam);
    for (const d of this.drops) {
      if (d.landed) continue;
      d.t += dt;
      const k = Math.min(1, d.t / d.eta);
      d.group.position.y = d.y + 110 * (1 - k);
      if (k >= 1) { d.landed = true; d.chute.visible = false; this.sound.explosion({ x: d.x + 90, z: d.z + 90 }); }
    }
    for (let i = this.nades.length - 1; i >= 0; i--) {
      const n = this.nades[i];
      n.fuse -= dt;
      stepNade(this.world, n, Math.min(dt, 0.034));
      n.mesh.position.set(n.x, n.y, n.z);
      n.mesh.rotation.x += dt * 9;
      if (n.fuse <= 0) { this.root.remove(n.mesh); this.nades.splice(i, 1); }
    }
  }
}
