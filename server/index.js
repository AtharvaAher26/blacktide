// HTTP static server + WebSocket game server (one process, one port).
import http from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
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
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.glb', '.md']);

function load(file) {
  const st = statSync(file);
  if (!st.isFile()) return null;
  let hit = cache.get(file);
  if (!hit || hit.mtime !== st.mtimeMs || hit.size !== st.size) {
    const raw = readFileSync(file);
    hit = {
      mtime: st.mtimeMs,
      size: st.size,
      raw,
      etag: `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`,
      gz: null,
      br: null,
    };
    cache.set(file, hit);
  }
  return hit;
}

function encoded(file, hit, acceptEncoding) {
  if (!COMPRESSIBLE.has(path.extname(file))) return { body: hit.raw, encoding: null };
  const accept = String(acceptEncoding ?? '');
  if (accept.includes('br')) {
    hit.br ??= brotliCompressSync(hit.raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
    return { body: hit.br, encoding: 'br' };
  }
  if (accept.includes('gzip')) {
    hit.gz ??= gzipSync(hit.raw, { level: 9 });
    return { body: hit.gz, encoding: 'gzip' };
  }
  return { body: hit.raw, encoding: null };
}

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (url === '/') url = '/index.html';
  if (url === '/favicon.ico') { res.writeHead(204).end(); return; }
  if (url === '/health') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ ok: true, time: Date.now() })); return; }
  for (const [prefix, dir] of mounts) {
    if (!url.startsWith(prefix)) continue;
    const file = path.join(dir, url.slice(prefix.length));
    if (!file.startsWith(dir + path.sep)) break;
    try {
      const f = load(file);
      if (!f) break;
      const headers = {
        'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        // Unhashed filenames: always revalidate, but ETag makes unchanged
        // assets a cheap 304 instead of a full re-download.
        'Cache-Control': 'no-cache',
        ETag: f.etag,
        Vary: 'Accept-Encoding',
      };
      if (req.headers['if-none-match'] === f.etag) {
        res.writeHead(304, headers);
        res.end();
        return;
      }
      const { body, encoding } = encoded(file, f, req.headers['accept-encoding']);
      if (encoding) headers['Content-Encoding'] = encoding;
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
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
