// Local movement prediction: running, sliding, mantling, freefall and parachute.
import { ST, FL, PLAYER, WEAPONS } from '../../shared/config.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class LocalPlayer {
  constructor(world) {
    this.world = world;
    this.reset(0, 0, 0, ST.PLANE);
    this.yaw = 0;
    this.pitch = 0;
    this.seq = 0;
  }

  reset(x, y, z, state) {
    this.body = { x, y, z, vx: 0, vy: 0, vz: 0, h: PLAYER.standH, r: PLAYER.radius, onGround: false };
    this.state = state;
    this.crouch = false;
    this.slideT = 0;
    this.sprint = false;
    this.tacT = 0; this.tacCd = 0; this.lean = 0;
    this.ads = false;
    this.mantle = null;
    this.vault = null;
    this.landed = false;
    this.fallSpeed = 0;
    this.eye = PLAYER.eyeStand;
    this.stepAcc = 0;
  }

  teleport(p, yaw, state, seq) {
    this.reset(p[0], p[1], p[2], state);
    this.seq = seq;
    if (yaw !== undefined && (state === ST.GULAG)) { this.yaw = yaw; this.pitch = 0; }
  }

  look(dx, dy, sens, zoom) {
    const k = (0.0021 * sens) / zoom;
    this.yaw -= dx * k;
    this.pitch = clamp(this.pitch - dy * k, -1.5, 1.5);
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
  }

  height() { return this.state === ST.DOWNED ? PLAYER.downH : this.crouch || this.slideT > 0 ? PLAYER.crouchH : PLAYER.standH; }

  flags() {
    return (this.crouch ? FL.CROUCH : 0) | (this.sprint ? FL.SPRINT : 0) | (this.slideT > 0 ? FL.SLIDE : 0) | (this.ads ? FL.ADS : 0) | (this.body.onGround ? 0 : FL.AIR) | (this.lean < -0.3 ? FL.LEANL : this.lean > 0.3 ? FL.LEANR : 0) | (this.tacT > 0 ? FL.TAC : 0);
  }

  tryMantle() {
    // facing an intact window: glass must be broken first, no mantling through it
    const wv = this.windowVault();
    if (wv && !wv.broken) return false;
    const b = this.body, w = this.world;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const px = b.x + fx * 0.75, pz = b.z + fz * 0.75;
    // Candidate ledges in front of us, highest first.
    const cands = [];
    for (const c of w.query(px - 0.15, pz - 0.15, px + 0.15, pz + 0.15, [])) {
      if (px + 0.15 < c.x0 || px - 0.15 > c.x1 || pz + 0.15 < c.z0 || pz - 0.15 > c.z1) continue;
      if (c.mat === 'windowglass') continue; // vault the sill under a broken window, not the pane
      if (c.y1 > b.y + 0.55 && c.y1 < b.y + 2.75 && c.y0 < b.y + 2.3) cands.push(c);
    }
    cands.sort((a, c) => c.y1 - a.y1);
    // Is the vertical column the body sweeps through while rising clear of
    // every box except the ledge itself? This is what stops a jump+mantle
    // from passing through the floor slab overhead inside a building: the
    // old check only verified standing room on top of the slab.
    const columnClear = (x, z, y0, y1, r, skip) => {
      for (const c of w.query(x - r, z - r, x + r, z + r, [])) {
        if (c === skip) continue;
        if (x + r > c.x0 && x - r < c.x1 && z + r > c.z0 && z - r < c.z1 && c.y1 > y0 && c.y0 < y1) return false;
      }
      return true;
    };
    for (const cand of cands) {
      const top = cand.y1;
      // Standing under the candidate (centre inside its footprint) means it
      // is an overhead floor slab, not a ledge in front of us. A real ledge
      // edge — including a slab edge at a stairwell opening — is ahead.
      if (b.x > cand.x0 && b.x < cand.x1 && b.z > cand.z0 && b.z < cand.z1) continue;
      for (const ahead of [0.85, 1.15, 0.6]) {
        const tx = b.x + fx * ahead, tz = b.z + fz * ahead;
        for (const h of [PLAYER.standH, PLAYER.crouchH]) {
          if (!w.fits(tx, top + 0.02, tz, h, b.r) || !w.fits(b.x, top + 0.02, b.z, h, b.r * 0.8)) continue;
          // The mantle animation rises at the current position before moving
          // forward, so this column is the path the body actually sweeps.
          if (!columnClear(b.x, b.z, b.y + 0.02, top + h, b.r * 0.8, cand)) continue;
          this.mantle = { from: [b.x, b.y, b.z], to: [tx, top + 0.02, tz], t: 0, dur: 0.24 + (top - b.y) * 0.09 };
          if (h === PLAYER.crouchH) this.crouch = true;
          this.slideT = 0;
          return true;
        }
      }
    }
    return false;
  }

  // Nearest window we can vault through: close, roughly faced, sill within
  // reach. Returns { win, broken, to } with the landing spot on the far side,
  // or null. Dedicated path because generic mantle only succeeded from ~1/4
  // of positions in front of a window (sill/headroom checks rejected it).
  windowVault() {
    const b = this.body, w = this.world;
    if (this.state !== ST.GROUND || this.mantle || this.vault) return null;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let best = null, bestD = 2.0;
    for (const win of w.map.windows ?? []) {
      const dx = win.cx - b.x, dz = win.cz - b.z, d = Math.hypot(dx, dz);
      if (d > bestD || d < 0.05) continue;
      if ((dx * fx + dz * fz) / d < 0.3) continue; // must face it
      const rise = win.sill - b.y;
      if (rise < -1.3 || rise > 1.85) continue; // sill reachable / drop-out ok
      // far side is opposite the side we stand on, along the wall normal
      const side = win.axis === 'x' ? Math.sign(b.z - win.cz) || 1 : Math.sign(b.x - win.cx) || 1;
      const tx = win.axis === 'x' ? win.cx : win.cx - side * 1.1;
      const tz = win.axis === 'x' ? win.cz - side * 1.1 : win.cz;
      const gy = w.groundBelow(tx, win.sill + 0.1, tz, b.r, 4.5);
      const ty = gy ?? win.sill - 1.05;
      if (!w.fits(tx, ty + 0.02, tz, PLAYER.crouchH, b.r)) continue;
      best = { win, broken: w.brokenWindows.has(win.id), to: [tx, ty + 0.02, tz], mid: [win.cx, win.sill - 0.04, win.cz] };
      bestD = d;
    }
    return best;
  }

  startWindowVault(v = this.windowVault()) {
    if (!v || !v.broken) return false;
    const b = this.body;
    this.vault = { from: [b.x, b.y, b.z], mid: v.mid, to: v.to, t: 0, dur: 0.42 };
    this.crouch = true;
    this.slideT = 0;
    return true;
  }

  update(dt, input, ctx) {
    const b = this.body, w = this.world;
    this.landed = false;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = -fz, rz = fx;
    let ix = 0, iz = 0;
    if (ctx.control) {
      if (input.down('KeyW')) iz += 1;
      if (input.down('KeyS')) iz -= 1;
      if (input.down('KeyD')) ix += 1;
      if (input.down('KeyA')) ix -= 1;
    }
    const il = Math.hypot(ix, iz) || 1;
    ix /= il; iz /= il;
    const wx = fx * iz + rx * ix, wz = fz * iz + rz * ix;

    if (this.state === ST.FREEFALL || this.state === ST.CHUTE) {
      const chute = this.state === ST.CHUTE;
      const dive = clamp(-this.pitch / 1.2, 0, 1);
      const speed = chute ? 15 + Math.max(0, iz) * 3 : 26 - dive * 10;
      const k = Math.min(1, dt * (chute ? 2.5 : 2));
      b.vx += (wx * speed - b.vx) * k;
      b.vz += (wz * speed - b.vz) * k;
      const vy = chute ? -8.5 - dive * 5 : -34 - dive * 24;
      b.vy += (vy - b.vy) * Math.min(1, dt * (chute ? 4 : 1.8));
      b.onGround = false;
      w.move(b, dt);
      b.x = clamp(b.x, -318, 318);
      b.z = clamp(b.z, -318, 318);
      const alt = b.y - Math.max(0, w.height(b.x, b.z));
      if (!chute && (alt < 50 || (ctx.control && input.hit('Space') && alt < 175))) this.state = ST.CHUTE;
      if (b.onGround || b.y <= 0.05) {
        this.state = ST.GROUND;
        this.landed = true;
        b.vx *= 0.3;
        b.vz *= 0.3;
        b.onGround = true;
      }
      return;
    }

    if (this.vault) {
      const v = this.vault;
      v.t += dt / v.dur;
      const k = Math.min(1, v.t);
      // rise to the sill, pass through the opening centre, drop far side
      const a = k < 0.5 ? v.from : v.mid, c = k < 0.5 ? v.mid : v.to, s = k < 0.5 ? k * 2 : (k - 0.5) * 2;
      const e = s * s * (3 - 2 * s);
      b.x = a[0] + (c[0] - a[0]) * e;
      b.y = a[1] + (c[1] - a[1]) * e;
      b.z = a[2] + (c[2] - a[2]) * e;
      b.h = PLAYER.crouchH;
      if (k >= 1) { this.vault = null; b.vx = b.vy = b.vz = 0; b.onGround = true; }
      return;
    }

    if (this.mantle) {
      const m = this.mantle;
      m.t += dt / m.dur;
      const k = Math.min(1, m.t);
      const up = Math.min(1, k * 1.45), fwd = clamp((k - 0.35) / 0.65, 0, 1);
      b.x = m.from[0] + (m.to[0] - m.from[0]) * fwd;
      b.y = m.from[1] + (m.to[1] - m.from[1]) * up;
      b.z = m.from[2] + (m.to[2] - m.from[2]) * fwd;
      if (k >= 1) { this.mantle = null; b.vx = b.vy = b.vz = 0; b.onGround = true; }
      return;
    }

    const downed = this.state === ST.DOWNED;
    this.ads = ctx.control && ctx.ads && !downed;

    if (ctx.control && input.hit('KeyC') && !downed) {
      if (this.sprint && b.onGround && this.slideT <= 0) {
        this.slideT = 0.85;
        this.slideDir = [wx || fx, wz || fz];
        this.crouch = true;
        ctx.onSlide?.();
      } else if (this.crouch) {
        if (w.fits(b.x, b.y + 0.02, b.z, PLAYER.standH, b.r)) { this.crouch = false; this.slideT = 0; }
      } else this.crouch = true;
    }
    this.tacCd = Math.max(0, this.tacCd - dt); this.tacT = Math.max(0, this.tacT - dt);
    const leanTarget = ctx.control && !downed ? (input.down('KeyE') ? 1 : 0) - (input.down('KeyQ') ? 1 : 0) : 0;
    this.lean += (leanTarget - this.lean) * Math.min(1, dt * 12);
    if (ctx.control && this.slideT > 0 && (input.hit('KeyC') || ctx.ads)) { this.slideT = 0; this.crouch = !!ctx.ads; } // slide-cancel into ADS/crouch
    const wantSprint = ctx.control && (input.down('ShiftLeft') || input.down('ShiftRight')) && iz > 0.3 && !this.ads && !downed && !ctx.busy;
    if (wantSprint && this.sprint && (input.hit('ShiftLeft') || input.hit('ShiftRight')) && this.tacCd <= 0) { this.tacT = ctx.perk === 'longstride' ? 4.5 : 3; this.tacCd = 7; }
    if (wantSprint && this.crouch && this.slideT <= 0 && w.fits(b.x, b.y + 0.02, b.z, PLAYER.standH, b.r)) this.crouch = false;
    this.sprint = wantSprint && !this.crouch;

    let speed = downed ? PLAYER.crawl : this.crouch ? PLAYER.crouch : this.ads ? PLAYER.ads : this.tacT > 0 && this.sprint ? PLAYER.tacSprint : this.sprint ? PLAYER.sprint : PLAYER.walk; if (ctx.stunned) speed *= 0.45;
    speed *= WEAPONS[ctx.weapon]?.move ?? 1;
    if (ctx.plating) speed *= 0.75;
    speed *= ctx.bagSpeed ?? 1;
    if (b.y < -0.35) speed *= 0.6;

    if (this.slideT > 0) {
      this.slideT -= dt;
      const s = PLAYER.crouch + (PLAYER.slide - PLAYER.crouch) * clamp(this.slideT / 0.85, 0, 1);
      b.vx = this.slideDir[0] * s;
      b.vz = this.slideDir[1] * s;
    } else {
      const k = Math.min(1, dt * (b.onGround ? 14 : 2.2));
      const moving = ix || iz;
      if (b.onGround || moving) {
        b.vx += (wx * speed - b.vx) * k;
        b.vz += (wz * speed - b.vz) * k;
      }
    }

    if (ctx.control && input.hit('Space') && !downed) {
      if (this.crouch && this.slideT <= 0) {
        if (w.fits(b.x, b.y + 0.02, b.z, PLAYER.standH, b.r)) this.crouch = false;
      } else if (!this.startWindowVault() && !this.tryMantle() && b.onGround) {
        // Jump only from the ground, at exactly jump speed — assignment, not
        // addition, so it can never stack into a double-jump.
        b.vy = PLAYER.jump;
        b.onGround = false;
        if (this.slideT > 0) { this.slideT = 0; this.crouch = false; }
        ctx.onJump?.();
      }
    } else if (ctx.control && input.down('Space') && !b.onGround && iz > 0 && !downed) this.tryMantle();
    if (this.mantle) return;

    b.h = this.height();
    b.vy -= PLAYER.gravity * dt;
    if (b.vy > PLAYER.jump) b.vy = PLAYER.jump; // cap upward speed; physics caps again as a backstop
    if (!b.onGround) this.fallSpeed = Math.max(this.fallSpeed, -b.vy);
    const ox = b.x, oz = b.z;
    w.move(b, dt);
    // wade at the surface instead of walking along the sea bed
    if (b.y < -1) { b.y = -1; b.vy = 0; b.onGround = true; }
    if (b.onGround) {
      if (this.fallSpeed > 17) ctx.onFall?.(this.fallSpeed);
      if (this.fallSpeed > 5) ctx.onLand?.(this.fallSpeed);
      this.fallSpeed = 0;
      const moved = Math.hypot(b.x - ox, b.z - oz);
      this.stepAcc += moved;
      const stride = this.sprint ? 2.5 : 2.0;
      if (this.stepAcc > stride && this.slideT <= 0) {
        this.stepAcc = 0;
        ctx.onStep?.(this.crouch ? 0.35 : this.sprint ? 1.2 : 0.8);
      }
    }
    if (ctx.bounds) {
      const [x0, x1, z0, z1] = ctx.bounds;
      b.x = clamp(b.x, x0, x1);
      b.z = clamp(b.z, z0, z1);
    } else {
      b.x = clamp(b.x, -318, 318);
      b.z = clamp(b.z, -318, 318);
    }
  }

  eyeY(dt) {
    const target = this.state === ST.DOWNED ? PLAYER.eyeDown : this.slideT > 0 ? PLAYER.eyeSlide : this.crouch ? PLAYER.eyeCrouch : PLAYER.eyeStand;
    this.eye += (target - this.eye) * Math.min(1, dt * 13);
    return this.body.y + this.eye;
  }
}
