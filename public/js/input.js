// Keyboard + mouse, with a fallback for embedded frames that block pointer
// lock, plus mobile touch controls (#touchui in index.html) that feed the
// same down()/hit() codes: joystick -> KeyW/A/S/D (+ShiftLeft pushed fully
// forward), drag -> dx/dy look, buttons -> Mouse0/Mouse2/Space/KeyC/KeyR/
// KeyF/KeyQ/KeyG/KeyZ/KeyM/Escape/Digit1/Digit2. Desktop is untouched:
// the UI is display:none unless (pointer: coarse) / body.bt-touch.
export class Input {
  constructor(el) {
    this.el = el;
    this.keys = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this.dx = 0;
    this.dy = 0;
    this.wheel = 0;
    this.locked = false;
    this.lockFailed = false;
    this.active = false; // true while the player is controlling the soldier
    this.onUnlock = null;
    this.edge = 0;
    this.touchMode = false; // true on coarse-pointer devices / first touch
    this.touchKeys = new Map(); // code -> Set of sources holding it (stick,
    // sprint toggle, drive pedals…): releasing one source must not clear a
    // code another control still holds, e.g. stick-forward vs SPRINT toggle
    this.joy = { x: 0, y: 0 }; // -1..1 joystick vector, for HUD/debug

    const typing = (e) => e.target instanceof HTMLInputElement;
    addEventListener('keydown', (e) => {
      if (typing(e)) return;
      if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) || (this.active && (e.ctrlKey || e.metaKey) && e.code !== 'KeyR')) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      this.released.add(e.code);
    });
    addEventListener('blur', () => { this.keys.clear(); this._clearTouch(); });
    el.addEventListener('mousedown', (e) => {
      if (!this.active) return;
      if (!this.locked && !this.lockFailed) { this.lock(); return; }
      this.keys.add('Mouse' + e.button);
      this.pressed.add('Mouse' + e.button);
      e.preventDefault();
    });
    addEventListener('mouseup', (e) => {
      this.keys.delete('Mouse' + e.button);
      this.released.add('Mouse' + e.button);
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      if (this.locked) {
        // ignore the occasional huge spike some browsers report under pointer lock
        if (Math.abs(e.movementX) < 450 && Math.abs(e.movementY) < 450) { this.dx += e.movementX; this.dy += e.movementY; }
      } else if (this.lockFailed) {
        this.dx += e.movementX;
        this.dy += e.movementY;
        const k = e.clientX / innerWidth;
        this.edge = k < 0.04 ? -1 : k > 0.96 ? 1 : 0;
      }
    });
    addEventListener('wheel', (e) => { if (this.active) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === el;
      if (this.locked) this.lockFailed = false;
      else {
        this.keys.clear();
        this.onUnlock?.();
      }
    });
    document.addEventListener('pointerlockerror', () => this.fail());
    this._bindTouch();
  }

  // ---------- touch controls ----------
  _enableTouch() {
    if (this.touchMode) return;
    this.touchMode = true;
    document.body.classList.add('bt-touch');
    // main.js gates look on (locked || lockFailed); touch look feeds dx/dy
    // directly, so claim the fallback path and never request pointer lock.
    this.lockFailed = true;
  }

  _setTouch(code, on, src = 'btn') {
    let holders = this.touchKeys.get(code);
    if (on) {
      if (!holders) { holders = new Set(); this.touchKeys.set(code, holders); }
      if (!holders.size) this.pressed.add(code);
      holders.add(src);
    } else if (holders?.delete(src) && !holders.size) {
      this.touchKeys.delete(code);
      this.released.add(code);
    }
  }
  _touchDown(code) { return this.touchKeys.has(code); }

  _clearTouch() {
    for (const code of this.touchKeys.keys()) this.released.add(code);
    this.touchKeys.clear();
    this.joy.x = this.joy.y = 0;
    document.querySelectorAll('#touchui .on').forEach((b) => b.classList.remove('on'));
    document.getElementById('joy')?.classList.remove('sprinting');
    const knob = document.getElementById('joyknob');
    if (knob) knob.style.transform = '';
  }

  _bindTouch() {
    const ui = document.getElementById('touchui');
    if (!ui) return;
    if (matchMedia('(pointer: coarse)').matches) this._enableTouch();
    else addEventListener('touchstart', () => this._enableTouch(), { once: true, passive: true });
    const LOOK = 2.4; // touch px -> mouse-px equivalent for dx/dy

    // drag anywhere on the look layer (behind buttons) to aim
    const look = document.getElementById('touchlook');
    let lookId = null, lx = 0, ly = 0;
    look.addEventListener('pointerdown', (e) => {
      this._enableTouch();
      if (lookId !== null) return;
      lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
      try { look.setPointerCapture(e.pointerId); } catch { /* synthetic/edge pointers */ }
      e.preventDefault();
    });
    look.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId || !this.active) return;
      this.dx += (e.clientX - lx) * LOOK;
      this.dy += (e.clientY - ly) * LOOK;
      lx = e.clientX; ly = e.clientY;
    });
    const lookEnd = (e) => { if (e.pointerId === lookId) lookId = null; };
    look.addEventListener('pointerup', lookEnd);
    look.addEventListener('pointercancel', lookEnd);

    // left joystick: direction keys past a threshold, sprint at full push
    const joy = document.getElementById('joy');
    const knob = document.getElementById('joyknob');
    let joyId = null;
    const joyMove = (e) => {
      const r = joy.getBoundingClientRect();
      let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      const m = Math.hypot(x, y);
      if (m > 1) { x /= m; y /= m; }
      this.joy.x = x; this.joy.y = y;
      const travel = r.width / 2 - knob.offsetWidth / 2 - 4;
      knob.style.transform = `translate(${x * travel}px, ${y * travel}px)`;
      const T = 0.32;
      this._setTouch('KeyW', y < -T, 'joy');
      this._setTouch('KeyS', y > T, 'joy');
      this._setTouch('KeyA', x < -T, 'joy');
      this._setTouch('KeyD', x > T, 'joy');
      const sprint = y < -0.85 && Math.abs(x) < 0.6;
      this._setTouch('ShiftLeft', sprint, 'joy');
      joy.classList.toggle('sprinting', sprint);
    };
    const joyEnd = (e) => {
      if (e.pointerId !== joyId) return;
      joyId = null;
      this.joy.x = this.joy.y = 0;
      knob.style.transform = '';
      joy.classList.remove('sprinting');
      for (const c of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft']) this._setTouch(c, false, 'joy');
    };
    joy.addEventListener('pointerdown', (e) => {
      this._enableTouch();
      joyId = e.pointerId;
      try { joy.setPointerCapture(e.pointerId); } catch { /* synthetic/edge pointers */ }
      joyMove(e);
      e.preventDefault();
    });
    joy.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) joyMove(e); });
    joy.addEventListener('pointerup', joyEnd);
    joy.addEventListener('pointercancel', joyEnd);

    // buttons: data-code = Input code, data-mode = hold (default) | toggle |
    // tap (hit only). The fire button also drags to aim while held.
    for (const btn of ui.querySelectorAll('[data-code], [data-action]')) {
      let id = null, bx = 0, by = 0;
      const src = btn.className; // unique per control: refcount source
      btn.addEventListener('pointerdown', (e) => {
        this._enableTouch();
        e.preventDefault();
        id = e.pointerId; bx = e.clientX; by = e.clientY;
        try { btn.setPointerCapture(e.pointerId); } catch { /* synthetic/edge pointers */ }
        if (btn.dataset.action === 'swap') {
          // hud.js publishes the equipped slot; swap to the other one
          const cur = Number(document.body.dataset.weaponSlot || 0);
          this.pressed.add('Digit' + (cur === 0 ? 2 : 1));
          btn.classList.add('on');
          return;
        }
        const code = btn.dataset.code;
        if (btn.dataset.mode === 'toggle') {
          const on = !btn.classList.contains('on');
          this._setTouch(code, on, src);
          btn.classList.toggle('on', on);
        } else {
          this._setTouch(code, true, src);
          btn.classList.add('on');
        }
      });
      btn.addEventListener('pointermove', (e) => {
        if (e.pointerId !== id || !this.active || btn.dataset.code !== 'Mouse0') return;
        this.dx += (e.clientX - bx) * LOOK;
        this.dy += (e.clientY - by) * LOOK;
        bx = e.clientX; by = e.clientY;
      });
      const end = (e) => {
        if (e.pointerId !== id) return;
        id = null;
        if (btn.dataset.mode === 'toggle') return; // stays until tapped again
        if (btn.dataset.code) this._setTouch(btn.dataset.code, false, src);
        btn.classList.remove('on');
      };
      btn.addEventListener('pointerup', end);
      btn.addEventListener('pointercancel', end);
      btn.addEventListener('lostpointercapture', end);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // overlays sit above the touch layer, so their keyboard close keys are
    // unreachable on mobile: each carries a ✕ button that synthesises the
    // same hit() code the desktop key produces (double-tap still works too)
    for (const btn of document.querySelectorAll('[data-close-code]')) {
      btn.addEventListener('click', (e) => { e.preventDefault(); this.pressed.add(btn.dataset.closeCode); });
    }
    for (const [id, code] of [['bigmap', 'KeyM'], ['buymenu', 'KeyF'], ['loadoutmenu', 'KeyF'], ['bagmenu', 'KeyB']]) {
      const el = document.getElementById(id);
      if (!el) continue;
      let last = 0;
      el.addEventListener('pointerup', (e) => {
        if (e.pointerType !== 'touch' || e.target.closest('button, .item, canvas')) return;
        const now = performance.now();
        if (now - last < 380) { this.pressed.add(code); last = 0; } else last = now;
      });
    }
    // hotbar slots are tap targets on touch: weapon 1/2, plates, bag
    document.getElementById('hotbar')?.addEventListener('pointerdown', (e) => {
      if (!this.touchMode) return;
      const slot = e.target.closest('.hslot');
      const code = slot && ['Digit1', 'Digit2', 'Digit4', null, 'KeyB'][Number(slot.dataset.slot)];
      if (code) { e.preventDefault(); this.pressed.add(code); }
    });

    // no page scroll / pinch-zoom / long-press callout while playing;
    // menus and overlay panels keep their own pan-y scrolling (style.css)
    document.addEventListener('touchmove', (e) => {
      if (this.touchMode && !e.target.closest('.screen, .overlay, input')) e.preventDefault();
    }, { passive: false });
    for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) {
      document.addEventListener(ev, (e) => { if (this.touchMode) e.preventDefault(); }, { passive: false });
    }
    document.addEventListener('contextmenu', (e) => { if (this.touchMode) e.preventDefault(); });
  }

  fail() {
    // a refusal right after pressing Esc is temporary, a sandbox refusal is not
    if (this.everLocked) return;
    this.lockFailed = true;
  }

  lock() {
    if (this.locked || this.touchMode) return;
    // only a click or key press may request the lock; a refusal otherwise would look like a sandbox block
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    if (!this.el.requestPointerLock) { this.lockFailed = true; return; }
    try {
      const p = this.el.requestPointerLock();
      if (p?.then) p.then(() => { this.everLocked = true; }, () => this.fail());
    } catch { this.fail(); }
    this.el.focus?.();
  }

  // public: drop every held touch control (pause/death/screen change)
  clearTouch() { this._clearTouch(); }

  unlock() {
    this._clearTouch();
    if (document.pointerLockElement) {
      this.expectUnlock = true;
      document.exitPointerLock();
    }
  }

  down(code) { return this.keys.has(code) || this._touchDown(code); }
  hit(code) { return this.pressed.has(code); }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.dx = this.dy = this.wheel = 0;
  }
}
