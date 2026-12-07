// @ts-check
import { bus, Events } from '../core/eventBus.js';
import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { appTile } from '../ui/appTile.js';
import { formatBytes, relativeTime, escapeRegExp, trapFocus } from '../core/utils.js';
import { appManager } from '../services/appManager.js';
import { vfs } from '../services/virtualFileSystem.js';
import { settings } from '../services/settingsService.js';
import { clipboard } from '../services/clipboardService.js';
import { closePanel, togglePanel } from './panels.js';
import { showMenu } from './contextMenus.js';
import { showLockScreen } from './lockScreen.js';

/** @type {HTMLElement | null} */
let launcher = null;
/** @type {HTMLInputElement | null} */
let searchInput = null;
/** @type {HTMLElement | null} */
let bodyHost = null;
let isOpen = false;
/** @type {HTMLElement | null} */
let previousFocus = null;
/** @type {AbortController | null} */
let controller = null;
/** @type {(() => void) | null} */
let releaseTrap = null;

const QUICK_ACTIONS = [
  { id: 'note', label: 'New note', description: 'Start writing', iconName: 'file-plus', keywords: 'note notepad write document', run: () => appManager.launch('notepad') },
  { id: 'terminal', label: 'Terminal', description: 'Open a shell', iconName: 'terminal', keywords: 'terminal shell command console', run: () => appManager.launch('terminal') },
  { id: 'personalise', label: 'Personalise', description: 'Theme, wallpaper, accent', iconName: 'palette', keywords: 'settings theme wallpaper colour color accent personalise personalize', run: () => appManager.launch('settings', { section: 'personalisation' }) },
  { id: 'clipboard', label: 'Clipboard', description: 'Recent copies', iconName: 'clipboard', keywords: 'clipboard canvas copy history', run: () => togglePanel('clipboard', document.getElementById('tray-clipboard') || document.getElementById('start-launcher')) },
];

/**
 * @param {string} text
 * @param {string} query
 */
function highlighted(text, query) {
  const fragment = document.createDocumentFragment();
  if (!query) {
    fragment.appendChild(document.createTextNode(text));
    return fragment;
  }
  const regex = new RegExp(`(${escapeRegExp(query)})`, 'ig');
  const parts = text.split(regex);
  for (const part of parts) {
    if (!part) continue;
    if (part.toLowerCase() === query.toLowerCase()) fragment.appendChild(h('mark', { text: part }));
    else fragment.appendChild(document.createTextNode(part));
  }
  return fragment;
}

function section(title, meta, content, className = '') {
  return h('section', { class: `launcher__section ${className}`.trim() },
    h('div', { class: 'launcher__section-head' },
      h('h2', { class: 'launcher__section-title', text: title }),
      meta ? h('span', { class: 'launcher__section-meta', text: meta }) : null
    ),
    content
  );
}

function emptyState(title, hint) {
  return h('div', { class: 'launcher__empty' },
    h('span', { class: 'launcher__empty-icon' }, icon('search', 22)),
    h('p', { text: title }),
    h('span', { text: hint })
  );
}

function buildPinned(query = '') {
  const apps = appManager.list();
  const grid = h('div', { class: 'pin-grid' });
  for (const app of apps) {
    const button = h('button', {
      class: 'pin',
      type: 'button',
      dataset: { app: app.id },
      'aria-label': `Open ${app.name}`,
      onclick: () => { closeLauncher(); appManager.launch(app.id); },
      onkeydown: (event) => {
        const pins = [...grid.querySelectorAll('.pin')];
        const index = pins.indexOf(button);
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          const delta = event.key === 'ArrowRight' ? 1 : -1;
          /** @type {HTMLElement} */ (pins[(index + delta + pins.length) % pins.length]).focus();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 4;
          const delta = event.key === 'ArrowDown' ? columns : -columns;
          const next = pins[index + delta];
          if (next) /** @type {HTMLElement} */ (next).focus();
          else if (event.key === 'ArrowUp') searchInput?.focus();
        }
      },
    },
      appTile(app.id, 44),
      h('span', { class: 'pin__name' }, highlighted(app.name, query))
    );
    grid.appendChild(button);
  }
  return grid;
}

function buildRecents() {
  const recents = appManager.getRecents().slice(0, 5);
  if (recents.length === 0) return null;
  const row = h('div', { class: 'recent-apps' });
  for (const entry of recents) {
    const app = appManager.get(entry.appId);
    if (!app) continue;
    row.appendChild(h('button', {
      class: 'recent-app',
      type: 'button',
      'aria-label': `Open ${app.name}`,
      onclick: () => { closeLauncher(); appManager.launch(app.id); },
    },
      appTile(app.id, 28),
      h('span', { class: 'recent-app__body' },
        h('span', { class: 'recent-app__name', text: app.name }),
        h('span', { class: 'recent-app__time', text: relativeTime(entry.at) })
      )
    ));
  }
  return section('Recently used', '', row);
}

function buildRecentFiles() {
  const files = vfs.textFiles().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5);
  if (files.length === 0) return null;
  const list = h('div', { class: 'recent-files' });
  for (const file of files) {
    const path = vfs.pathString(file.id);
    list.appendChild(h('button', {
      class: 'recent-file',
      type: 'button',
      'aria-label': `Open ${file.name} in Notepad`,
      onclick: () => { closeLauncher(); appManager.launch('notepad', { fileId: file.id }); },
    },
      h('span', { class: 'recent-file__icon' }, icon(file.ext === 'md' ? 'file-text' : 'file', 17)),
      h('span', { class: 'recent-file__body' },
        h('span', { class: 'recent-file__name', text: file.name }),
        h('span', { class: 'recent-file__path', text: path })
      ),
      h('span', { class: 'recent-file__meta', text: `${formatBytes(file.size)} · ${relativeTime(file.updatedAt)}` })
    ));
  }
  return section('Pick up where you left off', '', list);
}

function buildQuickActions(query = '') {
  const grid = h('div', { class: 'quick-actions' });
  for (const action of QUICK_ACTIONS) {
    grid.appendChild(h('button', {
      class: 'quick-action',
      type: 'button',
      'aria-label': `${action.label} — ${action.description}`,
      onclick: () => { closeLauncher(); action.run(); },
    },
      h('span', { class: 'quick-action__icon' }, icon(action.iconName, 18)),
      h('span', { class: 'quick-action__body' },
        h('span', { class: 'quick-action__label' }, highlighted(action.label, query)),
        h('span', { class: 'quick-action__desc', text: action.description })
      )
    ));
  }
  return section('Quick actions', '', grid);
}

function buildSearchResults(query) {
  const value = query.trim();
  const term = value.toLowerCase();
  if (!term) return null;

  const apps = appManager.list().filter((app) => app.name.toLowerCase().includes(term));
  const files = vfs.search(value).slice(0, 8);
  const actions = QUICK_ACTIONS.filter((action) => `${action.label} ${action.keywords}`.toLowerCase().includes(term));

  if (apps.length === 0 && files.length === 0 && actions.length === 0) {
    return emptyState(`No matches for “${value}”`, 'Try an app name, a file, or an action like “wallpaper”.');
  }

  const fragment = document.createDocumentFragment();

  if (apps.length > 0) {
    const grid = h('div', { class: 'pin-grid pin-grid--results' });
    for (const app of apps) {
      grid.appendChild(h('button', {
        class: 'pin',
        type: 'button',
        onclick: () => { closeLauncher(); appManager.launch(app.id); },
      }, appTile(app.id, 44), h('span', { class: 'pin__name' }, highlighted(app.name, value))));
    }
    fragment.appendChild(section('Apps', `${apps.length}`, grid));
  }

  if (actions.length > 0) {
    const list = h('div', { class: 'launcher-results' });
    for (const action of actions) {
      list.appendChild(h('button', {
        class: 'launcher-result',
        type: 'button',
        onclick: () => { closeLauncher(); action.run(); },
      },
        h('span', { class: 'launcher-result__icon' }, icon(action.iconName, 17)),
        h('span', { class: 'launcher-result__body' },
          h('span', { class: 'launcher-result__name' }, highlighted(action.label, value)),
          h('span', { class: 'launcher-result__meta', text: action.description })
        ),
        h('span', { class: 'launcher-result__type', text: 'Action' })
      ));
    }
    fragment.appendChild(section('Actions', `${actions.length}`, list));
  }

  if (files.length > 0) {
    const list = h('div', { class: 'launcher-results' });
    for (const file of files) {
      list.appendChild(h('button', {
        class: 'launcher-result',
        type: 'button',
        onclick: () => { closeLauncher(); appManager.launch('notepad', { fileId: file.id }); },
      },
        h('span', { class: 'launcher-result__icon' }, icon(file.type === 'folder' ? 'folder' : 'file-text', 17)),
        h('span', { class: 'launcher-result__body' },
          h('span', { class: 'launcher-result__name' }, highlighted(file.name, value)),
          h('span', { class: 'launcher-result__meta', text: file.path })
        ),
        h('span', { class: 'launcher-result__type', text: file.type === 'folder' ? 'Folder' : 'File' })
      ));
    }
    fragment.appendChild(section('Files', `${files.length}`, list));
  }

  return fragment;
}

function renderBody() {
  if (!bodyHost) return;
  const query = searchInput?.value || '';
  clear(bodyHost);

  if (query.trim()) {
    const results = buildSearchResults(query);
    if (results) bodyHost.appendChild(results);
    return;
  }

  bodyHost.append(
    section('Pinned', `${appManager.list().length} apps`, buildPinned())
  );

  const recents = buildRecents();
  if (recents) bodyHost.appendChild(recents);

  const files = buildRecentFiles();
  if (files) bodyHost.appendChild(files);

  bodyHost.appendChild(buildQuickActions());
}

export function isLauncherOpen() {
  return isOpen;
}

/**
 * @param {{ focusSearch?: boolean }} [options]
 */
export function openLauncher({ focusSearch = true } = {}) {
  if (!launcher) return;
  if (isOpen) {
    if (focusSearch) searchInput?.focus();
    return;
  }
  closePanel();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  isOpen = true;
  launcher.hidden = false;
  document.body.classList.add('launcher-open');

  controller = new AbortController();
  const { signal } = controller;

  renderBody();
  // Apply the open state synchronously. rAF can be throttled in background
  // tabs, and scheduling it here also raced with a fast close.
  void launcher.offsetWidth;
  launcher.classList.add('is-open');
  if (focusSearch) {
    searchInput?.focus();
    searchInput?.select();
  }

  bus.emit(Events.START_OPENED, {});
  const dockStart = document.getElementById('dock-start');
  dockStart?.setAttribute('aria-expanded', 'true');

  const onPointerDown = (event) => {
    const target = /** @type {Node} */ (event.target);
    if (launcher?.contains(target)) return;
    if (/** @type {HTMLElement} */ (target).closest?.('#dock')) return;
    closeLauncher();
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeLauncher({ restoreFocus: true });
      return;
    }
    if (event.key === 'ArrowDown' && document.activeElement === searchInput) {
      const first = launcher?.querySelector('.pin, .launcher-result, .quick-action, .recent-file, .recent-app');
      if (first instanceof HTMLElement) {
        event.preventDefault();
        first.focus();
      }
    }
    if (event.key === 'Enter' && document.activeElement === searchInput) {
      const first = launcher?.querySelector('.pin, .launcher-result');
      if (first instanceof HTMLElement) {
        event.preventDefault();
        first.click();
      }
    }
  };

  window.setTimeout(() => {
    if (!isOpen) return;
    document.addEventListener('pointerdown', onPointerDown, { capture: true, signal });
    document.addEventListener('keydown', onKeyDown, { signal });
  }, 0);

  releaseTrap = trapFocus(launcher);
}

/**
 * @param {{ restoreFocus?: boolean }} [options]
 */
export function closeLauncher({ restoreFocus = true } = {}) {
  if (!isOpen || !launcher) return;
  isOpen = false;
  controller?.abort();
  controller = null;
  releaseTrap?.();
  releaseTrap = null;
  launcher.classList.remove('is-open');
  document.body.classList.remove('launcher-open');
  window.setTimeout(() => {
    if (!isOpen && launcher) launcher.hidden = true;
  }, 170);
  if (searchInput) searchInput.value = '';
  bus.emit(Events.START_CLOSED, {});
  document.getElementById('dock-start')?.setAttribute('aria-expanded', 'false');
  if (restoreFocus && previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  previousFocus = null;
}

/** @param {{ focusSearch?: boolean }} [options] */
export function toggleLauncher(options = {}) {
  if (isOpen) closeLauncher();
  else openLauncher(options);
}

export const startMenu = {
  init() {
    const el = document.getElementById('start-launcher');
    if (!el) return;
    launcher = el;
    launcher.setAttribute('role', 'dialog');
    launcher.setAttribute('aria-modal', 'true');
    launcher.setAttribute('aria-label', 'Start launcher');

    searchInput = h('input', {
      class: 'launcher__input',
      type: 'search',
      placeholder: 'Search apps, files and actions',
      'aria-label': 'Search apps, files and actions',
      autocomplete: 'off',
      spellcheck: 'false',
      oninput: () => renderBody(),
    });

    bodyHost = h('div', { class: 'launcher__body' });

    const user = settings.get('user') || { name: 'Arlo', initials: 'AT' };
    const avatar = h('span', { class: 'launcher__avatar', 'aria-hidden': 'true', text: user.initials || 'AT' });

    const powerButton = h('button', {
      class: 'icon-btn launcher__footer-button',
      type: 'button',
      'aria-label': 'Power options',
      'aria-haspopup': 'menu',
      onclick: () => {
        showMenu([
          { label: 'Lock screen', iconName: 'lock', action: () => { closeLauncher(); showLockScreen(); } },
          { label: 'Restart desktop', iconName: 'refresh', action: () => window.location.reload() },
          { separator: true },
          { label: 'Close all windows', iconName: 'window', danger: true, action: async () => { await appManager.closeAll(); } },
          { label: 'Open Settings', iconName: 'settings', action: () => { closeLauncher(); appManager.launch('settings'); } },
        ], { anchor: powerButton, placement: 'top', align: 'end', trigger: powerButton, label: 'Power options' });
      },
    }, icon('power', 17));

    const panel = h('div', { class: 'launcher__panel' },
      h('div', { class: 'launcher__search' },
        h('span', { class: 'launcher__search-icon' }, icon('search', 18)),
        searchInput,
        h('span', { class: 'launcher__esc', 'aria-hidden': 'true' }, h('kbd', { text: 'Esc' }))
      ),
      bodyHost,
      h('div', { class: 'launcher__footer' },
        h('div', { class: 'launcher__user' },
          avatar,
          h('div', { class: 'launcher__user-body' },
            h('span', { class: 'launcher__user-name', text: user.name || 'Arlo' }),
            h('span', { class: 'launcher__user-meta', text: 'Local profile · Project Horizon' })
          )
        ),
        h('div', { class: 'launcher__footer-actions' },
          h('button', {
            class: 'icon-btn launcher__footer-button',
            type: 'button',
            'aria-label': 'Open settings',
            onclick: () => { closeLauncher(); appManager.launch('settings'); },
          }, icon('settings', 17)),
          powerButton
        )
      )
    );

    launcher.appendChild(panel);

    // Close the launcher when the desktop or a window is clicked.
    document.getElementById('workspace')?.addEventListener('pointerdown', () => {
      if (isOpen) closeLauncher();
    });

    bus.on(Events.VFS_CHANGED, () => { if (isOpen) renderBody(); });
    bus.on(Events.APP_LAUNCHED, () => { if (isOpen) closeLauncher({ restoreFocus: false }); });
    bus.on(Events.START_CLOSED, () => {
      document.getElementById('dock-start')?.setAttribute('aria-expanded', 'false');
    });
  },
  open: openLauncher,
  close: closeLauncher,
  toggle: toggleLauncher,
};
