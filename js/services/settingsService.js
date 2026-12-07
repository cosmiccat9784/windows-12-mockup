// @ts-check
import { db } from '../core/database.js';
import { storage } from '../core/storage.js';
import { bus, Events } from '../core/eventBus.js';
import { debounce } from '../core/utils.js';

/** Accent palettes, resolved per theme in CSS. */
export const ACCENTS = [
  { id: 'blue', name: 'Prism Blue', hex: '#3B82F6' },
  { id: 'teal', name: 'Signal Teal', hex: '#14B8A6' },
  { id: 'violet', name: 'Nebula Violet', hex: '#A78BFA' },
  { id: 'amber', name: 'Solar Amber', hex: '#F59E0B' },
  { id: 'crimson', name: 'Crimson', hex: '#FB7185' },
];

/** Wallpapers are pure CSS compositions (plus optional custom image). */
export const WALLPAPERS = [
  { id: 'aurora', name: 'Aurora', className: 'wp-aurora', tone: 'Dark' },
  { id: 'nebula', name: 'Nebula', className: 'wp-nebula', tone: 'Dark' },
  { id: 'ember', name: 'Ember', className: 'wp-ember', tone: 'Dark' },
  { id: 'graphite', name: 'Graphite', className: 'wp-graphite', tone: 'Dark' },
  { id: 'daybreak', name: 'Daybreak', className: 'wp-daybreak', tone: 'Light' },
  { id: 'meadow', name: 'Meadow', className: 'wp-meadow', tone: 'Light' },
];

export const DEFAULTS = Object.freeze({
  theme: 'dark',              // dark | light | auto
  accent: 'blue',
  wallpaper: 'aurora',
  customWallpaper: null,      // data URL
  reducedMotion: false,
  reducedTransparency: false,
  textScale: 1,               // 0.9 – 1.25
  brightness: 1,              // 0.65 – 1
  focusFog: true,
  showDesktopIcons: true,
  showClockWidget: true,
  clock24h: false,
  dockSize: 'medium',         // compact | medium | large
  iconSize: 'medium',         // small | medium | large
  doNotDisturb: false,
  restoreSession: true,
  snapEnabled: true,
  magnification: true,
  sounds: false,
  user: { name: 'Arlo', initials: 'AT' },
});

const THEME_COLORS = { dark: '#0B0F19', light: '#F8FAFC' };

const BOOLEAN_KEYS = [
  'reducedMotion', 'reducedTransparency', 'focusFog', 'showDesktopIcons', 'showClockWidget',
  'clock24h', 'doNotDisturb', 'restoreSession', 'snapEnabled', 'magnification', 'sounds',
];
const ENUM_KEYS = {
  theme: ['dark', 'light', 'auto'],
  accent: ACCENTS.map((accent) => accent.id),
  wallpaper: [...WALLPAPERS.map((wallpaper) => wallpaper.id), 'custom'],
  dockSize: ['compact', 'medium', 'large'],
  iconSize: ['small', 'medium', 'large'],
};

/**
 * Accept only known settings with valid types. Backups are untrusted input.
 * @param {any} raw
 */
function sanitiseSettings(raw) {
  const clean = { ...DEFAULTS, user: { ...DEFAULTS.user } };
  if (!raw || typeof raw !== 'object') return clean;
  for (const [key, allowed] of Object.entries(ENUM_KEYS)) {
    if (allowed.includes(raw[key])) clean[key] = raw[key];
  }
  for (const key of BOOLEAN_KEYS) {
    if (typeof raw[key] === 'boolean') clean[key] = raw[key];
  }
  if (typeof raw.textScale === 'number' && Number.isFinite(raw.textScale)) {
    clean.textScale = Math.min(1.25, Math.max(0.9, raw.textScale));
  }
  if (typeof raw.brightness === 'number' && Number.isFinite(raw.brightness)) {
    clean.brightness = Math.min(1, Math.max(0.6, raw.brightness));
  }
  if (typeof raw.customWallpaper === 'string'
    && raw.customWallpaper.startsWith('data:image/')
    && raw.customWallpaper.length < 8_000_000) {
    clean.customWallpaper = raw.customWallpaper;
  } else if (raw.customWallpaper === null) {
    clean.customWallpaper = null;
  }
  if (raw.user && typeof raw.user === 'object') {
    if (typeof raw.user.name === 'string') clean.user.name = raw.user.name.slice(0, 40) || DEFAULTS.user.name;
    if (typeof raw.user.initials === 'string') clean.user.initials = raw.user.initials.slice(0, 3).toUpperCase() || DEFAULTS.user.initials;
  }
  if (clean.wallpaper === 'custom' && !clean.customWallpaper) clean.wallpaper = DEFAULTS.wallpaper;
  return clean;
}

class SettingsService {
  constructor() {
    /** @type {typeof DEFAULTS & Record<string, any>} */
    this.data = { ...DEFAULTS };
    this._mq = window.matchMedia('(prefers-color-scheme: light)');
    this._onSchemeChange = () => {
      if (this.data.theme === 'auto') this._applyTheme();
    };
    this._persist = debounce(() => {
      db.setKV('settings', this.data);
      storage.set('prefs', { theme: this.data.theme, accent: this.data.accent });
    }, 250);
    try { this._mq.addEventListener('change', this._onSchemeChange); } catch { /* older browsers */ }
  }

  async init() {
    const saved = await db.getKV('settings', null);
    if (saved && typeof saved === 'object') {
      this.data = sanitiseSettings(saved);
    }
    this.apply();
    // Persistent storage is requested from Settings › Storage, on user action.
  }

  /** @param {string} key */
  get(key) {
    return this.data[key];
  }

  getAll() {
    return { ...this.data };
  }

  /**
   * Update one or more settings and apply them immediately.
   * @param {Record<string, any>} patch
   */
  update(patch) {
    const changedKeys = Object.keys(patch).filter((key) => this.data[key] !== patch[key]);
    if (changedKeys.length === 0) return;
    this.data = { ...this.data, ...patch };
    this.apply();
    this._persist();
    bus.emit(Events.SETTINGS_CHANGED, { patch, data: this.getAll(), keys: changedKeys });
  }

  reset() {
    this.data = { ...DEFAULTS, user: { ...DEFAULTS.user } };
    this.apply();
    this._persist();
    bus.emit(Events.SETTINGS_CHANGED, { patch: this.data, data: this.getAll(), keys: Object.keys(DEFAULTS) });
  }

  resolvedTheme() {
    const theme = this.data.theme;
    if (theme === 'auto') return this._mq.matches ? 'light' : 'dark';
    return theme === 'light' ? 'light' : 'dark';
  }

  _applyTheme() {
    const resolved = this.resolvedTheme();
    document.documentElement.dataset.theme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLORS[resolved]);
    bus.emit(Events.THEME_CHANGED, { theme: resolved, preference: this.data.theme });
  }

  /** Push settings into the document. */
  apply() {
    const root = document.documentElement;
    this._applyTheme();
    root.dataset.accent = this.data.accent;
    root.dataset.reducedMotion = String(Boolean(this.data.reducedMotion));
    root.dataset.reducedTransparency = String(Boolean(this.data.reducedTransparency));
    root.dataset.dockSize = this.data.dockSize;
    root.dataset.iconSize = this.data.iconSize;
    root.dataset.focusFog = String(Boolean(this.data.focusFog));
    root.style.setProperty('--text-scale', String(this.data.textScale));
    root.style.setProperty('--screen-dim', String(Math.max(0, Math.min(0.5, (1 - this.data.brightness) * 0.62))));
    this._applyWallpaper();
  }

  _applyWallpaper() {
    const el = document.getElementById('wallpaper');
    if (!el) return;
    const current = WALLPAPERS.find((wp) => wp.id === this.data.wallpaper) || WALLPAPERS[0];
    el.className = `wallpaper ${current.className}`;
    el.dataset.tone = current.tone;
    if (this.data.customWallpaper) {
      el.classList.add('wallpaper--custom');
      el.style.backgroundImage = `url("${this.data.customWallpaper}")`;
      el.dataset.tone = 'Custom';
    } else {
      el.classList.remove('wallpaper--custom');
      el.style.backgroundImage = '';
    }
    const desktop = document.getElementById('desktop');
    if (desktop) desktop.setAttribute('data-tone', el.dataset.tone || 'Dark');
  }

  /**
   * Store a user-chosen image. Downscaled to keep IndexedDB lean.
   * @param {File} file
   * @returns {Promise<void>}
   */
  async setCustomWallpaper(file) {
    if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.');
    if (file.size > 12 * 1024 * 1024) throw new Error('Image is too large (12 MB maximum).');
    const dataUrl = await downscaleImage(file, 1920, 0.86);
    this.update({ customWallpaper: dataUrl, wallpaper: 'custom' });
  }

  exportPrefs() {
    return { ...this.data };
  }

  importPrefs(prefs) {
    if (!prefs || typeof prefs !== 'object') return;
    this.data = sanitiseSettings(prefs);
    this.apply();
    this._persist();
    bus.emit(Events.SETTINGS_CHANGED, { patch: this.data, data: this.getAll(), keys: Object.keys(DEFAULTS) });
  }
}

/**
 * @param {File} file
 * @param {number} maxWidth
 * @param {number} quality
 * @returns {Promise<string>}
 */
function downscaleImage(file, maxWidth, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image.'));
    };
    img.src = url;
  });
}

export const settings = new SettingsService();
