// @ts-check
import { db } from '../core/database.js';
import { bus, Events } from '../core/eventBus.js';
import { uid } from '../core/utils.js';
import { notifications } from './notificationService.js';

const MAX_ITEMS = 40;

/**
 * Visual clipboard history. Content is only captured from explicit user
 * actions (Ctrl+C, app copy buttons) — never by background snooping.
 */
class ClipboardService {
  constructor() {
    /** @type {any[]} */
    this.items = [];
  }

  async init() {
    const saved = await db.getKV('clipboard', []);
    this.items = Array.isArray(saved) ? saved.slice(0, MAX_ITEMS) : [];
    bus.emit(Events.CLIPBOARD_CHANGED, { items: this.getAll(), count: this.items.length });
  }

  getAll() {
    return [...this.items];
  }

  count() {
    return this.items.length;
  }

  /**
   * @param {string} text
   * @param {string} [source]
   */
  async add(text, source = 'Copied text') {
    const value = String(text ?? '').trim();
    if (!value) return null;
    if (value.length > 20_000) return null;
    if (this.items[0]?.text === value) return this.items[0];

    const item = {
      id: uid('clip'),
      text: value,
      source,
      createdAt: Date.now(),
    };
    this.items.unshift(item);
    if (this.items.length > MAX_ITEMS) this.items.length = MAX_ITEMS;
    this._save();
    bus.emit(Events.CLIPBOARD_CHANGED, { items: this.getAll(), count: this.items.length });
    return item;
  }

  /** @param {string} id */
  remove(id) {
    this.items = this.items.filter((item) => item.id !== id);
    this._save();
    bus.emit(Events.CLIPBOARD_CHANGED, { items: this.getAll(), count: this.items.length });
  }

  clear() {
    this.items = [];
    this._save();
    bus.emit(Events.CLIPBOARD_CHANGED, { items: this.getAll(), count: this.items.length });
  }

  /**
   * Copy a history item back to the system clipboard.
   * @param {string} id
   */
  async copy(id) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) return false;
    const ok = await writeSystemClipboard(item.text);
    if (ok) {
      notifications.notify({
        title: 'Copied to clipboard',
        body: item.text.length > 70 ? `${item.text.slice(0, 70)}…` : item.text,
        appId: 'clipboard',
        iconName: 'clipboard',
        timeout: 2600,
      });
    }
    return ok;
  }

  _save() {
    db.setKV('clipboard', this.items.slice(0, MAX_ITEMS));
  }
}

/**
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function writeSystemClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Copy text and record it in the canvas. Used by app copy buttons.
 * @param {string} text
 * @param {string} [source]
 */
export async function copyText(text, source = 'Copied text') {
  const ok = await writeSystemClipboard(text);
  await clipboard.add(text, source);
  return ok;
}

export const clipboard = new ClipboardService();
