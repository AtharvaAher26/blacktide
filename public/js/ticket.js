// The ticket that gets you back into a match after the connection drops or the page reloads.
const KEY = 'blacktide-resume';
const read = (store) => { try { return JSON.parse(store().getItem(KEY)); } catch { return null; } };
const mine = () => sessionStorage, shared = () => localStorage;

export const ticket = {
  // this tab's own match first; otherwise one left by a tab that has since gone quiet
  get() {
    const own = read(mine), other = read(shared);
    const t = own ?? (other && Date.now() - other.seen > 8000 ? other : null);
    return t && Date.now() - t.seen < 15 * 60e3 ? t.token : null;
  },
  save(token) {
    const value = JSON.stringify({ token, seen: Date.now() });
    for (const store of [mine, shared]) try { store().setItem(KEY, value); } catch { /* storage can be blocked */ }
  },
  clear() {
    const own = read(mine);
    try {
      mine().removeItem(KEY);
      if (!own || read(shared)?.token === own.token) shared().removeItem(KEY);
    } catch { /* storage can be blocked */ }
  },
};
