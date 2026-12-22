// Meshoptimizer-style asset audit for BLACKTIDE.
// Run: node tools/audit-assets.mjs [--json]
//
// Reports transfer sizes (raw/gzip/Brotli), GLB geometry/animation cost and
// per-map instancing/collision counts. It is read-only: optimization choices
// stay explicit in code instead of a build step silently rewriting assets.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { generateMap, MAP_IDS } from '../shared/map.js';
import { Nav } from '../server/nav.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = process.argv.includes('--json');
const kb = (n) => `${(n / 1024).toFixed(1)} KiB`;
const sizes = (buf) => ({
  raw: buf.length,
  gzip: gzipSync(buf, { level: 9 }).length,
  brotli: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length,
});

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) out.push(...walk(file));
    else out.push(file);
  }
  return out;
}

const files = [];
for (const dir of ['public', 'shared']) {
  for (const file of walk(path.join(root, dir))) {
    const rel = path.relative(root, file);
    files.push({ file: rel, category: rel.split(path.sep)[0], ...sizes(readFileSync(file)) });
  }
}
// Vendor files the browser actually imports (import map in public/index.html).
const vendor = new Set(['node_modules/three/build/three.module.js']);
for (const file of walk(path.join(root, 'public/js'))) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/from\s+['"]three\/addons\/([^'"]+)['"]/g)) {
    vendor.add(`node_modules/three/examples/jsm/${match[1]}`);
  }
}
for (const rel of vendor) {
  try { files.push({ file: rel, category: 'vendor', ...sizes(readFileSync(path.join(root, rel))) }); } catch { /* optional addon */ }
}
files.sort((a, b) => b.brotli - a.brotli);

function glbInfo(file) {
  const buf = readFileSync(file);
  if (buf.toString('ascii', 0, 4) !== 'glTF') return null;
  const jsonLength = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'));
  let vertices = 0, indices = 0, primitives = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      primitives++;
      if (prim.attributes?.POSITION !== undefined) vertices += gltf.accessors[prim.attributes.POSITION].count;
      if (prim.indices !== undefined) indices += gltf.accessors[prim.indices].count;
    }
  }
  return {
    file: path.relative(root, file),
    ...sizes(buf),
    extensions: gltf.extensionsUsed ?? [],
    meshes: gltf.meshes?.length ?? 0,
    primitives,
    vertices,
    triangles: Math.floor(indices / 3),
    nodes: gltf.nodes?.length ?? 0,
    skins: gltf.skins?.length ?? 0,
    animations: (gltf.animations ?? []).map((a) => a.name.split('|').pop()),
    animationChannels: (gltf.animations ?? []).reduce((sum, a) => sum + (a.channels?.length ?? 0), 0),
    images: gltf.images?.length ?? 0,
    textures: gltf.textures?.length ?? 0,
  };
}
const glbs = walk(path.join(root, 'public/assets/models')).filter((f) => f.endsWith('.glb')).map(glbInfo).filter(Boolean);

const maps = MAP_IDS.map((id) => {
  const map = generateMap(undefined, id);
  const nav = new Nav(map);
  return {
    id,
    boxes: map.boxes.length,
    decor: map.decor.length,
    windows: map.windows.length,
    trees: map.trees.length,
    rocks: map.rocks.length,
    bushes: map.bushes.length,
    lootSpots: map.lootSpots.length,
    crateSpots: map.crateSpots.length,
    navWalkablePct: Number((nav.stats.walkablePct * 100).toFixed(1)),
    navMeanClearance: Number(nav.stats.meanClearance.toFixed(2)),
  };
});

const totals = {};
for (const f of files) {
  totals[f.category] ??= { files: 0, raw: 0, gzip: 0, brotli: 0 };
  totals[f.category].files++;
  totals[f.category].raw += f.raw;
  totals[f.category].gzip += f.gzip;
  totals[f.category].brotli += f.brotli;
}
const warnings = [];
for (const glb of glbs) {
  if (!glb.extensions.includes('EXT_meshopt_compression')) warnings.push(`${glb.file}: no EXT_meshopt_compression`);
}
for (const f of files) if (f.brotli > 350 * 1024) warnings.push(`${f.file}: ${kb(f.brotli)} Brotli transfer`);

const report = { totals, largest: files.slice(0, 15), glbs, maps, warnings };
if (json) console.log(JSON.stringify(report, null, 2));
else {
  console.log('BLACKTIDE asset audit (Meshoptimizer-style, read-only)\n');
  for (const [category, t] of Object.entries(totals)) {
    console.log(`${category}: ${t.files} files · raw ${kb(t.raw)} · gzip ${kb(t.gzip)} · brotli ${kb(t.brotli)}`);
  }
  console.log('\nLargest transfer files:');
  for (const f of report.largest) console.log(`  ${f.file} · raw ${kb(f.raw)} · brotli ${kb(f.brotli)}`);
  console.log('\nGLB models:');
  for (const g of glbs) {
    console.log(`  ${g.file} · ${kb(g.raw)} raw / ${kb(g.brotli)} brotli · ${g.vertices} verts · ${g.triangles} tris · ${g.primitives} prims · anims ${g.animations.length} · ext ${g.extensions.join(',') || 'none'}`);
  }
  console.log('\nMaps / instancing / nav:');
  for (const m of maps) {
    console.log(`  ${m.id}: boxes=${m.boxes} decor=${m.decor} windows=${m.windows} trees=${m.trees} rocks=${m.rocks} bushes=${m.bushes} loot=${m.lootSpots} crates=${m.crateSpots} navWalkable=${m.navWalkablePct}% clearance=${m.navMeanClearance}`);
  }
  console.log(warnings.length ? `\nWarnings:\n${warnings.map((w) => `  - ${w}`).join('\n')}` : '\nNo asset warnings.');
}
