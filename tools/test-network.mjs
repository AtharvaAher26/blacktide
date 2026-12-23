// Two real WebSocket clients: same room, match start, snapshot sync,
// disconnect + resume with the same actor id.
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const port = 3199;
const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(data);
    inbox.push(msg);
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].pred(msg)) { waiters[i].resolve(msg); waiters.splice(i, 1); }
  });
  return {
    ws, inbox,
    open: () => new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); }),
    send: (msg) => ws.send(JSON.stringify(msg)),
    waitFor: (pred, timeout = 8000) => inbox.find(pred) ?? new Promise((resolve, reject) => {
      const w = { pred, resolve }; waiters.push(w);
      setTimeout(() => reject(new Error(name + ' timeout waiting for message')), timeout);
    }),
  };
}

try {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/health`); if (r.ok) break; } catch {}
    await wait(200);
  }
  const a = client('A'), b = client('B');
  await Promise.all([a.open(), b.open()]);
  const join = (name) => ({ t: 'join', name, room: 'audit-net', mode: 'duos', diff: 'regular', variant: 'arena', mapId: 'ironcity', charType: 'male', costume: 0, chute: 0 });
  a.send(join('Alpha')); b.send(join('Bravo'));
  const lobbyA = await a.waitFor((m) => m.t === 'lobby' && m.players?.length === 2);
  const lobbyB = await b.waitFor((m) => m.t === 'lobby' && m.players?.length === 2);
  check('two clients same room lobby', lobbyA.room === 'audit-net' && lobbyB.room === 'audit-net' && lobbyA.mapId === 'ironcity');
  a.send({ t: 'start' });
  const [startA, startB] = await Promise.all([a.waitFor((m) => m.t === 'start'), b.waitFor((m) => m.t === 'start')]);
  check('both clients start same match', startA.room === startB.room && startA.roster.length === 8 && startB.roster.length === 8 && startA.id !== startB.id);
  const [snapA, snapB] = await Promise.all([a.waitFor((m) => m.t === 's'), b.waitFor((m) => m.t === 's')]);
  check('snapshot sync both clients', snapA.alive === 8 && snapB.alive === 8 && snapA.me && snapB.me);
  const actorId = startA.id, token = startA.resume;
  a.ws.terminate();
  await wait(400);
  const a2 = client('A2');
  await a2.open();
  a2.send({ t: 'resume', token });
  const resumed = await a2.waitFor((m) => m.t === 'start');
  check('reconnect resumes same actor', resumed.id === actorId && resumed.resumed === true && resumed.roster.length === 8);
  a2.ws.close(); b.ws.close();
} catch (err) {
  check('network test completed', false, err.message);
} finally {
  server.kill('SIGTERM');
}
console.log(fails ? `${fails} FAILURES` : 'ALL PASS');
process.exit(fails ? 1 : 0);
