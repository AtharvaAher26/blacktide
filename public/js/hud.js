// DOM heads-up display, minimap, compass, tactical map and in-game menus.
import * as THREE from 'three';
import { ST, PLAYER, WEAPONS, RARITY, STREAKS, SHOP, LOADOUTS, AMMO_TYPES, PERKS, BAGS, ATTACHMENTS, weaponStats } from '../../shared/config.js';
import { HALF, MAPS } from '../../shared/map.js';
import { shopPrice } from '../../shared/design.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class HUD {
  constructor(map, groundCanvas) {
    this.map = map;
    this.cache = {};
    this.mini = $('minimap').getContext('2d');
    this.compassCtx = $('compass').getContext('2d');
    this.mapImage = this.buildMapImage(groundCanvas);
    this.pool = [];
    this.used = 0;
    this.dmg = [];
    this.nums = [];
    this.hitT = 0;
    this.hurtT = 0;
    this.annT = 0;
    this.bannerT = 0;
    this.v = new THREE.Vector3();
    this.bigCanvas = document.querySelector('#bigmap canvas');
  }

  setMap(map, groundCanvas, cachedImage) { this.map = map; this.mapImage = cachedImage ?? this.buildMapImage(groundCanvas); return this.mapImage; }
  buildMapImage(ground) {
    const S = 1280, K = S / (HALF * 2);
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.drawImage(ground, 0, 0, S, S);
    // water
    const step = 4;
    for (let y = 0; y < S; y += step) {
      for (let x = 0; x < S; x += step) {
        const h = this.map.height((x + 2) / K - HALF, (y + 2) / K - HALF);
        if (h < 0.05) {
          g.fillStyle = h < -2 ? '#173542' : '#235063';
          g.fillRect(x, y, step, step);
        }
      }
    }
    g.fillStyle = 'rgba(8,14,18,0.18)';
    g.fillRect(0, 0, S, S);
    const P = (v) => (v + HALF) * K;
    for (const t of this.map.trees) {
      g.fillStyle = 'rgba(30,52,28,0.8)';
      g.beginPath();
      g.arc(P(t.x), P(t.z), 1.8 * K * t.s, 0, 7);
      g.fill();
    }
    for (const b of this.map.boxes) {
      if (b.hidden || b.x0 > HALF || b.mat === 'foundation' || b.mat === 'trunk') continue;
      const w = b.x1 - b.x0, d = b.z1 - b.z0;
      if (w * d < 0.6 || b.y1 - this.map.height((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2) < 0.7) continue;
      g.fillStyle = b.mat.startsWith('cont_') ? '#9c6a4a' : b.mat === 'roofmetal' || b.mat === 'roof' || b.mat === 'floor' ? '#8d939a' : '#c9c6bd';
      g.fillRect(P(b.x0), P(b.z0), w * K, d * K);
    }
    for (const d of this.map.decor) {
      if (d.type !== 'gable') continue;
      g.fillStyle = d.mat === 'rooftile' ? '#a4584a' : '#8d989f';
      g.fillRect(P(d.x0), P(d.z0), (d.x1 - d.x0) * K, (d.z1 - d.z0) * K);
    }
    return c;
  }

  set(id, value, prop = 'textContent') {
    const key = id + prop;
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    $(id)[prop] = value;
  }

  show(id, on) { $(id).classList.toggle('hidden', !on); }

  reset() {
    this.cache = {};
    for (const id of ['feed', 'notes', 'chatlog', 'dmgdir', 'squad', 'contract', 'zonetimer', 'prompt', 'drophud', 'inv']) $(id).innerHTML = '';
    for (const n of this.nums) n.el.remove();
    this.nums.length = this.dmg.length = 0;
    $('announce').style.opacity = 0;
    $('killbanner').style.opacity = 0;
    $('gasfx').style.opacity = 0;
    $('dmgfx').style.opacity = 0;
    $('scope').style.display = 'none';
  }

  get touch() { return document.body.classList.contains('bt-touch'); }

  vitals(me, weapon) {
    document.body.classList.remove('bt-driving');
    document.body.dataset.weaponSlot = me.cur;
    const hp = Math.max(0, me.st === ST.DOWNED ? me.downHp : me.hp);
    this.set('hpbar', me.st === ST.DOWNED || hp < 55 ? 'low' : '', 'className');
    const bar = $('hpbar').firstElementChild;
    const pct = Math.round((hp / (me.st === ST.DOWNED ? 100 : PLAYER.maxHealth)) * 100) + '%';
    if (this.cache.hp !== pct) bar.style.width = this.cache.hp = pct;
    $('hpbar').lastElementChild.textContent = hp;
    document.querySelectorAll('#armorbar b').forEach((b, i) => {
      b.style.width = Math.max(0, Math.min(1, (me.ar - i * 50) / 50)) * 100 + '%';
    });
    const T = this.touch;
    this.set('inv', `<span>▰ ${me.pl} PLATES${T ? '' : ' [4]'}${me.satchel ? ' SATCHEL' : ''}</span>${me.perk ? `<span style="color:#5fe0c8">◆ ${PERKS[me.perk]?.name ?? me.perk}</span>` : ''}${me.sr ? '<span style="color:#6fe37a">✚ SELF-REVIVE</span>' : ''}${me.token ? '<span style="color:#f4c13d">◉ REDEPLOY TOKEN</span>' : ''}${me.sensor && !T ? '<span>[N] PULSE</span>' : ''}<span>🎒 ${BAGS[me.bagTier ?? 1]?.name ?? 'Bag'} Lv${me.bagTier ?? 1} ${me.bagUsed ?? 0}/${me.bagCap ?? 8}${T ? '' : ' [Tab]'}</span>${me.mask > 0 ? `<span style="color:#f4c13d">◒ MASK ${Math.ceil(me.mask)}s</span>` : ''}${me.stunned > 0 ? '<span style="color:#ff5a48">STUNNED</span>' : ''}`, 'innerHTML');
    this.set('cash', '$' + me.cash.toLocaleString('en-US'));
    this.set('streak', me.streaks?.length ? `${T ? 'STREAK ' : '[3] '}${me.streaks.map((s,i)=>`${i===0?'▶':''}${STREAKS[s].toUpperCase()}`).join(' · ')}${me.streaks.length>1 && !T ? ' [Shift+3]' : ''}` : me.streak ? `${T ? 'STREAK ' : '[3] '}${STREAKS[me.streak].toUpperCase()}` : '');
    const cur = me.w[me.cur];
    if (cur) {
      const def = weaponStats(cur[0], cur[3] ?? []);
      this.set('wname', def.name.toUpperCase() + ((cur[3]?.length) ? ` · ${cur[3].map((id) => ATTACHMENTS[id]?.name).filter(Boolean).join(' / ')}` : ''));
      $('wname').style.color = $('wname').style.borderColor = RARITY[cur[1]].color;
      const ammo = $('ammo');
      ammo.firstElementChild.textContent = weapon.ammo;
      ammo.lastElementChild.textContent = me.res[AMMO_TYPES.indexOf(def.ammo)];
      this.set('ammo', weapon.ammo <= def.mag * 0.25 ? 'low' : '', 'className');
    }
    const other = me.w[1 - me.cur];
    this.set('walt', other ? `${T ? 'SWAP · ' : `[${2 - me.cur}] `}${WEAPONS[other[0]].name}` : '');
    this.set('nades', T ? `FRAG ${me.nades} · STUN ${me.stuns ?? 0} · SMOKE ${me.smokes ?? 0} · KNIFE ${me.knives ?? 0}` : `FRAG ${me.nades} [G] · STUN ${me.stuns ?? 0} [H] · SMOKE ${me.smokes ?? 0} [J] · KNIFE ${me.knives ?? 0} [T]`);
    this.set('kills', String(me.kills));
    this.hotbar(me, weapon);
  }

  hotbar(me, weapon) {
    let slotIdx = 0;
    const slot = (icon, name, sub, color, sel, key) => `<div class="hslot${sel ? ' sel' : ''}" data-slot="${slotIdx++}" style="--rc:${color}"><b>${key}</b><i>${icon}</i><span>${name}</span><em>${sub}</em></div>`;
    const wslot = (i) => { const w = me.w[i]; if (!w) return slot('—', 'EMPTY', '', '#5a646c', me.cur === i, i + 1);
      const def = weaponStats(w[0], w[3] ?? []); const ammo = i === me.cur ? weapon.ammo : w[2];
      return slot({ pistol: '🔫', smg: '▬▬', tacsmg: '▬▬', ar: '▬▬▬', burst: '▬▬▬', lmg: '▬▬▬▬', shotgun: '▬▬', autosg: '▬▬', sniper: '◎', dmr: '◎' }[w[0]] ?? '▬', def.name, `${ammo} / ${me.res[AMMO_TYPES.indexOf(def.ammo)]}`, RARITY[w[1]].color, me.cur === i, i + 1); };
    const meds = (me.bag ?? []).filter((s) => s.kind === 'med').reduce((n, s) => n + s.n, 0);
    const html = wslot(0) + wslot(1)
      + slot('▰', 'PLATES', this.touch ? `${me.pl}` : `${me.pl} [4]`, '#4aa9ff', false, '4')
      + slot('✚', 'MEDKIT', `${meds} in bag`, '#6fe37a', false, '✚')
      + slot('🎒', `${BAGS[me.bagTier ?? 1]?.name ?? 'BAG'}`, `${me.bagUsed ?? 0}/${me.bagCap ?? 8} slots`, '#f4c13d', false, 'B');
    this.set('hotbar', html, 'innerHTML');
  }

  bagMenu(me, onUse, onDrop) {
    $('bagtitle').textContent = `🎒 ${BAGS[me.bagTier ?? 1]?.name ?? 'Bag'} · Lv${me.bagTier ?? 1}`;
    $('bagcap').textContent = `${me.bagUsed ?? 0}/${me.bagCap ?? 8} slots · $${me.cash.toLocaleString('en-US')} · plates ${me.pl} · frag ${me.nades} stun ${me.stuns} smoke ${me.smokes} knife ${me.knives}`;
    const grid = $('baggrid'); grid.innerHTML = '';
    const label = (s) => s.kind === 'ammo' ? `${s.sub.toUpperCase()} ammo x${s.n}` : s.kind === 'plates' ? `Armor plates x${s.n}` : s.kind === 'med' ? `Medkit x${s.n} (+75 HP)` : s.kind === 'att' ? ATTACHMENTS[s.sub]?.name ?? s.sub : `${s.sub} x${s.n}`;
    if (!(me.bag ?? []).length) grid.innerHTML = '<div class="item no"><b>Bag is empty</b><small>Loot overflow ammo, plates, medkits, attachments and equipment goes here.</small></div>';
    (me.bag ?? []).forEach((s, i) => {
      const d = document.createElement('div'); d.className = 'item bagitem';
      d.innerHTML = `<b>${esc(label(s))}</b><small>Slot ${i + 1}</small>`;
      const row = document.createElement('div'); row.className = 'row';
      const use = document.createElement('button'); use.textContent = 'USE'; use.onclick = () => onUse(i);
      const drop = document.createElement('button'); drop.textContent = 'DROP'; drop.onclick = () => onDrop(i);
      row.append(use, drop); d.append(row); grid.append(d);
    });
  }

  // in a car the weapon panel shows the car instead
  vehicle(name, kmh, condition) {
    document.body.classList.add('bt-driving');
    this.set('wname', `${name} · ${condition}%`);
    $('wname').style.color = $('wname').style.borderColor = condition < 30 ? '#ff5a48' : '';
    const ammo = $('ammo');
    ammo.firstElementChild.textContent = kmh;
    ammo.lastElementChild.textContent = 'KM/H';
    this.set('ammo', '', 'className');
    this.set('walt', this.touch ? 'TAP EXIT TO GET OUT' : '[F] GET OUT');
    this.set('nades', '');
  }

  squadList(list, myId, pos) {
    const html = list.length < 2 ? '' : list.map(([id, name, hp, armor, st, downHp, cash, x, z, y, kills = 0, leader = 0, plates = 0]) => {
      const cls = st === ST.DEAD ? 'dead' : st === ST.DOWNED ? 'down' : '';
      const dist = pos && id !== myId ? ` · ${Math.round(Math.hypot(x-pos.x,z-pos.z))}m` : '';
      const tag = st === ST.DEAD ? '☠ BUYBACK $4000' : st === ST.DOWNED ? '✚ REVIVE' : st >= ST.GULAG_WAIT ? 'GULAG' : '$' + cash;
      return `<div class="mate ${cls}"><div class="n"><span>${leader ? '♛ ' : ''}${esc(name)}${id === myId ? ' (you)' : ''}${dist}</span><span>${tag}</span></div><div class="n" style="opacity:.75"><span>HP ${Math.max(0,hp)} · ARM ${Math.max(0,armor)} · ▰${plates}</span><span>${kills} KILLS</span></div><div class="bar arm"><i style="width:${(armor / 150) * 100}%"></i></div><div class="bar"><i style="width:${st === ST.DOWNED ? downHp : (hp / 150) * 100}%"></i></div></div>`;
    }).join('');
    this.set('squad', html, 'innerHTML');
  }

  zoneText(z, inGas) {
    const [, , , , , , stage, t] = z;
    let s = '';
    if (stage === 0) s = `◯ GAS CLOSES IN ${fmtTime(t)}`;
    else if (stage === 1) s = `☣ GAS CLOSING ${fmtTime(t)}`;
    else if (stage === 2) s = '☣ FINAL ZONE';
    if (inGas) s += ' · YOU ARE IN THE GAS';
    this.set('zonetimer', s);
  }

  contract(k, pos) {
    if (!k) return this.set('contract', '', 'innerHTML');
    const [type, x, z, prog, time, name] = k;
    const dist = Math.round(Math.hypot(x - pos.x, z - pos.z));
    const body = type === 'recon' ? `Secure the point · ${dist}m · ${Math.round(prog * 100)}%` : type === 'scavenger' ? `Open marked crate ${Math.round(prog * 3) + 1}/3 · ${dist}m` : `Hunt ${esc(name)} · ~${dist}m`;
    this.set('contract', `<b>${type.toUpperCase()} · ${fmtTime(time)}</b>${body}`, 'innerHTML');
  }

  feed(ev, myId, mates) {
    const div = document.createElement('div');
    const w = ev.gas ? 'GAS' : ev.w === 'melee' ? 'MELEE' : ev.w === 'frag' ? 'FRAG' : ev.w === 'knife' ? 'THROWING KNIFE' : ev.w === 'finisher' ? 'FINISHER' : ev.w === 'barrel' ? 'BARREL' : ev.w === 'airstrike' ? 'AIRSTRIKE' : ev.w === 'cluster' ? 'CLUSTER' : ev.w === 'car' ? 'VEHICLE' : WEAPONS[ev.w]?.name ?? 'DOWN';
    div.innerHTML = `<span class="a">${esc(ev.a ?? '')}</span><em>${ev.knock ? 'DOWNED · ' : ''}${w}${ev.head ? ' ◎' : ''}${ev.gulag ? ' · GULAG' : ''}</em><span class="b">${esc(ev.b)}</span>`;
    if (ev.ai === myId || ev.bi === myId || mates.has(ev.ai) || mates.has(ev.bi)) div.className = 'me';
    const feed = $('feed');
    feed.prepend(div);
    while (feed.children.length > 6) feed.lastChild.remove();
    setTimeout(() => div.remove(), 6000);
    if (ev.ai === myId && ev.bi !== myId) this.banner(`${ev.knock ? 'DOWNED' : 'ELIMINATED'} <b>${esc(ev.b)}</b>`);
  }

  banner(html) {
    $('killbanner').innerHTML = html;
    $('killbanner').style.opacity = 1;
    this.bannerT = 2.4;
  }

  note(text, kind = '') {
    const d = document.createElement('div');
    d.textContent = text;
    d.className = kind;
    $('notes').append(d);
    while ($('notes').children.length > 4) $('notes').firstChild.remove();
    setTimeout(() => d.remove(), 2600);
  }

  announce(text, sub = '') {
    const a = $('announce');
    a.firstElementChild.textContent = text;
    a.lastElementChild.textContent = sub;
    a.style.opacity = 1;
    this.annT = 3.6;
  }

  chat(from, text) {
    const d = document.createElement('div');
    d.innerHTML = `<b>${esc(from)}</b>${esc(text)}`;
    $('chatlog').append(d);
    while ($('chatlog').children.length > 5) $('chatlog').firstChild.remove();
    setTimeout(() => d.remove(), 12000);
  }

  hitmarker(kind) {
    const h = $('hitmarker');
    h.className = kind;
    h.style.animation = 'none'; void h.offsetWidth; h.style.animation = '';
    h.style.opacity = 1;
    this.hitT = kind === 'kill' ? 0.4 : 0.16;
  }

  damageNumber(pos, amount, color) {
    const el = document.createElement('div');
    el.className = 'dmgnum';
    el.textContent = amount;
    el.style.fontSize = (amount >= 100 ? 26 : amount >= 50 ? 21 : 16) + 'px';
    el.style.fontWeight = '900';
    el.style.textShadow = '0 1px 3px #000,0 0 8px rgba(0,0,0,.55)';
    el.style.color = color;
    $('markers').append(el);
    this.nums.push({ el, pos: pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 0, (Math.random() - 0.5) * 0.6)), t: 0 });
  }

  hurt(from) {
    this.hurtT = 0.7;
    if (!from) return;
    const el = document.createElement('div');
    $('dmgdir').append(el);
    this.dmg.push({ el, x: from[0], z: from[1], t: 1.2 });
  }

  crosshair(gap, visible) {
    const c = $('crosshair');
    c.style.display = visible ? '' : 'none';
    c.style.setProperty('--g', gap.toFixed(1) + 'px');
  }

  prompt(html) {
    if (this.touch) html = html.replace('<kbd>F</kbd>', '<kbd>USE</kbd>').replace('<b>3</b> cancels', 'STREAK cancels');
    this.set('prompt', html, 'innerHTML');
  }

  progress(label, k) {
    const p = $('progress');
    if (label === null) { p.style.display = 'none'; return; }
    p.style.display = 'block';
    p.firstElementChild.textContent = label;
    p.querySelector('i').style.width = Math.max(0, Math.min(1, k)) * 100 + '%';
  }

  // ---------- world markers ----------
  beginMarkers() { this.used = 0; this.placed = []; }

  marker(camera, pos, text, color, clampToScreen) {
    this.v.copy(pos).project(camera);
    const behind = this.v.z > 1;
    let x = (this.v.x * 0.5 + 0.5) * innerWidth, y = (-this.v.y * 0.5 + 0.5) * innerHeight;
    if (behind) {
      if (!clampToScreen) return;
      x = innerWidth - x;
      y = innerHeight;
    }
    if (clampToScreen) {
      // stay clear of the panels along the bottom and keep labels from landing on each other
      x = Math.max(70, Math.min(innerWidth - 70, x));
      y = Math.max(this.touch ? 64 : 96, Math.min(innerHeight - (this.touch ? 120 : 200), y));
      for (let i = 0; i < this.placed.length; i++) {
        const [px, py] = this.placed[i];
        if (Math.abs(x - px) < 110 && Math.abs(y - py) < 24) { y = py - 26; i = -1; }
      }
      this.placed.push([x, y]);
    } else if (x < -50 || x > innerWidth + 50 || y < -50 || y > innerHeight + 50) return;
    let m = this.pool[this.used];
    if (!m) {
      const el = document.createElement('div');
      el.className = 'mk';
      el.append(document.createElement('span'), document.createElement('i'));
      $('markers').append(el);
      m = this.pool[this.used] = { el, text: '', color: '' };
    }
    this.used++;
    if (m.text !== text) m.el.firstChild.textContent = m.text = text;
    if (m.color !== color) m.el.style.color = m.el.lastChild.style.background = m.color = color;
    m.el.style.display = '';
    m.el.style.left = x + 'px';
    m.el.style.top = y + 'px';
  }

  endMarkers() { for (let i = this.used; i < this.pool.length; i++) this.pool[i].el.style.display = 'none'; }

  update(dt, camera, pos, yaw) {
    if (this.hitT > 0 && (this.hitT -= dt) <= 0) $('hitmarker').style.opacity = 0;
    if (this.annT > 0 && (this.annT -= dt) <= 0) $('announce').style.opacity = 0;
    if (this.bannerT > 0 && (this.bannerT -= dt) <= 0) $('killbanner').style.opacity = 0;
    this.hurtT = Math.max(0, this.hurtT - dt);
    for (let i = this.dmg.length - 1; i >= 0; i--) {
      const d = this.dmg[i];
      d.t -= dt;
      if (d.t <= 0) { d.el.remove(); this.dmg.splice(i, 1); continue; }
      const bearing = Math.atan2(-(d.x - pos.x), -(d.z - pos.z));
      d.el.style.transform = `rotate(${(yaw - bearing) * (180 / Math.PI)}deg)`;
      d.el.style.opacity = Math.min(1, d.t);
    }
    for (let i = this.nums.length - 1; i >= 0; i--) {
      const n = this.nums[i];
      n.t += dt;
      if (n.t > 0.8) { n.el.remove(); this.nums.splice(i, 1); continue; }
      n.pos.y += dt * 1.1;
      this.v.copy(n.pos).project(camera);
      n.el.style.display = this.v.z > 1 ? 'none' : '';
      n.el.style.left = (this.v.x * 0.5 + 0.5) * innerWidth + 'px';
      n.el.style.top = (-this.v.y * 0.5 + 0.5) * innerHeight + 'px';
      n.el.style.opacity = 1 - n.t / 0.8;
    }
  }

  damageVignette(hp, gas) {
    const low = hp < 70 ? (1 - hp / 70) * 0.42 : 0;
    $('dmgfx').style.opacity = Math.min(1, Math.max(low, this.hurtT * 0.72)).toFixed(2);
    this.set('gasfx', gas ? '1' : '0', 'title');
    $('gasfx').style.opacity = gas ? 1 : 0;
  }

  // ---------- compass & maps ----------
  compass(yaw, pos, marks) {
    const g = this.compassCtx, W = 560, H = 46;
    g.clearRect(0, 0, W, H);
    const bearing = ((-yaw * 180) / Math.PI + 360) % 360;
    const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    const pxPerDeg = W / 120;
    g.textAlign = 'center';
    g.shadowColor = '#000';
    g.shadowBlur = 3;
    for (let d = Math.ceil((bearing - 60) / 5) * 5; d <= bearing + 60; d += 5) {
      const x = W / 2 + (d - bearing) * pxPerDeg;
      const n = ((d % 360) + 360) % 360;
      g.globalAlpha = 1 - Math.abs(x - W / 2) / (W / 2) * 0.8;
      g.fillStyle = '#fff';
      if (names[n]) {
        g.font = `bold ${n % 90 === 0 ? 17 : 13}px Arial`;
        g.fillText(names[n], x, 22);
      } else if (n % 15 === 0) {
        g.font = '11px Arial';
        g.fillText(String(n), x, 21);
      } else g.fillRect(x, 12, 1, 7);
    }
    g.globalAlpha = 1;
    for (const m of marks) {
      const b = ((Math.atan2(m.x - pos.x, -(m.z - pos.z)) * 180) / Math.PI + 360) % 360;
      let rel = ((b - bearing + 540) % 360) - 180;
      rel = Math.max(-58, Math.min(58, rel));
      const x = W / 2 + rel * pxPerDeg;
      g.fillStyle = m.color;
      g.beginPath();
      g.moveTo(x, 28);
      g.lineTo(x + 6, 36);
      g.lineTo(x, 44);
      g.lineTo(x - 6, 36);
      g.fill();
    }
    g.fillStyle = '#f4c13d';
    g.fillRect(W / 2 - 1, 0, 2, 9);
    g.shadowBlur = 0;
  }

  drawOverlays(g, P, scale, state) {
    const circle = (x, z, r, style, width, dash) => {
      g.beginPath();
      g.arc(P(x), P(z), r * scale, 0, 7);
      g.strokeStyle = style;
      g.lineWidth = width;
      g.setLineDash(dash ?? []);
      g.stroke();
      g.setLineDash([]);
    };
    const z = state.zone;
    if (z && z[6] >= 0) {
      // tint everything outside the current circle
      g.save();
      g.beginPath();
      g.rect(P(-HALF * 3), P(-HALF * 3), HALF * 6 * scale, HALF * 6 * scale);
      g.arc(P(z[0]), P(z[1]), Math.max(0, z[2]) * scale, 0, 7, true);
      g.fillStyle = 'rgba(70,140,45,0.38)';
      g.fill('evenodd');
      g.restore();
      circle(z[0], z[1], z[2], '#9be36a', 2.5);
      if (z[6] !== 2) circle(z[3], z[4], z[5], '#ffffff', 2, [7, 5]);
    }
    const dot = (x, zz, color, r = 4) => {
      g.beginPath();
      g.arc(P(x), P(zz), r, 0, 7);
      g.fillStyle = color;
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = '#000';
      g.stroke();
    };
    const icon = (x, zz, char, color) => {
      dot(x, zz, '#0b0f12', 7);
      g.fillStyle = color;
      g.font = 'bold 11px Arial';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(char, P(x), P(zz) + 0.5);
    };
    for (const c of state.cars ?? []) {
      g.save();
      g.translate(P(c.x), P(c.z));
      g.rotate(-c.yaw);
      g.fillStyle = c.used ? '#5fe0c8' : '#d3dbe1';
      g.strokeStyle = '#000';
      g.lineWidth = 1.5;
      g.strokeRect(-3, -5, 6, 10);
      g.fillRect(-3, -5, 6, 10);
      g.restore();
    }
    if (state.redZone) { const pulse = 0.26 + 0.16 * Math.sin(performance.now() / 180); g.save(); g.beginPath(); g.arc(P(state.redZone[0]), P(state.redZone[1]), state.redZone[2] * scale, 0, 7); g.fillStyle = `rgba(230,30,20,${pulse})`; g.fill(); g.restore(); circle(state.redZone[0], state.redZone[1], state.redZone[2], '#ff2015', 3.5); g.save(); g.fillStyle = '#fff'; g.font = `900 ${Math.max(9, 13 * scale * 2)}px system-ui`; g.textAlign = 'center'; g.fillText('⚠ RED ZONE', P(state.redZone[0]), P(state.redZone[1])); g.restore(); }
    for (const b of state.buys) icon(b[0], b[2], '$', '#6fe37a');
    for (const k of state.contracts) icon(k.x, k.z, k.type[0].toUpperCase(), '#f4c13d');
    for (const d of state.drops) icon(d.x, d.z, '▣', '#ff5a48');
    for (const u of state.uav) dot(u[0], u[1], '#ff3b30', 4);
    for (const p of state.pings) dot(p.x, p.z, p.color, 5);
    if (state.objective) {
      circle(state.objective.x, state.objective.z, state.objective.r, '#f4c13d', 2.5);
      dot(state.objective.x, state.objective.z, '#f4c13d', 4);
    }
    for (const m of state.mates) dot(m.x, m.z, '#5fe0c8', 5);
  }

  arrow(g, x, y, ang, color = '#fff') {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.beginPath();
    g.moveTo(0, -9);
    g.lineTo(6.5, 8);
    g.lineTo(0, 4);
    g.lineTo(-6.5, 8);
    g.closePath();
    g.fillStyle = color;
    g.strokeStyle = '#000';
    g.lineWidth = 2;
    g.stroke();
    g.fill();
    g.restore();
  }

  minimap(state) {
    const g = this.mini, S = 240, scale = 1.35;
    const { pos, yaw } = state;
    g.save();
    g.clearRect(0, 0, S, S);
    g.fillStyle = '#122630';
    g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2);
    g.rotate(yaw);
    g.translate(-pos.x * scale, -pos.z * scale);
    g.drawImage(this.mapImage, -HALF * scale, -HALF * scale, HALF * 2 * scale, HALF * 2 * scale);
    this.drawOverlays(g, (v) => v * scale, scale, state);
    g.restore();
    this.arrow(g, S / 2, S / 2, 0);
    // direction hint to the safe zone when outside it
    const z = state.zone;
    if (z && z[6] >= 0 && Math.hypot(pos.x - z[3], pos.z - z[4]) > z[5]) {
      const a = Math.atan2(z[3] - pos.x, -(z[4] - pos.z)) + yaw;
      this.arrow(g, S / 2 + Math.sin(a) * 100, S / 2 - Math.cos(a) * 100, a, '#9be36a');
    }
  }

  bigMap(state) {
    const c = this.bigCanvas;
    const size = Math.round(Math.min(innerWidth * 0.94, innerHeight - (this.touch ? 104 : innerHeight * 0.14)));
    if (c.width !== size) c.width = c.height = size;
    const g = c.getContext('2d');
    const scale = size / (HALF * 2);
    const P = (v) => (v + HALF) * scale;
    g.drawImage(this.mapImage, 0, 0, size, size);
    this.drawOverlays(g, P, scale, state);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `bold ${Math.max(11, size * 0.018)}px Arial`;
    g.shadowColor = '#000';
    g.shadowBlur = 5;
    g.fillStyle = '#fff';
    for (const p of this.map.pois) g.fillText(p.name, P(p.x), P(p.z) - p.r * scale * 0.55);
    if (state.plane) {
      g.strokeStyle = '#f4c13d';
      g.lineWidth = 2;
      g.setLineDash([8, 6]);
      g.beginPath();
      g.moveTo(P(state.planeFrom[0]), P(state.planeFrom[2]));
      g.lineTo(P(state.planeTo[0]), P(state.planeTo[2]));
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = '#f4c13d';
      g.fillText('✈', P(state.plane[0]), P(state.plane[2]));
    }
    g.shadowBlur = 0;
    this.arrow(g, P(state.pos.x), P(state.pos.z), -state.yaw, '#ffdf6b');
  }

  bigMapPoint(e) {
    const r = this.bigCanvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * HALF * 2 - HALF, ((e.clientY - r.top) / r.height) * HALF * 2 - HALF];
  }

  // ---------- menus ----------
  buyMenu(me, squad, onBuy, mutator = null) {
    const root = $('buymenu');
    root.querySelector('.cashline').textContent = '$' + me.cash.toLocaleString('en-US') + (mutator ? ` · ${mutator.icon} ${mutator.name}` : '');
    const grid = root.querySelector('.grid');
    const deadMate = squad.some((m) => m[4] === ST.DEAD);
    const key = (mutator?.id ?? '') + '|' + me.cash + '|' + deadMate + '|' + (me.streaks?.join(',') ?? me.streak) + '|' + me.satchel + me.sensor + me.token;
    if (grid.dataset.key === key) return;
    grid.dataset.key = key;
    grid.innerHTML = '';
    SHOP.forEach((item, i) => {
      const b = document.createElement('button');
      const price = shopPrice(item, mutator);
      const ok = me.cash >= price && (item.id !== 'redeploy' || deadMate) && !(item.id==='satchel'&&me.satchel) && !(item.id==='sensor'&&me.sensor) && !(item.id==='token'&&me.token);
      b.className = 'item' + (ok ? '' : ' no');
      b.innerHTML = `<b>${i + 1}. ${item.name}</b><small>${item.desc}</small><em>$${price.toLocaleString('en-US')}${price !== item.price ? ` <s>$${item.price.toLocaleString('en-US')}</s>` : ''}</em>`;
      b.onclick = () => onBuy(item.id);
      grid.append(b);
    });
  }

  npcMenu(ev, onChoice) {
    $('npcrole').textContent = `${ev.npc.role} · ${ev.npc.place}`.toUpperCase();
    $('npcname').textContent = ev.npc.name;
    $('npccash').textContent = '$' + (ev.cash ?? 0).toLocaleString('en-US');
    $('npctext').textContent = `“${ev.text}”`;
    const grid = $('npcgrid'); grid.innerHTML = '';
    for (const choice of ev.choices ?? []) {
      const b = document.createElement('button');
      const ok = (ev.cash ?? 0) >= choice.cost;
      b.className = 'item' + (ok ? '' : ' no');
      b.innerHTML = `<b>${esc(choice.label)}</b><small>${esc(choice.desc)}</small><em>${choice.cost ? '$' + choice.cost : 'FREE'}</em>`;
      b.onclick = () => onChoice(choice.id);
      grid.append(b);
    }
  }

  loadoutMenu(onPick) {
    const grid = document.querySelector('#loadoutmenu .grid');
    grid.innerHTML = '';
    LOADOUTS.forEach((l, i) => {
      const b = document.createElement('button');
      b.className = 'item';
      b.innerHTML = `<b>${i + 1}. ${l.name}</b><small>${l.desc}</small><em>Full armor · max ammo · equipment · satchel · perk</em>`;
      b.onclick = () => onPick(i);
      grid.append(b);
    });
  }

  lobby(msg) {
    $('lobbyinfo').textContent = `ROOM “${msg.room.toUpperCase()}” · ${MAPS[msg.mapId]?.name ?? 'KESTREL ISLAND'} · ${(msg.variant ?? 'br').toUpperCase()} · ${msg.mode.toUpperCase()} · ${msg.diff.toUpperCase()} BOTS · ${msg.size} OPERATORS${msg.mutator ? ` · ${msg.mutator.icon} ${msg.mutator.name}` : ''}`;
    $('lobbycount').textContent = msg.countdown === null ? 'WAITING' : `DEPLOYING IN ${msg.countdown}`;
    const players = msg.players.map((p) => typeof p === 'string' ? { name: p, ready: false } : p);
    $('lobbyplayers').innerHTML = players.map((p) => `<span>${esc(p.name)} · ${p.ready ? 'READY' : 'WAITING'}</span>`).join('') + `<span style="opacity:.5">+ ${Math.max(0, msg.size - players.length)} bots</span>`;
    const slots = $('squadslots');
    if (slots) slots.innerHTML = Array.from({ length: msg.squadSize ?? 4 }, (_, i) => {
      const p = players[i];
      return p ? `<div class="squad-slot"><small>OPERATOR ${i + 1}</small><b>${esc(p.name)}</b><span class="${p.ready ? 'ready' : 'waiting'}">${p.ready ? '● READY' : '○ NOT READY'}</span></div>`
        : `<div class="squad-slot empty"><small>OPERATOR ${i + 1}</small><b>OPEN SLOT</b><span>Bot fills on deploy</span></div>`;
    }).join('');
  }

  endScreen(msg) {
    const root = $('endscreen');
    root.querySelector('.kicker').textContent = msg.win ? 'LAST SQUAD STANDING' : 'MATCH OVER';
    const h = root.querySelector('h1');
    h.textContent = msg.win ? 'VICTORY' : `#${msg.placement}`;
    h.className = msg.win ? 'win' : '';
    root.querySelector('h3').textContent = msg.win ? `${MAPS[msg.mapId]?.name ?? 'Kestrel Island'} is yours` : `Winner: ${msg.winners.join(', ') || 'the gas'}`;
    root.querySelector('.statgrid').innerHTML = `<div><b>${msg.kills}</b>KILLS</div><div><b>${msg.damage}</b>DAMAGE</div><div><b>${fmtTime(msg.time)}</b>MATCH TIME</div>` + (msg.mvp ? `<div><b>${esc(msg.mvp)}</b>MVP</div>` : '') + (msg.career ? `<div><b>Lv ${msg.career.level ?? 1}</b>+${msg.xpGain ?? 0} XP · Daily kills ${msg.career.dailyKills ?? 0}/10</div>` : '') + (msg.board?.length ? `<div style="grid-column:1/-1;text-align:left">${msg.board.map((r,i)=>`${i+1}. ${esc(r[0])} — ${r[1]} kills · ${r[2]} dmg`).join('<br>')}</div>` : '');
  }
}
