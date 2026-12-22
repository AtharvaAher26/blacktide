// Drivable cars: handling, seating, collision and hit tests. The driver's client and the server
// run the same code, so what the driver feels is what the server checks.
// Heading: forward = (sin yaw, cos yaw), matching the car models (nose towards +Z).
import { CARS, CAR_SIZE, HALF } from './map.js';

export const CAR = {
  hp: 1000,
  maxSpeed: 22, maxReverse: 7,
  accel: 9.5, reverse: 5, brake: 20, rolling: 1.8, drag: 0.004,
  wheelbase: 2.7, maxSteer: 0.6,
  reach: 2.3, // how close you must stand to get in
};
export const HALF_L = CAR_SIZE.length / 2, HALF_W = CAR_SIZE.width / 2;
// the same outline as the wrecks' collision boxes in map.js
const LOW = 0.36, HOOD = 1.06, ROOF = 1.72, CABIN_W = CAR_SIZE.width * 0.46;
// three circles down the length approximate the body when driving
const CIRCLES = [-1.18, 0, 1.18], RADIUS = 1.0;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// local coordinates: x = to the car's left, z = towards the nose
export function carToWorld(car, lx, ly, lz) {
  const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
  return [car.x + c * lx + s * lz, car.y + ly, car.z - s * lx + c * lz];
}
export function worldToCar(car, x, z) {
  const s = Math.sin(car.yaw), c = Math.cos(car.yaw), dx = x - car.x, dz = z - car.z;
  return [c * dx - s * dz, s * dx + c * dz];
}
export function distToCar(car, x, z) {
  const [lx, lz] = worldToCar(car, x, z);
  return Math.hypot(Math.max(0, Math.abs(lx) - HALF_W), Math.max(0, Math.abs(lz) - HALF_L));
}

// seat 0 drives. Positions are where the occupant's feet would be.
export function seatOffset(type, seat) {
  const [, to] = CARS[type].cabin;
  const front = -HALF_L + to * CAR_SIZE.length - 0.8;
  const bed = type === 'truck' && seat > 1;
  const z = seat < 2 ? front : bed ? -1.35 : front - 0.85;
  return [seat % 2 ? -0.42 : 0.42, bed ? 0.55 : 0.28, z];
}
export const seatPos = (car, seat) => carToWorld(car, ...seatOffset(car.type, seat));

// Deepest overlap of the car with the world or another car, as a push-out: { nx, nz, depth }.
export function carContact(world, car, others = []) {
  let best = null;
  const hit = (nx, nz, depth) => { if (depth > 0 && (!best || depth > best.depth)) best = { nx, nz, depth }; };
  const s = Math.sin(car.yaw), c = Math.cos(car.yaw), list = [];
  for (const off of CIRCLES) {
    const x = car.x + s * off, z = car.z + c * off;
    for (const b of world.query(x - RADIUS, z - RADIUS, x + RADIUS, z + RADIUS, list)) {
      if (b.y1 < car.y + 0.55 || b.y0 > car.y + 1.5) continue;
      const px = clamp(x, b.x0, b.x1), pz = clamp(z, b.z0, b.z1), d = Math.hypot(x - px, z - pz);
      if (d >= RADIUS) continue;
      if (d > 1e-4) hit((x - px) / d, (z - pz) / d, RADIUS - d);
      else {
        // centre inside the box: leave by the nearest face
        const faces = [[-1, 0, x - b.x0], [1, 0, b.x1 - x], [0, -1, z - b.z0], [0, 1, b.z1 - z]].sort((p, q) => p[2] - q[2])[0];
        hit(faces[0], faces[1], faces[2] + RADIUS);
      }
    }
    // the sea, cliffs and the edge of the island act as walls, pushing back towards the car
    const g = world.height(x, z);
    if (g < 0.15 || g - car.y > 1.15 || Math.abs(x) > HALF - 3 || Math.abs(z) > HALF - 3) {
      const dx = car.x - x, dz = car.z - z, l = Math.hypot(dx, dz);
      hit(l > 0.1 ? dx / l : -s, l > 0.1 ? dz / l : -c, 0.25);
    }
    for (const o of others) {
      if (o === car || Math.abs(o.y - car.y) > 1.6 || Math.hypot(o.x - car.x, o.z - car.z) > 6) continue;
      const os = Math.sin(o.yaw), oc = Math.cos(o.yaw);
      for (const k of CIRCLES) {
        const dx = x - (o.x + os * k), dz = z - (o.z + oc * k), d = Math.hypot(dx, dz);
        if (d > 1e-4 && d < RADIUS * 2) hit(dx / d, dz / d, (RADIUS * 2 - d) * 0.5);
      }
    }
  }
  return best;
}

const ground = (world, x, y, z) => world.groundBelow(x, y + 0.7, z, 0.6, 30) ?? world.height(x, z);

// drive = { throttle: -1..1, steer: -1..1 (right is positive), brake }. Returns the impact speed.
export function stepCar(world, car, drive, dt, others) {
  const steps = Math.max(1, Math.ceil((Math.abs(car.speed) * dt) / 0.35));
  let impact = 0;
  for (let i = 0; i < steps; i++) impact = Math.max(impact, step(world, car, drive, dt / steps, others));
  return impact;
}

function step(world, car, { throttle = 0, steer = 0, brake = false }, dt, others) {
  let v = car.speed;
  if (throttle > 0) v += (v < -0.5 ? CAR.brake : CAR.accel * Math.max(0, 1 - (v / CAR.maxSpeed) ** 3)) * throttle * dt;
  else if (throttle < 0) v += (v > 0.5 ? CAR.brake : CAR.reverse * Math.max(0, 1 - (-v / CAR.maxReverse) ** 3)) * throttle * dt;
  // gravity along the slope, felt only by a car that is already rolling or being driven
  const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
  if (throttle || Math.abs(v) > 0.6) {
    const rise = world.height(car.x + s * 1.4, car.z + c * 1.4) - world.height(car.x - s * 1.4, car.z - c * 1.4);
    v -= clamp(rise / 2.8, -0.5, 0.5) * 7 * dt;
  }
  const resist = (throttle ? 0.3 : CAR.rolling) + CAR.drag * v * v + (brake ? CAR.brake * 0.8 : 0);
  v = Math.sign(v) * Math.max(0, Math.abs(v) - resist * dt);
  v = clamp(v, -CAR.maxReverse, CAR.maxSpeed);

  const lock = CAR.maxSteer / (1 + Math.abs(v) / 13);
  car.steer += clamp(steer * lock - car.steer, -3.2 * dt, 3.2 * dt);
  const px = car.x, pz = car.z, pyaw = car.yaw;
  car.yaw -= clamp((v * Math.tan(car.steer)) / CAR.wheelbase, -2.1, 2.1) * dt * (brake && Math.abs(v) > 8 ? 1.5 : 1);
  car.yaw = Math.atan2(Math.sin(car.yaw), Math.cos(car.yaw));
  car.x += Math.sin(car.yaw) * v * dt;
  car.z += Math.cos(car.yaw) * v * dt;

  let impact = 0, contact = null;
  for (let i = 0; i < 4; i++) {
    contact = carContact(world, car, others);
    if (!contact) break;
    car.x += contact.nx * (contact.depth + 0.002);
    car.z += contact.nz * (contact.depth + 0.002);
    const into = -(Math.sin(car.yaw) * contact.nx + Math.cos(car.yaw) * contact.nz) * Math.sign(v);
    if (into > 0) {
      impact = Math.max(impact, Math.abs(v) * into);
      // head-on stops the car, a glancing touch only scrubs some speed off
      v *= into > 0.75 ? -0.18 : 1 - into * into * 0.7;
    }
  }
  if (contact && contact.depth > 0.3) {
    // wedged: stay where we were
    car.x = px; car.z = pz; car.yaw = pyaw;
    v *= -0.2;
  }
  car.speed = Math.abs(v) < 0.04 && !throttle ? 0 : v;
  car.y = ground(world, car.x, car.y, car.z);
  return impact;
}

// distance along a ray to the bodywork (lower body or cabin), or null
export function rayCar(car, ox, oy, oz, dx, dy, dz, maxT) {
  const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
  const rx = ox - car.x, rz = oz - car.z;
  const o = [c * rx - s * rz, oy - car.y, s * rx + c * rz], d = [c * dx - s * dz, dy, s * dx + c * dz];
  const slab = (lo, hi, far) => {
    let t0 = 0, t1 = far;
    for (let k = 0; k < 3; k++) {
      const inv = 1 / (d[k] || 1e-9);
      const a = (lo[k] - o[k]) * inv, b = (hi[k] - o[k]) * inv;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
      if (t1 < t0) return null;
    }
    // a muzzle already inside the box (someone leaning on the car) is not a hit
    return t0 > 0 ? t0 : null;
  };
  const [from, to] = CARS[car.type].cabin;
  const body = slab([-HALF_W, LOW, -HALF_L], [HALF_W, HOOD, HALF_L], maxT);
  const cabin = slab([-CABIN_W, HOOD, -HALF_L + from * CAR_SIZE.length], [CABIN_W, ROOF, -HALF_L + to * CAR_SIZE.length], body ?? maxT);
  return cabin ?? body;
}

// a free spot to step out to: by your own door, the other side, behind, in front, else the roof
export function exitSpot(world, car, seat) {
  const [sx, , sz] = seatOffset(car.type, seat);
  const side = Math.sign(sx) * (HALF_W + 0.7);
  for (const [lx, lz] of [[side, sz], [-side, sz], [side, 0], [-side, 0], [0, -HALF_L - 0.8], [0, HALF_L + 0.8]]) {
    const [x, , z] = carToWorld(car, lx, 0, lz);
    const y = ground(world, x, car.y, z);
    if (Math.abs(y - car.y) < 1.5 && y > -0.5 && world.fits(x, y + 0.05, z, 1.8, 0.36) && world.los(car.x, car.y + 1.2, car.z, x, y + 1.2, z)) return [x, y + 0.02, z];
  }
  return [car.x, car.y + ROOF + 0.05, car.z];
}

// keep someone on foot out of a car; they can stand on top of it
export function pushOut(body, car) {
  if (body.y > car.y + ROOF + 0.05 || body.y + body.h < car.y + 0.4) return;
  const [lx, lz] = worldToCar(car, body.x, body.z);
  const px = HALF_W + body.r - Math.abs(lx), pz = HALF_L + body.r - Math.abs(lz);
  if (px <= 0 || pz <= 0) return;
  const [from, to] = CARS[car.type].cabin, along = lz / CAR_SIZE.length + 0.5;
  const top = car.y + (along >= from && along <= to ? ROOF : HOOD);
  if (body.y >= top - 0.35) {
    if (body.y <= top && body.vy <= 0) { body.y = top; body.vy = 0; body.onGround = true; }
    return;
  }
  const out = carToWorld(car, px < pz ? (lx < 0 ? -1 : 1) * (HALF_W + body.r) : lx, 0, px < pz ? lz : (lz < 0 ? -1 : 1) * (HALF_L + body.r));
  body.x = out[0];
  body.z = out[2];
}
