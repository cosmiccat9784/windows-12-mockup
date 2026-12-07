// @ts-check
import { db } from '../core/database.js';
import { bus, Events } from '../core/eventBus.js';
import { clamp } from '../core/utils.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { appTile } from '../ui/appTile.js';
import { appManager } from '../services/appManager.js';
import { settings } from '../services/settingsService.js';
import { vfs } from '../services/virtualFileSystem.js';
import { notifications } from '../services/notificationService.js';
import { promptDialog } from '../services/dialogService.js';
import { showMenu } from './contextMenus.js';

const POSITIONS_KEY = 'desktopPositions';
const ICON_ORDER = ['explorer', 'notepad', 'terminal', 'settings', 'calculator'];

const TILE_SIZES = { small: 46, medium: 56, large: 66 };
const SPACING = { small: 92, medium: 106, large: 122 };

/** @type {Record<string, {x:number,y:number}>} */
let positions = {};
let widgetTimer = 0;
let refreshing = false;

/**
 * @param {string} appId
 * @param {any} meta
 * @param {number} index
 * @param {HTMLDivElement} container
 */
function createIcon(appId, meta, index, container) {
  const tile = TILE_SIZES[settings.get('iconSize')] || TILE_SIZES.medium;
  const spacing = SPACING[settings.get('iconSize')] || SPACING.medium;
  const position = positions[appId] || { x: 26, y: 72 + index * spacing };
  positions[appId] = position;

  const button = h('button', {
    class: 'desk-icon',
    type: 'button',
    'aria-label': `${meta.name}. Double-click or press Enter to open.`,
    dataset: { app: appId },
    style: { transform: `translate3d(${position.x}px, ${position.y}px, 0)` },
    oncontextmenu: (event) => {
      event.preventDefault();
      selectIcon(appId, container);
      showMenu([
        { label: 'Open', iconName: 'external', action: () => appManager.launch(appId) },
        { label: 'Open a new window', iconName: 'plus', disabled: Boolean(meta.singleInstance), action: () => appManager.launch(appId) },
        { separator: true },
        {
          label: 'Reset icon positions',
          iconName: 'layout',
          action: () => resetPositions(container),
        },
      ], { x: event.clientX, y: event.clientY, trigger: button });
    },
    onclick: () => {
      selectIcon(appId, container);
    },
    ondblclick: () => {
      appManager.launch(appId);
    },
    onkeydown: (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        appManager.launch(appId);
      } else if (event.key === 'Shift+F10' || event.key === 'ContextMenu') {
        event.preventDefault();
        const rect = button.getBoundingClientRect();
        showMenu([
          { label: 'Open', iconName: 'external', action: () => appManager.launch(appId) },
          { separator: true },
          { label: 'Reset icon positions', iconName: 'layout', action: () => resetPositions(container) },
        ], { x: rect.right, y: rect.top, trigger: button });
      } else if (['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key)) {
        event.preventDefault();
        const icons = [...container.querySelectorAll('.desk-icon')];
        const current = icons.indexOf(button);
        const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
        const next = icons[(current + delta + icons.length) % icons.length];
        if (next instanceof HTMLElement) {
          next.focus();
          selectIcon(next.dataset.app || '', container);
        }
      }
    },
  },
    h('span', { class: 'desk-icon__tile' }, appTile(appId, tile)),
    h('span', { class: 'desk-icon__label', text: meta.name })
  );

  wireDrag(button, appId, container);
  return button;
}

/**
 * @param {HTMLButtonElement} button
 * @param {string} appId
 * @param {HTMLDivElement} container
 */
function wireDrag(button, appId, container) {
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    selectIcon(appId, container);
    const start = { x: event.clientX, y: event.clientY, ox: positions[appId].x, oy: positions[appId].y };
    let moved = false;
    try { button.setPointerCapture(event.pointerId); } catch { /* pointer capture is optional */ }

    /** @param {PointerEvent} move */
    const onMove = (move) => {
      const dx = move.clientX - start.x;
      const dy = move.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      button.classList.add('is-dragging');
      positions[appId] = {
        x: clamp(start.ox + dx, 8, Math.max(8, window.innerWidth - 96)),
        y: clamp(start.oy + dy, 52, Math.max(52, window.innerHeight - 140)),
      };
      button.style.transform = `translate3d(${positions[appId].x}px, ${positions[appId].y}px, 0)`;
    };

    /** @param {PointerEvent} end */
    const onUp = (end) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      button.classList.remove('is-dragging');
      try { button.releasePointerCapture(end.pointerId); } catch { /* ignore */ }
      if (moved) {
        db.setKV(POSITIONS_KEY, positions);
        button.blur();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

/** @param {string} appId @param {HTMLDivElement} container */
function selectIcon(appId, container) {
  for (const el of container.querySelectorAll('.desk-icon')) {
    const selected = el === container.querySelector(`[data-app="${appId}"]`);
    el.classList.toggle('is-selected', selected);
  }
}

function deselectAll() {
  for (const el of document.querySelectorAll('.desk-icon.is-selected')) {
    el.classList.remove('is-selected');
  }
}

/** @param {HTMLDivElement} container */
function resetPositions(container) {
  positions = {};
  db.setKV(POSITIONS_KEY, positions);
  renderIcons(container);
  notifications.notify({ title: 'Icons rearranged', body: 'Desktop shortcuts are back in their default grid.', appId: 'system', timeout: 2600 });
}

/** @param {HTMLDivElement} container */
function renderIcons(container) {
  const apps = ICON_ORDER.filter((id) => appManager.get(id));
  if (!settings.get('showDesktopIcons')) {
    container.replaceChildren();
    return;
  }
  container.replaceChildren(
    ...apps.map((appId, index) => createIcon(appId, appManager.get(appId), index, container))
  );
}

/** @param {string} value */
function greeting(value) {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return `${part}, ${value}`;
}

function tickWidget() {
  const widget = document.getElementById('clock-widget');
  if (!widget) return;
  const now = new Date();
  const use24 = settings.get('clock24h');
  const time = now.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: !use24,
  });
  const timeEl = document.getElementById('widget-time');
  const dateEl = document.getElementById('widget-date');
  const greetingEl = document.getElementById('widget-greeting');
  if (timeEl) timeEl.textContent = time;
  if (dateEl) dateEl.textContent = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  if (greetingEl) greetingEl.textContent = greeting(settings.get('user')?.name || 'there');
  widget.hidden = !settings.get('showClockWidget');
}

export const desktop = {
  async init() {
    const container = document.getElementById('desktop-icons');
    const workspace = document.getElementById('workspace');
    if (!(container instanceof HTMLDivElement) || !workspace) return;

    container.setAttribute('role', 'group');
    const saved = await db.getKV(POSITIONS_KEY, {});
    positions = saved && typeof saved === 'object' ? saved : {};

    renderIcons(container);
    tickWidget();
    widgetTimer = window.setInterval(tickWidget, 1000);

    // Blank-desktop interactions.
    workspace.addEventListener('pointerdown', (event) => {
      const target = /** @type {HTMLElement} */ (event.target);
      if (!target.closest('.desk-icon') && !target.closest('.window')) {
        deselectAll();
      }
    });

    workspace.addEventListener('contextmenu', (event) => {
      const target = /** @type {HTMLElement} */ (event.target);
      if (target.closest('.desk-icon')) return; // handled per-icon
      if (target.closest('.window')) return;
      event.preventDefault();
      showMenu([
        {
          label: 'New note',
          iconName: 'file-plus',
          action: () => appManager.launch('notepad'),
        },
        {
          label: 'New folder on Desktop',
          iconName: 'folder-plus',
          action: async () => {
            const name = await promptDialog({
              title: 'New folder',
              message: 'This folder is created inside Desktop in the virtual filesystem.',
              label: 'Folder name',
              value: 'New folder',
              confirmText: 'Create',
              validate: (value) => {
                try { vfs.validateName(vfs.get('n_desktop') ? 'n_desktop' : ROOT_ID, value); return null; } catch (err) { return /** @type {Error} */ (err).message; }
              },
            });
            if (!name) return;
            try {
              await vfs.create({ parentId: vfs.get('n_desktop') ? 'n_desktop' : ROOT_ID, name, type: 'folder' });
              notifications.notify({ title: 'Folder created', body: `Desktop › ${name}`, appId: 'explorer', iconName: 'folder', timeout: 2800 });
            } catch (err) {
              notifications.notify({ title: 'Could not create folder', body: err instanceof Error ? err.message : String(err), appId: 'explorer', iconName: 'folder' });
            }
          },
        },
        { separator: true },
        {
          label: 'Change wallpaper',
          iconName: 'image',
          action: () => appManager.launch('settings', { section: 'personalisation' }),
        },
        {
          label: 'Personalise',
          iconName: 'palette',
          action: () => appManager.launch('settings', { section: 'personalisation' }),
        },
        {
          label: 'Display settings',
          iconName: 'monitor',
          action: () => appManager.launch('settings', { section: 'display' }),
        },
        { separator: true },
        {
          label: 'Refresh desktop',
          iconName: 'refresh',
          action: async () => {
            if (refreshing) return;
            refreshing = true;
            container.classList.add('is-refreshing');
            const latest = await db.getKV(POSITIONS_KEY, positions);
            positions = latest && typeof latest === 'object' ? latest : positions;
            renderIcons(container);
            window.setTimeout(() => {
              container.classList.remove('is-refreshing');
              refreshing = false;
            }, 420);
          },
        },
        {
          label: 'Arrange icons',
          iconName: 'layout',
          action: () => resetPositions(container),
        },
      ], { x: event.clientX, y: event.clientY });
    });

    // Keep icons reachable after viewport changes.
    let resizeFrame = 0;
    window.addEventListener('resize', () => {
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        const width = window.innerWidth;
        const height = window.innerHeight;
        for (const [appId, position] of Object.entries(positions)) {
          position.x = clamp(position.x, 8, Math.max(8, width - 96));
          position.y = clamp(position.y, 52, Math.max(52, height - 140));
          const el = container.querySelector(`[data-app="${appId}"]`);
          if (el instanceof HTMLElement) {
            el.style.transform = `translate3d(${position.x}px, ${position.y}px, 0)`;
          }
        }
      });
    });

    bus.on(Events.SETTINGS_CHANGED, ({ keys }) => {
      if (keys.includes('showDesktopIcons') || keys.includes('iconSize')) {
        renderIcons(container);
      }
      if (keys.includes('showClockWidget') || keys.includes('clock24h') || keys.includes('user')) {
        tickWidget();
      }
    });

    bus.on(Events.WINDOW_FOCUSED, () => deselectAll());
  },

  renderIcons() {
    const container = document.getElementById('desktop-icons');
    if (container instanceof HTMLElement) renderIcons(container);
  },

  dispose() {
    clearInterval(widgetTimer);
  },
};
