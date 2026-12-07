// @ts-check
import { db } from '../core/database.js';
import { bus, Events } from '../core/eventBus.js';
import { debounce, uid } from '../core/utils.js';
import { windowManager as wm } from './windowManager.js';
import { vfs } from './virtualFileSystem.js';
import { settings } from './settingsService.js';
import { notifications } from './notificationService.js';
import { clipboard, copyText } from './clipboardService.js';
import { alertDialog, confirmDialog, promptDialog } from './dialogService.js';
import { h } from '../ui/dom.js';
import { apps as registeredApps } from '../apps/registry.js';

const SESSION_KEY = 'session';
const SNAPSHOTS_KEY = 'layoutSnapshots';
const RECENTS_KEY = 'recentApps';
const MAX_SNAPSHOTS = 20;

class AppManager {
  constructor() {
    /** @type {Map<string, any>} */
    this.apps = new Map();
    /** @type {Map<string, any>} */
    this.instances = new Map();
    this._initialised = false;
    this._suppressSave = false;
    /** @type {any[]} */
    this.recents = [];
    this._save = debounce(() => this.saveSession(), 650);
    this._listenersAttached = false;
  }

  async initialize() {
    if (this._initialised) return;
    for (const app of registeredApps) this.register(app);
    this.recents = await db.getKV(RECENTS_KEY, []);
    this._attachListeners();
    // Any window move, resize, focus, open or close schedules a session write.
    wm.onLayoutChange = () => this._save();
    wm.onFocusChange = null;
    this._initialised = true;
  }

  /** @param {any} app */
  register(app) {
    if (!app?.id) throw new Error('App definition needs an id');
    this.apps.set(app.id, app);
  }

  list() {
    return [...this.apps.values()];
  }

  /** @param {string} appId */
  get(appId) {
    return this.apps.get(appId) || null;
  }

  _attachListeners() {
    if (this._listenersAttached) return;
    this._listenersAttached = true;

    bus.on(Events.WINDOW_CLOSED, async ({ id }) => {
      const instance = this.instances.get(id);
      this.instances.delete(id);
      if (instance?.unmount) {
        try {
          await instance.unmount();
        } catch (err) {
          console.error('[appManager] unmount failed', err);
        }
      }
      this._save();
    });

    bus.on(Events.WINDOW_FOCUSED, ({ id }) => {
      const instance = this.instances.get(id);
      if (instance?.onFocus) {
        try { instance.onFocus(); } catch (err) { console.error('[appManager] onFocus failed', err); }
      }
    });
  }

  /**
   * Launch an application, or focus it when it is single-instance.
   * @param {string} appId
   * @param {any} [args]
   * @param {{ windowId?: string, bounds?: any, normalBounds?: any, state?: any, minimized?: boolean, appState?: any, restoring?: boolean }} [options]
   * @returns {Promise<any | null>}
   */
  async launch(appId, args = {}, options = {}) {
    const app = this.apps.get(appId);
    if (!app) {
      notifications.notify({ title: 'App not found', body: `No application is registered as “${appId}”.`, appId: 'system' });
      return null;
    }

    if (app.singleInstance) {
      const existing = wm.getByApp(appId);
      if (existing.length > 0) {
        const win = existing[0];
        wm.restore(win.id);
        const instance = this.instances.get(win.id);
        if (instance?.onArgs) {
          try { instance.onArgs(args); } catch (err) { console.error(err); }
        }
        return win;
      }
    }

    if (!options.restoring) this._recordRecent(appId);

    const host = h('div', { class: `app app--${appId}`, dataset: { appId } });
    const size = app.defaultSize || { w: 860, h: 580 };
    const min = app.minSize || { w: 360, h: 260 };

    const win = wm.create({
      id: options.windowId || `win-${appId}-${uid('w').split('-')[1]}`,
      appId,
      title: app.name,
      iconName: app.icon || 'window',
      content: host,
      width: size.w,
      height: size.h,
      minWidth: min.w,
      minHeight: min.h,
      x: options.bounds?.x,
      y: options.bounds?.y,
      state: options.state || 'normal',
      minimized: Boolean(options.minimized),
      appState: options.appState ?? null,
    });

    if (options.bounds && win.state === 'normal') {
      // Preserve the stored size, clamped to the current viewport.
      win.normalBounds = { ...options.bounds };
      wm._applyGeometry(win, options.bounds, false);
    }

    // Restored maximised/snapped windows need their original normal bounds so
    // that restoring them returns to the right place.
    if (options.normalBounds) win.normalBounds = { ...options.normalBounds };
    if (win.state !== 'normal') wm._applyState(win, win.state, false);

    const api = this._buildApi(app, win);

    try {
      const instance = await app.mount(host, api, {
        ...args,
        initialState: options.appState ?? null,
        restored: Boolean(options.restoring),
      });
      const resolved = instance || {};
      win.instance = resolved;
      this.instances.set(win.id, resolved);
      win.beforeClose = async () => {
        if (typeof resolved.canClose !== 'function') return true;
        try {
          return (await resolved.canClose()) !== false;
        } catch (err) {
          console.error('[appManager] canClose failed', err);
          return true;
        }
      };
      if (resolved.title) wm.setTitle(win.id, resolved.title);
      bus.emit(Events.APP_LAUNCHED, { appId, windowId: win.id, args });
    } catch (err) {
      console.error(`[appManager] failed to mount ${appId}`, err);
      wm.close(win.id, { force: true });
      await alertDialog({
        title: 'Could not open this app',
        message: `${app.name} ran into a problem while starting. Other windows are unaffected.\n\n${err instanceof Error ? err.message : String(err)}`,
      });
      return null;
    }

    this._save();
    return win;
  }

  /**
   * @param {any} app
   * @param {any} win
   */
  _buildApi(app, win) {
    const appManager = this;
    return {
      appId: app.id,
      windowId: win.id,
      args: {},
      vfs,
      settings,
      notifications,
      clipboard,
      copyText,
      bus,
      /** Window controls */
      setTitle: (title) => wm.setTitle(win.id, title),
      setIcon: (name) => wm.setIcon(win.id, name),
      close: () => wm.close(win.id),
      minimize: () => wm.minimize(win.id),
      maximize: () => wm.maximize(win.id),
      restore: () => wm.restore(win.id),
      toggleMaximize: () => wm.toggleMaximize(win.id),
      isMaximized: () => win.state === 'maximized',
      /** Persist this window's serialisable state for session restore. */
      saveState: (state) => {
        wm.setAppState(win.id, state);
        appManager._save();
      },
      getState: () => win.appState,
      /** Dialogs */
      alert: alertDialog,
      confirm: confirmDialog,
      prompt: promptDialog,
      /** Launch another app */
      openApp: (appId, args = {}) => appManager.launch(appId, args),
      openFile: (fileId) => appManager.launch('notepad', { fileId }),
      /** Per-app, non-window data */
      data: {
        get: async (key, fallback = null) => {
          const store = await db.getKV(`appdata:${app.id}`, {});
          return store[key] ?? fallback;
        },
        set: async (key, value) => {
          const store = await db.getKV(`appdata:${app.id}`, {});
          store[key] = value;
          await db.setKV(`appdata:${app.id}`, store);
        },
      },
    };
  }

  /** @param {string} appId */
  _recordRecent(appId) {
    this.recents = [{ appId, at: Date.now() }, ...this.recents.filter((entry) => entry.appId !== appId)].slice(0, 10);
    db.setKV(RECENTS_KEY, this.recents);
  }

  getRecents() {
    return this.recents.filter((entry) => this.apps.has(entry.appId));
  }

  /** Save the current window layout (debounced) and capture a snapshot. */
  saveSession() {
    if (this._suppressSave || !this._initialised) return;
    const layout = wm.serialize();
    db.setKV(SESSION_KEY, { windows: layout, savedAt: Date.now() });
    bus.emit(Events.SESSION_SAVED, { windows: layout });
    this._captureSnapshot(layout);
  }

  /** Immediately flush pending session writes. */
  async flush() {
    this._save.cancel();
    const layout = wm.serialize();
    await db.setKV(SESSION_KEY, { windows: layout, savedAt: Date.now() });
  }

  /**
   * @param {any[]} layout
   */
  _captureSnapshot(layout) {
    if (layout.length === 0) return;
    const signature = JSON.stringify(layout.map((win) => [win.appId, win.state, win.minimized, win.bounds.x, win.bounds.y, win.bounds.w, win.bounds.h]));
    db.getKV(SNAPSHOTS_KEY, []).then((saved) => {
      const snapshots = Array.isArray(saved) ? saved : [];
      if (snapshots[0]?.signature === signature) return;
      snapshots.unshift({
        id: uid('snap'),
        savedAt: Date.now(),
        signature,
        windows: layout.map((win) => ({
          appId: win.appId,
          bounds: win.bounds,
          normalBounds: win.normalBounds,
          state: win.state,
          minimized: win.minimized,
          appState: win.appState,
        })),
      });
      db.setKV(SNAPSHOTS_KEY, snapshots.slice(0, MAX_SNAPSHOTS));
    });
  }

  async getSnapshots() {
    const saved = await db.getKV(SNAPSHOTS_KEY, []);
    return Array.isArray(saved) ? saved : [];
  }

  /**
   * Rebuild the desktop from a serialisable layout.
   * @param {Array<{appId:string,bounds?:any,state?:any,minimized?:boolean,appState?:any}>} windows
   */
  async restoreLayout(windows) {
    if (!Array.isArray(windows)) return 0;
    this._suppressSave = true;
    try {
      const ids = wm.list().map((win) => win.id);
      await Promise.all(ids.map((id) => wm.close(id, { force: true })));
      // Give close animations a moment to clear the DOM before recreating.
      await new Promise((resolve) => setTimeout(resolve, 60));
      let restored = 0;
      for (const entry of windows) {
        const win = await this.launch(entry.appId, {}, {
          bounds: entry.bounds,
          normalBounds: entry.normalBounds,
          state: entry.state,
          minimized: entry.minimized,
          appState: entry.appState,
          restoring: true,
        });
        if (win) restored += 1;
      }
      return restored;
    } finally {
      this._suppressSave = false;
      this._save();
    }
  }

  /** @returns {Promise<number>} */
  async restoreSession() {
    const session = await db.getKV(SESSION_KEY, null);
    const windows = Array.isArray(session?.windows) ? session.windows : [];
    if (windows.length === 0) return 0;
    this._suppressSave = true;
    try {
      let restored = 0;
      for (const entry of windows) {
        const win = await this.launch(entry.appId, {}, {
          windowId: entry.id,
          bounds: entry.bounds,
          normalBounds: entry.normalBounds,
          state: entry.state,
          minimized: entry.minimized,
          appState: entry.appState,
          restoring: true,
        });
        if (win) restored += 1;
      }
      return restored;
    } finally {
      this._suppressSave = false;
    }
  }

  /** @param {{force?: boolean}} [options] @returns {Promise<number>} */
  async closeAll({ force = false } = {}) {
    const ids = wm.list().map((win) => win.id);
    await Promise.all(ids.map((id) => wm.close(id, { force })));
    return ids.length;
  }

  async clearSession() {
    await db.setKV(SESSION_KEY, { windows: [], savedAt: Date.now() });
    await db.setKV(SNAPSHOTS_KEY, []);
  }

  /** Export data used by Settings › Storage. */
  async exportBundle() {
    const [settingsData, session, snapshots, recents] = await Promise.all([
      Promise.resolve(settings.getAll()),
      db.getKV('session', null),
      this.getSnapshots(),
      Promise.resolve(this.getRecents()),
    ]);
    return {
      app: 'Project Horizon',
      version: '0.9.0',
      exportedAt: new Date().toISOString(),
      settings: settingsData,
      vfs: vfs.exportAll(),
      clipboard: clipboard.getAll(),
      notifications: notifications.getAll(),
      session,
      snapshots,
      recents,
    };
  }

  /**
   * Import a backup bundle. Replaces settings, files, clipboard and history.
   * @param {any} bundle
   */
  async importBundle(bundle) {
    if (!bundle || typeof bundle !== 'object') throw new Error('That file is not a Project Horizon backup.');
    if (!Array.isArray(bundle.vfs)) throw new Error('Backup is missing the filesystem.');

    settings.importPrefs(bundle.settings || {});
    await vfs.importAll(bundle.vfs);
    if (Array.isArray(bundle.clipboard)) {
      clipboard.items = bundle.clipboard.slice(0, 40).filter((item) => item && typeof item.text === 'string');
      await db.setKV('clipboard', clipboard.items);
      bus.emit(Events.CLIPBOARD_CHANGED, { items: clipboard.getAll(), count: clipboard.items.length });
    }
    if (Array.isArray(bundle.notifications)) {
      notifications.items = bundle.notifications.slice(0, 50);
      await db.setKV('notifications', notifications.items);
      bus.emit(Events.NOTIFICATIONS_CHANGED, { items: notifications.getAll(), unread: notifications.unreadCount() });
    }
    if (bundle.session) await db.setKV('session', bundle.session);
    if (Array.isArray(bundle.snapshots)) await db.setKV(SNAPSHOTS_KEY, bundle.snapshots.slice(0, MAX_SNAPSHOTS));
    if (Array.isArray(bundle.recents)) {
      this.recents = bundle.recents.slice(0, 10);
      await db.setKV(RECENTS_KEY, this.recents);
    }
  }

  /** Full reset of local data. */
  async resetEverything() {
    await this.closeAll({ force: true });
    settings.reset();
    await db.clear('vfs');
    await db.clear('clipboard');
    await db.clear('kv');
    localStorage.clear();
    window.location.reload();
  }
}

export const appManager = new AppManager();
export { wm };

/** Convenience: is this app currently open with a visible window? */
export function isAppRunning(appId) {
  return wm.getByApp(appId).length > 0;
}
