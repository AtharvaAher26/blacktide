// Regression tests for the double-jump/mantle-through-floor-slab glitch.
// Run: node tools/test-physics.mjs
import assert from 'node:assert/strict';
import { World, MAX_RISE_VY } from '../shared/physics.js';
import { PLAYER, ST } from '../shared/config.js';
import { LocalPlayer } from '../public/js/player.js';

const DT = 1 / 60;
let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

// Synthetic building floor slab with the real map dimensions (shared/map.js):
// floor height 3.2m, slab underside at +2.98m, top at +3.2m, ground at y=0.
const SLAB = { x0: -5, y0: 2.98, z0: -5, x1: 5, y1: 3.2, z1: 5, mat: 'floor' };
const slabWorld = () => new World({ boxes: [{ ...SLAB }], height: () => 0 });
const body = (x, y, z, vy = 0) => ({ x, y, z, vx: 0, vy, vz: 0, h: PLAYER.standH, r: PLAYER.radius, onGround: false });

// Simulate gravity + world movement; returns the highest feet position seen.
function simulate(world, b, seconds, eachStep) {
  let maxY = b.y;
  for (let t = 0; t < seconds; t += DT) {
    b.vy -= PLAYER.gravity * DT;
    world.move(b, DT);
    maxY = Math.max(maxY, b.y);
    if (eachStep) eachStep(b);
  }
  return maxY;
}

check('jump under slab, spamming mantle mid-air, cannot end above the slab', () => {
  const world = slabWorld();
  const player = new LocalPlayer(world);
  player.reset(0, 0, 0, ST.GROUND);
  player.yaw = 0;
  player.body.vy = PLAYER.jump; // jump from the ground floor
  player.body.onGround = false;
  const maxY = simulate(world, player.body, 2, () => {
    // The glitch: hold/press Space again near the apex, when the slab top
    // enters mantle range. It must never trigger under the slab.
    assert.equal(player.tryMantle(), false, 'mantle triggered under overhead slab');
    assert.equal(player.mantle, null);
  });
  assert.ok(maxY < SLAB.y0, `feet reached ${maxY}, slab underside is ${SLAB.y0}`);
  assert.equal(player.body.y, 0, 'player should land back on the ground floor');
  assert.equal(player.body.onGround, true);
});

check('mantle under slab fails from the ground and from jump apex height', () => {
  const world = slabWorld();
  const player = new LocalPlayer(world);
  for (const y of [0, 0.5, 0.8, 1.0]) {
    player.reset(0, y, 0, ST.GROUND);
    player.yaw = 0;
    assert.equal(player.tryMantle(), false, `mantle succeeded under slab at y=${y}`);
    assert.equal(player.mantle, null);
  }
});

check('excess upward velocity is capped and the ceiling stops the head', () => {
  const world = slabWorld();
  const b = body(0, 0, 0, 20); // stacked double-jump / bad state
  world.move(b, DT);
  assert.ok(b.vy <= MAX_RISE_VY, `vy ${b.vy} not capped to ${MAX_RISE_VY}`);
  let maxHead = b.y + b.h;
  simulate(world, b, 2, () => { maxHead = Math.max(maxHead, b.y + b.h); });
  assert.ok(maxHead <= SLAB.y0 + 1e-6, `head reached ${maxHead}, slab underside is ${SLAB.y0}`);
  assert.equal(b.y, 0, 'player should fall back to the ground floor');
});

check('penetrating the slab from below never snaps up on top of it', () => {
  const world = slabWorld();
  // Feet inside the slab, falling: the old 0.35m landing tolerance snapped
  // this body up onto the slab top (y=3.2).
  const b = body(0, 2.9, 0, -0.1);
  const maxY = simulate(world, b, 2);
  assert.ok(maxY < SLAB.y1, `body ended up above slab at ${maxY}`);
  assert.equal(b.y, 0, 'body should resolve back below the slab and land on the ground');
});

check('horizontal step-up cannot climb through an overhead slab', () => {
  const world = slabWorld();
  const b = body(0, 2.8, 0); // feet within STEP of the slab top, penetrating it
  b.vx = 3;
  const maxY = simulate(world, b, 0.5);
  assert.ok(maxY < SLAB.y1, `step-up put body on slab top at ${maxY}`);
});

check('landing on the slab from above still works', () => {
  const world = slabWorld();
  const b = body(0, 5, 0, -3);
  simulate(world, b, 2);
  assert.equal(b.y, SLAB.y1);
  assert.equal(b.onGround, true);
  // And walking on it keeps the player grounded on top.
  b.vx = 2;
  simulate(world, b, 0.5);
  assert.equal(b.y, SLAB.y1);
  assert.equal(b.onGround, true);
});

check('normal ledge mantle still works', () => {
  // A 1.6m ledge/wall in front of the player (facing -z at yaw 0).
  const ledge = { x0: -2, y0: 0, z0: -3, x1: 2, y1: 1.6, z1: -0.5, mat: 'wood' };
  const world = new World({ boxes: [ledge], height: () => 0 });
  const player = new LocalPlayer(world);
  player.reset(0, 0, 0, ST.GROUND);
  player.yaw = 0;
  assert.equal(player.tryMantle(), true, 'mantle onto a real ledge was rejected');
  const input = { down: () => false, hit: () => false };
  const ctx = { control: false };
  for (let t = 0; t < 2 && player.mantle; t += DT) player.update(DT, input, ctx);
  assert.equal(player.mantle, null);
  assert.ok(Math.abs(player.body.y - 1.62) < 1e-9, `ended at y=${player.body.y}, expected on ledge top`);
  assert.ok(player.body.z < -0.5, `ended at z=${player.body.z}, expected over the ledge`);
  assert.equal(player.body.onGround, true);
});

check('mantle onto a slab edge from outside its footprint still works', () => {
  // Stairwell-opening case: player beside the slab edge, not under it.
  const world = slabWorld();
  const player = new LocalPlayer(world);
  player.reset(0, 1.0, 5.6, ST.GROUND); // just outside the slab footprint (z1=5), mid-jump height
  player.yaw = 0; // facing -z, towards the slab edge
  assert.equal(player.tryMantle(), true, 'mantle onto slab edge was rejected');
  assert.ok(player.mantle.to[1] > SLAB.y1);
});

console.log(`\n${passed} tests passed`);
