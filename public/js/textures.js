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

const concrete = (base) => paint(base, (g) => {
  blotches(g, 256, 256, 40, 'rgba(0,0,0,0.10)', 10, 60);
  blotches(g, 256, 256, 25, 'rgba(255,255,255,0.07)', 10, 50);
  speckle(g, 256, 256, 3500, 0.16);
  g.strokeStyle = 'rgba(0,0,0,0.22)';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 128);
  g.strokeRect(128, 128, 128, 128);
});

const plaster = (base) => paint(base, (g) => {
  blotches(g, 256, 256, 30, 'rgba(70,45,20,0.10)', 10, 70);
  speckle(g, 256, 256, 4500, 0.1);
  g.strokeStyle = 'rgba(0,0,0,0.18)';
  g.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    let x = rng() * 256, y = rng() * 256;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 8; k++) g.lineTo((x += (rng() - 0.5) * 26), (y += rng() * 16));
    g.stroke();
  }
});

const brick = () => paint('#8b8074', (g) => {
  for (let row = 0; row < 16; row++) {
    for (let col = -1; col < 8; col++) {
      const x = col * 32 + (row % 2) * 16, y = row * 16;
      const l = 30 + rng() * 14;
      g.fillStyle = `hsl(${10 + rng() * 10},${38 + rng() * 14}%,${l}%)`;
      g.fillRect(x + 1.5, y + 1.5, 29, 13);
    }
  }
  speckle(g, 256, 256, 2500, 0.18);
  blotches(g, 256, 256, 14, 'rgba(0,0,0,0.18)', 14, 60);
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
  blotches(g, 256, 256, 22, 'rgba(95,48,14,0.28)', 6, 38);
  speckle(g, 256, 256, 1800, 0.15);
});

const planks = (base, vertical) => paint(base, (g) => {
  g.save();
  if (vertical) { g.translate(256, 0); g.rotate(Math.PI / 2); }
  for (let y = 0; y < 256; y += 32) {
    g.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,220,170'},${rng() * 0.14})`;
    g.fillRect(0, y, 256, 32);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(0, y, 256, 2);
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(40,20,5,${rng() * 0.22})`;
      g.fillRect(rng() * 256, y + 3 + rng() * 26, 20 + rng() * 90, 1);
    }
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(rng() * 256, y, 2, 32);
  }
  g.restore();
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

// name -> [factory, metres per repeat, roughness, metalness]
const DEFS = {
  concrete: [() => concrete('#98968f'), 3, 0.92, 0],
  foundation: [() => concrete('#6f6d68'), 3, 0.95, 0],
  floor: [() => planks('#75573a'), 2.6, 0.82, 0],
  stairs: [() => concrete('#85827a'), 2, 0.9, 0],
  roof: [() => concrete('#57585a'), 4, 0.95, 0],
  plaster: [() => plaster('#c4ae8c'), 3.2, 0.93, 0],
  plaster_blue: [() => plaster('#86a0ab'), 3.2, 0.93, 0],
  white: [() => plaster('#cfd2d0'), 3.2, 0.7, 0.05],
  olive: [() => plaster('#777b58'), 3, 0.9, 0],
  brick: [brick, 2.4, 0.92, 0],
  wood: [() => planks('#80603c', true), 2.4, 0.85, 0],
  barn: [() => planks('#8a3a2c', true), 2.4, 0.85, 0],
  log: [() => planks('#6b4a2c'), 1.5, 0.95, 0],
  corrugated: [() => corrugated('#8a9297'), 2.4, 0.55, 0.45],
  corrugated_red: [() => corrugated('#8f4a38'), 2.4, 0.6, 0.35],
  roofmetal: [() => corrugated('#66727a'), 2.4, 0.5, 0.5],
  cont_red: [() => corrugated('#a23a2c'), 2.4, 0.55, 0.3],
  cont_blue: [() => corrugated('#2c5c87'), 2.4, 0.55, 0.3],
  cont_green: [() => corrugated('#3f6a4a'), 2.4, 0.55, 0.3],
  cont_yellow: [() => corrugated('#b78a25'), 2.4, 0.55, 0.3],
  darkmetal: [() => concrete('#3a3f43'), 2, 0.45, 0.65],
  trim: [() => concrete('#55524d'), 2, 0.75, 0.15],
  crate: [crateTex, 1.3, 0.8, 0.05],
  sandbag: [sandbag, 1.6, 1, 0],
  rooftile: [tiles, 2.6, 0.82, 0],
  asphalt: [() => concrete('#35373a'), 6, 0.95, 0],
  hay: [() => planks('#c3a24d'), 1.2, 1, 0],
  yellow: [() => concrete('#d0a32a'), 2, 0.55, 0.3],
  paint_red: [() => concrete('#93271f'), 3, 0.32, 0.55],
  paint_blue: [() => concrete('#23486e'), 3, 0.32, 0.55],
  paint_white: [() => concrete('#b9bcbd'), 3, 0.32, 0.5],
  paint_green: [() => concrete('#385a43'), 3, 0.35, 0.5],
  rust: [() => concrete('#714128'), 2, 0.85, 0.25],
  glass: [() => paint('#16242c', (g) => { blotches(g, 256, 256, 8, 'rgba(160,210,235,0.22)', 30, 90); }), 3, 0.06, 0.85],
  rubber: [() => concrete('#161616'), 1, 0.95, 0],
  gulag_floor: [() => concrete('#77736b'), 4, 0.9, 0],
  gulag_wall: [() => concrete('#5d5a55'), 3, 0.95, 0],
};

export function createMaterials() {
  const out = {};
  for (const [name, [make, scale, roughness, metalness]] of Object.entries(DEFS)) {
    out[name] = new THREE.MeshStandardMaterial({ map: make(), roughness, metalness, vertexColors: true });
    out[name].userData.scale = scale;
  }
  out.white.side = THREE.DoubleSide;
  return out;
}

export function detailTexture() {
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
  return tex(c, false);
}

export function waterNormal() {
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
  return tex(c, false);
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

export function grassTexture() {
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
  return t;
}
