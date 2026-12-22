#!/usr/bin/env node
// Machinations-style economy simulation, local and free: Monte Carlo the cash
// sources/sinks from shared/config.js + shared/design.js and report pacing.
// Usage: node tools/sim-economy.mjs [--runs 20000] [--json]
import { SHOP } from '../shared/config.js';
import { ECONOMY, MUTATORS, shopPrice } from '../shared/design.js';
import { generateMap } from '../shared/map.js';

const args = process.argv.slice(2);
const runs = Math.max(100, Number(args[args.indexOf('--runs') + 1]) || 20000);
const json = args.includes('--json');
// Deterministic RNG so balance reports are comparable between commits.
let seed = 20261223;
const rand = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rand() * a.length)];
const pct = (xs, p) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// One floor-loot roll, mirroring Match.spawnRandomLoot's sequential gates.
function floorLoot(hot, mutator) {
  if (rand() < (hot ? 0.05 : 0.025)) return { cash: 0, kind: 'bag' };
  if (rand() < 0.045) return { cash: 0, kind: 'med' };
  if (rand() < (hot ? 0.16 : 0.07)) return { cash: 0, kind: 'attachment' };
  const r = rand();
  if (r < 0.36) return { cash: 0, kind: 'weapon' };
  if (r < 0.57) return { cash: Math.round(100 * (2 + Math.floor(rand() * 9)) * mutator.cashMult), kind: 'cash' };
  if (r < 0.72) return { cash: 0, kind: 'plates' };
  if (r < 0.90) return { cash: 0, kind: 'ammo' };
  return { cash: 0, kind: 'utility' };
}
const crateCash = (m) => Math.round(100 * (6 + Math.floor(rand() * 12)) * m.cashMult) + (m.crateBonus && rand() < 0.35 ? 500 : 0);

const ARCHETYPES = [
  { id: 'quiet-looter', weight: 0.35, spots: [10, 18, 30], crates: [0, 1, 2], contractChance: 0.35, kills: [0, 1, 3] },
  { id: 'contract-runner', weight: 0.35, spots: [8, 14, 24], crates: [1, 2, 3], contractChance: 0.8, kills: [1, 3, 6] },
  { id: 'hot-drop-fighter', weight: 0.3, spots: [6, 10, 16], crates: [0, 1, 2], contractChance: 0.45, kills: [2, 5, 9] },
];
function archetype() { let r = rand(); for (const a of ARCHETYPES) if ((r -= a.weight) <= 0) return a; return ARCHETYPES[0]; }

function simulate(mutator) {
  const at3 = [], at7 = [], at12 = [], firstBuyMinute = [];
  let loadoutBy8 = 0, redeployBy8 = 0, brokeAt7 = 0;
  const price = Object.fromEntries(SHOP.map((i) => [i.id, shopPrice(i, mutator)]));
  for (let i = 0; i < runs; i++) {
    const a = archetype();
    const hot = a.id === 'hot-drop-fighter' ? rand() < 0.7 : rand() < 0.3;
    let cash = 0, spent = 0, firstBuy = null;
    const snapshots = [];
    // Three pacing checkpoints: opening loot, mid-game choice, late safety.
    for (let phase = 0; phase < 3; phase++) {
      const spots = a.spots[phase] - (phase ? a.spots[phase - 1] : 0);
      for (let s = 0; s < spots; s++) cash += floorLoot(hot, mutator).cash;
      const crates = a.crates[phase] - (phase ? a.crates[phase - 1] : 0);
      for (let c = 0; c < crates; c++) cash += crateCash(mutator);
      if (phase === 1 && rand() < a.contractChance) cash += Math.round(pick(Object.values(ECONOMY.contractRewards).slice(0, 3)) * mutator.contractMult);
      if (phase === 2 && rand() < a.contractChance * 0.45) cash += Math.round(ECONOMY.contractRewards.recon * mutator.contractMult);
      // Death-loot recycling: kills convert some victim cash, never create it
      // from nothing in aggregate, but they concentrate it on fighters.
      if (phase > 0) cash += Math.floor(rand() * 500) * Math.max(0, a.kills[phase] - a.kills[phase - 1]);
      snapshots.push(cash);
      // A sane wishlist sink: plates/ammo early, one spike mid, safety late.
      const wishlist = phase === 0 ? ['plates', 'equipment'] : phase === 1 ? [pick(['uav', 'airstrike', 'cluster', 'sensor', 'satchel']), 'plates'] : [pick(['selfrevive', 'redeploy', 'token', 'loadout'])];
      for (const id of wishlist) if (cash - spent >= price[id]) { spent += price[id]; if (firstBuy === null) firstBuy = [3, 7, 12][phase]; }
    }
    at3.push(snapshots[0]); at7.push(snapshots[1]); at12.push(snapshots[2]);
    if (firstBuy !== null) firstBuyMinute.push(firstBuy);
    if (snapshots[1] >= price.loadout) loadoutBy8++;
    if (snapshots[1] >= price.redeploy) redeployBy8++;
    if (snapshots[1] - spent < 500) brokeAt7++;
  }
  const band = (xs) => ({ mean: Math.round(mean(xs)), p25: pct(xs, 0.25), median: pct(xs, 0.5), p75: pct(xs, 0.75), p90: pct(xs, 0.9) });
  return {
    mutator: mutator.id, runs,
    cash: { minute3: band(at3), minute7: band(at7), minute12: band(at12) },
    firstBuyMinuteMedian: firstBuyMinute.length ? pct(firstBuyMinute, 0.5) : null,
    loadoutAffordableByMinute8: +(loadoutBy8 / runs).toFixed(3),
    redeployAffordableByMinute8: +(redeployBy8 / runs).toFixed(3),
    brokeAfterMidWishlist: +(brokeAt7 / runs).toFixed(3),
    prices: Object.fromEntries(SHOP.map((i) => [i.id, shopPrice(i, mutator)])),
  };
}

const map = generateMap('kestrel');
const reports = MUTATORS.map(simulate);
const base = reports.find((r) => r.mutator === 'crate-fever') ?? reports[0];
const warnings = [];
const t = ECONOMY.targets;
if (base.cash.minute3.median < t.minute3[0] || base.cash.minute3.median > t.minute3[1]) warnings.push(`minute-3 median cash ${base.cash.minute3.median} outside target ${t.minute3.join('-')}`);
if (base.cash.minute7.median < t.minute7[0] || base.cash.minute7.median > t.minute7[1]) warnings.push(`minute-7 median cash ${base.cash.minute7.median} outside target ${t.minute7.join('-')}`);
if (base.loadoutAffordableByMinute8 < t.loadoutAffordableShareByMinute8[0]) warnings.push('loadout is too rare by minute 8; it becomes a win-more item only');
if (base.loadoutAffordableByMinute8 > t.loadoutAffordableShareByMinute8[1]) warnings.push('loadout is too common by minute 8; floor loot loses value');
if (base.redeployAffordableByMinute8 < 0.5) warnings.push('redeploy is hard to afford by minute 8; squad comeback loop may stall');

const out = { generatedAt: new Date().toISOString(), mapLootSpots: map.lootSpots.length, mapCrates: map.crateSpots.length, targets: t, warnings, reports };
if (json) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`BLACKTIDE economy simulation (${runs} runs/mutator, Kestrel loot spots=${map.lootSpots.length}, crates=${map.crateSpots.length})`);
  for (const r of reports) {
    console.log(`\n${r.mutator}: cash median 3m=$${r.cash.minute3.median} 7m=$${r.cash.minute7.median} 12m=$${r.cash.minute12.median} (p90 7m=$${r.cash.minute7.p90})`);
    console.log(`  first buy median=${r.firstBuyMinuteMedian ?? 'never'}m · loadout by 8m=${Math.round(r.loadoutAffordableByMinute8 * 100)}% · redeploy by 8m=${Math.round(r.redeployAffordableByMinute8 * 100)}% · broke after mid wishlist=${Math.round(r.brokeAfterMidWishlist * 100)}%`);
  }
  console.log(warnings.length ? `\nWARNINGS:\n- ${warnings.join('\n- ')}` : '\nNo economy warnings against design targets.');
}
process.exit(warnings.length ? 2 : 0);
