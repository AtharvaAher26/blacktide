// Collision, character movement and ray casting against the generated map.
const CELL = 8;
const STEP = 0.55;
const EPS = 1e-4;
// Jolt-style stability without a physics engine: bounded frame time, fixed
// maximum substep, swept vertical collision (below), contact reporting and
// small-overlap depenetration. The world is AABBs + a heightfield, so a full
// rigid-body solver would add weight without adding useful behaviour.
export const PHYSICS_MAX_DT = 0.05;
export const PHYSICS_STEP = 1 / 120;
// Hard cap on upward speed (PLAYER.jump is 5.9). Anything faster is a stacked
// double-jump or bad state, and must never tunnel through a floor slab.
export const MAX_RISE_VY = 6.5;
const key = (cx, cz) => (cx + 2048) * 8192 + (cz + 2048);

export class World {
  constructor(map) {
    this.map = map;
    this.boxes = map.boxes;
    this.brokenWindows = new Set();
    this.grid = new Map();
    this.stamps = new Uint32Array(this.boxes.length);
    this.stamp = 1;
    this.tmp = [];
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      for (let cx = Math.floor(b.x0 / CELL); cx <= Math.floor(b.x1 / CELL); cx++) {
        for (let cz = Math.floor(b.z0 / CELL); cz <= Math.floor(b.z1 / CELL); cz++) {
          const k = key(cx, cz);
          let c = this.grid.get(k);
          if (!c) this.grid.set(k, (c = []));
          c.push(i);
        }
      }
    }
  }

  height(x, z) { return this.map.height(x, z); }

  query(x0, z0, x1, z1, out = []) {
    out.length = 0;
    const s = ++this.stamp;
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
      for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
        const c = this.grid.get(key(cx, cz));
        if (!c) continue;
        for (let j = 0; j < c.length; j++) {
          const i = c[j];
          if (this.stamps[i] === s) continue;
          this.stamps[i] = s;
          const b = this.boxes[i];
          if (b.windowId !== undefined && this.brokenWindows.has(b.windowId)) continue;
          out.push(b);
        }
      }
    }
    return out;
  }

  fits(x, y, z, h, r) {
    const list = this.query(x - r, z - r, x + r, z + r, []);
    for (const b of list) {
      if (x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1 && y + h > b.y0 && y < b.y1) return false;
    }
    return true;
  }

  groundBelow(x, y, z, r, maxDrop) {
    let best = null;
    const th = this.map.height(x, z);
    if (th <= y + 0.02 && th >= y - maxDrop) best = th;
    const list = this.query(x - r, z - r, x + r, z + r, this.tmp);
    for (const b of list) {
      if (x + r <= b.x0 || x - r >= b.x1 || z + r <= b.z0 || z - r >= b.z1) continue;
      if (b.y1 <= y + 0.02 && b.y1 >= y - maxDrop && (best === null || b.y1 > best)) best = b.y1;
    }
    return best;
  }

  _axis(body, delta, axis) {
    if (!delta) return;
    if (axis === 0) body.x += delta;
    else body.z += delta;
    const r = body.r;
    const list = this.query(body.x - r, body.z - r, body.x + r, body.z + r, []);
    for (const b of list) {
      if (body.x + r <= b.x0 || body.x - r >= b.x1 || body.z + r <= b.z0 || body.z - r >= b.z1) continue;
      if (body.y >= b.y1 - 1e-4 || body.y + body.h <= b.y0 + 1e-4) continue;
      const rise = b.y1 - body.y;
      // Step up only onto a real step whose base is at/below our feet. An
      // overhead floor slab (underside above our feet) is a ceiling, never a
      // step, even if our feet are within STEP of its top while penetrating it.
      if (rise <= STEP && b.y0 <= body.y + 0.1 && this.fits(body.x, b.y1 + 0.001, body.z, body.h, r)) {
        body.y = b.y1 + 0.001;
        continue;
      }
      body.blocked = true;
      if (axis === 0) {
        body.x = delta > 0 ? b.x0 - r - 0.001 : b.x1 + r + 0.001;
        body.contact.x = delta > 0 ? -1 : 1;
        if ((delta > 0 && body.vx > 0) || (delta < 0 && body.vx < 0)) body.vx = 0;
      } else {
        body.z = delta > 0 ? b.z0 - r - 0.001 : b.z1 + r + 0.001;
        body.contact.z = delta > 0 ? -1 : 1;
        if ((delta > 0 && body.vz > 0) || (delta < 0 && body.vz < 0)) body.vz = 0;
      }
    }
  }

  // Push a body out of a small horizontal overlap (spawn/mantle/network
  // correction) along the shallowest face. Deep overlaps are left alone:
  // ejecting those sideways could throw a player through a building.
  _depenetrate(body) {
    const r = body.r;
    for (const b of this.query(body.x - r, body.z - r, body.x + r, body.z + r, [])) {
      if (body.x + r <= b.x0 || body.x - r >= b.x1 || body.z + r <= b.z0 || body.z - r >= b.z1) continue;
      if (body.y >= b.y1 - EPS || body.y + body.h <= b.y0 + EPS) continue;
      if (b.y1 - body.y <= STEP && b.y0 <= body.y + 0.1) continue; // a step, handled by _axis
      const pushes = [
        [body.x + r - b.x0, -1, 0], [b.x1 - (body.x - r), 1, 0],
        [body.z + r - b.z0, 0, -1], [b.z1 - (body.z - r), 0, 1],
      ].sort((a, c) => a[0] - c[0]);
      const [depth, nx, nz] = pushes[0];
      if (depth > 0.45) continue;
      body.x += nx * (depth + 0.001);
      body.z += nz * (depth + 0.001);
      body.blocked = true;
      body.contact.x = nx; body.contact.z = nz;
      if (nx && ((nx < 0 && body.vx > 0) || (nx > 0 && body.vx < 0))) body.vx = 0;
      if (nz && ((nz < 0 && body.vz > 0) || (nz > 0 && body.vz < 0))) body.vz = 0;
    }
  }

  // body: { x, y, z, vx, vy, vz, h, r, onGround }
  move(body, dt) {
    if (![body.x, body.y, body.z].every(Number.isFinite)) return;
    for (const k of ['vx', 'vy', 'vz']) if (!Number.isFinite(body[k])) body[k] = 0;
    body.vx = Math.max(-80, Math.min(80, body.vx));
    body.vz = Math.max(-80, Math.min(80, body.vz));
    body.vy = Math.max(-70, Math.min(MAX_RISE_VY, body.vy));
    const frameDt = Math.max(0, Math.min(PHYSICS_MAX_DT, Number.isFinite(dt) ? dt : 0));
    body.contact = { x: 0, z: 0, ground: false, ceiling: false };
    body.blocked = false;
    if (!frameDt) return;
    this._depenetrate(body);
    const travel = Math.hypot(body.vx, body.vy, body.vz) * frameDt;
    const steps = Math.max(1, Math.ceil(frameDt / PHYSICS_STEP), Math.ceil(travel / 0.22));
    const sdt = frameDt / steps;
    body.substeps = steps;
    for (let s = 0; s < steps; s++) this._step(body, sdt);
  }

  _step(body, dt) {
    const wasGround = body.onGround;
    body.onGround = false;
    this._axis(body, body.vx * dt, 0);
    this._axis(body, body.vz * dt, 2);
    const prevY = body.y;
    body.y += body.vy * dt;
    const r = body.r;
    const list = this.query(body.x - r, body.z - r, body.x + r, body.z + r, this.tmp);
    for (const b of list) {
      if (body.x + r <= b.x0 || body.x - r >= b.x1 || body.z + r <= b.z0 || body.z - r >= b.z1) continue;
      // Swept floor/ceiling collision, both directions, with no snap
      // tolerance: landing requires the feet to have started this step at or
      // above the top face, and a ceiling hit requires the head to have
      // started at or below the underside. The old 0.35m tolerance let a
      // body that had penetrated a slab from below snap up on top of it.
      if (body.vy <= 0 && prevY >= b.y1 - EPS && body.y <= b.y1) {
        body.y = b.y1;
        body.vy = 0;
        body.onGround = true;
        body.contact.ground = true;
      } else if (body.vy > 0 && prevY + body.h <= b.y0 + EPS && body.y + body.h >= b.y0) {
        body.y = b.y0 - body.h;
        body.vy = 0;
        body.contact.ceiling = true;
      } else if (body.y < b.y1 && body.y + body.h > b.y0 && prevY < b.y1 - EPS && prevY + body.h <= b.y1 + EPS && b.y0 > prevY + EPS) {
        // Already penetrating an overhead box (entered sideways, mantled or
        // teleported into it) with the head still below its top: resolve back
        // underneath it, never pop out on top.
        body.y = b.y0 - body.h;
        if (body.vy > 0) body.vy = 0;
      }
    }
    const th = this.map.height(body.x, body.z);
    if (body.y <= th) {
      body.y = th;
      if (body.vy < 0) body.vy = 0;
      body.onGround = true;
      body.contact.ground = true;
    }
    if (wasGround && !body.onGround && body.vy <= 0) {
      const g = this.groundBelow(body.x, body.y, body.z, r, 0.42);
      if (g !== null) {
        body.y = g;
        body.vy = 0;
        body.onGround = true;
        body.contact.ground = true;
      }
    }
  }

  _rayBox(b, ox, oy, oz, ix, iy, iz, maxT, hit) {
    let t1 = (b.x0 - ox) * ix, t2 = (b.x1 - ox) * ix;
    let tmin = Math.min(t1, t2), tmax = Math.max(t1, t2), axis = 0;
    t1 = (b.y0 - oy) * iy;
    t2 = (b.y1 - oy) * iy;
    const ymin = Math.min(t1, t2);
    if (ymin > tmin) { tmin = ymin; axis = 1; }
    tmax = Math.min(tmax, Math.max(t1, t2));
    t1 = (b.z0 - oz) * iz;
    t2 = (b.z1 - oz) * iz;
    const zmin = Math.min(t1, t2);
    if (zmin > tmin) { tmin = zmin; axis = 2; }
    tmax = Math.min(tmax, Math.max(t1, t2));
    if (tmax < tmin || tmax < 0 || tmin > maxT || tmin < 0) return false;
    hit.t = tmin;
    hit.axis = axis;
    hit.box = b;
    return true;
  }

  rayTerrain(ox, oy, oz, dx, dy, dz, maxD) {
    let prevT = 0;
    for (let t = 1.5; prevT < maxD; t += 1.5) {
      const tt = Math.min(t, maxD);
      const x = ox + dx * tt, y = oy + dy * tt, z = oz + dz * tt;
      if (dy >= 0 && y > 60) return null;
      if (y < this.map.height(x, z)) {
        let a = prevT, b = tt;
        for (let i = 0; i < 8; i++) {
          const m = (a + b) / 2;
          if (oy + dy * m < this.map.height(ox + dx * m, oz + dz * m)) b = m;
          else a = m;
        }
        return a;
      }
      prevT = tt;
    }
    return null;
  }

  // Direction must be normalised. Returns { t, nx, ny, nz, mat } or null.
  raycast(ox, oy, oz, dx, dy, dz, maxD, terrain = true) {
    const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9);
    let best = maxD, found = null;
    const hit = {};
    let cx = Math.floor(ox / CELL), cz = Math.floor(oz / CELL);
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const ddx = Math.abs(CELL * ix), ddz = Math.abs(CELL * iz);
    let tx = (dx > 0 ? (cx + 1) * CELL - ox : ox - cx * CELL) * Math.abs(ix);
    let tz = (dz > 0 ? (cz + 1) * CELL - oz : oz - cz * CELL) * Math.abs(iz);
    let enter = 0;
    const s = ++this.stamp;
    for (let guard = 0; guard < 200 && enter <= best; guard++) {
      const c = this.grid.get(key(cx, cz));
      if (c) {
        for (let j = 0; j < c.length; j++) {
          const i = c[j];
          if (this.stamps[i] === s) continue;
          this.stamps[i] = s;
          if (this.boxes[i].mat === 'windowglass') continue; // transparent: sight/bullets pass, fire code breaks it
          if (this._rayBox(this.boxes[i], ox, oy, oz, ix, iy, iz, best, hit)) {
            best = hit.t;
            found = { axis: hit.axis, box: hit.box };
          }
        }
      }
      if (tx < tz) { enter = tx; tx += ddx; cx += sx; }
      else { enter = tz; tz += ddz; cz += sz; }
    }
    let res = null;
    if (found) {
      res = { t: best, nx: 0, ny: 0, nz: 0, mat: found.box.mat };
      if (found.axis === 0) res.nx = -Math.sign(dx);
      else if (found.axis === 1) res.ny = -Math.sign(dy);
      else res.nz = -Math.sign(dz);
    }
    if (terrain) {
      const tt = this.rayTerrain(ox, oy, oz, dx, dy, dz, best);
      if (tt !== null && tt < best) res = { t: tt, nx: 0, ny: 1, nz: 0, mat: 'ground' };
    }
    return res;
  }

  breakWindow(id) { this.brokenWindows.add(id); }
  // body centre inside a broken window opening (vaulting through): the sill
  // and header boxes legitimately overlap a crouched body there
  inWindowOpening(x, y, z) {
    for (const w of this.map.windows ?? []) {
      if (!this.brokenWindows.has(w.id)) continue;
      if (Math.abs(x - w.cx) < 0.8 && Math.abs(z - w.cz) < 0.8 && y > w.sill - 0.45 && y < w.sill + 0.65) return true;
    }
    return false;
  }
  // nearest intact window pane along a ray, or null
  windowHit(ox, oy, oz, dx, dy, dz, maxD) {
    const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9);
    let best = maxD, found = null;
    const hit = {};
    for (const w of this.map.windows ?? []) {
      if (this.brokenWindows.has(w.id)) continue;
      if (Math.abs(w.cx - ox) > maxD + 2 || Math.abs(w.cz - oz) > maxD + 2) continue;
      if (this._rayBox(w, ox, oy, oz, ix, iy, iz, best, hit)) { best = hit.t; found = w; }
    }
    return found ? { t: best, window: found } : null;
  }

  // Line of sight between two points.
  los(ax, ay, az, bx, by, bz) {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const l = Math.hypot(dx, dy, dz);
    if (l < 0.01) return true;
    dx /= l; dy /= l; dz /= l;
    return !this.raycast(ax, ay, az, dx, dy, dz, l - 0.05);
  }
}

// Entity hit test: head sphere + body box. Returns { t, head } or null.
export function hitActor(ox, oy, oz, dx, dy, dz, px, py, pz, height, downed) {
  const headY = py + (downed ? 0.55 : height - 0.17);
  const hx = px - ox, hy = headY - oy, hz = pz - oz;
  const proj = hx * dx + hy * dy + hz * dz;
  if (proj > 0) {
    const d2 = hx * hx + hy * hy + hz * hz - proj * proj;
    const r = 0.19;
    if (d2 < r * r) return { t: proj - Math.sqrt(r * r - d2), head: true };
  }
  const w = downed ? 0.55 : 0.34;
  const y1 = py + (downed ? 0.6 : height - 0.3);
  const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9);
  let t1 = (px - w - ox) * ix, t2 = (px + w - ox) * ix;
  let tmin = Math.min(t1, t2), tmax = Math.max(t1, t2);
  t1 = (py - oy) * iy; t2 = (y1 - oy) * iy;
  tmin = Math.max(tmin, Math.min(t1, t2)); tmax = Math.min(tmax, Math.max(t1, t2));
  t1 = (pz - w - oz) * iz; t2 = (pz + w - oz) * iz;
  tmin = Math.max(tmin, Math.min(t1, t2)); tmax = Math.min(tmax, Math.max(t1, t2));
  if (tmax < tmin || tmax < 0) return null;
  return { t: Math.max(0, tmin), head: false };
}

// Grenade flight with damped bounces.
export function stepNade(world, p, dt) {
  p.vy -= 17 * dt;
  let dx = p.vx * dt, dy = p.vy * dt, dz = p.vz * dt;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-5) return;
  const hit = world.raycast(p.x, p.y, p.z, dx / len, dy / len, dz / len, len + 0.08);
  if (hit) {
    const t = Math.max(0, hit.t - 0.08);
    p.x += (dx / len) * t;
    p.y += (dy / len) * t;
    p.z += (dz / len) * t;
    const dot = p.vx * hit.nx + p.vy * hit.ny + p.vz * hit.nz;
    p.vx = (p.vx - 2 * dot * hit.nx) * 0.45;
    p.vy = (p.vy - 2 * dot * hit.ny) * 0.4;
    p.vz = (p.vz - 2 * dot * hit.nz) * 0.45;
  } else {
    p.x += dx;
    p.y += dy;
    p.z += dz;
  }
}
