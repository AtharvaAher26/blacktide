// Drivable cars on screen: meshes, snapshot interpolation, your own driving, and collision.
// The handling itself is in shared/vehicle.js so the server runs the same code.
import * as THREE from 'three';
import { carParts, carMaterial } from './vehicles.js';
import { CAR, distToCar, stepCar, rayCar, pushOut } from '../../shared/vehicle.js';

export const CAR_NAMES = { sedan: 'SEDAN', suv: 'SUV', truck: 'TRUCK', van: 'VAN', police_car: 'CRUISER', suv_luxury: '4X4', boat: 'BOAT' };

const lerp = (a, b, k) => a + (b - a) * k;
const angLerp = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

function boatParts() {
  const geos = [];
  const add = (w,h,d,x,y,z,c,ry=0) => { const g=new THREE.BoxGeometry(w,h,d); if(ry)g.rotateY(ry); g.translate(x,y,z); const n=g.attributes.position.count, arr=new Float32Array(n*3), col=new THREE.Color(c); for(let i=0;i<n;i++)arr.set([col.r,col.g,col.b],i*3); g.setAttribute('color',new THREE.BufferAttribute(arr,3)); g.deleteAttribute('uv'); geos.push(g.toNonIndexed()); };
  add(1.9,0.55,5.2,0,0.35,0,0x24506e); add(1.5,0.18,4.4,0,0.68,-0.2,0xd8dee6); add(1.2,0.7,1.2,0,1.0,0.7,0xe8e8e8); add(1.24,0.3,0.06,0,1.12,0.08,0x6fb0d8);
  add(0.5,0.6,0.35,0,0.55,-2.75,0x17181a); add(1.7,0.12,0.8,0,0.62,2.15,0x2f6fb5,0.0);
  // merge manually via BufferGeometryUtils would need import; use group-like single geometry from first + attach rest as wheels pivots is wrong, so merge positions
  let total=0; for(const g of geos) total+=g.attributes.position.count;
  const pos=new Float32Array(total*3), nor=new Float32Array(total*3), col=new Float32Array(total*3); let o=0;
  for(const g of geos){ pos.set(g.attributes.position.array,o*3); nor.set(g.attributes.normal.array,o*3); col.set(g.attributes.color.array,o*3); o+=g.attributes.position.count; }
  const body=new THREE.BufferGeometry(); body.setAttribute('position',new THREE.BufferAttribute(pos,3)); body.setAttribute('normal',new THREE.BufferAttribute(nor,3)); body.setAttribute('color',new THREE.BufferAttribute(col,3));
  return { body, wheels: [] };
}
export class Cars {
  constructor(scene, map, world, effects) {
    this.map = map;
    this.world = world;
    this.effects = effects;
    this.burnt = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0x2a2523, roughness: 0.95, metalness: 0.1 });
    this.root = new THREE.Group();
    scene.add(this.root);
    this.cache = new Map(); // per-map car meshes: switching maps reattaches, never rebuilds
    this.buildList(map);
    this.cache.set(map.mapId, this.list);
    this.reset();
  }

  buildList(map) {
    this.list = map.vehicles.map((v, id) => this.build(v, id));
    for (const [type, paint, x, z, yaw] of [['sedan','paint_blue',-178,132,0],['suv','paint_green',150,-118,0],['sedan','paint_red',-108,-148,1.57],['van','paint_blue',190,92,0],['suv','paint_green',34,184,1.57],['sedan','paint_white',212,-4,0],['truck','olive',-208,2,0],['suv_luxury','yellow',2,-202,1.57]]) this.list.push(this.build({ type, paint, x, y: Math.max(0, map.height(x, z)), z, yaw }, this.list.length));
    for (const [x, z, yaw] of [[-255,150,0.4],[-240,190,-0.3],[-265,110,0.9]]) this.list.push(this.build({ type: 'boat', paint: 'boat', x, y: 0.1, z, yaw }, this.list.length));
  }
  setMap(map, world) {
    this.map = map; this.world = world;
    while (this.root.children.length) this.root.remove(this.root.children[0]);
    if (this.cache.has(map.mapId)) {
      this.list = this.cache.get(map.mapId);
      for (const c of this.list) this.root.add(c.group);
    } else {
      this.buildList(map);
      this.cache.set(map.mapId, this.list);
    }
    this.reset();
  }
  build(spawn, id) {
    const { body, wheels } = spawn.type === 'boat' ? boatParts() : carParts(spawn.type, spawn.paint);
    const group = new THREE.Group();
    group.rotation.order = 'YXZ';
    const meshes = [];
    const mesh = (geometry) => {
      const m = new THREE.Mesh(geometry, carMaterial);
      m.castShadow = m.receiveShadow = true;
      meshes.push(m);
      return m;
    };
    group.add(mesh(body));
    const turning = [];
    for (const w of wheels) {
      const pivot = new THREE.Group();
      pivot.position.set(w.x, w.y, w.z);
      const m = mesh(w.geometry);
      pivot.add(m);
      group.add(pivot);
      // a spare on the back door sits on the centre line and does not turn
      if (Math.abs(w.x) > 0.4) turning.push({ pivot, mesh: m, front: w.front, radius: w.y });
    }
    this.root.add(group);
    return { id, type: spawn.type, paint: spawn.paint, spawn, group, meshes, wheels: turning };
  }

  // back to the parking spots, then whatever the server says
  reset(rows) {
    for (const c of this.list) {
      const { x, y, z, yaw } = c.spawn;
      Object.assign(c, { x, y, z, yaw, speed: 0, steer: 0, hp: CAR.hp, fuel: 100, seats: [0, 0, 0, 0], dead: false, buf: [], local: false, smokeT: 0 });
      this.paint(c, carMaterial);
    }
    for (const row of rows ?? []) this.apply(row);
    for (const c of this.list) this.pose(c, 0);
  }

  paint(c, material) { for (const m of c.meshes) m.material = material; }

  // a row from the server; without a time it takes effect at once
  apply([id, x, y, z, yaw, speed, steer, hp, seats, type, fuel], time) {
    const c = this.list[id];
    if (!c) return;
    c.hp = hp;
    c.seats = seats;
    if (fuel !== undefined) c.fuel = fuel;
    if (hp <= 0 && !c.dead) {
      c.dead = true;
      this.paint(c, this.burnt);
      if (time !== undefined) this.effects.smoke(x, y + 0.6, z, [0.07, 0.07, 0.07], 40);
    }
    if (c.local) return; // you are driving it
    if (time === undefined) Object.assign(c, { x, y, z, yaw, speed, steer });
    else {
      c.buf.push({ t: time, x, y, z, yaw, speed, steer });
      if (c.buf.length > 30) c.buf.shift();
    }
  }

  // take over the wheel from where the server last had the car
  take(id) {
    const c = this.list[id], last = c.buf[c.buf.length - 1];
    if (last) Object.assign(c, { x: last.x, y: last.y, z: last.z, yaw: last.yaw, speed: last.speed, steer: last.steer });
    c.buf.length = 0;
    c.local = true;
  }

  release(id) {
    const c = this.list[id];
    c.local = false;
    c.buf.length = 0;
  }

  // the server refused a position: fall back to its own
  correct([id, x, y, z, yaw]) { Object.assign(this.list[id], { x, y, z, yaw, speed: 0, steer: 0 }); }

  drive(id, controls, dt) { return stepCar(this.world, this.list[id], controls, dt, this.list); }

  interpolate(c, time) {
    const buf = c.buf;
    if (!buf.length) return;
    let i = buf.length - 1;
    while (i > 0 && buf[i].t > time) i--;
    const p = buf[i], q = buf[i + 1] ?? p;
    const k = q === p ? 0 : Math.max(0, Math.min(1, (time - p.t) / (q.t - p.t)));
    c.x = lerp(p.x, q.x, k);
    c.y = lerp(p.y, q.y, k);
    c.z = lerp(p.z, q.z, k);
    c.yaw = angLerp(p.yaw, q.yaw, k);
    c.speed = lerp(p.speed, q.speed, k);
    c.steer = lerp(p.steer, q.steer, k);
  }

  // lean with the ground, turn the wheels
  pose(c, dt) {
    const map = this.map;
    let pitch = 0, roll = 0;
    if (Math.abs(c.y - map.height(c.x, c.z)) < 0.08) {
      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
      const at = (along, side) => map.height(c.x + fx * along + fz * side, c.z + fz * along - fx * side);
      pitch = Math.atan2(at(-1.4, 0) - at(1.4, 0), 2.8);
      roll = Math.atan2(at(0, 0.8) - at(0, -0.8), 1.6);
    }
    c.group.position.set(c.x, c.y, c.z);
    c.group.rotation.set(pitch, c.yaw, roll);
    for (const w of c.wheels) {
      w.mesh.rotation.x += (c.speed * dt) / w.radius;
      if (w.front) w.pivot.rotation.y = -c.steer;
    }
  }

  update(dt, renderTime) {
    for (const c of this.list) {
      if (!c.local) this.interpolate(c, renderTime);
      this.pose(c, dt);
      // a badly damaged car smokes, darker as it gets worse
      if (!c.dead && c.hp < CAR.hp * 0.45 && (c.smokeT -= dt) <= 0) {
        const bad = c.hp < CAR.hp * 0.2;
        c.smokeT = bad ? 0.07 : 0.16;
        this.effects.puff(c.x + Math.sin(c.yaw) * 1.5, c.y + 0.9, c.z + Math.cos(c.yaw) * 1.5, bad ? 0.08 : 0.42);
      }
    }
  }

  // people on foot cannot walk through cars, but can stand on them
  collide(body) {
    for (const c of this.list) if (Math.abs(body.x - c.x) < 4 && Math.abs(body.z - c.z) < 4) pushOut(body, c);
  }

  raycast(o, d, maxT, skip) {
    let best = maxT, hit = null;
    for (const c of this.list) {
      if (c.id === skip) continue;
      const t = rayCar(c, o.x, o.y, o.z, d.x, d.y, d.z, best);
      if (t !== null && t < best) { best = t; hit = { t, car: c }; }
    }
    return hit;
  }

  // the closest car you could get into from here; `mine` says whether a soldier is on your side
  enterable(body, mine) {
    let best = null, bd = CAR.reach;
    for (const c of this.list) {
      if (c.dead || Math.abs(c.y - body.y) > 2.4) continue;
      if (c.seats.every((s) => s) || c.seats.some((s) => s && !mine(s))) continue;
      const d = distToCar(c, body.x, body.z);
      if (d <= bd) { bd = d; best = c; }
    }
    return best;
  }

  // the closest other car with someone at the wheel, for its engine note
  running(pos, skip) {
    let best = null, bd = 90;
    for (const c of this.list) {
      if (c.dead || c.id === skip || !c.seats[0]) continue;
      const d = Math.hypot(c.x - pos.x, c.z - pos.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best && { car: best, dist: bd };
  }
}
