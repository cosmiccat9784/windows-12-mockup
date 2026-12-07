// @ts-check
import { db } from '../core/database.js';
import { bus, Events } from '../core/eventBus.js';
import { uid } from '../core/utils.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { settings } from './settingsService.js';

const MAX_TOASTS = 4;
const MAX_HISTORY = 50;

/** Toasts + a persisted notification history for the notification centre. */
class NotificationService {
  constructor() {
    /** @type {any[]} */
    this.items = [];
    this._saveTimer = 0;
  }

  async init() {
    const saved = await db.getKV('notifications', []);
    this.items = Array.isArray(saved) ? saved.slice(0, MAX_HISTORY) : [];
    bus.emit(Events.NOTIFICATIONS_CHANGED, { items: this.getAll(), unread: this.unreadCount() });
  }

  unreadCount() {
    return this.items.filter((item) => !item.read).length;
  }

  getAll() {
    return [...this.items];
  }

  /**
   * @param {{ title: string, body?: string, appId?: string, iconName?: string, timeout?: number, silent?: boolean }} options
   */
  notify({ title, body = '', appId = 'system', iconName = 'sparkles', timeout = 5200, silent = false }) {
    const item = {
      id: uid('note'),
      title,
      body,
      appId,
      iconName,
      createdAt: Date.now(),
      read: false,
    };
    this.items.unshift(item);
    if (this.items.length > MAX_HISTORY) this.items.length = MAX_HISTORY;
    this._scheduleSave();
    bus.emit(Events.NOTIFICATION_ADDED, item);
    bus.emit(Events.NOTIFICATIONS_CHANGED, { items: this.getAll(), unread: this.unreadCount() });

    if (!silent && !settings.get('doNotDisturb')) this._toast(item, timeout);
    return item;
  }

  /** @param {string} id */
  markRead(id) {
    const item = this.items.find((entry) => entry.id === id);
    if (item && !item.read) {
      item.read = true;
      this._scheduleSave();
      bus.emit(Events.NOTIFICATIONS_CHANGED, { items: this.getAll(), unread: this.unreadCount() });
    }
  }

  markAllRead() {
    let changed = false;
    for (const item of this.items) {
      if (!item.read) { item.read = true; changed = true; }
    }
    if (changed) {
      this._scheduleSave();
      bus.emit(Events.NOTIFICATIONS_CHANGED, { items: this.getAll(), unread: 0 });
    }
  }

  /** @param {string} id */
  remove(id) {
    this.items = this.items.filter((item) => item.id !== id);
    this._scheduleSave();
    bus.emit(Events.NOTIFICATIONS_CHANGED, { items: this.getAll(), unread: this.unreadCount() });
  }

  clear() {
    this.items = [];
    this._scheduleSave();
    bus.emit(Events.NOTIFICATIONS_CHANGED, { items: this.getAll(), unread: 0 });
  }

  _scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = window.setTimeout(() => {
      db.setKV('notifications', this.items);
    }, 300);
  }

  /**
   * @param {any} item
   * @param {number} timeout
   */
  _toast(item, timeout) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    while (stack.children.length >= MAX_TOASTS) stack.firstElementChild?.remove();

    /** @type {number} */
    let timer = 0;
    const toast = h('div', { class: 'toast', role: 'status', dataset: { app: item.appId } },
      h('div', { class: 'toast__icon' }, icon(item.iconName || 'sparkles', 18)),
      h('div', { class: 'toast__body' },
        h('div', { class: 'toast__title', text: item.title }),
        item.body ? h('div', { class: 'toast__text', text: item.body }) : null
      ),
      h('button', {
        class: 'toast__close',
        type: 'button',
        'aria-label': 'Dismiss notification',
        onclick: (event) => { event.stopPropagation(); dismiss(); },
      }, icon('close', 14))
    );

    const dismiss = () => {
      if (!toast.isConnected) return;
      clearTimeout(timer);
      toast.classList.add('toast--out');
      window.setTimeout(() => toast.remove(), 230);
    };

    toast.addEventListener('click', () => {
      this.markRead(item.id);
      bus.emit('notifications:open', { item });
      dismiss();
    });
    toast.addEventListener('mouseenter', () => clearTimeout(timer));
    toast.addEventListener('mouseleave', () => { timer = window.setTimeout(dismiss, 1800); });

    stack.appendChild(toast);
    if (timeout > 0) timer = window.setTimeout(dismiss, timeout);
  }
}

export const notifications = new NotificationService();
