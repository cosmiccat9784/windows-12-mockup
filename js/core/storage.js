// @ts-check
/**
 * LocalStorage wrapper used only for small preferences (theme, accent) that
 * must be readable before modules load. Everything substantive lives in
 * IndexedDB. Falls back to an in-memory map when storage is unavailable.
 */
const PREFIX = 'w12:';

/** @type {Map<string, string>} */
const memory = new Map();

/** @returns {boolean} */
function probe() {
  try {
    const key = `${PREFIX}probe`;
    localStorage.setItem(key, '1');
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

const available = typeof window !== 'undefined' && probe();

export const storage = {
  available,

  /**
   * @param {string} key
   * @param {any} [fallback]
   * @returns {any}
   */
  get(key, fallback = null) {
    try {
      const raw = available ? localStorage.getItem(PREFIX + key) : memory.get(PREFIX + key) ?? null;
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  },

  /**
   * @param {string} key
   * @param {any} value
   * @returns {boolean} success
   */
  set(key, value) {
    let raw;
    try {
      raw = JSON.stringify(value);
    } catch {
      return false;
    }
    try {
      if (available) localStorage.setItem(PREFIX + key, raw);
      else memory.set(PREFIX + key, raw);
      return true;
    } catch {
      // Quota exceeded or storage disabled — degrade to memory rather than throw.
      memory.set(PREFIX + key, raw);
      return false;
    }
  },

  /** @param {string} key */
  remove(key) {
    if (available) {
      try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
    }
    memory.delete(PREFIX + key);
  },

  clear() {
    if (available) {
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith(PREFIX)) localStorage.removeItem(key);
        }
      } catch { /* ignore */ }
    }
    memory.clear();
  },
};
