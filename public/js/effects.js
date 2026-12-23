// Particles, tracers, muzzle flashes, decals, explosions, smoke and the gas wall.
import * as THREE from 'three';
import { flashTexture, holeTexture, glowTexture, puffTexture } from './textures.js';
import { jetModel } from './models.js';

class Particles {
  constructor(scene, max, additive) {
    this.max = max;
    this.list = [];
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.alpha = new Float32Array(max);
    this.size = new Float32Array(max);
    this.rot = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('pcolor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('rot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.uniforms = { scale: { value: 600 }, map: { value: additive ? null : puffTexture() } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      defines: additive ? {} : { PUFF: '' },
      vertexShader: `attribute float size; attribute float alpha; attribute float rot; attribute vec3 pcolor; uniform float scale; varying vec3 vC; varying float vA; varying float vR;
        void main(){ vC = pcolor; vR = rot; vec4 mv = modelViewMatrix * vec4(position,1.0); vA = alpha * smoothstep(0.4, 2.0, -mv.z);
        gl_PointSize = min(700.0, size * scale / max(0.1, -mv.z)); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec3 vC; varying float vA; varying float vR;
        void main(){ vec2 c = gl_PointCoord - 0.5; float d = dot(c,c); if (d > 0.25) discard;
        #ifdef PUFF
          float s = sin(vR), k = cos(vR);
          float shape = min(1.0, texture2D(map, mat2(k, -s, s, k) * c + 0.5).a * 1.35);
          gl_FragColor = vec4(vC * (1.3 - gl_PointCoord.y * 0.6), vA * shape);
        #else
          gl_FragColor = vec4(vC, vA * smoothstep(0.25, 0.02, d));
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  emit(p) {
    if (this.list.length >= this.max) this.list.shift();
    p.rot = Math.random() * 6.28;
    this.list.push(p);
  }

  update(dt) {
    let n = 0;
    const out = [];
    for (const p of this.list) {
      p.t += dt;
      if (p.t >= p.life) continue;
      out.push(p);
      const drag = Math.exp(-(p.drag ?? 0) * dt);
      p.vx *= drag; p.vz *= drag;
      p.vy = p.vy * drag - (p.g ?? 0) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const k = p.t / p.life;
      this.pos[n * 3] = p.x; this.pos[n * 3 + 1] = p.y; this.pos[n * 3 + 2] = p.z;
      this.col[n * 3] = p.r; this.col[n * 3 + 1] = p.gr; this.col[n * 3 + 2] = p.b;
      this.alpha[n] = (p.a ?? 1) * (1 - k) * Math.min(1, k * (p.fadeIn ?? 40));
      this.size[n] = p.s0 + (p.s1 - p.s0) * k;
      this.rot[n] = p.rot + p.t * (p.rot - 3.14) * 0.12;
      n++;
    }
    this.list = out;
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    for (const k of ['position', 'pcolor', 'alpha', 'size', 'rot']) g.attributes[k].needsUpdate = true;
  }
}

const rand = (a) => (Math.random() - 0.5) * a;

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.glow = new Particles(scene, 1800, true);
    this.dust = new Particles(scene, 2600, false);
    this.shake = 0;

    const tracerGeo = new THREE.BoxGeometry(0.04, 0.04, 1);
    const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.98, blending: THREE.AdditiveBlending, depthWrite: false });
    this.tracers = Array.from({ length: 90 }, () => {
      const m = new THREE.Mesh(tracerGeo, tracerMat);
      m.visible = false;
      scene.add(m);
      return { m, active: false, from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, d: 0 };
    });
    this.ti = 0;

    const flashMat = new THREE.SpriteMaterial({ map: flashTexture(), color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    this.flashes = Array.from({ length: 24 }, () => {
      const s = new THREE.Sprite(flashMat.clone());
      s.visible = false;
      scene.add(s);
      return { s, t: 0 };
    });
    this.fi = 0;

    // a fixed number of lights so shaders never recompile
    this.lights = Array.from({ length: 3 }, () => {
      const l = new THREE.PointLight(0xffb45a, 0, 16, 1.8);
      scene.add(l);
      return { l, t: 0, life: 1, peak: 0 };
    });
    this.li = 0;

    const holeGeo = new THREE.PlaneGeometry(0.13, 0.13);
    const holeMat = new THREE.MeshBasicMaterial({ map: holeTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    this.decals = Array.from({ length: 140 }, () => {
      const m = new THREE.Mesh(holeGeo, holeMat);
      m.visible = false;
      scene.add(m);
      return m;
    });
    this.di = 0;
    this.scorchMat = new THREE.MeshBasicMaterial({ map: glowTexture('rgba(0,0,0,0.85)', 'rgba(10,8,6,0.6)'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
    this.scorches = [];

    this.smokes = [];
    this.jets = [];
    this.bombs = [];
    this.bombGeo = new THREE.CylinderGeometry(0.18, 0.12, 1.1, 8);
    this.bombMat = new THREE.MeshStandardMaterial({ color: 0x1d2023, roughness: 0.5, metalness: 0.6 });

    // gas wall
    this.gasUniforms = { time: { value: 0 } };
    const gas = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 150, 128, 1, true),
      new THREE.ShaderMaterial({
        uniforms: this.gasUniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: `uniform float time; varying vec3 vW;
          float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
          float n(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x), mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x), f.y),
                       mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x), mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x), f.y), f.z); }
          void main(){
            vec3 p = vW * 0.07 + vec3(0.0, -time*0.25, time*0.12);
            float s = n(p)*0.55 + n(p*2.3)*0.3 + n(p*5.1)*0.15;
            float fade = smoothstep(95.0, 10.0, vW.y);
            float a = (0.22 + s*0.55) * fade;
            vec3 c = mix(vec3(0.10,0.22,0.05), vec3(0.48,0.72,0.20), s*s*1.4);
            gl_FragColor = vec4(c, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    gas.position.y = 55;
    gas.visible = false;
    gas.frustumCulled = false;
    gas.renderOrder = 3;
    scene.add(gas);
    this.gasWall = gas;
  }

  setScale(px) { this.glow.uniforms.scale.value = px; this.dust.uniforms.scale.value = px; }

  setZone(x, z, r, on) {
    this.gasWall.visible = on && r > 0.4;
    this.gasWall.position.x = x;
    this.gasWall.position.z = z;
    this.gasWall.scale.set(r, 1, r);
  }

  tracer(from, to) {
    const t = this.tracers[this.ti++ % this.tracers.length];
    t.from.copy(from);
    t.dir.subVectors(to, from);
    t.len = t.dir.length();
    if (t.len < 2) return;
    t.dir.divideScalar(t.len);
    t.d = 1;
    t.active = true;
    t.m.lookAt(t.dir);
    t.m.visible = true;
    t.m.position.copy(from);
    t.m.scale.z = 0.01;
  }

  flash(pos, size = 0.6) {
    const f = this.flashes[this.fi++ % this.flashes.length];
    f.s.position.copy(pos);
    f.size = size * (0.8 + Math.random() * 0.5);
    f.s.scale.setScalar(f.size);
    f.s.material.rotation = Math.random() * 6.28;
    f.s.material.opacity = 1;
    f.s.visible = true;
    f.t = f.life = 0.055;
    this.light(pos, 0xffb860, 14, 0.07);
    // a wisp of smoke hangs where the shot was fired, so remote gunfire reads
    // as more than a blinking sprite
    for (let i = 0; i < 2; i++) {
      this.dust.emit({ x: pos.x + rand(0.15), y: pos.y + rand(0.1), z: pos.z + rand(0.15), vx: rand(0.7), vy: 0.5 + Math.random() * 0.5, vz: rand(0.7), t: 0, life: 0.5 + Math.random() * 0.4, s0: 0.12, s1: 0.65, r: 0.5, gr: 0.5, b: 0.5, a: 0.2, drag: 2.6, fadeIn: 30 });
    }
  }

  light(pos, color, peak, life) {
    const l = this.lights[this.li++ % this.lights.length];
    l.l.position.copy(pos);
    l.l.color.set(color);
    l.l.distance = peak > 100 ? 45 : 14;
    l.peak = peak;
    l.life = life;
    l.t = life;
  }

  // forward cone of gas that stalls, then curls up; a few unburnt-powder sparks
  muzzleSmoke(pos, dir, strength = 1) {
    const n = 3 + Math.round(Math.min(2, strength));
    for (let i = 0; i < n; i++) {
      const sp = 2.6 + Math.random() * 2.2 + strength * 0.5;
      this.dust.emit({ x: pos.x + dir.x * 0.25, y: pos.y + dir.y * 0.25, z: pos.z + dir.z * 0.25, vx: dir.x * sp + rand(0.9), vy: dir.y * sp + 0.35 + rand(0.5), vz: dir.z * sp + rand(0.9), t: 0, life: 0.5 + Math.random() * 0.45, s0: 0.06, s1: 0.5 + strength * 0.12, r: 0.52, gr: 0.52, b: 0.52, a: 0.24, drag: 3.4, fadeIn: 36 });
    }
    for (let i = 0; i < 3; i++) {
      const sp = 5 + Math.random() * 5;
      this.glow.emit({ x: pos.x, y: pos.y, z: pos.z, vx: dir.x * sp + rand(2.4), vy: dir.y * sp + rand(2), vz: dir.z * sp + rand(2.4), t: 0, life: 0.1 + Math.random() * 0.16, s0: 0.05, s1: 0.015, r: 1.7, gr: 1.05, b: 0.4, g: 9, drag: 1.2 });
    }
  }

  impact(p, n, mat) {
    const metal = /metal|corrugated|cont_|paint|dark|yellow|rust|^car$/.test(mat);
    const col = mat === 'ground' ? [0.3, 0.23, 0.14] : /wood|crate|barn|floor|log|trunk/.test(mat) ? [0.32, 0.2, 0.1] : /brick|rooftile/.test(mat) ? [0.42, 0.18, 0.12] : [0.5, 0.49, 0.46];
    for (let i = 0; i < 11; i++) {
      this.dust.emit({ x: p.x, y: p.y, z: p.z, vx: n.x * (1 + Math.random() * 2.6) + rand(1.6), vy: n.y * (1 + Math.random() * 2) + rand(1.4) + 0.5, vz: n.z * (1 + Math.random() * 2) + rand(1.6), t: 0, life: 0.45 + Math.random() * 0.5, s0: 0.07, s1: 0.42, r: col[0], gr: col[1], b: col[2], a: 0.75, g: 3, drag: 2.2 });
    }
    const sparks = metal ? 8 : 2;
    for (let i = 0; i < sparks; i++) {
      this.glow.emit({ x: p.x, y: p.y, z: p.z, vx: n.x * 4 + rand(6), vy: n.y * 4 + rand(5) + 1, vz: n.z * 4 + rand(6), t: 0, life: 0.14 + Math.random() * 0.25, s0: 0.06, s1: 0.02, r: 1.6, gr: 1.0, b: 0.4, g: 12 });
    }
    // no bullet holes on things that move
    if (mat !== 'ground' && mat !== 'trunk' && mat !== 'rockbox' && mat !== 'car') {
      const d = this.decals[this.di++ % this.decals.length];
      d.position.set(p.x + n.x * 0.012, p.y + n.y * 0.012, p.z + n.z * 0.012);
      d.lookAt(p.x + n.x, p.y + n.y, p.z + n.z);
      d.rotateZ(Math.random() * 6.28);
      d.visible = true;
    }
  }

  blood(p) {
    for (let i = 0; i < 9; i++) {
      this.dust.emit({ x: p.x, y: p.y, z: p.z, vx: rand(2.6), vy: rand(2) + 0.5, vz: rand(2.6), t: 0, life: 0.3 + Math.random() * 0.25, s0: 0.08, s1: 0.28, r: 0.34, gr: 0.015, b: 0.01, a: 0.85, g: 6, drag: 3 });
    }
  }

  glassShards(p) {
    for (let i = 0; i < 26; i++) {
      this.glow.emit({ x: p.x + rand(0.7), y: p.y + rand(0.6), z: p.z + rand(0.7), vx: rand(3.4), vy: rand(2.6) + 0.4, vz: rand(3.4), t: 0, life: 0.4 + Math.random() * 0.5, s0: 0.07, s1: 0.02, r: 0.75, gr: 1.05, b: 1.35, g: 11 });
    }
    for (let i = 0; i < 8; i++) {
      this.dust.emit({ x: p.x, y: p.y, z: p.z, vx: rand(1.6), vy: rand(1.2), vz: rand(1.6), t: 0, life: 0.5, s0: 0.06, s1: 0.3, r: 0.72, gr: 0.82, b: 0.88, a: 0.5, g: 4, drag: 2 });
    }
  }

  armorShards(p) {
    for (let i = 0; i < 16; i++) {
      this.glow.emit({ x: p.x, y: p.y, z: p.z, vx: rand(6), vy: rand(4) + 1.5, vz: rand(6), t: 0, life: 0.35 + Math.random() * 0.3, s0: 0.09, s1: 0.03, r: 0.35, gr: 0.75, b: 1.6, g: 9 });
    }
  }

  explosion(p, r, camPos) {
    const d = camPos.distanceTo(p);
    this.shake = Math.max(this.shake, Math.max(0, 1 - d / 55));
    this.light(new THREE.Vector3(p.x, p.y + 2, p.z), 0xff8a30, 700, 0.35);
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 1.4, s = 3 + Math.random() * r * 1.8;
      this.glow.emit({ x: p.x, y: p.y + 0.4, z: p.z, vx: Math.cos(a) * Math.cos(e) * s, vy: Math.sin(e) * s, vz: Math.sin(a) * Math.cos(e) * s, t: 0, life: 0.18 + Math.random() * 0.32, s0: 0.9, s1: 2.3, r: 1.2, gr: 0.34 + Math.random() * 0.3, b: 0.06, a: 0.55, drag: 4 });
    }
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * 6.28, s = Math.random() * r * 1.25;
      const k = 0.035 + Math.random() * 0.17;
      this.dust.emit({ x: p.x + rand(2), y: p.y + Math.random() * 1.6, z: p.z + rand(2), vx: Math.cos(a) * s, vy: 0.6 + Math.random() * 6, vz: Math.sin(a) * s, t: 0, life: 1.1 + Math.random() * 2.4, s0: 0.7 + Math.random(), s1: 2.6 + Math.random() * 3.4, r: k * 1.08, gr: k, b: k * 0.92, a: 0.82, drag: 1.7, fadeIn: 12 });
    }
    for (let i = 0; i < 40; i++) {
      this.glow.emit({ x: p.x, y: p.y + 0.3, z: p.z, vx: rand(26), vy: Math.random() * 14, vz: rand(26), t: 0, life: 0.4 + Math.random() * 0.7, s0: 0.16, s1: 0.04, r: 1.7, gr: 0.9, b: 0.3, g: 18, drag: 0.6 });
    }
    const sc = new THREE.Mesh(new THREE.PlaneGeometry(r * 0.9, r * 0.9), this.scorchMat);
    sc.rotation.x = -Math.PI / 2;
    sc.position.set(p.x, p.y - 0.25, p.z);
    this.scene.add(sc);
    this.scorches.push(sc);
    if (this.scorches.length > 40) {
      const old = this.scorches.shift();
      this.scene.remove(old);
      old.geometry.dispose();
    }
  }

  smoke(x, y, z, color, duration) { this.smokes.push({ x, y, z, color, t: duration, acc: 0 }); }

  airstrike(msg) {
    const [px, py, pz] = msg.p;
    this.smoke(px, py, pz, [0.85, 0.1, 0.08], 6);
    if (msg.kind === 'airstrike') {
      const jet = jetModel();
      const dir = new THREE.Vector3(px - msg.from[0], 0, pz - msg.from[1]).normalize();
      jet.position.set(px - dir.x * 330, py + 75, pz - dir.z * 330);
      jet.lookAt(jet.position.clone().sub(dir));
      this.scene.add(jet);
      this.jets.push({ jet, dir, t: 0 });
    }
    for (const [x, y, z, t] of msg.pts) this.bombs.push({ x, y, z, t, mesh: null });
  }

  // a small cloud from a damaged engine
  puff(x, y, z, shade) {
    this.dust.emit({ x: x + rand(0.25), y, z: z + rand(0.25), vx: 0.3 + rand(0.4), vy: 1 + Math.random() * 0.6, vz: rand(0.4), t: 0, life: 1.6, s0: 0.3, s1: 1.6, r: shade, gr: shade, b: shade * 1.05, a: 0.55, fadeIn: 8 });
  }

  update(dt, time, camPos) {
    this.gasUniforms.time.value = time;
    for (const t of this.tracers) {
      if (!t.active) continue;
      t.d += dt * 420;
      const head = Math.min(t.d, t.len), tail = Math.max(1, t.d - 9);
      if (tail >= t.len) { t.active = false; t.m.visible = false; continue; }
      const l = Math.max(0.01, head - tail);
      t.m.scale.z = l;
      t.m.position.copy(t.from).addScaledVector(t.dir, tail + l / 2);
    }
    for (const f of this.flashes) {
      if (!f.s.visible) continue;
      f.t -= dt;
      if (f.t <= 0) { f.s.visible = false; continue; }
      const k = f.t / (f.life || 0.055);
      f.s.material.opacity = k;
      f.s.scale.setScalar((f.size || 0.6) * (1 + (1 - k) * 0.55));
    }
    for (const l of this.lights) {
      l.t -= dt;
      // fast falloff like a real flash, instead of a linear fade
      l.l.intensity = l.t > 0 ? l.peak * Math.pow(l.t / l.life, 1.7) : 0;
    }
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const s = this.smokes[i];
      s.t -= dt;
      s.acc += dt;
      while (s.acc > 0.07) {
        s.acc -= 0.07;
        this.dust.emit({ x: s.x + rand(0.4), y: s.y + 0.2, z: s.z + rand(0.4), vx: 0.8 + rand(0.7), vy: 3.2 + Math.random(), vz: rand(0.7), t: 0, life: 3.2, s0: 0.5, s1: 4, r: s.color[0], gr: s.color[1], b: s.color[2], a: 0.68, fadeIn: 10 });
      }
      if (s.t <= 0) this.smokes.splice(i, 1);
    }
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.t += dt;
      j.jet.position.addScaledVector(j.dir, 150 * dt);
      if (j.t > 5.5) { this.scene.remove(j.jet); this.jets.splice(i, 1); }
    }
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      b.t -= dt;
      if (b.t < 1.0 && !b.mesh) {
        b.mesh = new THREE.Mesh(this.bombGeo, this.bombMat);
        this.scene.add(b.mesh);
      }
      if (b.mesh) b.mesh.position.set(b.x, b.y + Math.max(0, b.t) * 60, b.z);
      if (b.t <= 0) {
        if (b.mesh) this.scene.remove(b.mesh);
        this.bombs.splice(i, 1);
      }
    }
    this.glow.update(dt);
    this.dust.update(dt);
    this.shake = Math.max(0, this.shake - dt * 1.8);
  }

  clear() {
    this.glow.list.length = 0;
    this.dust.list.length = 0;
    this.smokes.length = 0;
    for (const j of this.jets) this.scene.remove(j.jet);
    for (const b of this.bombs) if (b.mesh) this.scene.remove(b.mesh);
    for (const s of this.scorches) this.scene.remove(s);
    this.jets.length = this.bombs.length = this.scorches.length = 0;
    for (const d of this.decals) d.visible = false;
    this.gasWall.visible = false;
  }
}
