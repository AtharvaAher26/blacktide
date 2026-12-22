// Targeted tests for daily mutators, NPC dialogue, bot radio and XP.
// Run: node tools/test-design.mjs
import assert from 'node:assert/strict';
import { Match } from '../server/match.js';
import { ST, SHOP } from '../shared/config.js';
import { dailyMutator, mutatorById, shopPrice, xpForMatch, levelForXp, PERSONALITIES } from '../shared/design.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };
const fakeHub = { matches: new Set(), join() {} };
const fakeClient = (name) => { const client = { name, out: [], actor: null, match: null }; client.ws = { readyState: 1, send(msg) { client.out.push(JSON.parse(msg)); } }; return client; };

check('daily mutator is deterministic by UTC date', () => {
  assert.equal(dailyMutator(new Date('2026-12-23T00:00:00Z')).id, dailyMutator(new Date('2026-12-23T23:59:59Z')).id);
  assert.notEqual(dailyMutator(new Date('2026-12-23T00:00:00Z')).id, dailyMutator(new Date('2026-12-24T00:00:00Z')).id);
});

check('black-market shop price rounds to $50 steps', () => {
  const loadout = SHOP.find((i) => i.id === 'loadout');
  assert.equal(shopPrice(loadout, mutatorById('black-market')), 4900);
  assert.equal(shopPrice(loadout, mutatorById('golden-tide')), loadout.price);
});

check('XP includes contracts and participation', () => {
  assert.equal(xpForMatch({ kills: 2, damage: 350, contracts: 1, win: false }), 2 * 100 + 35 + 75 + 100);
  assert.equal(xpForMatch({ kills: 0, damage: 0, contracts: 0, win: true }), 500);
  assert.ok(levelForXp(2000) > levelForXp(0));
});

function startedMatch(mutatorId = 'black-market') {
  const match = new Match(fakeHub, 'test', 'quads', 'regular', 'br', 'kestrel', mutatorId);
  const client = fakeClient('Tester');
  match.addClient(client);
  match.start();
  const actor = client.actor;
  actor.state = ST.GROUND;
  const [x, y, z] = match.map.buyStations[0];
  actor.x = x; actor.y = y; actor.z = z;
  actor.cash = 5000;
  actor.bag = [];
  client.out.length = 0;
  return { match, client, actor };
}

check('NPC greet/intel/supplies/rumour are server-validated', () => {
  const { match, client, actor } = startedMatch();
  match.onNpc(actor, { choice: 'greet' });
  let ev = client.out.find((e) => e.e === 'npc');
  assert.ok(ev?.npc?.name && ev.choices.length === 4);

  client.out.length = 0;
  match.onNpc(actor, { choice: 'intel' });
  ev = client.out.find((e) => e.e === 'npc');
  assert.equal(actor.cash, 4750);
  assert.match(ev.text, /crate marked/i);
  assert.ok(client.out.some((e) => e.e === 'ping' && e.label.includes('NPC INTEL')));

  match.onNpc(actor, { choice: 'supplies' });
  assert.equal(actor.cash, 4000);
  assert.ok(actor.bag.some((i) => i.kind === 'plates' && i.n === 2));
  assert.ok(actor.bag.some((i) => i.kind === 'med' && i.n === 1));

  match.onNpc(actor, { choice: 'rumor' });
  ev = client.out.filter((e) => e.e === 'npc').at(-1);
  assert.match(ev.text, /BLACK MARKET|operators left|gas/i);

  actor.x += 100; actor.z += 100;
  client.out.length = 0;
  match.onNpc(actor, { choice: 'intel' });
  assert.equal(actor.cash, 4000, 'far NPC interaction must not charge');
});

check('mutator shop price is charged, not list price', () => {
  const { match, actor } = startedMatch('black-market');
  actor.cash = 5000;
  match.onBuy(actor, { item: 'loadout' });
  assert.equal(actor.cash, 100); // $6,500 list -> $4,900 black-market (rounded to $50)
});

check('contract payout uses mutator multiplier and counts for XP', () => {
  const { match, actor } = startedMatch('bounty-season');
  actor.cash = 0;
  match.finishContract(actor.squad, true, 2000, 'test');
  assert.equal(actor.cash, 3500);
  assert.equal(actor.contractsDone, 1);
});

check('bot personalities and throttled squad radio', () => {
  const { match, client, actor } = startedMatch();
  assert.ok(match.actors.every((a) => PERSONALITIES.includes(a.personality)));
  const bot = actor.squad.members.find((a) => a.bot);
  assert.ok(bot, 'quads squad should contain bots');
  client.out.length = 0;
  assert.equal(match.radio(bot, 'kill', true), true);
  assert.ok(client.out.some((e) => e.t === 'chat' && e.from.startsWith('[RADIO]')));
  const count = client.out.length;
  assert.equal(match.radio(bot, 'kill', true), false, 'per-bot radio throttle');
  assert.equal(client.out.length, count);
});

console.log(`\n${passed} design tests passed`);
