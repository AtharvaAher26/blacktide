// HTTP static server + WebSocket game server (one process, one port).
import http from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { TICK_RATE } from '../shared/config.js';
import { Hub } from './match.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const mounts = [
  ['/vendor/three/', path.join(root, 'node_modules/three')],
  ['/shared/', path.join(root, 'shared')],
  ['/', path.join(root, 'public')],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.md': 'text/markdown; charset=utf-8',
};
const cache = new Map();

function load(file) {
  const st = statSync(file);
  if (!st.isFile()) return null;
  let hit = cache.get(file);
  if (!hit || hit.mtime !== st.mtimeMs) {
    const raw = readFileSync(file);
    hit = { mtime: st.mtimeMs, raw, gz: gzipSync(raw) };
    cache.set(file, hit);
  }
  return hit;
}

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (url === '/') url = '/index.html';
  if (url === '/favicon.ico') { res.writeHead(204).end(); return; }
  for (const [prefix, dir] of mounts) {
    if (!url.startsWith(prefix)) continue;
    const file = path.join(dir, url.slice(prefix.length));
    if (!file.startsWith(dir + path.sep)) break;
    try {
      const f = load(file);
      if (!f) break;
      const gzip = String(req.headers['accept-encoding'] ?? '').includes('gzip');
      const headers = {
        'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
        Vary: 'Accept-Encoding',
      };
      if (gzip) headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = (gzip ? f.gz : f.raw).length;
      res.writeHead(200, headers);
      res.end(gzip ? f.gz : f.raw);
      return;
    } catch { break; }
  }
  res.writeHead(404).end('Not found');
});

const hub = new Hub();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', (ws) => hub.connect(ws));

// drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isDead) { ws.terminate(); continue; }
    ws.isDead = true;
    ws.once('pong', () => { ws.isDead = false; });
    ws.ping();
  }
}, 15000);

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  try { hub.tick(dt); } catch (err) { console.error('tick error', err); } // one bad tick must not take the server down
}, 1000 / TICK_RATE);

const HOST = process.env.HOST || '0.0.0.0';
const onListenError = (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Stop the other server or set PORT to a free port.` : err);
  process.exit(1);
};
server.on('error', onListenError);
wss.on('error', onListenError);
server.listen(PORT, HOST, () => console.log(`BLACKTIDE server on http://${HOST}:${PORT}`));
