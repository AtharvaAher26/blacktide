// Every texture is painted on a canvas at load time, so the game ships no image files.
import * as THREE from 'three';
import { makeRng } from '../../shared/rng.js';

const rng = makeRng(99);

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function speckle(g, w, h, n, alpha, size = 2) {
  for (let i = 0; i < n; i++) {
    const v = rng() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${v},${v},${v},${rng() * alpha})`;
    g.fillRect(rng() * w, rng() * h, 1 + rng() * size, 1 + rng() * size);
  }
}

function blotches(g, w, h, n, color, rMin, rMax) {
  for (let i = 0; i < n; i++) {
    const x = rng() * w, y = rng() * h, r = rMin + rng() * (rMax - rMin);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        gr.addColorStop(0, color);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }
}

// vertical grime streaks, drawn wrapped so the tile stays seamless
function streaks(g, n, rgb, alpha = 0.16, maxLen = 110) {
  for (let i = 0; i < n; i++) {
    const x = rng() * 256, y = rng() * 256, len = 24 + rng() * maxLen, w = 1.5 + rng() * 6;
    for (const ox of [-256, 0, 256]) for (const oy of [-256, 0]) {
      const gr = g.createLinearGradient(0, y + oy, 0, y + oy + len);
      gr.addColorStop(0, `rgba(${rgb},${alpha * (0.5 + rng() * 0.5)})`);
      gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr;
      g.fillRect(x + ox - w / 2, y + oy, w, len);
    }
  }
}

function cracks(g, n, alpha = 0.2) {
  g.lineWidth = 1;
  for (let i = 0; i < n; i++) {
    let x = rng() * 256, y = rng() * 256;
    g.strokeStyle = `rgba(15,12,8,${alpha * (0.6 + rng() * 0.4)})`;
    for (const ox of [-256, 0, 256]) {
      let cx = x + ox, cy = y;
      g.beginPath();
      g.moveTo(cx, cy);
      const steps = 5 + (rng() * 7) | 0;
      for (let k = 0; k < steps; k++) g.lineTo((cx += (rng() - 0.5) * 22), (cy += rng() * 15));
      g.stroke();
    }
  }
}

function scratches(g, n, alpha = 0.18) {
  g.lineWidth = 1;
  for (let i = 0; i < n; i++) {
    const x = rng() * 256, y = rng() * 256, len = 8 + rng() * 60, a = (rng() - 0.5) * 0.7;
    g.strokeStyle = rng() < 0.6 ? `rgba(230,235,238,${alpha * rng()})` : `rgba(10,10,10,${alpha * rng()})`;
    for (const ox of [-256, 0, 256]) {
      g.beginPath();
      g.moveTo(x + ox, y);
      g.lineTo(x + ox + Math.cos(a) * len, y + Math.sin(a) * len);
      g.stroke();
    }
  }
}

function tex(c, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function paint(base, fn) {
  const [c, g] = canvas(256);
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  fn?.(g);
  return tex(c);
}

const concrete = (base, ties = true) => paint(base, (g) => {
  blotches(g, 256, 256, 46, 'rgba(0,0,0,0.12)', 10, 64);
  blotches(g, 256, 256, 28, 'rgba(255,255,255,0.08)', 10, 52);
  blotches(g, 256, 256, 12, 'rgba(88,72,48,0.10)', 16, 70); // damp / dirt staining
  speckle(g, 256, 256, 5200, 0.18);
  for (let i = 0; i < 340; i++) { // exposed aggregate stones
    const v = 90 + rng() * 110;
    g.fillStyle = `rgba(${v},${v * 0.97},${v * 0.9},${0.25 + rng() * 0.4})`;
    g.beginPath();
    g.arc(rng() * 256, rng() * 256, 0.8 + rng() * 1.9, 0, 7);
    g.fill();
  }
  streaks(g, 16, '38,34,28', 0.15);
  cracks(g, 3, 0.22);
  g.strokeStyle = 'rgba(0,0,0,0.26)';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 128);
  g.strokeRect(128, 128, 128, 128);
  g.strokeStyle = 'rgba(255,255,255,0.10)';
  g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, 2); g.lineTo(256, 2); g.moveTo(0, 130); g.lineTo(256, 130); g.stroke();
  if (ties) for (const [x, y] of [[64, 64], [192, 64], [64, 192], [192, 192]]) { // formwork tie holes
    g.fillStyle = 'rgba(0,0,0,0.4)';
    g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.beginPath(); g.arc(x, y + 4.5, 3.4, 0, Math.PI); g.fill();
    streaks(g, 1, '40,36,30', 0.1, 46);
  }
});

const plaster = (base) => paint(base, (g) => {
  blotches(g, 256, 256, 34, 'rgba(70,45,20,0.12)', 10, 74);
  blotches(g, 256, 256, 16, 'rgba(255,252,240,0.09)', 14, 60);
  for (let i = 0; i < 5; i++) { // repaired patches, slightly off-tone with a hard edge
    g.fillStyle = rng() < 0.5 ? 'rgba(255,250,235,0.10)' : 'rgba(60,45,30,0.10)';
    const x = rng() * 256, y = rng() * 256, w = 34 + rng() * 70, h = 26 + rng() * 54;
    for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) g.fillRect(x + ox, y + oy, w, h);
  }
  speckle(g, 256, 256, 6500, 0.12);
  streaks(g, 13, '66,52,34', 0.13);
  cracks(g, 6, 0.2);
});

const brick = () => paint('#7d7466', (g) => {
  speckle(g, 256, 256, 3000, 0.2); // gritty mortar
  for (let row = 0; row < 16; row++) {
    for (let col = -1; col < 8; col++) {
      const x = col * 32 + (row % 2) * 16, y = row * 16;
      const burnt = rng() < 0.09;
      const l = (burnt ? 17 : 29) + rng() * 15;
      const gr = g.createLinearGradient(0, y, 0, y + 16);
      gr.addColorStop(0, `hsl(${10 + rng() * 10},${36 + rng() * 16}%,${l + 6}%)`);
      gr.addColorStop(0.75, `hsl(${10 + rng() * 10},${36 + rng() * 16}%,${l}%)`);
      gr.addColorStop(1, `hsl(${8 + rng() * 8},34%,${Math.max(10, l - 8)}%)`);
      g.fillStyle = gr;
      g.fillRect(x + 1.5, y + 1.5, 29, 13);
      g.fillStyle = 'rgba(255,225,200,0.20)'; // lit top edge
      g.fillRect(x + 1.5, y + 1.5, 29, 1.4);
      for (let p = 0; p < 4; p++) { // pits and chips
        g.fillStyle = `rgba(20,10,6,${0.15 + rng() * 0.3})`;
        g.fillRect(x + 3 + rng() * 25, y + 3 + rng() * 10, 1 + rng() * 2.6, 1 + rng() * 1.8);
      }
    }
  }
  speckle(g, 256, 256, 2600, 0.16);
  blotches(g, 256, 256, 16, 'rgba(0,0,0,0.2)', 14, 62);
  streaks(g, 10, '30,24,20', 0.14);
});

const corrugated = (base) => paint(base, (g) => {
  for (let x = 0; x < 256; x += 16) {
    const gr = g.createLinearGradient(x, 0, x + 16, 0);
    gr.addColorStop(0, 'rgba(0,0,0,0.32)');
    gr.addColorStop(0.45, 'rgba(255,255,255,0.16)');
    gr.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = gr;
    g.fillRect(x, 0, 16, 256);
  }
  blotches(g, 256, 256, 24, 'rgba(95,48,14,0.3)', 6, 40);
  blotches(g, 256, 256, 10, 'rgba(30,30,34,0.22)', 10, 46);
  speckle(g, 256, 256, 2400, 0.16);
  scratches(g, 26, 0.22);
  streaks(g, 15, '96,50,18', 0.2, 130); // rust weeping down the ribs
  g.fillStyle = 'rgba(0,0,0,0.34)'; // horizontal panel seam
  g.fillRect(0, 127, 256, 2.4);
  g.fillStyle = 'rgba(255,255,255,0.16)';
  g.fillRect(0, 129.4, 256, 1.2);
  for (let x = 8; x < 256; x += 32) for (const y of [121, 135]) { // rivets along the seam
    g.fillStyle = 'rgba(18,18,20,0.65)';
    g.beginPath(); g.arc(x, y, 2.1, 0, 7); g.fill();
    g.fillStyle = 'rgba(235,240,244,0.5)';
    g.beginPath(); g.arc(x - 0.7, y - 0.7, 0.9, 0, 7); g.fill();
  }
});

const planks = (base, vertical) => paint(base, (g) => {
  g.save();
  if (vertical) { g.translate(256, 0); g.rotate(Math.PI / 2); }
  for (let y = 0; y < 256; y += 32) {
    g.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,220,170'},${rng() * 0.14})`;
    g.fillRect(0, y, 256, 32);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(0, y, 256, 2);
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(40,20,5,${rng() * 0.24})`;
      g.fillRect(rng() * 256, y + 3 + rng() * 26, 20 + rng() * 90, 1);
    }
    g.strokeStyle = 'rgba(46,26,8,0.3)'; // wavy grain lines
    g.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      const gy = y + 5 + rng() * 22;
      g.beginPath();
      g.moveTo(0, gy);
      g.bezierCurveTo(80, gy + (rng() - 0.5) * 5, 170, gy + (rng() - 0.5) * 5, 256, gy + (rng() - 0.5) * 3);
      g.stroke();
    }
    if (rng() < 0.75) { // knot with growth rings
      const kx = rng() * 256, ky = y + 8 + rng() * 16;
      for (let r = 6; r > 0; r -= 2) {
        g.strokeStyle = `rgba(42,24,8,${0.24 + (6 - r) * 0.06})`;
        g.beginPath(); g.ellipse(kx, ky, r * 1.5, r, 0, 0, 7); g.stroke();
      }
      g.fillStyle = 'rgba(30,17,6,0.8)';
      g.beginPath(); g.ellipse(kx, ky, 2, 1.4, 0, 0, 7); g.fill();
    }
    const seamX = rng() * 256;
    g.fillStyle = 'rgba(0,0,0,0.4)';
    g.fillRect(seamX, y, 2, 32);
    for (const ny of [y + 6, y + 26]) { // nail heads by the butt joint
      g.fillStyle = 'rgba(22,20,18,0.75)';
      g.beginPath(); g.arc(seamX + 6, ny, 1.7, 0, 7); g.fill();
      g.fillStyle = 'rgba(220,225,228,0.45)';
      g.beginPath(); g.arc(seamX + 5.4, ny - 0.6, 0.7, 0, 7); g.fill();
    }
  }
  g.restore();
});

// painted / bare metal: fine grain, scuffs and scratches instead of concrete panels
const metal = (base, rusty = 0) => paint(base, (g) => {
  blotches(g, 256, 256, 18, 'rgba(0,0,0,0.10)', 14, 70);
  blotches(g, 256, 256, 12, 'rgba(255,255,255,0.06)', 14, 60);
  if (rusty) {
    blotches(g, 256, 256, 30, 'rgba(110,56,20,0.34)', 5, 34);
    blotches(g, 256, 256, 16, 'rgba(64,32,14,0.3)', 4, 20);
    streaks(g, 12, '100,52,18', 0.2, 120);
  }
  speckle(g, 256, 256, 4200, 0.1);
  scratches(g, 34, 0.2);
});

const asphaltPaint = () => paint('#333538', (g) => {
  blotches(g, 256, 256, 26, 'rgba(0,0,0,0.2)', 16, 80);
  blotches(g, 256, 256, 14, 'rgba(190,195,200,0.07)', 12, 54);
  for (let i = 0; i < 2600; i++) { // aggregate stones in the tar
    const v = 70 + rng() * 130;
    g.fillStyle = `rgba(${v},${v},${v * 1.03},${0.3 + rng() * 0.5})`;
    g.fillRect(rng() * 256, rng() * 256, 1 + rng() * 2, 1 + rng() * 2);
  }
  g.fillStyle = 'rgba(18,18,20,0.35)'; // patched strip
  g.fillRect(0, 168, 256, 34);
  g.fillStyle = 'rgba(210,215,220,0.10)';
  g.fillRect(0, 168, 256, 1.6);
  cracks(g, 5, 0.34);
  speckle(g, 256, 256, 3000, 0.14);
});

const crateTex = () => paint('#5e6438', (g) => {
  speckle(g, 256, 256, 2500, 0.18);
  g.strokeStyle = '#2e321c';
  g.lineWidth = 18;
  g.strokeRect(9, 9, 238, 238);
  g.lineWidth = 12;
  g.beginPath(); g.moveTo(18, 18); g.lineTo(238, 238); g.stroke();
  g.fillStyle = '#d9d3b0';
  g.font = 'bold 30px Arial';
  g.fillText('KSTL-07', 126, 64);
  g.fillStyle = '#9aa06a';
  for (const [x, y] of [[10, 10], [246, 10], [10, 246], [246, 246]]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
});

const sandbag = () => paint('#8d7c57', (g) => {
  for (let row = 0; row < 6; row++) {
    for (let col = -1; col < 4; col++) {
      const x = col * 76 + (row % 2) * 38, y = row * 43;
      const gr = g.createLinearGradient(0, y, 0, y + 43);
      gr.addColorStop(0, '#a8966c');
      gr.addColorStop(1, '#5c5038');
      g.fillStyle = gr;
      g.beginPath();
      g.roundRect(x + 2, y + 2, 72, 39, 17);
      g.fill();
    }
  }
  speckle(g, 256, 256, 3500, 0.22);
});

const tiles = () => paint('#7a3527', (g) => {
  for (let row = 0; row < 8; row++) {
    for (let col = -1; col < 9; col++) {
      const x = col * 32 + (row % 2) * 16, y = row * 32;
      g.fillStyle = `hsl(${9 + rng() * 9},48%,${26 + rng() * 14}%)`;
      g.beginPath();
      g.roundRect(x + 1, y, 30, 31, [0, 0, 14, 14]);
      g.fill();
    }
  }
  speckle(g, 256, 256, 2000, 0.18);
});


// ---- procedural wood / bark / moss (graphics pass v1.5) ----
// Wood grain: long fibres + growth-ring cathedral arcs + knots, drawn
// wrapped in x so planks/logs tile without a visible seam.
const woodGrain = (base = '#7d5a36') => paint(base, (g) => {
  for (let i = 0; i < 90; i++) { // long grain fibres
    const y = rng() * 256, dark = rng() < 0.62;
    g.strokeStyle = dark ? `rgba(46,26,10,${0.10 + rng() * 0.22})` : `rgba(255,214,160,${0.06 + rng() * 0.12})`;
    g.lineWidth = 0.6 + rng() * 1.8;
    for (const oy of [-256, 0, 256]) {
      g.beginPath(); g.moveTo(-8, y + oy);
      g.bezierCurveTo(70, y + oy + (rng() - 0.5) * 7, 180, y + oy + (rng() - 0.5) * 7, 264, y + oy + (rng() - 0.5) * 4);
      g.stroke();
    }
  }
  for (let i = 0; i < 5; i++) { // cathedral growth arcs
    const cx = rng() * 256, cy = rng() * 256;
    for (let r = 8; r < 64; r += 6 + rng() * 5) {
      g.strokeStyle = `rgba(52,30,12,${0.20 - r * 0.002})`; g.lineWidth = 1.1;
      g.beginPath(); g.ellipse(cx, cy, r * 2.1, r * 0.62, 0, 0, 7); g.stroke();
    }
  }
  for (let i = 0; i < 3; i++) { // knots
    const kx = rng() * 256, ky = rng() * 256;
    for (let r = 9; r > 0; r -= 2) {
      g.strokeStyle = `rgba(40,22,8,${0.3 + (9 - r) * 0.05})`; g.lineWidth = 1.4;
      g.beginPath(); g.ellipse(kx, ky, r * 1.7, r, 0, 0, 7); g.stroke();
    }
    g.fillStyle = 'rgba(26,14,5,0.9)';
    g.beginPath(); g.ellipse(kx, ky, 2.6, 1.7, 0, 0, 7); g.fill();
  }
  speckle(g, 256, 256, 2200, 0.10);
});

// Bark: deep vertical fissures with raised plates and moss creeping in
// from the shaded side. The relief pass turns fissures into bump.
const barkTex = () => paint('#4e3a28', (g) => {
  for (let i = 0; i < 46; i++) { // raised bark plates
    const x = rng() * 256, y = rng() * 256, w = 12 + rng() * 26, h = 34 + rng() * 90;
    const l = 24 + rng() * 22;
    for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) {
      const gr = g.createLinearGradient(x + ox, 0, x + ox + w, 0);
      gr.addColorStop(0, `hsl(${22 + rng() * 10},34%,${l * 0.55}%)`);
      gr.addColorStop(0.45, `hsl(${24 + rng() * 10},36%,${l}%)`);
      gr.addColorStop(1, `hsl(${20 + rng() * 8},32%,${l * 0.5}%)`);
      g.fillStyle = gr;
      g.beginPath(); g.roundRect(x + ox, y + oy, w, h, 7); g.fill();
    }
  }
  for (let i = 0; i < 60; i++) { // fissure cracks running down the trunk
    let x = rng() * 256, y = rng() * 256;
    g.strokeStyle = `rgba(12,7,3,${0.5 + rng() * 0.4})`; g.lineWidth = 1 + rng() * 2.4;
    for (const ox of [-256, 0, 256]) {
      let cx = x + ox, cy = y - 40;
      g.beginPath(); g.moveTo(cx, cy);
      for (let k = 0; k < 8; k++) g.lineTo((cx += (rng() - 0.5) * 7), (cy += 16 + rng() * 16));
      g.stroke();
    }
  }
  blotches(g, 256, 256, 26, 'rgba(74,104,44,0.34)', 8, 42); // moss in the fissures
  blotches(g, 256, 256, 14, 'rgba(110,140,62,0.26)', 5, 24);
  speckle(g, 256, 256, 3600, 0.16);
});

// Cracked rock with moss: strata bands, a Voronoi-ish crack web (dark
// polylines) and moss patches pooling in the low spots. Also exported as
// the displacement source for cliff panels (graphics.js).
const mossRockTex = () => paint('#77705f', (g) => {
  for (let y = 0; y < 256; y += 18 + rng() * 22) { // strata
    g.fillStyle = `rgba(${rng() < 0.5 ? '40,36,28' : '214,204,182'},${0.07 + rng() * 0.12})`;
    g.fillRect(0, y, 256, 5 + rng() * 13);
  }
  blotches(g, 256, 256, 40, 'rgba(52,48,40,0.22)', 14, 66);
  blotches(g, 256, 256, 26, 'rgba(226,218,196,0.13)', 10, 48);
  for (let i = 0; i < 260; i++) { // exposed aggregate
    const v = 80 + rng() * 120;
    g.fillStyle = `rgba(${v},${v * 0.96},${v * 0.86},${0.3 + rng() * 0.45})`;
    g.beginPath(); g.arc(rng() * 256, rng() * 256, 0.8 + rng() * 2.6, 0, 7); g.fill();
  }
  cracks(g, 26, 0.5); // the crack web displacement carves along
  cracks(g, 14, 0.32);
  blotches(g, 256, 256, 34, 'rgba(66,96,40,0.40)', 10, 52); // moss
  blotches(g, 256, 256, 20, 'rgba(122,152,66,0.30)', 6, 30);
  for (let i = 0; i < 900; i++) { // moss speckle tufts
    g.fillStyle = `rgba(${60 + rng() * 60},${100 + rng() * 60},36,${0.25 + rng() * 0.4})`;
    g.fillRect(rng() * 256, rng() * 256, 1 + rng() * 3, 1 + rng() * 2);
  }
  streaks(g, 14, '44,52,30', 0.20, 130); // damp algae weep
  speckle(g, 256, 256, 4200, 0.15);
});

// name -> [factory, metres per repeat, roughness, metalness]
const DEFS = {
  concrete: [() => concrete('#98968f'), 3, 0.92, 0],
  foundation: [() => concrete('#6f6d68'), 3, 0.95, 0],
  floor: [() => planks('#75573a'), 2.6, 0.82, 0],
  stairs: [() => concrete('#85827a', false), 2, 0.9, 0],
  roof: [() => concrete('#57585a', false), 4, 0.95, 0],
  plaster: [() => plaster('#c4ae8c'), 3.2, 0.93, 0],
  plaster_blue: [() => plaster('#86a0ab'), 3.2, 0.93, 0],
  white: [() => plaster('#cfd2d0'), 3.2, 0.7, 0.05],
  olive: [() => plaster('#777b58'), 3, 0.9, 0],
  brick: [brick, 2.4, 0.92, 0],
  wood: [() => woodGrain('#7d5a36'), 2.4, 0.82, 0],
  bark: [barkTex, 1.6, 0.97, 0],
  mossrock: [mossRockTex, 2.6, 0.96, 0],
  barn: [() => planks('#8a3a2c', true), 2.4, 0.85, 0],
  log: [barkTex, 1.5, 0.97, 0],
  corrugated: [() => corrugated('#8a9297'), 2.4, 0.55, 0.45],
  corrugated_red: [() => corrugated('#8f4a38'), 2.4, 0.6, 0.35],
  roofmetal: [() => corrugated('#66727a'), 2.4, 0.5, 0.5],
  cont_red: [() => corrugated('#a23a2c'), 2.4, 0.55, 0.3],
  cont_blue: [() => corrugated('#2c5c87'), 2.4, 0.55, 0.3],
  cont_green: [() => corrugated('#3f6a4a'), 2.4, 0.55, 0.3],
  cont_yellow: [() => corrugated('#b78a25'), 2.4, 0.55, 0.3],
  darkmetal: [() => metal('#3a3f43', 0.4), 2, 0.45, 0.65],
  trim: [() => metal('#55524d', 0.3), 2, 0.75, 0.15],
  crate: [crateTex, 1.3, 0.8, 0.05],
  sandbag: [sandbag, 1.6, 1, 0],
  rooftile: [tiles, 2.6, 0.82, 0],
  asphalt: [asphaltPaint, 6, 0.95, 0],
  hay: [() => planks('#c3a24d'), 1.2, 1, 0],
  yellow: [() => metal('#d0a32a', 0.5), 2, 0.55, 0.3],
  paint_red: [() => metal('#93271f'), 3, 0.32, 0.55],
  paint_blue: [() => metal('#23486e'), 3, 0.32, 0.55],
  paint_white: [() => metal('#b9bcbd'), 3, 0.32, 0.5],
  paint_green: [() => metal('#385a43'), 3, 0.35, 0.5],
  rust: [() => metal('#714128', 1), 2, 0.85, 0.25],
  glass: [() => paint('#16242c', (g) => {
    blotches(g, 256, 256, 8, 'rgba(160,210,235,0.22)', 30, 90);
    const gr = g.createLinearGradient(0, 256, 256, 0); // sky reflection streak
    gr.addColorStop(0.32, 'rgba(190,225,245,0)');
    gr.addColorStop(0.5, 'rgba(190,225,245,0.30)');
    gr.addColorStop(0.62, 'rgba(190,225,245,0.05)');
    gr.addColorStop(0.78, 'rgba(190,225,245,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
    speckle(g, 256, 256, 700, 0.08);
  }), 3, 0.06, 0.85],
  rubber: [() => metal('#161616'), 1, 0.95, 0],
  gulag_floor: [() => concrete('#77736b', false), 4, 0.9, 0],
  gulag_wall: [() => concrete('#5d5a55'), 3, 0.95, 0],
  stone: [mossRockTex, 2.2, 0.96, 0],
  scorched: [() => paint('#241d18', (g) => { blotches(g, 256, 256, 40, 'rgba(0,0,0,0.5)', 8, 60); blotches(g, 256, 256, 18, 'rgba(120,70,30,0.25)', 6, 40); speckle(g, 256, 256, 4200, 0.2); streaks(g, 20, '10,8,6', 0.3, 150); }), 2.4, 0.97, 0],
  sign_red: [() => metal('#a83226', 0.25), 2, 0.5, 0.25],
  sign_teal: [() => metal('#1f7a72', 0.2), 2, 0.45, 0.3],
  sign_yellow: [() => metal('#d9a521', 0.25), 2, 0.5, 0.25],
  rubble: [() => paint('#6e675c', (g) => { for (let i = 0; i < 260; i++) { const v = 70 + rng() * 110; g.fillStyle = `rgba(${v},${v * 0.95},${v * 0.88},0.9)`; g.save(); g.translate(rng() * 256, rng() * 256); g.rotate(rng() * 3); g.fillRect(-4 - rng() * 14, -3 - rng() * 7, 8 + rng() * 28, 6 + rng() * 14); g.restore(); } speckle(g, 256, 256, 5000, 0.2); }), 1.8, 0.97, 0],
  mud: [() => paint('#4c3d2a', (g) => { blotches(g, 256, 256, 44, 'rgba(30,22,14,0.4)', 10, 64); blotches(g, 256, 256, 22, 'rgba(110,88,58,0.3)', 8, 44); speckle(g, 256, 256, 5200, 0.18); }), 2.4, 0.9, 0],
  sand: [() => paint('#c9a86a', (g) => { for (let y = 0; y < 256; y += 7) { g.strokeStyle = `rgba(150,116,64,${0.12 + rng() * 0.14})`; g.beginPath(); for (let x = 0; x <= 256; x += 16) g.lineTo(x, y + Math.sin(x / 22 + y) * 2.4); g.stroke(); } speckle(g, 256, 256, 6000, 0.14); }), 2.6, 0.96, 0],
};

// Relief strength per surface family. Bump is derived from the painted
// colour canvas, so mortar lines, corrugated ribs, plank seams and panel
// joints all read as real relief under the sun for free.
function bumpFor(name) {
  if (name === 'glass') return 0;
  if (/^(corrugated|cont_|roofmetal)/.test(name)) return 1.15;
  if (name === 'sandbag') return 0.85;
  if (['brick', 'rooftile'].includes(name)) return 0.6;
  if (['wood', 'barn', 'floor', 'hay'].includes(name)) return 0.7;
  if (['bark', 'log', 'mossrock', 'stone'].includes(name)) return 1.15;
  if (name.startsWith('paint_')) return 0.14;
  if (['plaster', 'plaster_blue', 'white', 'olive'].includes(name)) return 0.34;
  if (['darkmetal', 'trim', 'yellow', 'rust', 'rubber', 'crate'].includes(name)) return 0.38;
  return 0.52; // concrete family, asphalt, gulag
}

// One packed texture per material: R = bump height (contrast-stretched
// luminance), G = roughness multiplier (darker/grimier = rougher).
// three.js reads bump from .r and roughnessMap from .g, so a single
// 256px canvas serves both — no extra image files, half the memory.
function reliefTexture(mapTex) {
  const src = mapTex.image;
  const [c, g] = canvas(src.width, src.height);
  const img = src.getContext('2d').getImageData(0, 0, src.width, src.height);
  const out = g.createImageData(src.width, src.height);
  const d = img.data, o = out.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    o[i] = Math.max(0, Math.min(255, 128 + (lum - 128) * 1.7));
    o[i + 1] = Math.max(0, Math.min(255, 255 * (0.74 + 0.26 * (1 - lum / 255))));
    o[i + 2] = 255;
    o[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  return (_detailTexture = tex(c, false));
}

export function createMaterials() {
  const out = {};
  for (const [name, [make, scale, roughness, metalness]] of Object.entries(DEFS)) {
    const map = make();
    const relief = reliefTexture(map);
    out[name] = new THREE.MeshStandardMaterial({
      map,
      bumpMap: relief,
      bumpScale: bumpFor(name),
      roughnessMap: relief,
      // the packed G channel averages ~0.89, so scale back up to keep the
      // authored roughness while letting grime/scuffs vary it per-pixel
      roughness: Math.min(1, roughness / 0.89),
      metalness,
      vertexColors: true,
      envMapIntensity: metalness >= 0.5 ? 1.18 : metalness > 0.25 ? 0.95 : 0.72,
    });
    out[name].userData.scale = scale;
  }
  out.white.side = THREE.DoubleSide;
  return out;
}

let _detailTexture = null;
export function detailTexture() {
  if (_detailTexture) return _detailTexture;
  const [c, g] = canvas(256);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 256, 256);
  blotches(g, 256, 256, 60, 'rgba(255,255,255,0.2)', 4, 26);
  blotches(g, 256, 256, 60, 'rgba(0,0,0,0.22)', 4, 26);
  for (let i = 0; i < 5000; i++) {
    const v = rng() < 0.5 ? 20 : 235;
    g.strokeStyle = `rgba(${v},${v},${v},${0.12 + rng() * 0.3})`;
    const x = rng() * 256, y = rng() * 256;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rng() - 0.5) * 4, y - 2 - rng() * 6);
    g.stroke();
  }
  return (_detailTexture = tex(c, false));
}

let _waterNormal = null;
export function waterNormal() {
  if (_waterNormal) return _waterNormal;
  const N = 256;
  const [c, g] = canvas(N);
  const img = g.createImageData(N, N);
  const waves = Array.from({ length: 14 }, () => ({ kx: Math.round((rng() - 0.5) * 16), ky: Math.round((rng() - 0.5) * 16), p: rng() * 6.28, a: 0.3 + rng() }));
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let dx = 0, dy = 0;
      for (const w of waves) {
        const d = Math.cos(((w.kx * x + w.ky * y) / N) * Math.PI * 2 + w.p) * w.a;
        dx += d * w.kx;
        dy += d * w.ky;
      }
      const nx = -dx * 0.018, ny = -dy * 0.018, l = Math.hypot(nx, ny, 1);
      const i = (y * N + x) * 4;
      img.data[i] = (nx / l) * 127 + 128;
      img.data[i + 1] = (ny / l) * 127 + 128;
      img.data[i + 2] = (1 / l) * 127 + 128;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return (_waterNormal = tex(c, false));
}

export function glowTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,200,90,0.7)') {
  const [c, g] = canvas(128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, inner);
  gr.addColorStop(0.3, mid);
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return tex(c);
}

// ragged, uneven puff used for smoke and dust so clouds never read as flat discs
export function puffTexture() {
  const [c, g] = canvas(128);
  for (let i = 0; i < 70; i++) {
    const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * 40;
    const x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, r = 8 + rng() * 20;
    const gr = g.createRadialGradient(x, y, 0, x, y, Math.min(r, 63 - d));
    gr.addColorStop(0, `rgba(255,255,255,${0.2 + rng() * 0.3})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  }
  return tex(c);
}

export function flashTexture() {
  const [c, g] = canvas(128);
  g.translate(64, 64);
  for (let i = 0; i < 9; i++) {
    g.rotate((Math.PI * 2) / 9 + rng() * 0.3);
    const len = 30 + rng() * 34;
    const gr = g.createLinearGradient(0, 0, len, 0);
    gr.addColorStop(0, 'rgba(255,240,190,1)');
    gr.addColorStop(1, 'rgba(255,120,20,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, -7);
    g.lineTo(len, 0);
    g.lineTo(0, 7);
    g.fill();
  }
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 24);
  gr.addColorStop(0, 'rgba(255,255,240,1)');
  gr.addColorStop(1, 'rgba(255,170,50,0)');
  g.fillStyle = gr;
  g.fillRect(-30, -30, 60, 60);
  return tex(c);
}

export function holeTexture() {
  const [c, g] = canvas(64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  gr.addColorStop(0, 'rgba(5,4,3,1)');
  gr.addColorStop(0.3, 'rgba(15,12,10,0.95)');
  gr.addColorStop(0.55, 'rgba(120,110,100,0.45)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return tex(c);
}

export function iconTexture(char, color) {
  const [c, g] = canvas(128);
  g.fillStyle = 'rgba(8,12,14,0.85)';
  g.beginPath(); g.arc(64, 64, 54, 0, 7); g.fill();
  g.strokeStyle = color;
  g.lineWidth = 8;
  g.stroke();
  g.fillStyle = color;
  g.font = 'bold 68px Arial';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(char, 64, 68);
  return tex(c);
}

let _grassTexture = null;
export function grassTexture() {
  if (_grassTexture) return _grassTexture;
  const [c, g] = canvas(128);
  for (let i = 0; i < 26; i++) {
    const x = 12 + rng() * 104, h = 50 + rng() * 72, lean = (rng() - 0.5) * 34;
    const gr = g.createLinearGradient(0, 128, 0, 128 - h);
    gr.addColorStop(0, 'rgb(175,175,175)');
    gr.addColorStop(1, 'rgb(255,255,255)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(x - 4, 128);
    g.quadraticCurveTo(x + lean * 0.3, 128 - h * 0.6, x + lean, 128 - h);
    g.quadraticCurveTo(x + lean * 0.3 + 3, 128 - h * 0.55, x + 4, 128);
    g.fill();
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return (_grassTexture = t);
}
