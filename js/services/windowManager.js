// @ts-check
import { bus, Events } from '../core/eventBus.js';
import { clamp } from '../core/utils.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { settings } from './settingsService.js';

const SNAP_EDGE = 26;
const TITLEBAR_H = 46;

/**
 * @typedef {'normal'|'maximized'|'snapped-left'|'snapped-right'} WindowState
 * @typedef {{ x: number, y: number, w: number, h: number }} Bounds
 */

class WindowManager {
  /**
   * @param {{ layer: HTMLElement, preview: HTMLElement, workspace?: HTMLElement }} options
   */
  constructor({ layer, preview, workspace }) {
    this.layer = layer;
    this.preview = preview;
    this.workspace = workspace || document.getElementById('workspace') || document.body;
    /** @type {Map<string, any>} */
    this.windows = new Map();
    this.activeId = null;
    this._z = 100;
    this._seq = 0;
    /** @type {((layout: any[]) => void) | null} */
    this.onLayoutChange = null;
    /** @type {((window: any) => void) | null} */
    this.onFocusChange = null;

    this._onResize = () => this._handleViewportResize();
    window.addEventListener('resize', this._onResize);
  }

  /** @returns {{x:number,y:number,w:number,h:number}} */
  getWorkspaceRect() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const top = 44;
    const reserve = clamp(Math.round(height * 0.13), 64, 104);
    const margin = 8;
    return {
      x: margin,
      y: top,
      w: Math.max(280, width - margin * 2),
      h: Math.max(220, height - top - reserve),
    };
  }

  /** @returns {any[]} */
  list() {
    return [...this.windows.values()].sort((a, b) => a.z - b.z);
  }

  /** @param {string} id */
  get(id) {
    return this.windows.get(id) || null;
  }

  /** @param {string} appId */
  getByApp(appId) {
    return this.list().filter((win) => win.appId === appId);
  }

  active() {
    return this.activeId ? this.get(this.activeId) : null;
  }

  /**
   * @param {{
   *   id?: string, appId: string, title: string, iconName?: string,
   *   content: HTMLElement, width?: number, height?: number,
   *   minWidth?: number, minHeight?: number, x?: number, y?: number,
   *   state?: WindowState, minimized?: boolean, appState?: any,
   * }} options
   */
  create({
    id = `win-${Date.now().toString(36)}-${(this._seq++).toString(36)}`,
    appId,
    title,
    iconName = 'window',
    content,
    width = 860,
    height = 580,
    minWidth = 360,
    minHeight = 240,
    x,
    y,
    state = 'normal',
    minimized = false,
    appState = null,
  }) {
    if (this.windows.has(id)) return this.windows.get(id);

    const rect = this.getWorkspaceRect();
    const w = clamp(Math.round(width), Math.min(minWidth, rect.w), rect.w);
    const winHeight = clamp(Math.round(height), Math.min(minHeight, rect.h), rect.h);
    const cascade = (this.windows.size % 6) * 26;
    const bx = clamp(
      Math.round(x ?? rect.x + (rect.w - w) / 2 + cascade * 0.6),
      rect.x,
      Math.max(rect.x, rect.x + rect.w - w)
    );
    const by = clamp(
      Math.round(y ?? rect.y + (rect.h - winHeight) / 2 + cascade * 0.45),
      rect.y,
      Math.max(rect.y, rect.y + rect.h - winHeight)
    );

    const titleId = `title-${id}`;
    const iconSlot = h('span', { class: 'window__icon' }, icon(iconName, 16));
    const titleEl = h('span', { class: 'window__title', id: titleId, text: title });

    const minBtn = h('button', {
      class: 'window__control', type: 'button', 'aria-label': 'Minimise', title: 'Minimise',
      onclick: (event) => { event.stopPropagation(); this.minimize(id); },
    }, icon('minimize', 15));

    const maxBtn = h('button', {
      class: 'window__control', type: 'button', 'aria-label': 'Maximise', title: 'Maximise',
      onclick: (event) => { event.stopPropagation(); this.toggleMaximize(id); },
    }, icon('maximize', 14));

    const closeBtn = h('button', {
      class: 'window__control window__control--close', type: 'button', 'aria-label': 'Close', title: 'Close',
      onclick: (event) => { event.stopPropagation(); this.close(id); },
    }, icon('close', 15));

    const titlebar = h('header', { class: 'window__titlebar' },
      h('div', { class: 'window__identity' }, iconSlot, titleEl),
      h('div', { class: 'window__controls' }, minBtn, maxBtn, closeBtn)
    );

    const contentEl = h('div', { class: 'window__content' });
    contentEl.appendChild(content);

    const el = h('section', {
      class: 'window',
      role: 'dialog',
      'aria-modal': 'false',
      'aria-labelledby': titleId,
      tabindex: '-1',
      dataset: { appId, windowId: id, state: 'normal' },
    }, titlebar, contentEl);

    const dirs = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
    for (const dir of dirs) {
      el.appendChild(h('div', { class: `window__resize window__resize--${dir}`, dataset: { dir }, 'aria-hidden': 'true' }));
    }

    this.layer.appendChild(el);

    const win = {
      id,
      appId,
      title,
      iconName,
      el,
      titlebar,
      titleEl,
      iconSlot,
      contentEl,
      maxBtn,
      x: bx,
      y: by,
      w,
      h,
      minW: minWidth,
      minH: minHeight,
      state: /** @type {WindowState} */ ('normal'),
      normalBounds: { x: bx, y: by, w, h: winHeight },
      minimized: false,
      z: 0,
      appState,
      listeners: new AbortController(),
      beforeClose: /** @type {null | (() => Promise<boolean> | boolean)} */ (null),
      instance: null,
    };

    this.windows.set(id, win);
    this._applyGeometry(win, { x: bx, y: by, w, h: winHeight }, false);
    this._wireInteractions(win);

    if (state !== 'normal') this._applyState(win, state, false);
    if (minimized) {
      win.minimized = true;
      win.el.classList.add('is-minimized');
      win.z = ++this._z;
      win.el.style.zIndex = String(win.z);
      this._emit();
      return win;
    }

    el.classList.add('is-opening');
    window.setTimeout(() => el.classList.remove('is-opening'), 260);

    this.focus(id, { fromCreate: true, silent: true });
    this._emit();
    return win;
  }

  /**
   * @param {string} id
   * @param {{ fromCreate?: boolean, silent?: boolean }} [options]
   */
  focus(id, { fromCreate = false, silent = false } = {}) {
    const win = this.get(id);
    if (!win) return;
    if (win.minimized) {
      win.minimized = false;
      win.el.classList.remove('is-minimized');
      win.el.classList.add('is-restoring');
      window.setTimeout(() => win.el.classList.remove('is-restoring'), 300);
    }

    if (this.activeId && this.activeId !== id) {
      this.get(this.activeId)?.el.classList.remove('is-focused');
    }
    this.activeId = id;
    win.z = ++this._z;
    win.el.style.zIndex = String(win.z);
    win.el.classList.add('is-focused');
    win.el.dataset.focus = 'true';

    // Only move DOM focus when it is not already inside this window, so
    // clicking a field does not steal focus from it.
    if (!win.el.contains(document.activeElement)) {
      win.el.focus({ preventScroll: true });
    }
    if (!silent) {
      bus.emit(Events.WINDOW_FOCUSED, { id, appId: win.appId, title: win.title });
      this.onFocusChange?.(win);
      this._emit();
    }
  }

  /**
   * @param {string} id
   * @param {{force?: boolean}} [options]
   * @returns {Promise<boolean>}
   */
  async close(id, { force = false } = {}) {
    const win = this.get(id);
    if (!win) return true;

    if (!force && typeof win.beforeClose === 'function') {
      let allowed = true;
      try {
        allowed = await win.beforeClose();
      } catch (err) {
        console.error('[windowManager] beforeClose failed', err);
      }
      if (!allowed) return false;
    }

    win.el.classList.add('is-closing');
    win.listeners.abort();
    this.windows.delete(id);
    if (this.activeId === id) {
      this.activeId = null;
      const next = this.list().filter((entry) => !entry.minimized).pop();
      if (next) this.focus(next.id, { silent: false });
    }
    window.setTimeout(() => win.el.remove(), 170);
    bus.emit(Events.WINDOW_CLOSED, { id, appId: win.appId });
    this._emit();
    return true;
  }

  /** @param {string} id */
  minimize(id) {
    const win = this.get(id);
    if (!win || win.minimized) return;
    win.minimized = true;
    win.el.classList.add('is-minimized');
    if (this.activeId === id) {
      this.activeId = null;
      win.el.classList.remove('is-focused');
      const next = this.list().filter((entry) => !entry.minimized && entry.id !== id).pop();
      if (next) this.focus(next.id, { silent: false });
      else this._emit();
    } else {
      this._emit();
    }
    bus.emit(Events.WINDOWS_CHANGED, { action: 'minimize', id });
  }

  /** @param {string} id */
  restore(id) {
    const win = this.get(id);
    if (!win) return;
    if (win.minimized) {
      win.minimized = false;
      win.el.classList.remove('is-minimized');
      win.el.classList.add('is-restoring');
      window.setTimeout(() => win.el.classList.remove('is-restoring'), 300);
    }
    this.focus(id);
  }

  /** @param {string} id */
  toggleMaximize(id) {
    const win = this.get(id);
    if (!win) return;
    if (win.state === 'maximized') this._restoreNormal(win);
    else this.maximize(id);
  }

  /** @param {string} id */
  maximize(id) {
    const win = this.get(id);
    if (!win) return;
    if (win.state === 'normal') win.normalBounds = { x: win.x, y: win.y, w: win.w, h: win.h };
    this._applyState(win, 'maximized');
    this.focus(id);
  }

  /**
   * @param {string} id
   * @param {'left'|'right'} side
   */
  snap(id, side) {
    const win = this.get(id);
    if (!win) return;
    if (win.state === 'normal') win.normalBounds = { x: win.x, y: win.y, w: win.w, h: win.h };
    this._applyState(win, side === 'left' ? 'snapped-left' : 'snapped-right');
    this.focus(id);
  }

  /** @param {string} id */
  _restoreNormal(win) {
    this._applyState(win, 'normal');
    this._emit();
  }

  /**
   * @param {any} win
   * @param {WindowState} state
   * @param {boolean} [animate]
   */
  _applyState(win, state, animate = true) {
    const rect = this.getWorkspaceRect();
    win.state = state;
    win.el.dataset.state = state;
    win.el.classList.toggle('is-maximized', state === 'maximized');
    win.el.classList.toggle('is-snapped', state === 'snapped-left' || state === 'snapped-right');
    win.el.classList.toggle('is-snapped-left', state === 'snapped-left');
    win.el.classList.toggle('is-snapped-right', state === 'snapped-right');

    if (state === 'maximized') {
      this._applyGeometry(win, { x: rect.x, y: rect.y, w: rect.w, h: rect.h }, animate);
    } else if (state === 'snapped-left' || state === 'snapped-right') {
      const gap = 8;
      const w = Math.floor((rect.w - gap) / 2);
      const x = state === 'snapped-left' ? rect.x : rect.x + w + gap;
      this._applyGeometry(win, { x, y: rect.y, w, h: rect.h }, animate);
    } else {
      const b = win.normalBounds;
      const width = clamp(b.w, Math.min(win.minW, rect.w), rect.w);
      const height = clamp(b.h, Math.min(win.minH, rect.h), rect.h);
      this._applyGeometry(win, {
        x: clamp(b.x, rect.x, Math.max(rect.x, rect.x + rect.w - width)),
        y: clamp(b.y, rect.y, Math.max(rect.y, rect.y + rect.h - height)),
        w: width,
        h: height,
      }, animate);
    }

    win.maxBtn.setAttribute('aria-label', state === 'maximized' ? 'Restore' : 'Maximise');
    win.maxBtn.title = state === 'maximized' ? 'Restore' : 'Maximise';
    win.maxBtn.replaceChildren(icon(state === 'maximized' ? 'restore' : 'maximize', 14));
    this._emit();
  }

  /**
   * @param {any} win
   * @param {Bounds} bounds
   * @param {boolean} animate
   */
  _applyGeometry(win, bounds, animate = true) {
    win.x = Math.round(bounds.x);
    win.y = Math.round(bounds.y);
    win.w = Math.round(bounds.w);
    win.h = Math.round(bounds.h);
    win.el.style.width = `${win.w}px`;
    win.el.style.height = `${win.h}px`;
    win.el.style.setProperty('--wx', `${win.x}px`);
    win.el.style.setProperty('--wy', `${win.y}px`);
    if (!animate) {
      win.el.classList.add('no-transition');
      window.setTimeout(() => win.el.classList.remove('no-transition'), 20);
    }
  }

  /**
   * @param {any} win
   */
  _wireInteractions(win) {
    const signal = win.listeners.signal;
    const { el, titlebar } = win;

    el.addEventListener('pointerdown', () => {
      if (this.activeId !== win.id) this.focus(win.id, { silent: false });
    }, { signal, capture: true });

    titlebar.addEventListener('pointerdown', (event) => {
      const target = /** @type {HTMLElement} */ (event.target);
      if (target.closest('button')) return;
      if (event.button !== 0) return;
      this._startDrag(win, /** @type {PointerEvent} */ (event));
    }, { signal });

    titlebar.addEventListener('dblclick', (event) => {
      const target = /** @type {HTMLElement} */ (event.target);
      if (target.closest('button')) return;
      this.toggleMaximize(win.id);
    }, { signal });

    // Resize handles
    for (const handle of el.querySelectorAll('.window__resize')) {
      handle.addEventListener('pointerdown', (event) => {
        const pointer = /** @type {PointerEvent} */ (event);
        if (pointer.button !== 0) return;
        this._startResize(win, pointer, /** @type {HTMLElement} */ (handle).dataset.dir || 'se');
      }, { signal });
    }

    // Middle-click the title bar to close? No — keep conventional. Instead,
    // middle click minimises, mirroring some Linux desktops.
    titlebar.addEventListener('auxclick', (event) => {
      if (event.button === 1) {
        event.preventDefault();
        this.minimize(win.id);
      }
    }, { signal });
  }

  /**
   * @param {any} win
   * @param {PointerEvent} event
   */
  _startDrag(win, event) {
    if (win.state !== 'normal') {
      // Pull a maximised/snapped window back under the cursor.
      const ratioX = win.state === 'normal' ? 0.5 : clamp((event.clientX - win.x) / Math.max(1, win.w), 0.08, 0.92);
      const normal = win.normalBounds;
      const nextW = clamp(normal.w, win.minW, this.getWorkspaceRect().w);
      const nextH = clamp(normal.h, win.minH, this.getWorkspaceRect().h);
      const nextX = event.clientX - nextW * ratioX;
      const nextY = event.clientY - TITLEBAR_H / 2;
      this._applyState(win, 'normal', false);
      this._applyGeometry(win, { x: nextX, y: nextY, w: nextW, h: nextH }, false);
    }

    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = win.x;
    const originY = win.y;
    const rect = this.getWorkspaceRect();
    /** @type {null | 'maximize'|'left'|'right'} */
    let snapTarget = null;
    let frame = 0;
    let fallback = 0;
    /** @type {{x:number,y:number}|null} */
    let pending = null;

    win.el.classList.add('is-dragging');
    this.layer.classList.add('is-interacting');
    document.body.classList.add('is-window-dragging');
    try { win.titlebar.setPointerCapture(event.pointerId); } catch { /* ignore */ }

    const flush = () => {
      frame = 0;
      if (fallback) { clearTimeout(fallback); fallback = 0; }
      if (!pending) return;
      win.el.style.setProperty('--wx', `${pending.x}px`);
      win.el.style.setProperty('--wy', `${pending.y}px`);
    };

    /** rAF keeps drags smooth; the timeout is a safety net when rAF is throttled. */
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(flush);
      fallback = window.setTimeout(() => {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
          flush();
        }
      }, 32);
    };

    /** @param {PointerEvent} move */
    const onMove = (move) => {
      const dx = move.clientX - startX;
      const dy = move.clientY - startY;
      const nx = clamp(originX + dx, rect.x - win.w + 160, rect.x + rect.w - 160);
      const ny = clamp(originY + dy, rect.y, rect.y + rect.h - TITLEBAR_H - 4);
      pending = { x: nx, y: ny };
      win.x = nx;
      win.y = ny;
      schedule();

      // Snap detection against viewport edges.
      let next = null;
      if (settings.get('snapEnabled') !== false) {
        if (move.clientY <= rect.y + SNAP_EDGE - 10) next = 'maximize';
        else if (move.clientX <= SNAP_EDGE) next = 'left';
        else if (move.clientX >= window.innerWidth - SNAP_EDGE) next = 'right';
      }
      if (next !== snapTarget) {
        snapTarget = next;
        this._showSnapPreview(next);
      }
    };

    /** @param {PointerEvent} up */
    const onUp = () => {
      win.titlebar.removeEventListener('pointermove', onMove);
      win.titlebar.removeEventListener('pointerup', onUp);
      win.titlebar.removeEventListener('pointercancel', onUp);
      if (frame) cancelAnimationFrame(frame);
      if (fallback) clearTimeout(fallback);
      flush();
      pending = null;
      win.el.classList.remove('is-dragging');
      this.layer.classList.remove('is-interacting');
      document.body.classList.remove('is-window-dragging');
      this._showSnapPreview(null);
      try { win.titlebar.releasePointerCapture(event.pointerId); } catch { /* ignore */ }

      if (snapTarget === 'maximize') {
        this.maximize(win.id);
      } else if (snapTarget === 'left' || snapTarget === 'right') {
        this.snap(win.id, snapTarget);
      } else {
        win.normalBounds = { x: win.x, y: win.y, w: win.w, h: win.h };
        this._emit();
      }
      snapTarget = null;
    };

    win.titlebar.addEventListener('pointermove', onMove);
    win.titlebar.addEventListener('pointerup', onUp);
    win.titlebar.addEventListener('pointercancel', onUp);
  }

  /** @param {string|null} target */
  _showSnapPreview(target) {
    if (!target) {
      this.preview.hidden = true;
      this.preview.dataset.target = '';
      return;
    }
    const rect = this.getWorkspaceRect();
    const gap = 8;
    let bounds = rect;
    if (target === 'left') bounds = { x: rect.x, y: rect.y, w: Math.floor((rect.w - gap) / 2), h: rect.h };
    if (target === 'right') bounds = { x: rect.x + Math.floor((rect.w - gap) / 2) + gap, y: rect.y, w: Math.floor((rect.w - gap) / 2), h: rect.h };
    this.preview.hidden = false;
    this.preview.dataset.target = target;
    this.preview.style.transform = `translate3d(${bounds.x}px, ${bounds.y}px, 0)`;
    this.preview.style.width = `${bounds.w}px`;
    this.preview.style.height = `${bounds.h}px`;
  }

  /**
   * @param {any} win
   * @param {PointerEvent} event
   * @param {string} dir
   */
  _startResize(win, event, dir) {
    if (win.state === 'maximized') return;
    event.preventDefault();
    event.stopPropagation();
    this.focus(win.id, { silent: false });
    const startX = event.clientX;
    const startY = event.clientY;
    const start = { x: win.x, y: win.y, w: win.w, h: win.h };
    const rect = this.getWorkspaceRect();
    let frame = 0;
    let fallback = 0;
    /** @type {Bounds | null} */
    let pending = null;

    win.el.classList.add('is-resizing');
    this.layer.classList.add('is-interacting');
    document.body.classList.add('is-window-dragging');
    try { (/** @type {HTMLElement} */ (event.target)).setPointerCapture(event.pointerId); } catch { /* ignore */ }

    const flush = () => {
      frame = 0;
      if (fallback) { clearTimeout(fallback); fallback = 0; }
      if (!pending) return;
      win.el.style.width = `${pending.w}px`;
      win.el.style.height = `${pending.h}px`;
      win.el.style.setProperty('--wx', `${pending.x}px`);
      win.el.style.setProperty('--wy', `${pending.y}px`);
    };

    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(flush);
      fallback = window.setTimeout(() => {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
          flush();
        }
      }, 32);
    };

    /** @param {PointerEvent} move */
    const onMove = (move) => {
      const dx = move.clientX - startX;
      const dy = move.clientY - startY;
      let { x, y, w, h: height } = start;
      if (dir.includes('e')) w = clamp(start.w + dx, win.minW, rect.x + rect.w - x);
      if (dir.includes('s')) height = clamp(start.h + dy, win.minH, rect.y + rect.h - y);
      if (dir.includes('w')) {
        const right = start.x + start.w;
        const nextW = clamp(start.w - dx, win.minW, right - rect.x);
        x = right - nextW;
        w = nextW;
      }
      if (dir.includes('n')) {
        const bottom = start.y + start.h;
        const nextH = clamp(start.h - dy, win.minH, bottom - rect.y);
        y = bottom - nextH;
        height = nextH;
      }
      pending = { x, y, w, h: height };
      win.x = x; win.y = y; win.w = w; win.h = height;
      schedule();
    };

    /** @param {PointerEvent} up */
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (frame) cancelAnimationFrame(frame);
      if (fallback) clearTimeout(fallback);
      flush();
      pending = null;
      win.el.classList.remove('is-resizing');
      this.layer.classList.remove('is-interacting');
      document.body.classList.remove('is-window-dragging');
      try { (/** @type {HTMLElement} */ (event.target)).releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      win.normalBounds = { x: win.x, y: win.y, w: win.w, h: win.h };
      this._emit();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  /** @param {string} id @param {string} title */
  setTitle(id, title) {
    const win = this.get(id);
    if (!win) return;
    win.title = title;
    win.titleEl.textContent = title;
    win.el.setAttribute('aria-label', title);
    this._emit();
  }

  /** @param {string} id @param {string} iconName */
  setIcon(id, iconName) {
    const win = this.get(id);
    if (!win) return;
    win.iconName = iconName;
    win.iconSlot.replaceChildren(icon(iconName, 16));
    this._emit();
  }

  /** @param {string} id @param {any} state */
  setAppState(id, state) {
    const win = this.get(id);
    if (!win) return;
    win.appState = state;
  }

  /** @param {string} id @param {HTMLElement} content */
  setContent(id, content) {
    const win = this.get(id);
    if (!win) return;
    win.contentEl.replaceChildren(content);
  }

  minimizeAll() {
    let changed = false;
    for (const win of this.list()) {
      if (!win.minimized) {
        win.minimized = true;
        win.el.classList.add('is-minimized');
        changed = true;
      }
    }
    if (changed && this.activeId) {
      this.get(this.activeId)?.el.classList.remove('is-focused');
      this.activeId = null;
    }
    this._emit();
    bus.emit(Events.WINDOWS_CHANGED, { action: 'minimize-all' });
  }

  restoreAll() {
    let changed = false;
    for (const win of this.list()) {
      if (win.minimized) {
        win.minimized = false;
        win.el.classList.remove('is-minimized');
        changed = true;
      }
    }
    if (changed) this._emit();
    bus.emit(Events.WINDOWS_CHANGED, { action: 'restore-all' });
  }

  /** Cycle focus through open windows (Alt+Tab). */
  cycle(direction = 1) {
    const open = this.list().filter((win) => !win.minimized);
    if (open.length < 2) {
      if (open.length === 1) this.focus(open[0].id);
      return;
    }
    const index = open.findIndex((win) => win.id === this.activeId);
    const next = open[(index + direction + open.length) % open.length];
    this.focus(next.id);
  }

  /** @returns {any[]} */
  serialize() {
    return this.list().map((win) => ({
      id: win.id,
      appId: win.appId,
      title: win.title,
      iconName: win.iconName,
      bounds: { x: win.x, y: win.y, w: win.w, h: win.h },
      normalBounds: win.normalBounds,
      state: win.state,
      minimized: win.minimized,
      z: win.z,
      appState: win.appState,
    }));
  }

  _handleViewportResize() {
    const rect = this.getWorkspaceRect();
    for (const win of this.list()) {
      if (win.state === 'maximized' || win.state === 'snapped-left' || win.state === 'snapped-right') {
        this._applyState(win, win.state, false);
      } else {
        const w = Math.min(win.w, rect.w);
        const h = Math.min(win.h, rect.h);
        this._applyGeometry(win, {
          x: clamp(win.x, rect.x, Math.max(rect.x, rect.x + rect.w - w)),
          y: clamp(win.y, rect.y, Math.max(rect.y, rect.y + rect.h - h)),
          w,
          h,
        }, false);
        win.normalBounds = { x: win.x, y: win.y, w: win.w, h: win.h };
      }
    }
    this._emit();
  }

  _emit() {
    bus.emit(Events.WINDOWS_CHANGED, { action: 'updated' });
    if (this.onLayoutChange) {
      try { this.onLayoutChange(this.serialize()); } catch (err) { console.error('[windowManager] layout hook failed', err); }
    }
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    for (const win of this.list()) win.listeners.abort();
    this.windows.clear();
    this.layer.replaceChildren();
  }
}

export const windowManager = new WindowManager({
  layer: /** @type {HTMLElement} */ (document.getElementById('window-layer') || document.body),
  preview: /** @type {HTMLElement} */ (document.getElementById('snap-preview') || document.body),
  workspace: /** @type {HTMLElement} */ (document.getElementById('workspace') || document.body),
});
