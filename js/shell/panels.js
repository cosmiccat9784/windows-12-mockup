// @ts-check
import { bus, Events } from '../core/eventBus.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { relativeTime } from '../core/utils.js';
import { settings } from '../services/settingsService.js';
import { notifications } from '../services/notificationService.js';
import { clipboard } from '../services/clipboardService.js';
import { appManager } from '../services/appManager.js';
import { confirmDialog } from '../services/dialogService.js';

/** @type {HTMLElement | null} */
let openPanel = null;
/** @type {string | null} */
let openName = null;
/** @type {HTMLElement | null} */
let openTrigger = null;
/** @type {(() => void) | null} */
let openCleanup = null;
/** @type {AbortController | null} */
let openController = null;

let calendarView = new Date();
let calendarSelected = new Date();

const PANEL_TITLES = {
  quick: 'Quick settings',
  calendar: 'Calendar and notifications',
  clipboard: 'Clipboard Canvas',
};

/**
 * @param {string} name
 * @param {HTMLElement} trigger
 */
export function togglePanel(name, trigger) {
  if (openName === name) {
    closePanel();
    return;
  }
  openPanelByName(name, trigger);
}

export function closePanel() {
  if (!openPanel) return;
  const panel = openPanel;
  const trigger = openTrigger;
  const cleanup = openCleanup;
  const controller = openController;
  openPanel = null;
  openName = null;
  openTrigger = null;
  openCleanup = null;
  openController = null;

  controller?.abort();
  cleanup?.();
  panel.classList.remove('is-open');
  window.setTimeout(() => panel.remove(), 180);
  if (trigger) {
    trigger.setAttribute('aria-expanded', 'false');
    // Only restore focus if it was inside the panel.
    if (panel.contains(document.activeElement)) trigger.focus({ preventScroll: true });
  }
}

export function panelsOpen() {
  return Boolean(openPanel);
}

/**
 * @param {string} name
 * @param {HTMLElement} trigger
 */
function openPanelByName(name, trigger) {
  closePanel();
  const panel = h('section', {
    class: `panel panel--${name}`,
    role: 'dialog',
    'aria-label': PANEL_TITLES[name] || 'Panel',
    tabindex: '-1',
  });

  const controller = new AbortController();
  openController = controller;
  openPanel = panel;
  openName = name;
  openTrigger = trigger;

  if (name === 'quick') renderQuickSettings(panel, trigger);
  else if (name === 'calendar') renderCalendarPanel(panel, trigger);
  else if (name === 'clipboard') renderClipboardPanel(panel, trigger);

  const layer = document.getElementById('popover-layer') || document.body;
  layer.appendChild(panel);

  // Position: anchored above the dock, or under the status bar.
  const inDock = Boolean(trigger.closest('.dock'));
  if (inDock) {
    const rect = trigger.getBoundingClientRect();
    panel.classList.add('panel--from-dock');
    const width = panel.offsetWidth;
    const left = Math.max(10, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 10));
    panel.style.left = `${Math.round(left)}px`;
    panel.style.bottom = `${Math.round(window.innerHeight - rect.top + 12)}px`;
  } else {
    panel.classList.add('panel--from-top');
    panel.style.top = '46px';
    panel.style.right = '12px';
  }

  trigger.setAttribute('aria-expanded', 'true');
  void panel.offsetWidth;
  panel.classList.add('is-open');

  // Focus a useful control in the panel body, not the header close button.
  const focusTarget = panel.querySelector(
    '.panel__body input, .panel__body button, .clip-toolbar input, .segmented__option'
  ) || panel;
  window.setTimeout(() => {
    if (openPanel === panel && focusTarget instanceof HTMLElement) focusTarget.focus({ preventScroll: true });
  }, 0);

  const onPointerDown = (event) => {
    const target = /** @type {Node} */ (event.target);
    if (panel.contains(target)) return;
    if (trigger.contains(target)) return;
    closePanel();
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePanel();
      trigger.focus({ preventScroll: true });
    }
  };

  // Defer so the opening pointerdown does not immediately close it.
  window.setTimeout(() => {
    if (!openPanel) return;
    document.addEventListener('pointerdown', onPointerDown, { capture: true, signal: controller.signal });
    document.addEventListener('keydown', onKeyDown, { signal: controller.signal });
  }, 0);

  // Clicking anywhere outside on the desktop closes panels (covered above),
  // and launching a window should close them too.
  const offLaunch = bus.on(Events.APP_LAUNCHED, () => closePanel());
  const offStart = bus.on(Events.START_OPENED, () => closePanel());
  openCleanup = () => {
    offLaunch();
    offStart();
  };
}

function panelHeader(title, subtitle, closeLabel = 'Close panel') {
  return h('div', { class: 'panel__header' },
    h('div', { class: 'panel__heading' },
      h('h2', { class: 'panel__title', text: title }),
      subtitle ? h('p', { class: 'panel__subtitle', text: subtitle }) : null
    ),
    h('button', {
      class: 'icon-btn',
      type: 'button',
      'aria-label': closeLabel,
      onclick: () => closePanel(),
    }, icon('close', 17))
  );
}

/**
 * @param {HTMLElement} panel
 * @param {HTMLElement} trigger
 */
function renderQuickSettings(panel, trigger) {
  const theme = settings.get('theme');
  const themeButtons = new Map();

  const themeRow = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Colour theme' });
  for (const option of [
    { id: 'light', label: 'Light', iconName: 'sun' },
    { id: 'dark', label: 'Dark', iconName: 'moon' },
    { id: 'auto', label: 'Auto', iconName: 'monitor' },
  ]) {
    const button = h('button', {
      class: `segmented__option${theme === option.id ? ' is-selected' : ''}`,
      type: 'button',
      'aria-pressed': String(theme === option.id),
      onclick: () => {
        settings.update({ theme: option.id });
        for (const [id, btn] of themeButtons) {
          btn.classList.toggle('is-selected', id === option.id);
          btn.setAttribute('aria-pressed', String(id === option.id));
        }
        trigger.setAttribute('aria-expanded', 'true');
      },
    }, icon(option.iconName, 15), h('span', { text: option.label }));
    themeButtons.set(option.id, button);
    themeRow.appendChild(button);
  }

  /**
   * @param {{label:string, iconName:string, key:string, description:string}} config
   */
  const toggleTile = ({ label, iconName, key, description }) => {
    const active = Boolean(settings.get(key));
    const tile = h('button', {
      class: `qs-tile${active ? ' is-on' : ''}`,
      type: 'button',
      'aria-pressed': String(active),
      'aria-label': `${label}: ${active ? 'on' : 'off'}. ${description}`,
      onclick: () => {
        const next = !settings.get(key);
        settings.update({ [key]: next });
        tile.classList.toggle('is-on', next);
        tile.setAttribute('aria-pressed', String(next));
        tile.querySelector('.qs-tile__state').textContent = next ? 'On' : 'Off';
      },
    },
      h('span', { class: 'qs-tile__icon' }, icon(iconName, 17)),
      h('span', { class: 'qs-tile__body' },
        h('span', { class: 'qs-tile__label', text: label }),
        h('span', { class: 'qs-tile__state', text: active ? 'On' : 'Off' })
      )
    );
    return tile;
  };

  const brightness = Math.round(settings.get('brightness') * 100);
  const brightnessValue = h('span', { class: 'range__value', text: `${brightness}%` });
  const brightnessInput = h('input', {
    class: 'range__input',
    type: 'range',
    min: '60',
    max: '100',
    step: '1',
    value: String(brightness),
    'aria-label': 'Screen brightness',
    oninput: (event) => {
      const value = Number(/** @type {HTMLInputElement} */ (event.target).value);
      brightnessValue.textContent = `${value}%`;
      settings.update({ brightness: value / 100 });
    },
  });

  const scale = Math.round(settings.get('textScale') * 100);
  const scaleValue = h('span', { class: 'range__value', text: `${scale}%` });
  const scaleInput = h('input', {
    class: 'range__input',
    type: 'range',
    min: '90',
    max: '125',
    step: '5',
    value: String(scale),
    'aria-label': 'Text size',
    oninput: (event) => {
      const value = Number(/** @type {HTMLInputElement} */ (event.target).value);
      scaleValue.textContent = `${value}%`;
      settings.update({ textScale: value / 100 });
    },
  });

  panel.append(
    panelHeader('Quick settings', 'Everything here applies instantly'),
    h('div', { class: 'panel__body' },
      h('div', { class: 'qs-block' },
        h('div', { class: 'qs-block__label', text: 'Appearance' }),
        themeRow
      ),
      h('div', { class: 'qs-grid' },
        toggleTile({ label: 'Focus fog', iconName: 'eye', key: 'focusFog', description: 'Dim inactive windows.' }),
        toggleTile({ label: 'Reduce motion', iconName: 'sparkles', key: 'reducedMotion', description: 'Turn off decorative animation.' }),
        toggleTile({ label: 'Solid surfaces', iconName: 'layout', key: 'reducedTransparency', description: 'Replace glass with solid panels.' }),
        toggleTile({ label: 'Do not disturb', iconName: 'bell-off', key: 'doNotDisturb', description: 'Silence toast notifications.' })
      ),
      h('div', { class: 'qs-block' },
        h('div', { class: 'qs-row' }, h('span', { class: 'qs-row__label' }, icon('sun', 15), 'Brightness'), brightnessValue),
        brightnessInput
      ),
      h('div', { class: 'qs-block' },
        h('div', { class: 'qs-row' }, h('span', { class: 'qs-row__label' }, icon('accessibility', 15), 'Text size'), scaleValue),
        scaleInput
      ),
      h('div', { class: 'qs-footer' },
        h('button', {
          class: 'btn btn--ghost qs-footer__button',
          type: 'button',
          onclick: () => appManager.launch('settings'),
        }, icon('settings', 15), h('span', { text: 'All settings' })),
        h('button', {
          class: 'btn btn--ghost qs-footer__button',
          type: 'button',
          onclick: () => togglePanel('clipboard', trigger),
        }, icon('clipboard', 15), h('span', { text: 'Clipboard' }))
      )
    )
  );
}

/**
 * @param {HTMLElement} panel
 * @param {HTMLElement} trigger
 */
function renderCalendarPanel(panel, trigger) {
  const calendarHost = h('div', { class: 'calendar' });
  const selection = h('p', { class: 'calendar__selection', 'aria-live': 'polite' });
  const listHost = h('div', { class: 'notice-list' });

  const renderCalendar = () => {
    const year = calendarView.getFullYear();
    const month = calendarView.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const offset = (firstOfMonth.getDay() + 6) % 7; // Monday-first
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = new Date();

    const header = h('div', { class: 'calendar__header' },
      h('div', { class: 'calendar__month' },
        h('span', { class: 'calendar__month-name', text: calendarView.toLocaleDateString(undefined, { month: 'long' }) }),
        h('span', { class: 'calendar__year', text: String(year) })
      ),
      h('div', { class: 'calendar__nav' },
        h('button', {
          class: 'icon-btn', type: 'button', 'aria-label': 'Previous month',
          onclick: () => { calendarView = new Date(year, month - 1, 1); renderCalendar(); },
        }, icon('chevron-left', 16)),
        h('button', {
          class: 'icon-btn', type: 'button', 'aria-label': 'Today',
          onclick: () => { calendarView = new Date(); calendarSelected = new Date(); renderCalendar(); },
        }, icon('clock', 15)),
        h('button', {
          class: 'icon-btn', type: 'button', 'aria-label': 'Next month',
          onclick: () => { calendarView = new Date(year, month + 1, 1); renderCalendar(); },
        }, icon('chevron-right', 16))
      )
    );

    const weekdays = h('div', { class: 'calendar__weekdays', 'aria-hidden': 'true' },
      ...['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((day) => h('span', { text: day }))
    );

    const grid = h('div', { class: 'calendar__grid', role: 'grid', 'aria-label': 'Month calendar' });
    for (let index = 0; index < 42; index += 1) {
      const date = new Date(year, month, 1 - offset + index);
      const isOutside = date.getMonth() !== month;
      const isToday = date.toDateString() === today.toDateString();
      const isSelected = date.toDateString() === calendarSelected.toDateString();
      grid.appendChild(h('button', {
        class: `calendar__day${isOutside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`,
        type: 'button',
        role: 'gridcell',
        'aria-selected': String(isSelected),
        'aria-label': date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
        onclick: () => {
          calendarSelected = date;
          if (isOutside) calendarView = new Date(date.getFullYear(), date.getMonth(), 1);
          renderCalendar();
        },
      }, h('span', { text: String(date.getDate()) })));
    }

    selection.textContent = calendarSelected.toLocaleDateString(undefined, {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });

    calendarHost.replaceChildren(header, weekdays, grid, selection);
  };

  const renderNotifications = () => {
    const items = notifications.getAll();
    listHost.replaceChildren();
    if (items.length === 0) {
      listHost.appendChild(h('div', { class: 'notice-empty' },
        h('span', { class: 'notice-empty__icon' }, icon('bell', 20)),
        h('p', { text: 'You are all caught up.' }),
        h('span', { text: 'Notifications from the desktop and apps appear here.' })
      ));
      return;
    }
    for (const item of items) {
      const unread = !item.read;
      listHost.appendChild(h('div', { class: `notice${unread ? ' is-unread' : ''}` },
        h('button', {
          class: 'notice__main',
          type: 'button',
          onclick: () => {
            notifications.markRead(item.id);
            closePanel();
            const target = item.appId;
            if (target && appManager.get(target)) appManager.launch(target);
          },
        },
          h('span', { class: 'notice__icon' }, icon(item.iconName || 'sparkles', 16)),
          h('span', { class: 'notice__body' },
            h('span', { class: 'notice__title', text: item.title }),
            item.body ? h('span', { class: 'notice__text', text: item.body }) : null,
            h('span', { class: 'notice__meta', text: relativeTime(item.createdAt) })
          )
        ),
        h('button', {
          class: 'icon-btn notice__remove',
          type: 'button',
          'aria-label': `Dismiss ${item.title}`,
          onclick: () => notifications.remove(item.id),
        }, icon('close', 13))
      ));
    }
  };

  const unreadCount = notifications.unreadCount();
  panel.append(
    panelHeader('Calendar', unreadCount > 0 ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}` : 'No unread notifications'),
    h('div', { class: 'panel__body panel__body--flush' }, calendarHost),
    h('div', { class: 'panel__section' },
      h('div', { class: 'panel__section-head' },
        h('h3', { class: 'panel__section-title', text: 'Notifications' }),
        h('div', { class: 'panel__section-actions' },
          h('button', {
            class: 'text-button', type: 'button', text: 'Mark all read',
            onclick: () => { notifications.markAllRead(); },
          }),
          h('button', {
            class: 'text-button text-button--danger', type: 'button', text: 'Clear',
            onclick: async () => {
              if (notifications.getAll().length === 0) return;
              const ok = await confirmDialog({
                title: 'Clear all notifications?',
                message: 'This removes the notification history. It cannot be undone.',
                confirmText: 'Clear all',
                danger: true,
              });
              if (ok) notifications.clear();
            },
          })
        )
      ),
      listHost
    )
  );

  renderCalendar();
  renderNotifications();

  const off = bus.on(Events.NOTIFICATIONS_CHANGED, () => {
    renderNotifications();
    const unread = notifications.unreadCount();
    const subtitle = panel.querySelector('.panel__subtitle');
    if (subtitle) subtitle.textContent = unread > 0 ? `${unread} unread notification${unread === 1 ? '' : 's'}` : 'No unread notifications';
  });
  const existing = openCleanup;
  openCleanup = () => { off(); existing?.(); };
  trigger.setAttribute('aria-expanded', 'true');
}

/**
 * @param {HTMLElement} panel
 * @param {HTMLElement} trigger
 */
function renderClipboardPanel(panel, trigger) {
  const listHost = h('div', { class: 'clip-list' });
  const search = h('input', {
    class: 'field__input clip-search',
    type: 'search',
    placeholder: 'Filter clipboard history',
    'aria-label': 'Filter clipboard history',
  });

  const renderList = () => {
    const query = search.value.trim().toLowerCase();
    const items = clipboard.getAll().filter((item) => !query || item.text.toLowerCase().includes(query));
    listHost.replaceChildren();
    if (items.length === 0) {
      listHost.appendChild(h('div', { class: 'notice-empty notice-empty--tall' },
        h('span', { class: 'notice-empty__icon' }, icon('clipboard', 22)),
        h('p', { text: query ? 'No matches' : 'Nothing copied yet' }),
        h('span', {
          text: query
            ? 'Try a shorter search.'
            : 'Select text and press Ctrl+C, or use a copy button in any app. Items you copy appear here.',
        })
      ));
      return;
    }
    for (const item of items) {
      const preview = item.text.length > 260 ? `${item.text.slice(0, 260)}…` : item.text;
      listHost.appendChild(h('div', { class: 'clip-item' },
        h('button', {
          class: 'clip-item__main',
          type: 'button',
          'aria-label': `Copy: ${item.text.slice(0, 80)}`,
          onclick: async () => {
            await clipboard.copy(item.id);
          },
        },
          h('span', { class: 'clip-item__text', text: preview }),
          h('span', { class: 'clip-item__meta' },
            h('span', { class: 'clip-item__source', text: item.source || 'Copied text' }),
            h('span', { class: 'clip-item__dot', text: '·' }),
            h('span', { text: relativeTime(item.createdAt) }),
            h('span', { class: 'clip-item__copy' }, icon('copy', 13), 'Copy')
          )
        ),
        h('button', {
          class: 'icon-btn clip-item__remove',
          type: 'button',
          'aria-label': 'Remove this item',
          onclick: () => clipboard.remove(item.id),
        }, icon('trash', 14))
      ));
    }
  };

  const clearAll = h('button', {
    class: 'text-button text-button--danger',
    type: 'button',
    text: 'Clear all',
    onclick: async () => {
      if (clipboard.count() === 0) return;
      const ok = await confirmDialog({
        title: 'Clear Clipboard Canvas?',
        message: 'Every copied item will be removed from the history. Your system clipboard is not affected.',
        confirmText: 'Clear history',
        danger: true,
      });
      if (ok) clipboard.clear();
    },
  });

  panel.append(
    panelHeader('Clipboard Canvas', `${clipboard.count()} saved item${clipboard.count() === 1 ? '' : 's'}`),
    h('div', { class: 'panel__body' },
      h('div', { class: 'clip-toolbar' },
        h('span', { class: 'clip-toolbar__input' }, icon('search', 15), search),
        clearAll
      ),
      listHost
    )
  );

  search.addEventListener('input', renderList);
  renderList();

  const offItems = bus.on(Events.CLIPBOARD_CHANGED, renderList);
  const existing = openCleanup;
  openCleanup = () => { offItems(); existing?.(); };
  trigger.setAttribute('aria-expanded', 'true');
  window.setTimeout(() => search.focus(), 0);
}
