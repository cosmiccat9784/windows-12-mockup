// @ts-check
import { bus, Events } from './eventBus.js';

/**
 * IndexedDB wrapper with an in-memory fallback so the desktop still runs
 * (non-persistently) in private modes or when storage is blocked.
 *
 * Object stores:
 *  - kv        key/value documents ({ key, value })
 *  - vfs       virtual filesystem nodes ({ id, ... })
 *  - clipboard clipboard history entries ({ id, ... })
 */
const DB_NAME = 'project-horizon';
const DB_VERSION = 1;
const STORES = /** @type {const} */ (['kv', 'vfs', 'clipboard']);

class Database {
  constructor() {
    /** @type {IDBDatabase | null} */
    this.db = null;
    this.degraded = false;
    /** @type {Map<string, Map<string, any>>} */
    this.memory = new Map(STORES.map((s) => [s, new Map()]));
    /** @type {Promise<boolean>} */
    this.ready = this._open();
    this.ready.then(() => {
      if (this.degraded) bus.emit(Events.STORAGE_DEGRADED, { reason: 'unavailable' });
    });
  }

  /** @returns {Promise<boolean>} */
  _open() {
    if (typeof indexedDB === 'undefined') {
      this.degraded = true;
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      let request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        console.warn('[database] open threw', err);
        this.degraded = true;
        resolve(false);
        return;
      }

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('vfs')) db.createObjectStore('vfs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('clipboard')) db.createObjectStore('clipboard', { keyPath: 'id' });
      };

      request.onsuccess = () => {
        this.db = request.result;
        this.db.onversionchange = () => this.db?.close();
        resolve(true);
      };

      request.onerror = () => {
        console.warn('[database] unavailable:', request.error);
        this.degraded = true;
        resolve(false);
      };

      request.onblocked = () => {
        console.warn('[database] upgrade blocked by another tab');
      };
    });
  }

  /** @param {string} store */
  _mem(store) {
    let map = this.memory.get(store);
    if (!map) {
      map = new Map();
      this.memory.set(store, map);
    }
    return map;
  }

  /**
   * @template T
   * @param {string} store
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => IDBRequest<T>} run
   * @returns {Promise<T | undefined>}
   */
  async _request(store, mode, run) {
    if (!this.db) return undefined;
    return new Promise((resolve) => {
      let tx;
      try {
        tx = this.db.transaction(store, mode);
      } catch (err) {
        console.warn('[database] transaction failed', err);
        resolve(undefined);
        return;
      }
      const req = run(tx.objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        console.warn('[database] request failed', req.error);
        bus.emit(Events.STORAGE_DEGRADED, { reason: req.error?.name || 'request-failed' });
        resolve(undefined);
      };
    });
  }

  /**
   * Read a key/value document.
   * @param {string} key
   * @param {any} [fallback]
   */
  async getKV(key, fallback = null) {
    if (!this.db) return this._mem('kv').get(key)?.value ?? fallback;
    const row = await this._request('kv', 'readonly', (s) => s.get(key));
    return row ? row.value : fallback;
  }

  /**
   * Write a key/value document.
   * @param {string} key
   * @param {any} value
   * @returns {Promise<boolean>}
   */
  async setKV(key, value) {
    const mem = this._mem('kv');
    mem.set(key, { key, value });
    if (!this.db) return false;
    const result = await this._request('kv', 'readwrite', (s) => s.put({ key, value }));
    return result !== undefined;
  }

  /** @param {string} key */
  async deleteKV(key) {
    this._mem('kv').delete(key);
    await this._request('kv', 'readwrite', (s) => s.delete(key));
  }

  /** @param {string} store */
  async getAll(store) {
    if (!this.db) return [...this._mem(store).values()];
    const rows = await this._request(store, 'readonly', (s) => s.getAll());
    return rows || [];
  }

  /**
   * @param {string} store
   * @param {any} value record containing its own key
   */
  async put(store, value) {
    const key = value.id ?? value.key;
    if (key == null) throw new Error(`[database] ${store} record needs an id/key`);
    this._mem(store).set(key, value);
    if (!this.db) return true; // in-memory fallback keeps the session usable
    const result = await this._request(store, 'readwrite', (s) => s.put(value));
    return result !== undefined;
  }

  /**
   * @param {string} store
   * @param {string} key
   */
  async delete(store, key) {
    this._mem(store).delete(key);
    await this._request(store, 'readwrite', (s) => s.delete(key));
  }

  /** @param {string} store */
  async clear(store) {
    this._mem(store).clear();
    await this._request(store, 'readwrite', (s) => s.clear());
  }

  /**
   * Estimate storage usage, when supported.
   * @returns {Promise<{usage:number, quota:number} | null>}
   */
  async estimate() {
    try {
      if (navigator.storage?.estimate) {
        const { usage = 0, quota = 0 } = await navigator.storage.estimate();
        return { usage, quota };
      }
    } catch { /* ignore */ }
    return null;
  }

  /** Ask the browser to keep our data when it can. */
  async requestPersistence() {
    try {
      if (navigator.storage?.persist) {
        return await navigator.storage.persist();
      }
    } catch { /* ignore */ }
    return false;
  }
}

export const db = new Database();
