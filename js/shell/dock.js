// @ts-check
import { bus, Events } from '../core/eventBus.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { appTile, APP_META } from '../ui/appTile.js';
import { wm, appManager } from '../services/appManager.js';
import { settings } from '../services/settingsService.js';
import { clipboard } from '../services/clipboardService.js';
import { showMenu } from './contextMenus.js';
import { toggleLauncher } from './startMenu.js';
import { togglePanel } from './panels.js';

const PINNED = ['explorer', 'notepad', 'terminal', 'settings', 'calculator'];

/** @type {Map<string, HTMLButtonElement>} */
const appButtons = new Map();
let appSlot = /** @type {HTMLElement | null} */ (null);
let showDesktopButton = /** @type {HTMLButtonElement | null} */ (null);
let clipboardButton = /** @type {HTMLButtonElement | null} */ (null);
let clipboardBadge = /** @type {HTMLElement | null} */ (null);
let dockEl = /** @type {HTMLElement | null} */ (null);
let pointerInside = false;

function buildAppButton(appId) {
  const meta = appManager.get(appId) || APP_META[appId] || { name: appId };
  const badge = h('span', { class: 'dock__badge', hidden: true });
  const button = h('button', {
    class: 'dock__item dock__app',
    type: 'button',
    dataset: { app: appId },
    'aria-label': meta.name,
    oncontextmenu: (event) => {
      event.preventDefault();
      openAppMenu(appId, button);
    },
    onclick: () => activateApp(appId),
  },
    h('span', { class: 'dock__tile' }, appTile(appId, 40), badge),
    h('span', { class: 'dock__dot', 'aria-hidden': 'true' }),
    h('span', { class: 'dock__label', 'aria-hidden': 'true', text: meta.name })
  );
  appButtons.set(appId, button);
  return button;
}

function activateApp(appId) {
  const windows = wm.getByApp(appId);
  if (windows.length === 0) {
    appManager.launch(appId);
    return;
  }
  const active = wm.active();
  if (active && active.appId === appId) {
    wm.minimize(active.id);
    return;
  }
  const visible = windows.filter((win) => !win.minimized);
  const target = (visible.length > 0 ? visible : windows).sort((a, b) => a.z - b.z).pop();
  if (target) wm.restore(target.id);
}

/**
 * @param {string} appId
 * @param {HTMLElement} anchor
 */
function openAppMenu(appId, anchor) {
  const meta = appManager.get(appId) || APP_META[appId] || { name: appId };
  const windows = wm.getByApp(appId);
  const items = [{ heading: meta.name }];
  for (const win of windows.sort((a, b) => b.z - a.z)) {
    const app = appManager.get(win.appId);
    items.push({
      label: win.minimized ? `${win.title} (minimised)` : win.title,
      iconName: app?.icon || 'window',
      checked: wm.activeId === win.id,
      action: () => wm.restore(win.id),
    });
  }
  if (windows.length === 0) {
    items.push({ label: 'Not running', disabled: true });
  }
  items.push({ separator: true });
  if (!meta.singleInstance) {
    items.push({ label: 'New window', iconName: 'plus', action: () => appManager.launch(appId) });
  }
  if (windows.length > 0) {
    items.push({
      label: windows.length > 1 ? 'Close all windows' : 'Close window',
      iconName: 'close',
      danger: true,
      action: async () => {
        for (const win of wm.getByApp(appId)) await wm.close(win.id, { force: true });
      },
    });
  }
  showMenu(items, { anchor, placement: 'top', align: 'center', label: `${meta.name} menu`, trigger: anchor });
}

/** Reconcile the dock with the live window list. */
function sync() {
  if (!appSlot || !dockEl) return;
  const running = [...new Set(wm.list().map((win) => win.appId))];
  const order = [...PINNED, ...running.filter((appId) => !PINNED.includes(appId))];
  const activeWindow = wm.active();

  for (const appId of order) {
    let button = appButtons.get(appId);
    if (!button) button = buildAppButton(appId);
    if (button.parentElement !== appSlot) appSlot.appendChild(button);
  }

  for (const [appId, button] of appButtons) {
    if (!order.includes(appId)) {
      button.remove();
      appButtons.delete(appId);
    }
  }

  // Keep DOM order matching the desired order.
  for (const appId of order) {
    const button = appButtons.get(appId);
    if (button) appSlot.appendChild(button);
  }

  const total = wm.list().length;
  const allMinimised = total > 0 && wm.list().every((win) => win.minimized);
  dockEl.classList.toggle('is-desktop-shown', allMinimised);

  for (const [appId, button] of appButtons) {
    const windows = wm.getByApp(appId);
    const isActive = Boolean(activeWindow && activeWindow.appId === appId && !activeWindow.minimized);
    button.classList.toggle('is-running', windows.length > 0);
    button.classList.toggle('is-active', isActive);
    const meta = appManager.get(appId) || APP_META[appId] || { name: appId };
    button.setAttribute(
      'aria-label',
      `${meta.name}${windows.length ? `, ${windows.length} window${windows.length === 1 ? '' : 's'}` : ', not running'}${isActive ? ', active' : ''}`
    );
    const badge = button.querySelector('.dock__badge');
    if (badge instanceof HTMLElement) {
      badge.hidden = windows.length < 2;
      badge.textContent = String(windows.length);
    }
  }

  if (showDesktopButton) {
    showDesktopButton.setAttribute('aria-label', allMinimised ? 'Restore windows' : 'Show desktop');
    showDesktopButton.setAttribute('title', allMinimised ? 'Restore windows' : 'Show desktop');
    showDesktopButton.classList.toggle('is-active', allMinimised);
  }
  updateClipboardBadge();
}

function updateClipboardBadge() {
  if (!clipboardBadge) return;
  const count = clipboard.count();
  clipboardBadge.hidden = count === 0;
  clipboardBadge.textContent = String(count);
}

/** Damped magnification, disabled for reduced motion or when turned off. */
function magnify(event) {
  if (!settings.get('magnification') || settings.get('reducedMotion')) return;
  const buttons = [...appButtons.values()];
  for (const button of buttons) {
    const rect = button.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const distance = Math.abs(event.clientX - center);
    const scale = 1 + Math.max(0, 0.2 * (1 - distance / 190));
    button.style.setProperty('--dock-scale', scale.toFixed(3));
    button.style.setProperty('--dock-lift', `${((scale - 1) * -14).toFixed(1)}px`);
  }
}

function resetMagnification() {
  for (const button of appButtons.values()) {
    button.style.removeProperty('--dock-scale');
    button.style.removeProperty('--dock-lift');
  }
}

export const dock = {
  init() {
    const el = document.getElementById('dock');
    if (!el) return;
    dockEl = el;

    const startButton = h('button', {
      class: 'dock__item dock__item--start',
      type: 'button',
      id: 'dock-start',
      'aria-label': 'Open start launcher',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      onclick: () => toggleLauncher(),
    },
      h('span', { class: 'dock__tile dock__tile--start' }, icon('start', 22)),
      h('span', { class: 'dock__label', 'aria-hidden': 'true', text: 'Start' })
    );

    const searchButton = h('button', {
      class: 'dock__item dock__item--search',
      type: 'button',
      id: 'dock-search',
      'aria-label': 'Search apps and files',
      onclick: () => toggleLauncher({ focusSearch: true }),
    },
      h('span', { class: 'dock__tile dock__tile--glass' }, icon('search', 19)),
      h('span', { class: 'dock__label', 'aria-hidden': 'true', text: 'Search' })
    );

    appSlot = h('div', { class: 'dock__apps' });

    clipboardButton = h('button', {
      class: 'dock__item dock__item--utility',
      type: 'button',
      'aria-label': 'Open Clipboard Canvas',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      onclick: () => togglePanel('clipboard', clipboardButton),
    },
      h('span', { class: 'dock__tile dock__tile--glass' }, icon('clipboard', 18)),
      h('span', { class: 'dock__badge dock__badge--utility', hidden: true, ref: (node) => { clipboardBadge = node; } }),
      h('span', { class: 'dock__label', 'aria-hidden': 'true', text: 'Clipboard' })
    );

    showDesktopButton = h('button', {
      class: 'dock__show',
      type: 'button',
      'aria-label': 'Show desktop',
      title: 'Show desktop',
      onclick: () => {
        const total = wm.list().length;
        if (total === 0) return;
        if (wm.list().every((win) => win.minimized)) wm.restoreAll();
        else wm.minimizeAll();
      },
    }, h('span', { class: 'dock__show-line' }));

    el.append(
      startButton,
      searchButton,
      h('span', { class: 'dock__divider', 'aria-hidden': 'true' }),
      appSlot,
      h('span', { class: 'dock__divider', 'aria-hidden': 'true' }),
      clipboardButton,
      showDesktopButton
    );

    el.addEventListener('pointermove', magnify);
    el.addEventListener('pointerleave', () => {
      pointerInside = false;
      resetMagnification();
    });
    el.addEventListener('pointerenter', () => { pointerInside = true; });

    el.addEventListener('contextmenu', (event) => {
      if (/** @type {HTMLElement} */ (event.target).closest('.dock__app')) return;
      if (/** @type {HTMLElement} */ (event.target).closest('button')) return;
      event.preventDefault();
      showMenu([
        { label: 'Show desktop', iconName: 'monitor', action: () => wm.minimizeAll() },
        { label: 'Restore windows', iconName: 'window', action: () => wm.restoreAll() },
        { separator: true },
        { label: 'Dock settings', iconName: 'sliders', action: () => appManager.launch('settings', { section: 'personalisation' }) },
        { label: 'About Project Horizon', iconName: 'info', action: () => appManager.launch('settings', { section: 'system' }) },
      ], { x: event.clientX, y: event.clientY });
    });

    bus.on(Events.WINDOWS_CHANGED, sync);
    bus.on(Events.APP_LAUNCHED, sync);
    bus.on(Events.CLIPBOARD_CHANGED, updateClipboardBadge);
    bus.on(Events.SETTINGS_CHANGED, ({ keys }) => {
      if (keys.includes('magnification') || keys.includes('reducedMotion')) resetMagnification();
    });

    sync();
  },

  setLauncherOpen(open) {
    const start = document.getElementById('dock-start');
    start?.setAttribute('aria-expanded', String(open));
    document.getElementById('dock-search')?.setAttribute('aria-expanded', String(open));
  },

  sync,
};
