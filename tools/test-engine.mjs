// Engine-concept regression tests: Recast-style nav, Jolt-style physics
// stability, Ozz-style animation blending and Terrain3D-style chunking.
// Run: node tools/test-engine.mjs
import assert from 'node:assert/strict';
import { Nav } from '../server/nav.js';
import { World, PHYSICS_MAX_DT, PHYSICS_STEP } from '../shared/physics.js';
import { damp, locomotionWeights } from '../public/js/anim.js';
import { terrainChunkGeometries } from '../public/js/scene.js';
import { generateMap, HN } from '../shared/map.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

check('nav clearance field and funnel smoothing route through a door', () => {
  // Wall across x=0 with a door gap around z=0. Height is walkable everywhere.
  const map = {
    height: () => 2,
    boxes: [
      { x0: -0.2, y0: 0, z0: -80, x1: 0.2, y1: 4, z1: -1.2, mat: 'wall' },
      { x0: -0.2, y0: 0, z0: 1.2, x1: 0.2, y1: 4, z1: 80, mat: 'wall' },
    ],
  };
  const nav = new Nav(map);
  assert.ok(nav.stats.walkablePct > 0.9);
  assert.equal(nav.clearanceAt(0, 0) >= 1, true, 'door cell should be walkable');
  assert.ok(nav.clearanceAt(20, 0) > nav.clearanceAt(2, 0), 'open ground has more clearance than wall edge');
  const path = nav.path(-30, -30, 30, 30);
  assert.ok(path.length >= 2 && path.length <= 6, `smoothed path should be short, got ${path.length}`);
  let [px, pz] = [-30, -30];
  for (const [x, z] of path) {
    assert.ok(nav.lineFree(px, pz, x, z, 0.12), `segment ${px},${pz} -> ${x},${z} crosses blocked nav`);
    px = x; pz = z;
  }
  assert.deepEqual(path.at(-1), [30, 30]);
});

check('physics clamps dt, substeps and reports contacts', () => {
  const wall = { x0: 2, y0: 0, z0: -5, x1: 2.4, y1: 4, z1: 5, mat: 'wall' };
  const world = new World({ boxes: [wall], height: () => 0 });
  const body = { x: 0, y: 0, z: 0, vx: 80, vy: 0, vz: 0, h: 1.8, r: 0.35, onGround: true };
  world.move(body, 1); // lag spike: must clamp, not tunnel
  assert.ok(body.x <= 2 - body.r + 1e-6, `tunneled to ${body.x}`);
  assert.equal(body.blocked, true);
  assert.equal(body.contact.x, -1);
  assert.equal(body.vx, 0);
  assert.ok(body.substeps >= Math.ceil(PHYSICS_MAX_DT / PHYSICS_STEP));
});

check('physics depenetrates small overlaps only', () => {
  const crate = { x0: 0, y0: 0, z0: -1, x1: 1, y1: 2, z1: 1, mat: 'crate' };
  const world = new World({ boxes: [crate], height: () => 0 });
  const body = { x: -0.25, y: 0, z: 0, vx: 0, vy: 0, vz: 0, h: 1.8, r: 0.35, onGround: true };
  world.move(body, 1 / 60);
  assert.ok(body.x + body.r <= crate.x0 + 1e-6, `still overlapping at ${body.x}`);
  assert.equal(body.contact.x, -1);
});

check('animation damping is frame-rate independent', () => {
  const one = damp(0, 1, 8, 0.05);
  let many = 0;
  for (let i = 0; i < 5; i++) many = damp(many, 1, 8, 0.01);
  assert.ok(Math.abs(one - many) < 1e-9, `${one} vs ${many}`);
});

check('locomotion blend weights normalize idle/walk/run', () => {
  for (const input of [
    { speed: 0, sprint: 0, ground: true },
    { speed: 3, sprint: 0, ground: true },
    { speed: 7, sprint: 1, ground: true },
    { speed: 7, sprint: 1, ground: false },
  ]) {
    const w = locomotionWeights(input);
    assert.ok(Math.abs(w.idle + w.walk + w.run - 1) < 1e-9);
    assert.ok([w.idle, w.walk, w.run].every((v) => v >= 0 && v <= 1));
  }
  assert.ok(locomotionWeights({ speed: 7, sprint: 1, ground: true }).run > 0.8);
  assert.equal(locomotionWeights({ speed: 7, sprint: 1, ground: false }).idle, 1);
});

check('terrain chunks cover the full grid with Uint16 indices', () => {
  const map = generateMap(undefined, 'kestrel');
  const chunks = terrainChunkGeometries(map, 4);
  assert.equal(chunks.length, 16);
  const triangles = chunks.reduce((sum, g) => sum + g.index.count / 3, 0);
  assert.equal(triangles, (HN - 1) * (HN - 1) * 2);
  for (const g of chunks) {
    assert.ok(g.index.array instanceof Uint16Array);
    assert.ok(g.attributes.position.count <= 41 * 41);
    assert.ok(g.boundingSphere.radius > 0);
    g.dispose();
  }
});

console.log(`\n${passed} engine tests passed`);
