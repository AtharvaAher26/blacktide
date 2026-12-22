// Recast-style navigation for bots: clearance field + costed grid A* +
// funnel/string-pull smoothing. The game stays in Three.js; no navmesh
// dependency or engine migration is needed for this heightfield/box world.
import { HALF } from '../shared/map.js';

const N = HALF * 2; // 1 m cells
const center = (i) => -HALF + i + 0.5;
const cellOf = (v) => Math.max(0, Math.min(N - 1, Math.floor(v + HALF)));

export class Nav {
  constructor(map) {
    this.n = N; this.half = HALF;
    this.blocked = new Uint8Array(N * N);
    for (let iz = 0; iz < N; iz++) {
      for (let ix = 0; ix < N; ix++) if (map.height(center(ix), center(iz)) < 0.3) this.blocked[iz * N + ix] = 1;
    }
    const e = 0.45; // wall (0.3) + 2e > 1 m cell: a wall can never fall between cell centres and vanish from nav
    for (const b of map.boxes) {
      if (b.mat === 'windowglass') continue; // sill wall below already blocks the cell
      if (b.x0 > HALF || b.z0 > HALF) continue;
      for (let iz = cellOf(b.z0 - e); iz <= cellOf(b.z1 + e); iz++) {
        for (let ix = cellOf(b.x0 - e); ix <= cellOf(b.x1 + e); ix++) {
          const x = center(ix), z = center(iz);
          if (x < b.x0 - e || x > b.x1 + e || z < b.z0 - e || z > b.z1 + e) continue;
          const g = map.height(x, z);
          if (b.y0 < g + 1.6 && b.y1 > g + 0.6) this.blocked[iz * N + ix] = 1;
        }
      }
    }
    this.buildClearance();
    this.g = new Float32Array(N * N);
    this.from = new Int32Array(N * N);
    this.seen = new Uint32Array(N * N);
    this.done = new Uint32Array(N * N);
    this.gen = 0;
  }

  isBlocked(x, z) { return this.blocked[cellOf(z) * N + cellOf(x)] === 1; }

  // Multi-source BFS distance (in cells, capped) from every blocked cell.
  // A* uses it as a soft cost so bots prefer corridor centres and door
  // middles instead of hugging walls, while narrow doors remain passable.
  buildClearance() {
    this.clearance = new Uint8Array(N * N);
    const queue = new Int32Array(N * N);
    let head = 0, tail = 0, blocked = 0;
    for (let i = 0; i < N * N; i++) if (this.blocked[i]) { queue[tail++] = i; blocked++; }
    while (head < tail) {
      const cur = queue[head++], d = this.clearance[cur];
      if (d >= 8) continue;
      const x = cur % N, z = (cur / N) | 0;
      for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const n = nz * N + nx;
        if (this.blocked[n] || this.clearance[n]) continue;
        this.clearance[n] = d + 1;
        queue[tail++] = n;
      }
    }
    let clearSum = 0, walkable = 0;
    for (let i = 0; i < N * N; i++) if (!this.blocked[i]) { walkable++; clearSum += this.clearance[i] || 8; }
    this.stats = { cells: N * N, blocked, walkable, walkablePct: walkable / (N * N), meanClearance: walkable ? clearSum / walkable : 0 };
  }

  clearanceAt(x, z) {
    const i = cellOf(z) * N + cellOf(x);
    return this.blocked[i] ? 0 : (this.clearance[i] || 8);
  }

  // drivable cars are not part of the map; route round the places they are parked at
  blockParked(vehicles) {
    for (const v of vehicles) {
      const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
      for (let iz = cellOf(v.z - 3); iz <= cellOf(v.z + 3); iz++) {
        for (let ix = cellOf(v.x - 3); ix <= cellOf(v.x + 3); ix++) {
          const dx = center(ix) - v.x, dz = center(iz) - v.z;
          if (Math.abs(c * dx - s * dz) < 1.25 && Math.abs(s * dx + c * dz) < 2.4) this.blocked[iz * N + ix] = 1;
        }
      }
    }
    this.buildClearance();
  }

  nearestFree(x, z) {
    const cx = cellOf(x), cz = cellOf(z);
    for (let r = 0; r < 14; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const i = (cz + dz) * N + cx + dx;
          if (cx + dx >= 0 && cx + dx < N && cz + dz >= 0 && cz + dz < N && !this.blocked[i]) return i;
        }
      }
    }
    return cz * N + cx;
  }

  lineFree(ax, az, bx, bz, radius = 0) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(d / 0.4));
    const px = d ? (-(bz - az) / d) * radius : 0;
    const pz = d ? ((bx - ax) / d) * radius : 0;
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      if (this.isBlocked(x, z)) return false;
      // Optional swept-disc check for smoothing. A small radius keeps the
      // funnel from clipping corners without closing 1 m doors.
      if (radius && (this.isBlocked(x + px, z + pz) || this.isBlocked(x - px, z - pz))) return false;
    }
    return true;
  }

  // Funnel/string-pull: keep only the furthest visible waypoint, then drop
  // collinear/near-duplicate points. This is the visible Recast benefit:
  // fewer steering corrections and less wall scraping.
  smooth(points) {
    if (points.length < 3) return points;
    const out = [points[0]];
    let i = 0;
    while (i < points.length - 1) {
      let j = Math.min(points.length - 1, i + 40);
      while (j > i + 1 && !this.lineFree(points[i][0], points[i][1], points[j][0], points[j][1], 0.16)) j--;
      out.push(points[j]);
      i = j;
    }
    return out.filter((p, k) => k === 0 || Math.hypot(p[0] - out[k - 1][0], p[1] - out[k - 1][1]) > 0.25);
  }

  path(ax, az, bx, bz, maxNodes = 7000) {
    if (Math.hypot(bx - ax, bz - az) < 60 && this.lineFree(ax, az, bx, bz)) return [[bx, bz]];
    const start = this.nearestFree(ax, az), goal = this.nearestFree(bx, bz);
    const gx = goal % N, gz = (goal / N) | 0;
    const gen = ++this.gen;
    const heapN = [], heapF = [];
    const push = (n, f) => {
      let i = heapN.length;
      heapN.push(n); heapF.push(f);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= f) break;
        heapN[i] = heapN[p]; heapF[i] = heapF[p];
        i = p;
      }
      heapN[i] = n; heapF[i] = f;
    };
    const pop = () => {
      const top = heapN[0];
      const n = heapN.pop(), f = heapF.pop();
      const len = heapN.length;
      if (len) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 1;
          if (c >= len) break;
          if (c + 1 < len && heapF[c + 1] < heapF[c]) c++;
          if (heapF[c] >= f) break;
          heapN[i] = heapN[c]; heapF[i] = heapF[c];
          i = c;
        }
        heapN[i] = n; heapF[i] = f;
      }
      return top;
    };
    const h = (x, z) => {
      const dx = Math.abs(x - gx), dz = Math.abs(z - gz);
      return (Math.max(dx, dz) + 0.414 * Math.min(dx, dz)) * 1.15;
    };
    this.g[start] = 0;
    this.seen[start] = gen;
    this.from[start] = -1;
    push(start, h(start % N, (start / N) | 0));
    let best = start, bestH = Infinity, count = 0;
    while (heapN.length && count < maxNodes) {
      const cur = pop();
      if (this.done[cur] === gen) continue;
      this.done[cur] = gen;
      count++;
      const x = cur % N, z = (cur / N) | 0;
      const hv = h(x, z);
      if (hv < bestH) { bestH = hv; best = cur; }
      if (cur === goal) break;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
          const n = nz * N + nx;
          if (this.blocked[n] || this.done[n] === gen) continue;
          if (dx && dz && (this.blocked[z * N + nx] || this.blocked[nz * N + x])) continue;
          const clearance = this.clearance[n] || 8;
          const wallCost = clearance <= 1 ? 0.42 : clearance === 2 ? 0.16 : clearance === 3 ? 0.05 : 0;
          const ng = this.g[cur] + (dx && dz ? 1.414 : 1) + wallCost;
          if (this.seen[n] !== gen || ng < this.g[n]) {
            this.seen[n] = gen;
            this.g[n] = ng;
            this.from[n] = cur;
            push(n, ng + h(nx, nz));
          }
        }
      }
    }
    const cells = [];
    for (let c = best; c !== -1; c = this.from[c]) cells.push([center(c % N), center((c / N) | 0)]);
    cells.reverse();
    if (!cells.length) return [[bx, bz]];
    // Start from the bot's real position and finish at the real goal when
    // those short links are clear; cell centres alone caused little hooks.
    if (this.lineFree(ax, az, cells[0][0], cells[0][1], 0.12)) cells.unshift([ax, az]);
    if (best === goal && this.lineFree(cells.at(-1)[0], cells.at(-1)[1], bx, bz, 0.12)) cells.push([bx, bz]);
    const out = this.smooth(cells).slice(1); // caller steers to waypoints, not itself
    return out.length ? out : [[bx, bz]];
  }
}
