// @ts-check
/**
 * Minimal observable store. Components subscribe for targeted updates —
 * the store never rebuilds DOM for them.
 */
export class Store {
  /** @param {Record<string, any>} initial */
  constructor(initial = {}) {
    this._state = { ...initial };
    /** @type {Set<(state: any, changed: string[]) => void>} */
    this._subscribers = new Set();
  }

  get state() {
    return this._state;
  }

  /**
   * Shallow-merge a patch and notify subscribers.
   * @param {Record<string, any>} patch
   */
  set(patch) {
    const changed = Object.keys(patch).filter((key) => this._state[key] !== patch[key]);
    if (changed.length === 0) return;
    this._state = { ...this._state, ...patch };
    for (const fn of [...this._subscribers]) {
      try { fn(this._state, changed); } catch (err) { console.error('[store] subscriber failed', err); }
    }
  }

  /**
   * @param {(state: any, changed: string[]) => void} fn
   * @returns {() => void}
   */
  subscribe(fn) {
    this._subscribers.add(fn);
    return () => this._subscribers.delete(fn);
  }
}

/** Shell-wide UI state. Services own their own data. */
export const ui = new Store({
  booted: false,
  activeWindowId: null,
  activeAppId: null,
  activeAppName: 'Desktop',
  windowCount: 0,
  notificationCount: 0,
  startOpen: false,
  clipboardCount: 0,
});
