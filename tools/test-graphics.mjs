// Graphics pass regression: the 11 techniques exist as real code paths and
// heavy effects stay behind High/Ultra quality gating.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { fractalTree, installPCSS } from '../public/js/graphics.js';

const gfx = readFileSync(new URL('../public/js/graphics.js', import.meta.url), 'utf8');
const scene = readFileSync(new URL('../public/js/scene.js', import.meta.url), 'utf8');
const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
const tex = readFileSync(new URL('../public/js/textures.js', import.meta.url), 'utf8');

// 1 displacement mapping on cracked rock cliffs/boulders
assert(gfx.includes('displacementMap') && gfx.includes('displacedRockMaterial'));
// 2 fractal trees: recursive splitting produces branch + leaf geometry
const tree = fractalTree(11, 4, true);
assert(tree.branchGeo.attributes.position.count > 300, 'fractal branches');
assert(tree.leafGeo && tree.leafGeo.attributes.position.count > 100, 'fractal canopy cards');
assert(scene.includes('fractalTree(11, 4, true)'), 'forest uses fractal broadleaf');
// 3 alpha masking leaves/ferns/vines
for (const t of ['leafTexture', 'fernTexture', 'vineTexture']) assert(gfx.includes(t), t);
assert(gfx.includes('alphaTest'));
// 4 procedural wood/bark/moss textures wired into materials
for (const t of ['woodGrain', 'barkTex', 'mossRockTex']) assert(tex.includes(t), t);
assert(tex.includes('log: [barkTex') && tex.includes('stone: [mossRockTex'));
// 5 PCSS: blocker search + penumbra PCF installed into the shadow chunk
assert(installPCSS());
assert(THREE.ShaderChunk.shadowmap_pars_fragment.includes('btVogel'));
assert(THREE.ShaderChunk.shadowmap_pars_fragment.includes('blockerSum'));
assert(main.includes('BasicShadowMap'), 'Ultra selects PCSS shadow path');
// 6 GTAO horizon pass, Ultra only
assert(gfx.includes('createGTAOPass') && gfx.includes('horizon'));
assert(main.includes('gtaoPass.enabled = q >= 3'));
// 7 planar reflection pool, High/Ultra + distance gated
assert(gfx.includes('new Reflector') && gfx.includes('quality >= 2 && nearPool'));
// 8 flow-map water (falls, pool, main water body)
assert(gfx.includes('flowTexture') && gfx.includes('flowMaterial'));
assert(scene.includes('btFlowMap'), 'ocean/river flow advection');
// 9 mist/spray particles
assert(gfx.includes('particleSystem') && gfx.includes('spray') && gfx.includes('mist'));
// 10 volumetric shafts, High/Ultra
assert(gfx.includes('shaftMaterial') && gfx.includes('shafts.visible = q >= 2'));
// 11 emissive lanterns + bloom
assert(gfx.includes('emissiveIntensity: 3.4') && main.includes('UnrealBloomPass'));
assert(main.includes('level >= 2 && composer'), 'Ultra keeps composer/bloom');
// default stays performance-safe: auto never picks Ultra
assert(!/autoLevel\(\)[^{]*return 3/.test(main));
console.log('graphics: 11 techniques present, quality gating ok, fractal tris',
  Math.round(tree.branchGeo.attributes.position.count / 3),
  '+ leaf', Math.round(tree.leafGeo.attributes.position.count / 3));
