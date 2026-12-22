// Bag system tests: tiers, overflow, use/drop, death contents, bots, weight.
import { Match, MAP } from '../server/match.js';
import { ST } from '../shared/config.js';
const fakeHub = { matches: new Set(), join() {} };
const fakeClient = (name) => ({ name, ws: { readyState: 1, send() {} }, out: [], actor: null, match: null });
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };

const m = new Match(fakeHub, 'test', 'quads', 'regular', 'br');
const c = fakeClient('Tester'); m.addClient(c); m.start();
const a = c.actor; a.state = ST.GROUND; a.x = 0; a.z = 0; a.y = Math.max(0, MAP.height(0, 0));
check('roster 100', m.actors.length === 100);
check('start Lv1 cap8', a.bagTier === 1 && m.bagCap(a) === 8);
check('bag loot spawns', [...m.loot.values()].some((l) => l.type === 'bag'));
check('medkit loot spawns', [...m.loot.values()].some((l) => l.type === 'med'));

// tier upgrade pickup
let l = m.addLoot({ type: 'bag', n: 3, x: a.x, y: a.y, z: a.z });
check('pickup Lv3 bag cap20', m.pickup(a, l, true) && a.bagTier === 3 && m.bagCap(a) === 20);
// overflow: plates full -> bag, ammo full -> bag, equip full -> bag, att duplicate -> bag, med -> bag
a.plates = 8; l = m.addLoot({ type: 'plates', n: 3, x: a.x, y: a.y, z: a.z });
check('plates overflow to bag', m.pickup(a, l, false) && a.bag.some((s) => s.kind === 'plates' && s.n === 3));
a.res.rifle = 300; l = m.addLoot({ type: 'ammo', at: 'rifle', x: a.x, y: a.y, z: a.z });
check('ammo overflow to bag', m.pickup(a, l, false) && a.bag.some((s) => s.kind === 'ammo' && s.sub === 'rifle'));
a.nades = 3; l = m.addLoot({ type: 'nade', x: a.x, y: a.y, z: a.z });
check('frag overflow to bag', m.pickup(a, l, false) && a.bag.some((s) => s.kind === 'equip' && s.sub === 'frag'));
a.weapons[0].att = ['grip']; l = m.addLoot({ type: 'att', att: 'grip', x: a.x, y: a.y, z: a.z });
check('duplicate attachment to bag', m.pickup(a, l, false) && a.bag.some((s) => s.kind === 'att'));
l = m.addLoot({ type: 'med', n: 1, x: a.x, y: a.y, z: a.z });
check('medkit to bag', m.pickup(a, l, false) && a.bag.some((s) => s.kind === 'med'));
// use medkit + plates from bag
a.health = 40; let i = a.bag.findIndex((s) => s.kind === 'med');
check('use medkit heals', m.useBagItem(a, i) && a.health === 115, `hp=${a.health}`);
a.plates = 6; i = a.bag.findIndex((s) => s.kind === 'plates');
check('use plates from bag', m.useBagItem(a, i) && a.plates === 8);
// drop item
const before = m.loot.size; i = a.bag.findIndex((s) => s.kind === 'ammo');
check('drop bag item spawns loot', m.dropBagItem(a, i) && m.loot.size === before + 1);
// capacity + weight
a.bagTier = 1; a.bag = [];
for (let k = 0; k < 8; k++) m.bagAdd(a, { kind: 'att', sub: 'scope', n: 1 });
check('Lv1 capacity enforced', a.bag.length === 8 && !m.bagAdd(a, { kind: 'att', sub: 'grip', n: 1 }));
check('full bag slower', m.bagSpeed(a) < 0.94 && m.bagSpeed(a) > 0.9, `speed=${m.bagSpeed(a).toFixed(3)}`);
// death crate contains bag + contents
a.bagTier = 2; a.bag = [{ kind: 'med', sub: null, n: 2 }, { kind: 'ammo', sub: 'shell', n: 20 }];
const lootBefore = new Set(m.loot.keys());
m.dropDeathLoot(a);
const dropped = [...m.loot.values()].filter((x) => !lootBefore.has(x.id));
check('death drops bag tier', dropped.some((x) => x.type === 'bag' && x.n === 2));
check('death drops bag contents', dropped.some((x) => x.type === 'med') && dropped.some((x) => x.type === 'ammo' && x.at === 'shell'));
check('death resets bag', a.bagTier === 1 && a.bag.length === 0);
// bots use bags
const bot = m.actors.find((x) => x.bot); bot.state = ST.GROUND; bot.health = 40; bot.plates = 0;
bot.bag = [{ kind: 'med', sub: null, n: 1 }, { kind: 'plates', sub: null, n: 3 }];
m.botBagUse(bot);
check('bot uses medkit+plates from bag', bot.health === 115 && bot.plates === 3, `hp=${bot.health} pl=${bot.plates}`);
// bot sim short, no NaN, some bot bags looted
for (let t = 0; t < 30 * 60; t++) m.tick(1 / 30);
check('60s sim no NaN', m.actors.every((x) => [x.x, x.y, x.z].every(Number.isFinite)));
console.log('bots with bag items:', m.actors.filter((x) => x.bot && x.bag?.length).length, 'bots tier>1:', m.actors.filter((x) => x.bot && x.bagTier > 1).length);
console.log(fails ? `${fails} FAILURES` : 'ALL PASS');
process.exit(fails ? 1 : 0);
