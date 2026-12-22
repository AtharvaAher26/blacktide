// BLACKTIDE design systems, implemented locally (no external AI/service calls).
// This is the single source for the daily mutator, economy targets, NPC
// personalities/dialogue and progression math used by client, server and tools.

export const ECONOMY = {
  // Cash is a pacing resource, not score: loot early, choose one mid-game
  // power spike, then decide between safety (redeploy/self-revive) and force.
  startingCash: { human: 0, botMin: 0, botMax: 1900 },
  floorLootCash: { min: 200, max: 1000, mean: 600 },
  crateCash: { min: 600, max: 1700, mean: 1150 },
  contractRewards: { recon: 2500, scavenger: 2000, bounty: 3500, bountyLost: 1000 },
  targets: {
    // Expected cash by minute for a player who loots normally. The economy
    // simulator checks these bands; tuning should move sources/sinks, not
    // silently inflate every price.
    minute3: [1200, 3200],
    minute7: [3500, 8000],
    minute12: [6000, 14000],
    firstBuyByMinute: 4,
    loadoutAffordableShareByMinute8: [0.15, 0.55],
  },
  npc: { intelCost: 250, supplyCost: 750, rumorCost: 0 },
};

export const MUTATORS = [
  {
    id: 'golden-tide', name: 'GOLDEN TIDE', icon: '◆',
    desc: 'Cash loot and contract payouts +50%. Hunt contracts, buy the spike.',
    cashMult: 1.5, contractMult: 1.5, shopMult: 1, crateBonus: 0, rarityBoost: 0,
  },
  {
    id: 'black-market', name: 'BLACK MARKET', icon: '⬢',
    desc: 'Buy Station prices -25%. Early UAVs, cheap redeploys, loud endgame.',
    cashMult: 1, contractMult: 1, shopMult: 0.75, crateBonus: 0, rarityBoost: 0,
  },
  {
    id: 'crate-fever', name: 'CRATE FEVER', icon: '▣',
    desc: 'Supply crates drop an extra reward roll. Hot drops get hotter.',
    cashMult: 1, contractMult: 1, shopMult: 1, crateBonus: 1, rarityBoost: 0.05,
  },
  {
    id: 'bounty-season', name: 'BOUNTY SEASON', icon: '◎',
    desc: 'Contract payouts +75%. The map pays you to start fights.',
    cashMult: 1, contractMult: 1.75, shopMult: 1, crateBonus: 0, rarityBoost: 0,
  },
  {
    id: 'arsenal-day', name: 'ARSENAL DAY', icon: '✦',
    desc: 'Weapon rarity rolls are luckier everywhere. Chase the gold guns.',
    cashMult: 1, contractMult: 1, shopMult: 1, crateBonus: 0, rarityBoost: 0.10,
  },
];

// Deterministic by calendar day (UTC) so menu, lobby and every server agree
// without a database or an external event service.
export function dailyMutator(date = new Date()) {
  const day = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000);
  return MUTATORS[((day % MUTATORS.length) + MUTATORS.length) % MUTATORS.length];
}
export const mutatorById = (id) => MUTATORS.find((m) => m.id === id) ?? MUTATORS[0];
export const shopPrice = (item, mutator) => Math.max(50, Math.round((item.price * (mutator?.shopMult ?? 1)) / 50) * 50);

export const PERSONALITIES = [
  { id: 'veteran', name: 'Veteran', lines: {
    drop: ['Feet dry. Weapons free, eyes up.', 'Land clean. We win the first fight, we win the street.'],
    contact: ['Contact. Short bursts, do not chase.', 'I see movement. Marking it, hold your angle.'],
    kill: ['Target down. Reload before you celebrate.', 'Clean. Check plates, then move.'],
    down: ['I am hit. Cover me, do not rush blind.', 'Down, not out. Smoke first if you have it.'],
    zone: ['Gas is moving. We move first, loot later.', 'Rotate early. Late rotates are funerals.'],
    loot: ['Good loot here. Take what you need, leave the greed.', 'Plates and cash. That is a fight we can afford.'],
    contract: ['Contract accepted. Finish it fast.', 'Objective marked. No sightseeing.'],
  } },
  { id: 'scout', name: 'Scout', lines: {
    drop: ['I will take the high side. Call what you see.', 'Dropping quiet. First building is ours.'],
    contact: ['Movement, my mark. They have not seen us yet.', 'Two shadows by the wall. Wait for my ping.'],
    kill: ['One less shadow on the map.', 'Down. His squad will come looking.'],
    down: ['They found me. I am crawling to cover.', 'Hit hard. I need a hand, fast.'],
    zone: ['Gas behind us. Cut through the trees.', 'Next circle is kind. Take the ridge.'],
    loot: ['Cache here. Quiet hands, quick feet.', 'Found plates. Someone left in a hurry.'],
    contract: ['I can see the objective. Moving silent.', 'Contract route is clear. For now.'],
  } },
  { id: 'joker', name: 'Joker', lines: {
    drop: ['Last one down buys the UAV.', 'Gravity is undefeated. Let us cheat a little.'],
    contact: ['Company! And not the friendly kind.', 'I found friends. They brought bullets.'],
    kill: ['Tell the lobby I said hello.', 'Down he goes. Style points to me.'],
    down: ['Okay, that one hurt. A little help?', 'I am doing my dramatic floor scene. Revive please.'],
    zone: ['Gas says run. I agree with the gas.', 'Cardio round. Try to keep up.'],
    loot: ['Shiny things! Dibs on the good one.', 'Cash, plates, confidence. In that order.'],
    contract: ['Paid work. My favourite kind of danger.', 'Contract time. Try not to die expensively.'],
  } },
  { id: 'medic', name: 'Medic', lines: {
    drop: ['Stay close. I cannot revive a postcode.', 'Land together, live longer.'],
    contact: ['Contact. If you get hit, fall back to me.', 'Shots close. Plates on, please.'],
    kill: ['Threat down. Anyone bleeding?', 'Clear. Heal before the next one.'],
    down: ['Medic down. Someone return the favour.', 'I am down. Cover first, revive second.'],
    zone: ['Gas coming. Masks and medkits ready.', 'Move now. Gas does not negotiate.'],
    loot: ['Medkit here. Take it before you need it.', 'Plates for the squad. No heroes.'],
    contract: ['Contract up. I will watch your backs.', 'Objective marked. Stay in revive range.'],
  } },
  { id: 'hunter', name: 'Hunter', lines: {
    drop: ['Hot drop. First squad we meet is lunch.', 'Down fast. I want the first gunfight.'],
    contact: ['There they are. Push on my mark.', 'Contact close. Do not let them reset.'],
    kill: ['Hunted. Next.', 'That is one. Their squad is next.'],
    down: ['They got me. Finish them, then lift me.', 'Down. Do not let them push my body.'],
    zone: ['Gas can wait. Actually no, move.', 'Rotate through the fight, not around it.'],
    loot: ['Gun, plates, go. Loot is not the mission.', 'Enough shopping. Time to hunt.'],
    contract: ['Bounty accepted. Start running, target.', 'Contract marked. We collect in person.'],
  } },
];
export const personalityFor = (seed = 0) => PERSONALITIES[Math.abs(seed | 0) % PERSONALITIES.length];
export function radioLine(personality, trigger, rand = Math.random) {
  const lines = personality?.lines?.[trigger] ?? PERSONALITIES[0].lines[trigger] ?? [];
  return lines.length ? lines[Math.floor(rand() * lines.length) % lines.length] : '';
}

export const NPCS = [
  { id: 'mara', name: 'Mara the Broker', role: 'Buy Station broker', greeting: 'Cash talks, operator. Intel, supplies, or a rumour?' },
  { id: 'sol', name: 'Old Sol', role: 'Camp keeper', greeting: 'Sit a second. The tide brings loot and trouble in equal measure.' },
  { id: 'vex', name: 'Vex', role: 'Contract fixer', greeting: 'You look alive. That is either skill or luck. Spend accordingly.' },
  { id: 'ana', name: 'Ana Quartermaster', role: 'Supply runner', greeting: 'Plates, medkits, directions. Pick one before the gas picks you.' },
];
export const NPC_CHOICES = [
  { id: 'intel', label: 'Buy intel', desc: 'Mark the nearest unopened supply crate', cost: ECONOMY.npc.intelCost },
  { id: 'supplies', label: 'Buy field supplies', desc: '2 plates + medkit into your bag', cost: ECONOMY.npc.supplyCost },
  { id: 'rumor', label: 'Ask for a rumour', desc: 'A free tip about today’s fight', cost: 0 },
  { id: 'leave', label: 'Leave', desc: 'Back to the fight', cost: 0 },
];

export function npcRumor({ mutator, zonePhase = 0, alive = 100, mapName = 'the island' } = {}) {
  if (alive <= 12) return `Only ${alive} operators left on ${mapName}. Every buy station is a trap now.`;
  if (zonePhase >= 3) return 'Late gas makes cowards predictable. Watch the buy stations, not the loot.';
  return `${mutator?.name ?? 'Today'} is live: ${mutator?.desc ?? 'loot fast and rotate early.'}`;
}

// Progression is deliberately readable: kills matter, damage supports, a win
// is a bonus rather than the only way to level.
export const xpForMatch = ({ kills = 0, damage = 0, win = false, contracts = 0 } = {}) =>
  kills * 100 + Math.round(damage / 10) + contracts * 75 + (win ? 500 : 100);
export const levelForXp = (xp = 0) => 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 500));
