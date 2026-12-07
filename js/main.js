// @ts-check
/**
 * Project Horizon — boot sequence and global wiring.
 *
 * Boot order matters: storage first, then services, then shell components,
 * then the previous session. Nothing renders until the data layer is ready,
 * so a restored desktop appears in one pass rather than popping in.
 */
import { db } from './core/database.js';
import { bus, Events } from './core/eventBus.js';
import { sleep } from './core/utils.js';
import { settings } from './services/settingsService.js';
import { vfs } from './services/virtualFileSystem.js';
import { clipboard } from './services/clipboardService.js';
import { notifications } from './services/notificationService.js';
import { appManager, wm } from './services/appManager.js';
import { desktop } from './shell/desktop.js';
import { dock } from './shell/dock.js';
import { statusBar } from './shell/statusBar.js';
import { startMenu, toggleLauncher, isLauncherOpen } from './shell/startMenu.js';
import { togglePanel, closePanel } from './shell/panels.js';

const bootProgress = document.getElementById('boot-progress');
const bootScreen = document.getElementById('boot');

/** @param {number} percent */
function progress(percent) {
  if (bootProgress instanceof HTMLElement) bootProgress.style.width = `${percent}%`;
}

/** @param {unknown} error */
function bootFailed(error) {
  console.error('[horizon] boot failed', error);
  if (!bootScreen) return;
  bootScreen.classList.add('is-error');
  bootScreen.replaceChildren(
    (() => {
      const wrapper = document.createElement('div');
      wrapper.className = 'boot__error';
      const title = document.createElement('h1');
      title.textContent = 'Project Horizon could not start';
      const message = document.createElement('p');
      message.textContent = error instanceof Error ? error.message : String(error);
      const hint = document.createElement('p');
      hint.className = 'boot__hint';
      hint.textContent = 'Try reloading. If the problem continues, your browser may be blocking IndexedDB.';
      const button = document.createElement('button');
      button.className = 'btn btn--primary';
      button.type = 'button';
      button.textContent = 'Reload';
      button.addEventListener('click', () => window.location.reload());
      wrapper.append(title, message, hint, button);
      return wrapper;
    })()
  );
}

/** @param {string} selector */
function required(selector) {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`Desktop markup is missing ${selector}`);
  return el;
}

function installBrightnessOverlay() {
  if (document.getElementById('screen-dim')) return;
  const overlay = document.createElement('div');
  overlay.id = 'screen-dim';
  overlay.className = 'screen-dim';
  overlay.setAttribute('aria-hidden', 'true');
  document.body.appendChild(overlay);
}

function installGlobalShortcuts() {
  window.addEventListener('keydown', (event) => {
    // Modal states own the keyboard.
    if (document.body.classList.contains('is-locked')) return;
    if (document.querySelector('dialog[open]')) return;
    const target = event.target;
    const typing = target instanceof HTMLElement && (
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
    );

    // Launcher: Ctrl+Space (or Cmd+Space) and Ctrl+K when not typing.
    if ((event.ctrlKey || event.metaKey) && event.code === 'Space') {
      event.preventDefault();
      toggleLauncher({ focusSearch: true });
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k' && !typing) {
      event.preventDefault();
      toggleLauncher({ focusSearch: true });
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'v') {
      if (typing) return; // let the app handle paste
      event.preventDefault();
      togglePanel('clipboard', document.getElementById('tray-clipboard') || document.getElementById('dock'));
      return;
    }
    if (event.ctrlKey && event.altKey && event.key.toLowerCase() === 't') {
      event.preventDefault();
      appManager.launch('terminal');
      return;
    }
    if (event.altKey && event.key === 'Tab' && !event.ctrlKey && !event.metaKey) {
      if (wm.list().length > 0) {
        event.preventDefault();
        wm.cycle(event.shiftKey ? -1 : 1);
      }
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(event.key)) {
      if (typing) return;
      const active = wm.active();
      if (!active) return;
      event.preventDefault();
      if (event.key === 'ArrowLeft') wm.snap(active.id, 'left');
      else if (event.key === 'ArrowRight') wm.snap(active.id, 'right');
      else wm.toggleMaximize(active.id);
      return;
    }
    if (event.key === 'Escape') {
      if (isLauncherOpen()) return; // handled by the launcher
      closePanel();
    }
  });
}

function installStorageWarnings() {
  let warned = false;
  bus.on(Events.STORAGE_DEGRADED, ({ reason }) => {
    if (warned) return;
    warned = true;
    window.setTimeout(() => { warned = false; }, 20_000);
    notifications.notify({
      title: 'Storage problem',
      body: `Your browser could not save data (${reason || 'storage error'}). Changes may be lost after a refresh — export a backup from Settings › Storage.`,
      appId: 'system',
      iconName: 'database',
      timeout: 9000,
    });
  });
}

function installClipboardCapture() {
  // Only capture when the user explicitly copies or cuts a selection.
  const capture = () => {
    let selection = window.getSelection?.()?.toString() || '';
    const active = document.activeElement;
    if (!selection.trim() && (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)) {
      const start = active.selectionStart ?? 0;
      const end = active.selectionEnd ?? 0;
      if (end > start) selection = active.value.slice(start, end);
    }
    if (selection.trim().length > 0) {
      clipboard.add(selection, 'Selected text');
    }
  };
  document.addEventListener('copy', capture);
  document.addEventListener('cut', capture);
}

function installLifecycleHooks() {
  let flushed = false;
  const flush = () => {
    if (flushed) return;
    flushed = true;
    appManager.flush();
    window.setTimeout(() => { flushed = false; }, 1200);
  };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

function installErrorReporting() {
  let reported = false;
  const report = (message) => {
    if (reported) return;
    reported = true;
    console.error('[horizon]', message);
    window.setTimeout(() => { reported = false; }, 8000);
    notifications.notify({
      title: 'Something went wrong',
      body: 'An unexpected error was caught. The desktop is still usable — check the console for details.',
      appId: 'system',
      iconName: 'info',
      timeout: 5000,
    });
  };
  window.addEventListener('error', (event) => {
    if (event.message) report(event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    report(String(event.reason?.message || event.reason || 'Unhandled promise rejection'));
  });
}

async function boot() {
  progress(8);
  installBrightnessOverlay();

  await Promise.race([db.ready, sleep(2500)]);
  progress(22);
  await settings.init();
  progress(34);
  await vfs.init();
  progress(48);
  await Promise.all([clipboard.init(), notifications.init()]);
  progress(58);
  await appManager.initialize();
  progress(68);

  // Required shell nodes exist before components bind to them.
  required('#desktop');
  required('#window-layer');
  required('#snap-preview');
  required('#statusbar');
  required('#dock');
  required('#start-launcher');

  desktop.init();
  progress(74);
  dock.init();
  statusBar.init();
  startMenu.init();
  progress(82);

  installGlobalShortcuts();
  installClipboardCapture();
  installLifecycleHooks();
  installErrorReporting();
  installStorageWarnings();

  if (db.degraded) {
    notifications.notify({
      title: 'Running without persistent storage',
      body: 'IndexedDB is unavailable, so changes will disappear when this tab closes. Everything else still works.',
      appId: 'system',
      iconName: 'database',
      timeout: 8000,
    });
  }

  // Restore the previous window layout.
  const shouldRestore = Boolean(settings.get('restoreSession'));
  let restored = 0;
  if (shouldRestore) {
    restored = await appManager.restoreSession();
  }
  progress(96);

  await sleep(180);
  progress(100);

  if (bootScreen) {
    bootScreen.classList.add('is-done');
    window.setTimeout(() => {
      bootScreen.remove();
      document.body.classList.add('is-booted');
    }, 520);
  }

  if (restored > 0) {
    notifications.notify({
      title: 'Welcome back',
      body: `Restored ${restored} window${restored === 1 ? '' : 's'} from your last session.`,
      appId: 'system',
      iconName: 'sparkles',
      timeout: 3400,
      silent: true,
    });
  } else {
    const welcomed = await db.getKV('welcomed', false);
    if (!welcomed) {
      await db.setKV('welcomed', true);
      notifications.notify({
        title: 'Welcome to Project Horizon',
        body: 'Double-click a desktop icon, or open the launcher with Ctrl+Space. Everything you create stays in this browser.',
        appId: 'system',
        iconName: 'sparkles',
        timeout: 8000,
      });
    }
  }

  bus.emit('horizon:ready', { restored });
}

boot().catch(bootFailed);

// Expose a tiny, deliberate debug surface (no application internals).
Object.defineProperty(window, 'horizon', {
  value: Object.freeze({
    open: (appId, args) => appManager.launch(appId, args),
    notify: (options) => notifications.notify(options),
    version: '0.9.0',
  }),
  writable: false,
  configurable: false,
});
