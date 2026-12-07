// @ts-check
import { bus, Events } from '../core/eventBus.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { appTile } from '../ui/appTile.js';
import { db } from '../core/database.js';
import { wm } from '../services/appManager.js';
import { appManager } from '../services/appManager.js';
import { settings } from '../services/settingsService.js';
import { notifications } from '../services/notificationService.js';
import { clipboard } from '../services/clipboardService.js';
import { showMenu } from './contextMenus.js';
import { togglePanel, panelsOpen } from './panels.js';
import { toggleLauncher } from './startMenu.js';

let clockTimer = 0;
let lastTimeText = '';
/** @type {HTMLElement | null} */
let tray = null;
/** @type {HTMLButtonElement | null} */
let themeButton = null;
/** @type {HTMLButtonElement | null} */
let clockButton = null;
/** @type {HTMLButtonElement | null} */
let bellButton = null;
/** @type {HTMLButtonElement | null} */
let clipboardButton = null;
/** @type {HTMLElement | null} */
let clipboardBadge = null;
/** @type {HTMLElement | null} */
let bellBadge = null;
/** @type {HTMLElement | null} */
let storageWarning = null;
/** @type {HTMLElement | null} */
let livePill = null;
/** @type {HTMLElement | null} */
let liveIcon = null;
/** @type {HTMLElement | null} */
let liveText = null;
/** @type {HTMLElement | null} */
let appNameEl = null;
/** @type {HTMLElement | null} */
let menusEl = null;

function updateClock() {
  const now = new Date();
  const use24 = settings.get('clock24h');
  const time = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: !use24 });
  const date = now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  if (time !== lastTimeText) {
    lastTimeText = time;
    const timeEl = document.getElementById('clock-time');
    const dateEl = document.getElementById('clock-date');
    if (timeEl) timeEl.textContent = time;
    if (dateEl) dateEl.textContent = date;
    clockButton?.setAttribute('aria-label', `${now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ${time}. Open calendar and notifications.`);
  }
}

function updateThemeButton() {
  if (!themeButton) return;
  const dark = settings.resolvedTheme() === 'dark';
  themeButton.replaceChildren(icon(dark ? 'sun' : 'moon', 17));
  themeButton.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  themeButton.title = dark ? 'Light mode' : 'Dark mode';
}

function updateBadges() {
  const unread = notifications.unreadCount();
  if (bellBadge) {
    bellBadge.hidden = unread === 0;
    bellBadge.textContent = String(unread);
  }
  if (clipboardBadge) {
    const count = clipboard.count();
    clipboardBadge.hidden = count === 0;
    clipboardBadge.textContent = String(count);
  }
  bellButton?.setAttribute('aria-label', unread > 0 ? `Notifications, ${unread} unread` : 'Notifications');
}

function updateActiveWindow() {
  const active = wm.active();
  const total = wm.list().length;
  const app = active ? appManager.get(active.appId) : null;

  if (appNameEl) appNameEl.textContent = active ? (app?.name || active.title) : 'Desktop';
  if (menusEl) {
    menusEl.replaceChildren(
      h('span', { class: 'statusbar__meta', text: total === 0 ? 'No windows open' : `${total} window${total === 1 ? '' : 's'}` })
    );
  }

  if (liveIcon) {
    liveIcon.replaceChildren(active ? appTile(active.appId, 18) : icon('start', 14));
  }
  if (liveText) {
    liveText.textContent = active ? active.title : 'Open launcher';
  }
  if (livePill) {
    livePill.setAttribute('aria-label', active ? `Active window: ${active.title}. Open window switcher.` : 'Open the launcher');
    livePill.classList.toggle('is-idle', !active);
  }
}

function openWindowSwitcher(anchor) {
  const windows = wm.list().sort((a, b) => b.z - a.z);
  if (windows.length === 0) {
    toggleLauncher();
    return;
  }
  const items = [{ heading: `${windows.length} open window${windows.length === 1 ? '' : 's'}` }];
  for (const win of windows) {
    const app = appManager.get(win.appId);
    items.push({
      label: win.minimized ? `${win.title} (minimised)` : win.title,
      iconName: app?.icon || 'window',
      checked: wm.activeId === win.id,
      action: () => wm.restore(win.id),
    });
  }
  items.push({ separator: true });
  items.push({ label: 'Minimise all', iconName: 'monitor', action: () => wm.minimizeAll() });
  items.push({ label: 'Open launcher', iconName: 'start', shortcut: 'Ctrl Space', action: () => toggleLauncher() });
  showMenu(items, { anchor, placement: 'bottom', align: 'center', trigger: anchor, label: 'Window switcher' });
}

export const statusBar = {
  init() {
    const bar = document.getElementById('statusbar');
    if (!bar) return;

    appNameEl = document.getElementById('statusbar-app-name');
    menusEl = document.getElementById('statusbar-menus');
    livePill = document.getElementById('live-pill');
    liveIcon = document.getElementById('live-pill-icon');
    liveText = document.getElementById('live-pill-text');
    tray = document.getElementById('statusbar-tray');
    clockButton = /** @type {HTMLButtonElement} */ (document.getElementById('statusbar-clock'));

    livePill?.addEventListener('click', () => openWindowSwitcher(livePill));

    if (tray) {
      themeButton = h('button', {
        class: 'tray-button',
        type: 'button',
        'aria-label': 'Switch theme',
        onclick: () => {
          settings.update({ theme: settings.resolvedTheme() === 'dark' ? 'light' : 'dark' });
        },
      });

      const quickButton = h('button', {
        class: 'tray-button',
        type: 'button',
        'aria-label': 'Quick settings',
        'aria-haspopup': 'dialog',
        'aria-expanded': 'false',
        title: 'Quick settings',
        onclick: () => togglePanel('quick', quickButton),
      }, icon('sliders', 17));

      clipboardButton = h('button', {
        class: 'tray-button',
        type: 'button',
        id: 'tray-clipboard',
        'aria-label': 'Clipboard Canvas',
        'aria-haspopup': 'dialog',
        'aria-expanded': 'false',
        title: 'Clipboard Canvas',
        onclick: () => togglePanel('clipboard', clipboardButton),
      }, icon('clipboard', 17));
      clipboardBadge = h('span', { class: 'tray-badge', hidden: true });
      clipboardButton.appendChild(clipboardBadge);

      bellButton = h('button', {
        class: 'tray-button',
        type: 'button',
        'aria-label': 'Notifications',
        'aria-haspopup': 'dialog',
        'aria-expanded': 'false',
        title: 'Notifications',
        onclick: () => togglePanel('calendar', bellButton),
      }, icon('bell', 17));
      bellBadge = h('span', { class: 'tray-badge tray-badge--accent', hidden: true });
      bellButton.appendChild(bellBadge);

      storageWarning = h('span', {
        class: 'tray-warning',
        hidden: !db.degraded,
        title: 'Storage problem — changes may not persist.',
        'aria-label': 'Storage problem',
      }, icon('info', 15));

      tray.append(themeButton, clipboardButton, bellButton, quickButton, storageWarning);

      bus.on(Events.STORAGE_DEGRADED, () => {
        if (storageWarning) storageWarning.hidden = false;
      });
    }

    clockButton?.addEventListener('click', () => togglePanel('calendar', clockButton));

    updateThemeButton();
    updateBadges();
    updateActiveWindow();
    updateClock();
    clockTimer = window.setInterval(updateClock, 1000);

    bus.on(Events.WINDOWS_CHANGED, updateActiveWindow);
    bus.on(Events.WINDOW_FOCUSED, updateActiveWindow);
    bus.on(Events.APP_LAUNCHED, updateActiveWindow);
    bus.on(Events.NOTIFICATIONS_CHANGED, updateBadges);
    bus.on(Events.CLIPBOARD_CHANGED, updateBadges);
    bus.on(Events.SETTINGS_CHANGED, ({ keys }) => {
      if (keys.includes('clock24h')) {
        lastTimeText = '';
        updateClock();
      }
      if (keys.includes('theme') || keys.includes('accent')) updateThemeButton();
    });
    bus.on(Events.THEME_CHANGED, updateThemeButton);
    bus.on(Events.STATUS_MESSAGE, ({ message }) => {
      const region = document.getElementById('live-region');
      if (region) region.textContent = message;
    });
    bus.on('notifications:open', () => {
      if (!panelsOpen()) togglePanel('calendar', clockButton || livePill);
      notifications.markAllRead();
    });
  },

  announce(message) {
    bus.emit(Events.STATUS_MESSAGE, { message });
  },

  dispose() {
    clearInterval(clockTimer);
  },
};
