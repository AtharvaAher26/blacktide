// Ozz-style animation blending helpers, implemented for the existing
// Three.js rig: frame-rate-independent damping, smoothstep state weights and
// normalized locomotion blends. No animation runtime dependency is needed.
export const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
export const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / Math.max(1e-6, b - a));
  return t * t * (3 - 2 * t);
};

// Exponential damping: splitting one 100 ms step into ten 10 ms steps gives
// (nearly) the same result, unlike alpha = rate * dt.
export function damp(current, target, lambda, dt) {
  const step = Math.max(0, Math.min(0.05, Number.isFinite(dt) ? dt : 0));
  return current + (target - current) * (1 - Math.exp(-Math.max(0, lambda) * step));
}

export function locomotionWeights({ speed = 0, sprint = 0, ground = true } = {}) {
  const moving = ground ? smoothstep(0.15, 2.4, speed) : 0;
  const runShare = clamp01(sprint) * smoothstep(2.2, 5.2, speed);
  const run = moving * runShare;
  const walk = moving - run;
  const idle = 1 - moving;
  const total = idle + walk + run || 1;
  return { idle: idle / total, walk: walk / total, run: run / total };
}
