// Recorded gunfire, explosions, reloads and footsteps (public/assets/audio, see CREDITS.md),
// synthesised interface sounds and ambience, plus an optional spoken announcer.
const SAMPLES = [
  'pistol_1', 'pistol_2', 'pistol_far', 'smg_1', 'smg_2', 'smg_3', 'smg_far', 'ar_1', 'ar_2', 'ar_far', 'lmg_1', 'lmg_2', 'lmg_3', 'lmg_far',
  'shotgun_1', 'shotgun_2', 'shotgun_far', 'sniper_1', 'sniper_2', 'sniper_far', 'boom_1', 'boom_2', 'boom_far',
  'reload_rifle', 'reload_pistol', 'reload_shell', 'step_grass_1', 'step_grass_2', 'step_gravel', 'step_stone', 'step_wood_1', 'step_wood_2', 'step_wood_3',
];
const GUN_GAIN = { pistol: 0.55, smg: 0.48, tacsmg: 0.36, ar: 0.62, burst: 0.6, lmg: 0.66, shotgun: 0.85, autosg: 0.78, sniper: 0.95, dmr: 0.82 };
const GUN_SAMPLE = { burst: 'ar', tacsmg: 'smg', dmr: 'sniper', autosg: 'shotgun' };
const pick = (list) => list[Math.floor(Math.random() * list.length)];

// what a footstep lands on: 'floor' (inside or on a building), 'road' or 'grass'
export function surfaceAt(map, x, y, z) {
  if (y > map.height(x, z) + 0.2) return 'floor';
  for (const road of map.roads) {
    for (let i = 1; i < road.length; i++) {
      const [ax, az] = road[i - 1], dx = road[i][0] - ax, dz = road[i][1] - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < 4) return 'road';
    }
  }
  return 'grass';
}

export class Sound {
  constructor() {
    this.ctx = null;
    this.volume = 0.7;
    this.voice = true;
    this.listener = { x: 0, z: 0, yaw: 0 };
    this.buffers = new Map();
    this.takes = {};
    this.reloading = [];
    this.playing = 0;
    this.indoor = 0; // 0 = outdoors, 1 = fully indoors (see setIndoor)
    this._foot = 1; // alternates own-footstep pan
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 6;
      this.master.connect(comp).connect(this.ctx.destination);
      // indoor echo: generated impulse -> convolver -> wet gain -> master.
      // _out() sends a slice of each sound here based on this.indoor.
      const irLen = Math.floor(this.ctx.sampleRate * 1.6);
      const ir = this.ctx.createBuffer(2, irLen, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / irLen) ** 2.6;
      }
      this.verb = this.ctx.createConvolver();
      this.verb.buffer = ir;
      this.verbWet = this.ctx.createGain();
      this.verbWet.gain.value = 0.55;
      const verbLp = this.ctx.createBiquadFilter();
      verbLp.type = 'lowpass';
      verbLp.frequency.value = 3400;
      this.verb.connect(verbLp).connect(this.verbWet).connect(this.master);
      const len = this.ctx.sampleRate * 2;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.load();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  // until a sample has arrived its synthesised stand-in plays instead
  load() {
    for (const name of SAMPLES) {
      fetch(`assets/audio/${name}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((data) => this.ctx.decodeAudioData(data))
        .then((buffer) => {
          // skip the encoder's leading silence so shots are not late
          const d = buffer.getChannelData(0);
          let i = 0;
          while (i < d.length && Math.abs(d[i]) < 0.02) i++;
          this.buffers.set(name, { buffer, start: name.startsWith('reload') ? 0 : Math.max(0, i / buffer.sampleRate - 0.002) });
          const m = name.match(/^(.*)_(\d)$/);
          if (m) (this.takes[m[1]] ??= []).push(name);
        })
        .catch(() => {});
    }
  }

  _play(out, name, { at = 0, rate = 1, gain = 1 } = {}) {
    const s = this.buffers.get(name);
    if (!s || !out) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = s.buffer;
    src.playbackRate.value = rate;
    let node = out.node;
    if (gain !== 1) {
      node = this.ctx.createGain();
      node.gain.value = gain;
      node.connect(out.node);
    }
    src.connect(node);
    this.playing++;
    src.onended = () => { this.playing--; };
    src.start(out.t + at, s.start);
    return src;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  // Indoor echo flag: sound.setIndoor(true|false) or a 0..1 amount.
  // Own/near sounds gain room echo; distant outdoor sounds get muffled
  // (heard through walls). Call whenever the local player enters/leaves
  // a building; safe to call every frame with the same value.
  setIndoor(v) {
    this.indoor = Math.max(0, Math.min(1, typeof v === 'number' ? v : v ? 1 : 0));
  }

  // Returns an output node positioned in the stereo field, or null if
  // inaudible. Direction: pan follows the bearing (sharper curve than a
  // plain sine so off-axis shots localise), sounds behind you are duller
  // and quieter. Distance: air absorption lowpass + speed-of-sound delay.
  // opts: { echo: 0..1 extra reverb send, pan: -1..1 override }
  _out(pos, gain, range = 120, muffle = 1, opts = {}) {
    if (!this.ctx) return null;
    let g = gain, pan = opts.pan ?? 0, lp = 18000, delay = 0, dist = 0, behind = 1;
    if (pos) {
      const dx = pos.x - this.listener.x, dz = pos.z - this.listener.z;
      const d = (dist = Math.hypot(dx, dz));
      if (d > range * 3) return null;
      g *= 1 / (1 + (d / (range * 0.14)) ** 1.35);
      if (d > 0.5) {
        const rx = Math.cos(this.listener.yaw), rz = -Math.sin(this.listener.yaw);
        const side = (dx * rx + dz * rz) / d; // -1 left .. 1 right
        const fwd = (dx * -Math.sin(this.listener.yaw) + dz * -Math.cos(this.listener.yaw)) / d;
        pan = Math.sign(side) * Math.abs(side) ** 0.75 * 0.92;
        if (fwd < 0) { g *= 1 + fwd * 0.22; behind = 1 + fwd * 0.45; } // behind: duller
      }
      // air absorption: ~8.6 kHz at 35 m, ~3.3 kHz at 100 m, ~1.4 kHz at
      // 200 m for gunfire (muffle 0.8); muffle scales how fast highs die
      lp = Math.max(380, 18000 / (1 + (d / 28) ** 1.35 * muffle)) * behind;
      if (this.indoor > 0 && d > 6) lp *= 1 - 0.5 * this.indoor; // through walls
      delay = Math.min(0.6, d / 343);
    }
    if (g < 0.004) return null;
    const node = this.ctx.createGain();
    node.gain.value = g;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = lp;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(f).connect(p).connect(this.master);
    // room echo send: own/near sounds echo most indoors, far ones least
    const echo = Math.max(opts.echo ?? 0, this.indoor * (pos ? Math.max(0.06, 0.4 - dist / 220) : 0.55));
    if (echo > 0.01 && this.verb) {
      const send = this.ctx.createGain();
      send.gain.value = echo;
      node.connect(send).connect(this.verb);
    }
    return { node, t: this.ctx.currentTime + delay, dist, pan: p.pan.value, lp };
  }

  _noise(out, { dur, freq = 2000, type = 'lowpass', q = 0.8, gain = 1, at = 0, sweep }) {
    const c = this.ctx, src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, out.t + at);
    if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, out.t + at + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, out.t + at);
    g.gain.exponentialRampToValueAtTime(0.001, out.t + at + dur);
    src.connect(f).connect(g).connect(out.node);
    src.start(out.t + at, Math.random());
    src.stop(out.t + at + dur + 0.02);
  }

  _tone(out, { f0, f1 = f0, dur, gain = 1, type = 'sine', at = 0 }) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, out.t + at);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), out.t + at + dur);
    g.gain.setValueAtTime(gain, out.t + at);
    g.gain.exponentialRampToValueAtTime(0.001, out.t + at + dur);
    o.connect(g).connect(out.node);
    o.start(out.t + at);
    o.stop(out.t + at + dur + 0.02);
  }

  distanceTo(pos) { return pos ? Math.hypot(pos.x - this.listener.x, pos.z - this.listener.z) : 0; }

  // gun(id, pos, opts?) — pos omitted = own weapon. opts.indoor (0..1)
  // forces room echo for this shot (e.g. shooter inside a building).
  gun(id, pos, opts = {}) {
    const gain = GUN_GAIN[id];
    if (gain === undefined) return;
    const sampleId = GUN_SAMPLE[id] ?? id;
    const d = this.distanceTo(pos), range = id === 'sniper' || id === 'dmr' ? 460 : 300; // gunfire carries
    if (d > 90 && this.playing > 28) return; // plenty of distant fire already
    // close shots use the near microphone, distant ones a recording with its own echo
    const far = Math.max(0, Math.min(1, (d - 28) / 62));
    const out = this._out(pos, gain * (pos ? 1.1 : 0.85), range, 0.8, { echo: (opts.indoor ?? 0) * 0.6 });
    if (!out) return;
    const take = this.takes[sampleId] && pick(this.takes[sampleId]);
    if (!take) return this._synthGun(out, id);
    const rate = 0.96 + Math.random() * 0.08;
    if (far < 1) this._play(out, take, { rate, gain: 1 - far * 0.9 });
    if (far > 0) this._play(out, `${sampleId}_far`, { rate, gain: far });
    // a low thump gives your own weapon weight; heavy guns keep a faint
    // chest-thump at range so distant sniper/shotgun fire still reads
    if (!pos) {
      this._tone(out, { f0: id === 'sniper' || id === 'dmr' || id === 'shotgun' || id === 'autosg' ? 90 : 150, f1: 40, dur: 0.11, gain: 0.55 });
      this._noise(out, { dur: 0.03, freq: 7500, type: 'highpass', gain: 0.5 }); // crack
      this._noise(out, { dur: 0.05, freq: 2400, type: 'bandpass', q: 1.6, gain: 0.32, at: 0.045 }); // action cycle
    }
    else if ((id === 'sniper' || id === 'dmr' || id === 'shotgun' || id === 'autosg') && d > 40) {
      this._tone(out, { f0: 85, f1: 38, dur: 0.22, gain: 0.5 / (1 + d / 70), at: 0.02 });
    }
  }

  _synthGun(out, id) {
    const [dur, freq, thump] = { pistol: [0.14, 3400, 190], smg: [0.11, 4200, 170], tacsmg: [0.1, 3000, 130], ar: [0.18, 3000, 140], burst: [0.16, 3200, 145], lmg: [0.2, 2400, 110], shotgun: [0.34, 1800, 95], autosg: [0.28, 2000, 100], sniper: [0.6, 2600, 80], dmr: [0.42, 2800, 90] }[id] ?? [0.18, 3000, 140];
    this._noise(out, { dur: 0.035, freq: 7000, type: 'highpass', gain: 0.7 });
    this._noise(out, { dur, freq, sweep: 300, gain: 1 });
    this._tone(out, { f0: thump, f1: 40, dur: dur * 0.75, gain: 0.9 });
  }

  // surface: 'grass' | 'road' | 'floor'; pos omitted = own feet.
  // A surface transient is layered over the sample so steps stay readable
  // (direction + surface) under gunfire; own steps alternate L/R pan.
  step(pos, surface, loud, opts = {}) {
    const own = !pos;
    if (own) this._foot = -this._foot;
    const out = this._out(pos, (pos ? 1.05 : 0.42) * loud, 55, 1.15,
      { pan: own ? this._foot * 0.14 : undefined, echo: (opts.indoor ?? (surface === 'floor' ? 0.35 : 0)) * 0.5 });
    if (!out) return;
    const names = surface === 'floor' ? ['step_wood_1', 'step_wood_2', 'step_wood_3', 'step_stone']
      : surface === 'road' ? ['step_stone', 'step_gravel'] : ['step_grass_1', 'step_grass_2', 'step_gravel'];
    const played = this._play(out, pick(names), { rate: 0.94 + Math.random() * 0.12 });
    // transient: grass swish, road grit, floor knock
    if (surface === 'floor') {
      this._noise(out, { dur: 0.045, freq: 1700, type: 'bandpass', q: 1.4, gain: 0.5 });
      this._tone(out, { f0: 150, f1: 85, dur: 0.07, gain: 0.32, type: 'triangle' });
    } else if (surface === 'road') {
      this._noise(out, { dur: 0.06, freq: 2600, type: 'highpass', gain: 0.34 });
      this._noise(out, { dur: 0.09, freq: 900, type: 'bandpass', q: 0.8, gain: 0.4 });
    } else {
      this._noise(out, { dur: 0.1, freq: 3400, type: 'highpass', gain: 0.2 });
      this._noise(out, { dur: 0.08, freq: 620, type: 'bandpass', q: 0.7, gain: 0.3 });
    }
    if (!played) this._noise(out, { dur: 0.07, freq: surface === 'floor' ? 1500 : 650, type: 'bandpass', q: 0.9, gain: 1 });
  }

  explosion(pos) {
    const d = this.distanceTo(pos);
    const out = this._out(pos, 1.3, 340, 0.55);
    if (!out) return;
    const far = Math.max(0, Math.min(1, (d - 40) / 90));
    if (far < 1) this._play(out, pick(['boom_1', 'boom_2']), { gain: 1 - far, rate: 0.85 + Math.random() * 0.15 });
    if (far > 0) this._play(out, 'boom_far', { gain: far * 1.3 });
    if (!this.buffers.has('boom_2')) this._noise(out, { dur: 1.7, freq: 1100, sweep: 60, gain: 1.2 });
    this._tone(out, { f0: 80, f1: 25, dur: 1.0, gain: 0.8 * (1 - far) + 0.1 });
  }

  jet(pos) {
    const out = this._out(pos, 0.9, 420, 0.7);
    if (!out) return;
    this._noise(out, { dur: 3.2, freq: 400, sweep: 2600, type: 'bandpass', q: 0.7, gain: 0.9, at: 0.4 });
    this._tone(out, { f0: 320, f1: 110, dur: 3, type: 'sawtooth', gain: 0.12, at: 0.6 });
  }

  // Transport plane cue: sound.plane(pos) as it approaches/passes (pos =
  // plane position; pan + lowpass follow it), or sound.plane() for a
  // centred "plane incoming" swell. opts.dur seconds (default 4).
  plane(pos, opts = {}) {
    const dur = opts.dur ?? 4;
    const out = this._out(pos, pos ? 1.0 : 0.5, 520, 0.65);
    if (!out) return;
    this._noise(out, { dur, freq: 240, sweep: 1500, type: 'bandpass', q: 0.55, gain: 0.85 });
    this._noise(out, { dur: dur * 0.9, freq: 90, sweep: 300, type: 'lowpass', gain: 0.9, at: dur * 0.1 });
    this._tone(out, { f0: 118, f1: 74, dur, type: 'sawtooth', gain: 0.1 }); // doppler fall
    this._tone(out, { f0: 236, f1: 149, dur, type: 'triangle', gain: 0.06 });
  }
  planeCue(pos, opts) { this.plane(pos, opts); }

  // Zone cues (no speech — pair with say() in main if wanted):
  //   sound.zoneCue('warn')   circle closing soon, two soft beeps
  //   sound.zoneCue('shrink') gas moving now, urgent falling pair + hiss
  //   sound.zoneCue('final')  final circle, three rising notes
  //   sound.zoneCue('safe')   inside the circle, single confirming note
  zoneCue(kind = 'warn') {
    if (kind === 'shrink') {
      this.jingle([740, 494], 0.16, 'square', 0.14);
      const out = this._out(null, 0.1);
      if (out) this._noise(out, { dur: 0.9, freq: 2800, type: 'highpass', gain: 0.5, at: 0.05 });
    } else if (kind === 'final') this.jingle([523, 659, 880], 0.14, 'triangle', 0.24);
    else if (kind === 'safe') this.jingle([784], 0, 'sine', 0.16);
    else this.jingle([659, 659], 0.22, 'sine', 0.18);
  }
  zoneWarn() { this.zoneCue('warn'); }
  zoneShrink() { this.zoneCue('shrink'); }

  click(freq = 2400, at = 0, gain = 0.25) {
    const out = this._out(null, gain);
    if (out) this._noise(out, { dur: 0.035, freq, type: 'bandpass', q: 4, gain: 1.4, at });
  }

  // the recorded handling sounds are placed to fit the weapon's reload time
  reload(id, dur) {
    this.stopReload();
    const out = this._out(null, 0.7);
    if (!out) return;
    if (!this.buffers.has('reload_rifle')) {
      this.click(1500, dur * 0.12);
      this.click(900, dur * 0.55, 0.35);
      return;
    }
    const add = (name, at, rate = 1, gain = 1) => this.reloading.push(this._play(out, name, { at, rate, gain }));
    if (id === 'shotgun' || id === 'autosg') {
      for (let k = 0; k < 4; k++) add('reload_shell', dur * (0.14 + k * 0.15), 1.25, 0.6);
      add('reload_shell', dur * 0.82, 0.9);
    } else if (id === 'pistol') add('reload_pistol', dur * 0.1, Math.min(1.25, 1.35 / (dur * 0.85)));
    else if (id === 'sniper' || id === 'dmr') { add('reload_rifle', dur * 0.2, 0.85); add('reload_shell', dur * 0.8, 0.8); }
    else if (id === 'lmg') { add('reload_rifle', dur * 0.08, 0.75); add('reload_rifle', dur * 0.55, 0.7); add('reload_shell', dur * 0.88, 0.75); }
    else add('reload_rifle', dur * 0.15, Math.max(0.75, Math.min(1.3, 1.15 / (dur * 0.7))));
  }

  stopReload() {
    for (const src of this.reloading) src?.stop();
    this.reloading.length = 0;
  }

  plate() {
    this.click(700, 0, 0.3);
    this.click(1900, 0.65, 0.4);
    const out = this._out(null, 0.18);
    if (out) this._tone(out, { f0: 260, f1: 120, dur: 0.12, at: 0.66, type: 'triangle' });
  }

  hit(head, kill, broke) {
    const out = this._out(null, 0.32);
    if (!out) return;
    this._tone(out, { f0: head ? 2100 : 1250, f1: head ? 1700 : 900, dur: 0.06, type: 'square', gain: 0.45 });
    if (broke) {
      this._noise(out, { dur: 0.28, freq: 5200, type: 'highpass', gain: 1.1 });
      this._tone(out, { f0: 3100, f1: 900, dur: 0.2, type: 'sawtooth', gain: 0.2 });
    }
    if (kill) {
      this._tone(out, { f0: 520, f1: 520, dur: 0.11, type: 'triangle', gain: 1, at: 0.05 });
      this._tone(out, { f0: 780, f1: 780, dur: 0.18, type: 'triangle', gain: 1, at: 0.13 });
    }
  }

  hurt(broke) {
    const out = this._out(null, 0.4);
    if (!out) return;
    this._noise(out, { dur: 0.12, freq: 500, gain: 1.2 });
    if (broke) this._noise(out, { dur: 0.35, freq: 3800, type: 'highpass', gain: 0.9 });
  }

  jingle(notes, step = 0.09, type = 'triangle', gain = 0.22) {
    const out = this._out(null, gain);
    if (out) notes.forEach((f, i) => this._tone(out, { f0: f, f1: f, dur: 0.22, type, at: i * step }));
  }

  glass(pos) {
    const out = this._out(pos, 0.55);
    if (!out) return;
    this._noise(out, { dur: 0.32, freq: 5200, type: 'highpass', gain: 1.15 });
    this._noise(out, { dur: 0.18, freq: 3400, type: 'bandpass', q: 2, gain: 0.8, at: 0.03 });
    for (const [f, at] of [[4200, 0], [5600, 0.05], [3100, 0.1], [6800, 0.14]]) this._tone(out, { f0: f, f1: f * 0.72, dur: 0.14, type: 'sine', gain: 0.16, at });
  }
  pickup() { this.jingle([660, 990], 0.05, 'sine', 0.2); }
  cash() { this.jingle([1320, 1760, 2090], 0.045, 'sine', 0.13); }
  beep(f = 880) { this.jingle([f], 0, 'square', 0.08); }

  // a car's engine: slot 0 is the one you are in, slot 1 the nearest other
  motor(slot, revs, level) {
    if (!this.ctx) return;
    this.motors ??= [];
    let e = this.motors[slot];
    if (!e) {
      if (level <= 0) return;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.connect(gain).connect(this.master);
      const oscs = [[1, 'sawtooth', 0.6], [0.5, 'square', 0.35], [2.02, 'sawtooth', 0.2]].map(([ratio, type, volume]) => {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = type;
        g.gain.value = volume;
        o.connect(g).connect(lp);
        o.start();
        return { o, ratio };
      });
      e = this.motors[slot] = { gain, lp, oscs };
    }
    const t = this.ctx.currentTime, f = 40 + revs * 90;
    for (const { o, ratio } of e.oscs) o.frequency.setTargetAtTime(f * ratio, t, 0.07);
    e.lp.frequency.setTargetAtTime(180 + revs * 520, t, 0.08);
    e.gain.gain.setTargetAtTime(level * 0.1, t, 0.12);
  }

  crash(speed) {
    const out = this._out(null, Math.min(0.7, speed / 25));
    if (!out) return;
    this._noise(out, { dur: 0.25, freq: 900, sweep: 150, gain: 1.4 });
    this._noise(out, { dur: 0.12, freq: 4200, type: 'highpass', gain: 0.5 });
    this._tone(out, { f0: 120, f1: 40, dur: 0.18, gain: 0.9 });
  }

  door() {
    this.click(420, 0, 0.45);
    this.click(260, 0.09, 0.5);
  }

  // continuous layers: wind while dropping, engine drone on the plane, gas hiss
  loops(wind, engine, gas) {
    if (!this.ctx) return;
    if (!this.wind) {
      const make = (type, freq, q) => {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noise;
        src.loop = true;
        const f = this.ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = freq;
        f.Q.value = q;
        const g = this.ctx.createGain();
        g.gain.value = 0;
        src.connect(f).connect(g).connect(this.master);
        src.start();
        return g;
      };
      this.wind = make('bandpass', 520, 0.5);
      this.gasHiss = make('highpass', 2600, 0.6);
      this.engine = this.ctx.createGain();
      this.engine.gain.value = 0;
      this.engine.connect(this.master);
      for (const f of [62, 63.4, 124.5]) {
        const o = this.ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 300;
        o.connect(lp).connect(this.engine);
        o.start();
      }
    }
    const t = this.ctx.currentTime;
    this.wind.gain.setTargetAtTime(wind * 0.5, t, 0.15);
    this.engine.gain.setTargetAtTime(engine * 0.14, t, 0.3);
    this.gasHiss.gain.setTargetAtTime(gas * 0.06, t, 0.3);
  }

  // Sparse environmental life: birds outdoors, distant muffled combat, room tone indoors.
  ambience(dt, outdoors = 1) {
    if (!this.ctx || this.volume <= 0) return;
    this._ambT = (this._ambT ?? 4) - dt;
    if (this._ambT > 0) return;
    this._ambT = 5 + Math.random() * 9;
    const pan = Math.random() * 1.6 - 0.8;
    if (outdoors > 0.4 && Math.random() < 0.62) {
      const out = this._out(null, 0.055 * outdoors, 120, 1, { pan });
      if (out) for (let i = 0; i < 3; i++) this._tone(out, { f0: 2600 + Math.random() * 900, f1: 1900 + Math.random() * 500, dur: 0.11, gain: 0.5, at: i * 0.16 });
    } else {
      const out = this._out(null, 0.05, 300, 0.7, { pan });
      if (out) { this._noise(out, { dur: 0.16, freq: 650, sweep: 180, gain: 0.7 }); this._tone(out, { f0: 95, f1: 45, dur: 0.22, gain: 0.35 }); }
    }
  }

  say(text) {
    if (!this.voice || !text || !window.speechSynthesis || this.volume <= 0) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.05;
      u.pitch = 0.75;
      u.volume = Math.min(1, this.volume);
      u.lang = 'en-US';
      window.speechSynthesis.speak(u);
    } catch { /* speech is optional */ }
  }
}
