// @ts-check
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

/**
 * Accessible context menus. Supports keyboard navigation, separators,
 * headings, checked items and placement from an anchor.
 */

let activeMenu = null;
/** @type {(() => void) | null} */
let activeCleanup = null;
/** @type {HTMLElement | null} */
let lastTrigger = null;

export function closeMenu({ restoreFocus = false } = {}) {
  if (!activeMenu) return;
  const menu = activeMenu;
  const cleanup = activeCleanup;
  activeMenu = null;
  activeCleanup = null;
  cleanup?.();
  menu.classList.remove('is-open');
  window.setTimeout(() => menu.remove(), 130);
  if (restoreFocus) lastTrigger?.focus?.({ preventScroll: true });
  lastTrigger = null;
}

/**
 * @param {Array<any>} items
 * @param {{
 *   x?: number, y?: number,
 *   anchor?: HTMLElement | null,
 *   align?: 'start'|'end'|'center',
 *   placement?: 'bottom'|'top'|'right',
 *   label?: string,
 *   trigger?: HTMLElement | null,
 * }} [options]
 * @returns {() => void}
 */
export function showMenu(items, options = {}) {
  closeMenu();
  const {
    x = 0,
    y = 0,
    anchor = null,
    align = 'start',
    placement = 'bottom',
    label = 'Menu',
    trigger = null,
  } = options;

  lastTrigger = trigger || anchor || (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const menu = h('div', {
    class: 'context-menu',
    role: 'menu',
    'aria-label': label,
    tabindex: '-1',
  });

  /** @type {HTMLButtonElement[]} */
  const actionable = [];

  for (const item of items) {
    if (!item) continue;
    if (item.separator) {
      menu.appendChild(h('div', { class: 'context-menu__sep', role: 'separator' }));
      continue;
    }
    if (item.heading) {
      menu.appendChild(h('div', { class: 'context-menu__heading', text: item.heading }));
      continue;
    }

    const isCheckable = typeof item.checked === 'boolean';
    const button = h('button', {
      class: `context-menu__item${item.danger ? ' is-danger' : ''}${item.checked ? ' is-checked' : ''}`,
      type: 'button',
      role: isCheckable ? 'menuitemcheckbox' : 'menuitem',
      'aria-checked': isCheckable ? String(Boolean(item.checked)) : undefined,
      disabled: Boolean(item.disabled),
      onclick: (event) => {
        event.stopPropagation();
        if (item.disabled) return;
        closeMenu({ restoreFocus: false });
        try {
          item.action?.();
        } catch (err) {
          console.error('[contextMenu] action failed', err);
        }
      },
    },
      h('span', { class: 'context-menu__icon' }, isCheckable && item.checked ? icon('check', 15) : item.iconName ? icon(item.iconName, 15) : h('span', { class: 'context-menu__bullet' })),
      h('span', { class: 'context-menu__label', text: item.label }),
      item.shortcut ? h('span', { class: 'context-menu__shortcut', text: item.shortcut }) : null
    );

    actionable.push(button);
    menu.appendChild(button);
  }

  const layer = document.getElementById('popover-layer') || document.body;
  layer.appendChild(menu);

  // Position after measuring.
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  let left = x;
  let top = y;

  if (anchor) {
    const rect = anchor.getBoundingClientRect();
    if (placement === 'top') {
      top = rect.top - height - 10;
      left = rect.left + rect.width / 2 - width / 2;
    } else if (placement === 'right') {
      left = rect.right + 6;
      top = rect.top;
    } else {
      top = rect.bottom + 6;
      if (align === 'end') left = rect.right - width;
      else if (align === 'center') left = rect.left + rect.width / 2 - width / 2;
      else left = rect.left;
      if (top + height > window.innerHeight - 8) top = rect.top - height - 6;
    }
  }

  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  top = Math.max(8, Math.min(top, window.innerHeight - height - 8));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;

  activeMenu = menu;

  const abort = new AbortController();
  const { signal } = abort;

  /** @param {KeyboardEvent} event */
  const onKeyDown = (event) => {
    if (!activeMenu) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu({ restoreFocus: true });
      return;
    }
    if (event.key === 'Tab') {
      closeMenu({ restoreFocus: false });
      return;
    }
    const enabled = actionable.filter((button) => !button.disabled);
    if (enabled.length === 0) return;
    const index = enabled.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      enabled[(index + 1 + enabled.length) % enabled.length].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      enabled[(index - 1 + enabled.length) % enabled.length].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      enabled[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      enabled[enabled.length - 1].focus();
    }
  };

  /** @param {PointerEvent} event */
  const onPointerDown = (event) => {
    if (activeMenu && !activeMenu.contains(/** @type {Node} */ (event.target))) {
      closeMenu({ restoreFocus: false });
    }
  };

  const onScrollOrResize = () => closeMenu({ restoreFocus: false });

  window.addEventListener('keydown', onKeyDown, { signal });
  document.addEventListener('pointerdown', onPointerDown, { signal, capture: true });
  window.addEventListener('resize', onScrollOrResize, { signal });
  window.addEventListener('scroll', onScrollOrResize, { signal, capture: true });

  activeCleanup = () => abort.abort();

  void menu.offsetWidth;
  menu.classList.add('is-open');
  const first = menu.querySelector('.context-menu__item:not([disabled])');
  if (first instanceof HTMLElement) first.focus({ preventScroll: true });

  return () => closeMenu({ restoreFocus: true });
}
