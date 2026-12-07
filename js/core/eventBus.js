// @ts-check
/**
 * Tiny synchronous event bus. Shell components and services communicate
 * through this instead of reaching into each other's state.
 */
export class EventBus {
  constructor() {
    /** @type {Map<string, Set<(payload: any) => void>>} */
    this._handlers = new Map();
  }

  /**
   * Subscribe to an event.
   * @param {string} event
   * @param {(payload: any) => void} handler
   * @returns {() => void} unsubscribe function
   */
  on(event, handler) {
    let set = this._handlers.get(event);
    if (!set) {
      set = new Set();
      this._handlers.set(event, set);
    }
    set.add(handler);
    return () => this.off(event, handler);
  }

  /**
   * Subscribe for a single emission.
   * @param {string} event
   * @param {(payload: any) => void} handler
   * @returns {() => void}
   */
  once(event, handler) {
    const off = this.on(event, (payload) => {
      off();
      handler(payload);
    });
    return off;
  }

  /**
   * @param {string} event
   * @param {(payload: any) => void} handler
   */
  off(event, handler) {
    const set = this._handlers.get(event);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) this._handlers.delete(event);
  }

  /**
   * Emit an event. Listener errors are isolated so one bad handler cannot
   * break the rest of the system.
   * @param {string} event
   * @param {any} [payload]
   */
  emit(event, payload) {
    const set = this._handlers.get(event);
    if (set) {
      for (const handler of [...set]) {
        try {
          handler(payload);
        } catch (err) {
          console.error(`[eventBus] handler for "${event}" failed`, err);
        }
      }
    }
    // Wildcard listeners (used by developer tooling).
    const all = this._handlers.get('*');
    if (all) {
      for (const handler of [...all]) {
        try {
          handler({ event, payload });
        } catch (err) {
          console.error('[eventBus] wildcard handler failed', err);
        }
      }
    }
  }

  clear() {
    this._handlers.clear();
  }
}

export const bus = new EventBus();

/** Well-known event names, documented in one place. */
export const Events = Object.freeze({
  SETTINGS_CHANGED: 'settings:changed',
  THEME_CHANGED: 'theme:changed',
  WINDOWS_CHANGED: 'windows:changed',
  WINDOW_FOCUSED: 'window:focused',
  WINDOW_CLOSED: 'window:closed',
  APP_LAUNCHED: 'app:launched',
  VFS_CHANGED: 'vfs:changed',
  NOTIFICATION_ADDED: 'notification:added',
  NOTIFICATIONS_CHANGED: 'notifications:changed',
  CLIPBOARD_CHANGED: 'clipboard:changed',
  DIALOG_OPENED: 'dialog:opened',
  DIALOG_CLOSED: 'dialog:closed',
  SESSION_SAVED: 'session:saved',
  STORAGE_DEGRADED: 'storage:degraded',
  START_OPENED: 'start:opened',
  START_CLOSED: 'start:closed',
  STATUS_MESSAGE: 'status:message',
});
