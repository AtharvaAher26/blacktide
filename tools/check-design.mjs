#!/usr/bin/env node
// Design conflict checker: catches balance/UI/doc contradictions before ship.
// Usage: node tools/check-design.mjs
import { readFileSync, existsSync } from 'node:fs';
import { BAGS, LOADOUTS, PERKS, PLAYER, RARITY, SHOP, VARIANTS, WEAPONS, ZONE_PHASES } from '../shared/config.js';
import { ECONOMY, MUTATORS, NPC_CHOICES, NPCS, PERSONALITIES, dailyMutator, shopPrice, xpForMatch } from '../shared/design.js';

const root = new URL('../', import.meta.url);
const read = (p) => existsSync(new URL(p, root)) ? readFileSync(new URL(p, root), 'utf8') : '';
const errors = [], warnings = [];
const err = (m) => errors.push(m), warn = (m) => warnings.push(m);

// Shop/economy conflicts
const ids = new Set();
for (const item of SHOP) {
  if (ids.has(item.id)) err(`duplicate shop id ${item.id}`);
  ids.add(item.id);
  if (!(item.price > 0) || item.price % 50) err(`shop ${item.id} price ${item.price} is not a positive $50 step`);
  for (const m of MUTATORS) if (shopPrice(item, m) <= 0) err(`mutator ${m.id} makes ${item.id} free/negative`);
}
if (SHOP.find((i) => i.id === 'loadout')?.price > 7000) err('loadout price above economy target; sim showed it becomes win-more only');
if (SHOP.find((i) => i.id === 'plates')?.price > 1200) err('plates price delays first buy past the opening loop');
if (ECONOMY.npc.supplyCost >= SHOP.find((i) => i.id === 'plates').price + 500) warn('NPC supplies may undercut/overprice the Buy Station loop');

// Weapon TTK sanity (body shots, full armor+health, no rarity)
for (const [id, w] of Object.entries(WEAPONS)) {
  const perShot = w.dmg * w.pellets;
  const shots = Math.ceil((PLAYER.maxHealth + PLAYER.maxArmor) / perShot);
  const ttk = (shots - 1) * 60 / w.rpm;
  if (id !== 'sniper' && id !== 'shotgun' && (ttk < 0.35 || ttk > 1.6)) warn(`${id} full-armor TTK ${ttk.toFixed(2)}s outside 0.35-1.60s band`);
  if (w.mag <= 0 || w.reload <= 0 || w.range[0] >= w.range[1]) err(`${id} has invalid mag/reload/range`);
}
for (let i = 1; i < RARITY.length; i++) if (RARITY[i].mult <= RARITY[i - 1].mult) err('rarity multipliers must increase');
for (const l of LOADOUTS) if (!PERKS[l.perk]) err(`loadout ${l.name} references missing perk ${l.perk}`);
for (let i = 2; i < BAGS.length; i++) if (BAGS[i].cap <= BAGS[i - 1].cap) err('bag tiers must increase capacity');
if (VARIANTS.br.size !== 100 || VARIANTS.night.size !== 100) err('BR/Night design pillar is 100 operators');
const zoneSeconds = ZONE_PHASES.reduce((n, p) => n + p.wait + p.shrink, 0);
if (zoneSeconds < 600 || zoneSeconds > 1050) warn(`zone schedule ${zoneSeconds}s may break 10-15 minute match pillar`);

// Mutator/NPC/personality completeness
if (MUTATORS.length < 5) err('daily mutator rotation needs at least 5 events');
for (const m of MUTATORS) {
  const changed = [m.cashMult, m.contractMult, m.shopMult, m.crateBonus, m.rarityBoost].some((v, i) => v !== [1, 1, 1, 0, 0][i]);
  if (!changed) err(`mutator ${m.id} changes nothing`);
  if (!m.name || !m.desc) err(`mutator ${m.id} missing player-facing copy`);
}
if (!dailyMutator(new Date('2026-12-23T00:00:00Z'))) err('dailyMutator returned nothing');
for (const p of PERSONALITIES) for (const trigger of ['drop', 'contact', 'kill', 'down', 'zone', 'loot', 'contract']) {
  if (!p.lines[trigger]?.length) err(`personality ${p.id} missing ${trigger} radio lines`);
}
if (!NPCS.length || NPC_CHOICES.length < 4) err('talkable NPC roster/choices incomplete');
if (xpForMatch({ kills: 0, damage: 0, win: false }) <= 0) err('XP must reward participation, not only wins');

// Cross-file conflicts that have bitten before: key bindings and stale copy.
const files = {
  config: read('shared/config.js'), index: read('public/index.html'), main: read('public/js/main.js'),
  hud: read('public/js/hud.js'), readme: read('README.md'), bible: read('DESIGN.md'),
};
if (/Press B: scan/.test(files.config)) err('Pulse Sensor copy says B, but B opens bag and N is sensor');
if (/\| B \| Pulse sensor/.test(files.readme)) err('README says B is Pulse Sensor; actual binding is N');
if (/M or Tab/.test(files.readme)) err('README says Tab is map; actual Tab/B opens bag, M is map');
if (!/KeyN/.test(files.main) || !/Pulse sensor/.test(files.index)) warn('sensor key/copy not found in client');
if (!files.bible) err('DESIGN.md balance bible missing');
else for (const term of ['Golden Tide', 'economy', 'NPC', 'mutator', 'conflict']) if (!files.bible.toLowerCase().includes(term.toLowerCase())) warn(`DESIGN.md does not mention ${term}`);
if (!/dailyMutator|mutator/i.test(files.main)) warn('client does not surface the daily mutator');
if (!/npc/i.test(files.main) || !/npcmenu/i.test(files.index)) warn('talkable NPC UI not wired in client');

console.log(`BLACKTIDE design check: ${errors.length} error(s), ${warnings.length} warning(s)`);
for (const m of errors) console.log(`ERROR ${m}`);
for (const m of warnings) console.log(`WARN  ${m}`);
if (!errors.length && !warnings.length) console.log('No design conflicts found.');
process.exit(errors.length ? 1 : 0);
