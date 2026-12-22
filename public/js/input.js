// Keyboard + mouse, with a fallback for embedded frames that block pointer lock.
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
    addEventListener('blur', () => this.keys.clear());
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
  }

  fail() {
    // a refusal right after pressing Esc is temporary, a sandbox refusal is not
    if (this.everLocked) return;
    this.lockFailed = true;
  }

  lock() {
    if (this.locked) return;
    // only a click or key press may request the lock; a refusal otherwise would look like a sandbox block
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    if (!this.el.requestPointerLock) { this.lockFailed = true; return; }
    try {
      const p = this.el.requestPointerLock();
      if (p?.then) p.then(() => { this.everLocked = true; }, () => this.fail());
    } catch { this.fail(); }
    this.el.focus?.();
  }

  unlock() {
    if (document.pointerLockElement) {
      this.expectUnlock = true;
      document.exitPointerLock();
    }
  }

  down(code) { return this.keys.has(code); }
  hit(code) { return this.pressed.has(code); }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.dx = this.dy = this.wheel = 0;
  }
}
