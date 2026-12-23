// Scale sanity: no decor prop may be a giant slab/sphere (the purple
// monolith was operator hair at 63x; this guards the prop side), and the
// hair counter-scale must stay in models.js.
import { readFileSync } from 'node:fs';
import { generateMap, MAPS } from '../shared/map.js';
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };
for (const id of Object.keys(MAPS)) {
  const m = generateMap(id);
  let worst = 0, worstWhat = '';
  for (const d of m.decor) {
    let sx = 0, sy = 0, sz = 0;
    if (d.type === 'box' || d.type === 'gable') { sx = d.x1 - d.x0; sz = d.z1 - d.z0; sy = (d.y1 ?? d.y + d.h) - (d.y0 ?? d.y); }
    else if (d.type === 'cyl') { sx = sz = d.r * 2; sy = d.h; }
    else if (d.type === 'dome' || d.type === 'dish') { sx = sz = d.r * 2; sy = d.r; }
    // long thin trim/roof lines are fine; a giant solid is not
    const solid = Math.min(sx, sy, sz) > 2 ? Math.max(sx, sy, sz) : 0;
    if (solid > worst) { worst = solid; worstWhat = `${d.type}/${d.mat} ${sx.toFixed(1)}x${sy.toFixed(1)}x${sz.toFixed(1)}`; }
  }
  check(`${id} no giant solid decor`, worst < 24, `worst=${worstWhat}`); // warehouse roofs ~21 m are legit
}
const models = readFileSync(new URL('../public/js/models.js', import.meta.url), 'utf8');
check('hair counter-scale present', models.includes("m.name = 'hair'") && models.includes('rig.scale / ws'));
console.log(fails ? `${fails} FAILURES` : 'ALL PASS');
process.exit(fails ? 1 : 0);
