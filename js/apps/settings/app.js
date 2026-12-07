// @ts-check
import { h, clear } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { appTile } from '../../ui/appTile.js';
import {
  formatBytes, formatDateTime, downloadFile, readFileText, plural,
} from '../../core/utils.js';
import { db } from '../../core/database.js';
import { bus, Events } from '../../core/eventBus.js';
import { settings, WALLPAPERS, ACCENTS } from '../../services/settingsService.js';
import { notifications } from '../../services/notificationService.js';
import { clipboard } from '../../services/clipboardService.js';
import { vfs } from '../../services/virtualFileSystem.js';
import { appManager, wm } from '../../services/appManager.js';
import { confirmDialog, promptDialog, alertDialog } from '../../services/dialogService.js';

const SECTIONS = [
  { id: 'system', label: 'System', icon: 'monitor', description: 'Startup, windows and session behaviour.' },
  { id: 'personalisation', label: 'Personalisation', icon: 'palette', description: 'Theme, accent, wallpaper and the desktop.' },
  { id: 'display', label: 'Display', icon: 'sun', description: 'Text size, brightness and the clock.' },
  { id: 'accessibility', label: 'Accessibility', icon: 'accessibility', description: 'Motion, transparency and focus options.' },
  { id: 'privacy', label: 'Privacy', icon: 'shield', description: 'What is stored, and what is never collected.' },
  { id: 'storage', label: 'Storage', icon: 'database', description: 'Backups, space and local data.' },
  { id: 'developer', label: 'Developer', icon: 'code', description: 'Layout history, diagnostics and experiments.' },
];

const SHORTCUTS = [
  ['Ctrl + Space', 'Open the launcher'],
  ['Esc', 'Close menus, panels and dialogs'],
  ['Alt + Tab', 'Cycle through windows'],
  ['Alt + Left / Right', 'Snap the active window'],
  ['Alt + Up', 'Maximise the active window'],
  ['Ctrl + Alt + T', 'New terminal'],
  ['Ctrl + Shift + V', 'Clipboard Canvas'],
];

export const settingsApp = {
  id: 'settings',
  name: 'Settings',
  icon: 'settings',
  singleInstance: true,
  defaultSize: { w: 1020, h: 700 },
  minSize: { w: 640, h: 460 },

  /**
   * @param {HTMLElement} container
   * @param {any} api
   * @param {any} args
   */
  mount(container, api, args) {
    const saved = args.initialState && typeof args.initialState === 'object' ? args.initialState : {};
    let activeSection = SECTIONS.some((section) => section.id === args.section)
      ? args.section
      : (SECTIONS.some((section) => section.id === saved.section) ? saved.section : 'system');

    const content = h('div', { class: 'settings__content' });
    const title = h('h1', { class: 'settings__title', text: 'System' });
    const description = h('p', { class: 'settings__description', text: '' });
    const navHost = h('nav', { class: 'settings__nav', 'aria-label': 'Settings sections' });
    const main = h('div', { class: 'settings__main' },
      h('header', { class: 'settings__header' }, title, description),
      content
    );
    const root = h('div', { class: 'settings' },
      h('aside', { class: 'settings__sidebar' },
        h('div', { class: 'settings__brand' },
          h('span', { class: 'settings__brand-mark' }, appTile('settings', 32)),
          h('div', { class: 'settings__brand-text' },
            h('span', { class: 'settings__brand-name', text: 'Settings' }),
            h('span', { class: 'settings__brand-meta', text: 'Project Horizon' })
          )
        ),
        navHost,
        h('div', { class: 'settings__sidebar-foot' },
          h('span', { text: 'Windows 12 · build 0.9.0' }),
          h('span', { text: 'Everything is stored locally' })
        )
      ),
      main
    );
    container.appendChild(root);

    // ── Reusable controls ───────────────────────────────────────────────
    /**
     * @param {{ title: string, description?: string, control: HTMLElement | HTMLElement[] | null, iconName?: string }} options
     */
    function settingRow({ title: rowTitle, description: rowDescription = '', control, iconName }) {
      const controls = Array.isArray(control) ? control : (control ? [control] : []);
      return h('div', { class: 'setting' },
        h('div', { class: 'setting__text' },
          h('div', { class: 'setting__title' },
            iconName ? h('span', { class: 'setting__icon' }, icon(iconName, 15)) : null,
            h('span', { text: rowTitle })
          ),
          rowDescription ? h('p', { class: 'setting__desc', text: rowDescription }) : null
        ),
        h('div', { class: 'setting__control' }, ...controls)
      );
    }

    /**
     * @param {{ key: string, title: string, description?: string, iconName?: string }} options
     */
    function toggleRow({ key: settingKey, title: rowTitle, description = '', iconName }) {
      const button = h('button', {
        class: 'switch',
        type: 'button',
        role: 'switch',
        'aria-checked': String(Boolean(settings.get(settingKey))),
        'aria-label': rowTitle,
        dataset: { switchKey: settingKey },
        onclick: () => {
          const next = !settings.get(settingKey);
          settings.update({ [settingKey]: next });
          button.setAttribute('aria-checked', String(next));
          button.classList.toggle('is-on', next);
        },
      }, h('span', { class: 'switch__thumb' }));
      button.classList.toggle('is-on', Boolean(settings.get(settingKey)));
      return settingRow({ title: rowTitle, description, control: button, iconName });
    }

    /**
     * @param {string} settingKey
     * @param {Array<{value:string,label:string,iconName?:string}>} options
     */
    function segmentedRow(settingKey, options) {
      const group = h('div', { class: 'segmented', role: 'group', dataset: { segmentKey: settingKey } });
      const current = String(settings.get(settingKey));
      for (const option of options) {
        const selected = current === option.value;
        group.appendChild(h('button', {
          class: `segmented__option${selected ? ' is-selected' : ''}`,
          type: 'button',
          'aria-pressed': String(selected),
          dataset: { value: option.value },
          onclick: () => {
            settings.update({ [settingKey]: option.value });
            syncControls();
          },
        }, option.iconName ? icon(option.iconName, 14) : null, h('span', { text: option.label })));
      }
      return group;
    }

    /**
     * @param {{ key:string, min:number, max:number, step:number, title:string, description?:string, format:(value:number)=>string }} options
     */
    function sliderRow({ key: settingKey, min, max, step, title: rowTitle, description = '', format }) {
      const value = Number(settings.get(settingKey));
      const valueEl = h('span', { class: 'range__value', dataset: { valueFor: settingKey }, text: format(value) });
      const input = h('input', {
        class: 'range__input',
        type: 'range',
        min: String(min),
        max: String(max),
        step: String(step),
        value: String(Math.round(value * 100)),
        'aria-label': rowTitle,
        dataset: { sliderKey: settingKey },
        oninput: (event) => {
          const raw = Number(/** @type {HTMLInputElement} */ (event.target).value);
          const next = raw / 100;
          valueEl.textContent = format(next);
          settings.update({ [settingKey]: next });
        },
      });
      return settingRow({
        title: rowTitle,
        description,
        iconName: settingKey === 'brightness' ? 'sun' : 'accessibility',
        control: h('div', { class: 'range' }, valueEl, input),
      });
    }

    /** @param {{ label:string, onClick:()=>void, iconName?:string, variant?:string, disabled?:boolean }} options */
    function actionButton({ label, onClick, iconName, variant = 'ghost', disabled = false }) {
      return h('button', {
        class: `btn btn--${variant} btn--sm`,
        type: 'button',
        disabled,
        onclick: onClick,
      }, iconName ? icon(iconName, 15) : null, h('span', { text: label }));
    }

    /**
     * @param {string} groupTitle
     * @param {(HTMLElement | null)[]} rows
     */
    function group(groupTitle, rows) {
      return h('section', { class: 'settings-group' },
        groupTitle ? h('h2', { class: 'settings-group__title', text: groupTitle }) : null,
        h('div', { class: 'settings-card' }, ...rows.filter(Boolean))
      );
    }

    function infoRow(label, value) {
      return h('div', { class: 'setting setting--info' },
        h('span', { class: 'setting__title', text: label }),
        h('span', { class: 'setting__value', text: value })
      );
    }

    function note(text, iconName = 'info') {
      return h('div', { class: 'settings-note' }, icon(iconName, 16), h('p', { text }));
    }

    // ── Sections ────────────────────────────────────────────────────────
    function renderSystem() {
      const stats = vfs.stats();
      return [
        h('div', { class: 'about-hero' },
          appTile('settings', 52),
          h('div', { class: 'about-hero__text' },
            h('h2', { class: 'about-hero__title', text: 'Project Horizon' }),
            h('p', { class: 'about-hero__meta', text: 'Windows 12 · build 0.9.0 · Tactile Glass' }),
            h('p', { class: 'about-hero__desc', text: 'A browser-based desktop simulation built with HTML, CSS and vanilla JavaScript. No frameworks, no build step, no account.' })
          )
        ),
        group('Startup and windows', [
          toggleRow({ key: 'restoreSession', title: 'Reopen windows on startup', description: 'Restore the previous window layout when the desktop loads.', iconName: 'window' }),
          toggleRow({ key: 'snapEnabled', title: 'Window snapping', description: 'Drag a window to a screen edge to snap it into place.', iconName: 'layout' }),
          settingRow({
            title: 'Current layout',
            description: 'Save this arrangement, or start fresh.',
            iconName: 'layout',
            control: [
              actionButton({
                label: 'Save layout',
                iconName: 'save',
                onClick: () => {
                  appManager.saveSession();
                  notifications.notify({ title: 'Layout saved', body: 'It will be restored next time.', appId: 'settings', iconName: 'layout', timeout: 2600 });
                },
              }),
              actionButton({
                label: 'Close all windows',
                iconName: 'close',
                variant: 'danger',
                onClick: async () => {
                  const ok = await confirmDialog({ title: 'Close all windows?', message: 'Unsaved documents will ask before closing.', confirmText: 'Close all' });
                  if (ok) await appManager.closeAll();
                },
              }),
            ],
          }),
        ]),
        group('Session', [
          infoRow('Storage', db.degraded ? 'In-memory (not persistent)' : 'IndexedDB'),
          infoRow('Windows open', String(wm.list().length)),
          infoRow('Virtual files', `${stats.files} files in ${stats.folders} folders`),
          infoRow('Files size', formatBytes(stats.bytes)),
          infoRow('Theme', `${settings.resolvedTheme()} · ${settings.get('accent')} accent`),
          settingRow({
            title: 'Restart the desktop',
            description: 'Flushes the current session, then reloads the page.',
            iconName: 'refresh',
            control: actionButton({
              label: 'Restart',
              iconName: 'refresh',
              onClick: async () => {
                await appManager.flush();
                window.location.reload();
              },
            }),
          }),
        ]),
        group('Keyboard shortcuts', [
          h('div', { class: 'shortcut-list' }, ...SHORTCUTS.map(([keys, action]) => h('div', { class: 'shortcut-row' },
            h('kbd', { class: 'shortcut-key', text: keys }),
            h('span', { class: 'shortcut-action', text: action })
          ))),
        ]),
        note('This is a simulation. Commands and files never touch your real operating system.', 'info'),
      ].filter(Boolean);
    }

    function renderPersonalisation() {
      const theme = settings.get('theme');
      const currentWallpaper = settings.get('wallpaper');

      const themeGrid = h('div', { class: 'theme-grid' });
      for (const option of [
        { id: 'light', label: 'Light', description: 'Bright surfaces, dark text' },
        { id: 'dark', label: 'Dark', description: 'Deep glass, light text' },
        { id: 'auto', label: 'Auto', description: 'Follow the system' },
      ]) {
        themeGrid.appendChild(h('button', {
          class: `theme-card theme-card--${option.id}${theme === option.id ? ' is-selected' : ''}`,
          type: 'button',
          'aria-pressed': String(theme === option.id),
          dataset: { themeCard: option.id },
          onclick: () => { settings.update({ theme: option.id }); syncControls(); },
        },
          h('span', { class: 'theme-card__preview', 'aria-hidden': 'true' },
            h('span', { class: 'theme-card__bar' }),
            h('span', { class: 'theme-card__panel' }),
            h('span', { class: 'theme-card__dock' })
          ),
          h('span', { class: 'theme-card__label', text: option.label }),
          h('span', { class: 'theme-card__desc', text: option.description })
        ));
      }

      const accentRow = h('div', { class: 'accent-row', role: 'group', 'aria-label': 'Accent colour' });
      for (const accent of ACCENTS) {
        accentRow.appendChild(h('button', {
          class: `accent-swatch accent-swatch--${accent.id}${settings.get('accent') === accent.id ? ' is-selected' : ''}`,
          type: 'button',
          title: accent.name,
          'aria-label': accent.name,
          'aria-pressed': String(settings.get('accent') === accent.id),
          dataset: { accent: accent.id },
          onclick: () => { settings.update({ accent: accent.id }); syncControls(); },
        }, h('span', { class: 'accent-swatch__dot' }), settings.get('accent') === accent.id ? icon('check', 12) : null));
      }

      const wallpaperGrid = h('div', { class: 'wallpaper-grid' });
      for (const wallpaper of WALLPAPERS) {
        const active = currentWallpaper === wallpaper.id && !settings.get('customWallpaper');
        wallpaperGrid.appendChild(h('button', {
          class: `wallpaper-swatch ${wallpaper.className}${active ? ' is-selected' : ''}`,
          type: 'button',
          'aria-pressed': String(active),
          'aria-label': `${wallpaper.name} wallpaper`,
          dataset: { wallpaper: wallpaper.id },
          onclick: () => {
            settings.update({ wallpaper: wallpaper.id, customWallpaper: null });
            syncControls();
          },
        }, h('span', { class: 'wallpaper-swatch__name', text: wallpaper.name }), active ? h('span', { class: 'wallpaper-swatch__check' }, icon('check', 13)) : null));
      }

      const customInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
      customInput.addEventListener('change', async () => {
        const file = customInput.files?.[0];
        customInput.value = '';
        if (!file) return;
        try {
          await settings.setCustomWallpaper(file);
          render();
        } catch (err) {
          await alertDialog({ title: 'Could not use that image', message: err instanceof Error ? err.message : String(err) });
        }
      });

      const customActive = Boolean(settings.get('customWallpaper'));
      wallpaperGrid.appendChild(h('button', {
        class: `wallpaper-swatch wallpaper-swatch--custom${customActive ? ' is-selected' : ''}`,
        type: 'button',
        'aria-pressed': String(customActive),
        'aria-label': 'Upload a custom wallpaper',
        onclick: () => customInput.click(),
      },
        settings.get('customWallpaper')
          ? h('span', { class: 'wallpaper-swatch__image', style: { backgroundImage: `url("${settings.get('customWallpaper')}")` } })
          : h('span', { class: 'wallpaper-swatch__upload' }, icon('upload', 18), h('span', { text: 'Upload image' })),
        h('span', { class: 'wallpaper-swatch__name', text: 'Custom' })
      ));

      return [
        group('Theme', [
          settingRow({ title: 'Colour theme', description: 'Applies instantly across windows, panels and menus.', control: themeGrid }),
        ]),
        group('Accent', [
          settingRow({ title: 'Accent colour', description: 'Used for focus, selection and highlights.', control: accentRow }),
        ]),
        group('Wallpaper', [
          settingRow({
            title: 'Desktop background',
            description: 'Built-in wallpapers are CSS gradients. Uploaded images are downscaled and stored locally.',
            control: h('div', {}, wallpaperGrid, customInput),
          }),
        ]),
        group('Desktop', [
          toggleRow({ key: 'showDesktopIcons', title: 'Show desktop icons', description: 'Shortcuts on the desktop workspace.', iconName: 'grid' }),
          toggleRow({ key: 'showClockWidget', title: 'Show clock widget', description: 'A large clock in the top-right of the desktop.', iconName: 'clock' }),
          toggleRow({ key: 'magnification', title: 'Dock magnification', description: 'Icons grow as the pointer moves across the dock.', iconName: 'sparkles' }),
          settingRow({ title: 'Dock size', description: 'Compact, medium or large.', control: segmentedRow('dockSize', [
            { value: 'compact', label: 'Compact' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' },
          ]) }),
          settingRow({ title: 'Desktop icon size', description: 'Adjusts shortcut tiles and spacing.', control: segmentedRow('iconSize', [
            { value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' },
          ]) }),
        ]),
      ];
    }

    function renderDisplay() {
      return [
        group('Text and scale', [
          sliderRow({
            key: 'textScale', min: 90, max: 125, step: 5,
            title: 'Text size', description: 'Scales interface type without changing window layout.',
            format: (value) => `${Math.round(value * 100)}%`,
          }),
          h('div', { class: 'text-preview', 'aria-hidden': 'true' },
            h('div', { class: 'text-preview__title', text: 'The quick brown fox' }),
            h('div', { class: 'text-preview__body', text: 'Good typography is quiet. It lets the content lead, keeps rhythm consistent, and stays readable at every size.' }),
            h('div', { class: 'text-preview__meta', text: 'Inter · JetBrains Mono for code' })
          ),
        ]),
        group('Brightness', [
          sliderRow({
            key: 'brightness', min: 60, max: 100, step: 1,
            title: 'Screen brightness', description: 'Dims the whole desktop with a translucent overlay. It does not change your device brightness.',
            format: (value) => `${Math.round(value * 100)}%`,
          }),
        ]),
        group('Clock', [
          toggleRow({ key: 'clock24h', title: '24-hour clock', description: 'Show 18:40 instead of 6:40 PM in the status bar and widget.', iconName: 'clock' }),
          infoRow('Current time', new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })),
        ]),
        note('Text scaling uses rem-based type, so controls keep their physical proportions.', 'info'),
      ];
    }

    function renderAccessibility() {
      return [
        group('Motion and transparency', [
          toggleRow({ key: 'reducedMotion', title: 'Reduce motion', description: 'Disable window, dock and panel animations.', iconName: 'sparkles' }),
          toggleRow({ key: 'reducedTransparency', title: 'Reduce transparency', description: 'Use solid surfaces instead of glass and blur.', iconName: 'layout' }),
          toggleRow({ key: 'focusFog', title: 'Focus fog', description: 'Dim and desaturate windows that are not focused.', iconName: 'eye' }),
          toggleRow({ key: 'magnification', title: 'Dock magnification', description: 'Subtle scale effect on dock hover.', iconName: 'sparkles' }),
        ]),
        group('Text and focus', [
          settingRow({
            title: 'Text size',
            description: `${Math.round(Number(settings.get('textScale')) * 100)}%`,
            iconName: 'accessibility',
            control: actionButton({ label: 'Adjust in Display', iconName: 'chevron-right', onClick: () => setSection('display') }),
          }),
          infoRow('Focus indicators', 'Always visible on keyboard focus'),
          infoRow('Keyboard navigation', 'Full desktop, window, menu and dialog support'),
          infoRow('Screen reader announcements', 'Live region for status and notifications'),
        ]),
        group('Keyboard shortcuts', [
          h('div', { class: 'shortcut-list' }, ...SHORTCUTS.map(([keys, action]) => h('div', { class: 'shortcut-row' },
            h('kbd', { class: 'shortcut-key', text: keys }),
            h('span', { class: 'shortcut-action', text: action })
          ))),
        ]),
        note('Motion is reduced automatically if your operating system asks for it, even when this toggle is off.', 'accessibility'),
      ];
    }

    function renderPrivacy() {
      return [
        h('div', { class: 'privacy-hero' },
          h('span', { class: 'privacy-hero__icon' }, icon('shield', 26)),
          h('div', {},
            h('h2', { text: 'Local by default' }),
            h('p', { text: 'Project Horizon has no account system, no analytics and no sync. Your files, settings and history stay in this browser.' })
          )
        ),
        group('Notifications', [
          toggleRow({ key: 'doNotDisturb', title: 'Do not disturb', description: 'Suppress toast notifications. History is still recorded.', iconName: 'bell-off' }),
          settingRow({
            title: 'Notification history',
            description: `${notifications.getAll().length} stored notifications.`,
            iconName: 'bell',
            control: actionButton({
              label: 'Clear history', iconName: 'trash', variant: 'danger',
              onClick: async () => {
                if (notifications.getAll().length === 0) return;
                const ok = await confirmDialog({ title: 'Clear notifications?', message: 'This removes the notification history.', confirmText: 'Clear', danger: true });
                if (ok) { notifications.clear(); render(); }
              },
            }),
          }),
        ]),
        group('Clipboard Canvas', [
          settingRow({
            title: 'Clipboard history',
            description: `${clipboard.count()} saved items. Captured only when you copy something.`,
            iconName: 'clipboard',
            control: actionButton({
              label: 'Clear history', iconName: 'trash', variant: 'danger',
              onClick: async () => {
                if (clipboard.count() === 0) return;
                const ok = await confirmDialog({ title: 'Clear clipboard history?', message: 'Your system clipboard is not affected.', confirmText: 'Clear', danger: true });
                if (ok) { clipboard.clear(); render(); }
              },
            }),
          }),
        ]),
        group('What is stored', [
          h('ul', { class: 'privacy-list' },
            h('li', {}, icon('check', 14), h('span', { text: 'Virtual files, window layouts, settings and app data in IndexedDB.' })),
            h('li', {}, icon('check', 14), h('span', { text: 'Theme and accent in localStorage so the first paint is correct.' })),
            h('li', {}, icon('check', 14), h('span', { text: 'Clipboard history and notifications, until you clear them.' })),
            h('li', {}, icon('info', 14), h('span', { text: 'Web fonts load from Google Fonts. Your files never leave the browser.' }))
          ),
        ]),
        note('Browser storage can be cleared by the browser or by you. Keep a backup from Storage if your files matter.', 'info'),
      ];
    }

    function renderStorage() {
      const usageBar = h('div', { class: 'usage-bar' }, h('span', { style: { width: '0%' } }));
      const usageText = h('div', { class: 'usage-text', text: 'Calculating…' });
      const fsText = h('div', { class: 'usage-sub', text: '' });
      const persistState = h('div', { class: 'usage-sub', text: 'Checking persistence…' });
      const importInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true });

      const fill = async () => {
        const stats = vfs.stats();
        fsText.textContent = `Virtual files: ${formatBytes(stats.bytes)} across ${plural(stats.files, 'file')}.`;
        const estimate = await db.estimate();
        if (!estimate) {
          usageText.textContent = 'This browser does not report storage usage.';
        } else {
          const pct = estimate.quota ? Math.min(100, (estimate.usage / estimate.quota) * 100) : 0;
          usageBar.firstElementChild.style.width = `${Math.max(1, pct)}%`;
          usageText.textContent = `${formatBytes(estimate.usage)} used of ${formatBytes(estimate.quota)} available to this origin`;
        }
        try {
          const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
          persistState.textContent = persisted
            ? 'Persistent storage: granted. The browser will avoid clearing this data automatically.'
            : 'Persistent storage: not granted. The browser may clear data under pressure — export a backup.';
        } catch {
          persistState.textContent = 'Persistent storage: not supported in this browser.';
        }
        if (activeSection !== 'storage') return;
      };
      fill();

      importInput.addEventListener('change', async () => {
        const file = importInput.files?.[0];
        importInput.value = '';
        if (!file) return;
        if (file.size > 12 * 1024 * 1024) {
          await alertDialog({ title: 'Backup is too large', message: 'Choose a Project Horizon backup under 12 MB.' });
          return;
        }
        try {
          const text = await readFileText(file);
          const bundle = JSON.parse(text);
          if (!bundle || !Array.isArray(bundle.vfs)) throw new Error('This does not look like a Project Horizon backup.');
          const ok = await confirmDialog({
            title: 'Import this backup?',
            message: `It contains ${bundle.vfs.length} virtual files${bundle.settings ? ' and saved preferences' : ''}. Your current files will be replaced.`,
            confirmText: 'Import and reload',
            danger: true,
          });
          if (!ok) return;
          await appManager.importBundle(bundle);
          notifications.notify({ title: 'Backup imported', body: 'Reloading the desktop…', appId: 'settings', iconName: 'database', timeout: 2000 });
          window.setTimeout(() => window.location.reload(), 650);
        } catch (err) {
          await alertDialog({ title: 'Could not import backup', message: err instanceof Error ? err.message : String(err) });
        }
      });

      return [
        group('Space', [
          h('div', { class: 'usage-card' }, usageBar, usageText, fsText, persistState),
          settingRow({
            title: 'Ask for persistent storage',
            description: 'Requests that the browser keep this origin’s data when space is tight. Browsers may decline.',
            iconName: 'shield',
            control: actionButton({
              label: 'Request', iconName: 'database',
              onClick: async () => {
                const granted = await db.requestPersistence();
                notifications.notify({
                  title: granted ? 'Persistent storage granted' : 'Persistent storage not granted',
                  body: granted ? 'Your data is more likely to survive storage pressure.' : 'Export a backup to be safe.',
                  appId: 'settings',
                  iconName: 'database',
                  timeout: 3200,
                });
                render();
              },
            }),
          }),
        ]),
        group('Backup', [
          settingRow({
            title: 'Export a backup',
            description: 'Downloads a JSON file containing files, settings, clipboard and history.',
            iconName: 'download',
            control: actionButton({
              label: 'Export backup', iconName: 'download', variant: 'primary',
              onClick: async () => {
                const bundle = await appManager.exportBundle();
                downloadFile(`horizon-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(bundle, null, 2), 'application/json');
                notifications.notify({ title: 'Backup exported', body: 'Keep the JSON file somewhere safe.', appId: 'settings', iconName: 'download', timeout: 3200 });
              },
            }),
          }),
          settingRow({
            title: 'Import a backup',
            description: 'Replaces virtual files, settings and history with the backup contents.',
            iconName: 'upload',
            control: actionButton({
              label: 'Choose file…', iconName: 'upload',
              onClick: () => importInput.click(),
            }),
          }),
          importInput,
        ]),
        group('Danger zone', [
          settingRow({
            title: 'Reset all local data',
            description: 'Deletes every virtual file, setting, layout and history entry. This cannot be undone.',
            iconName: 'trash',
            control: actionButton({
              label: 'Reset everything', iconName: 'trash', variant: 'danger',
              onClick: async () => {
                const ok = await confirmDialog({
                  title: 'Reset all local data?',
                  message: 'Every virtual file, preference, layout and history entry will be permanently deleted. Export a backup first if you need one.',
                  confirmText: 'Delete everything',
                  danger: true,
                });
                if (!ok) return;
                const twice = await confirmDialog({
                  title: 'Are you absolutely sure?',
                  message: 'This is the last confirmation. The desktop will reload with a fresh filesystem.',
                  confirmText: 'Yes, reset',
                  danger: true,
                });
                if (twice) await appManager.resetEverything();
              },
            }),
          }),
        ]),
        note('Browser storage is never guaranteed. Export backups for anything you want to keep.', 'shield'),
      ];
    }

    function renderDeveloper() {
      const snapshotHost = h('div', { class: 'snapshot-list' });
      const loadSnapshots = async () => {
        const snapshots = await appManager.getSnapshots();
        clear(snapshotHost);
        if (snapshots.length === 0) {
          snapshotHost.appendChild(h('div', { class: 'snapshot-empty', text: 'No layouts captured yet. Open a few windows and they will be recorded here.' }));
        }
        snapshots.forEach((snapshot, index) => {
          snapshotHost.appendChild(h('div', { class: 'snapshot-row' },
            h('span', { class: 'snapshot-row__time', text: formatDateTime(snapshot.savedAt) }),
            h('span', { class: 'snapshot-row__meta', text: `${plural(snapshot.windows?.length || 0, 'window')}${index === 0 ? ' · most recent' : ''}` }),
            h('button', {
              class: 'btn btn--ghost btn--sm',
              type: 'button',
              text: 'Restore',
              onclick: async () => {
                const ok = await confirmDialog({
                  title: 'Restore this layout?',
                  message: 'All open windows will close and be rebuilt from the snapshot. Unsaved untitled notes may be lost.',
                  confirmText: 'Restore layout',
                });
                if (!ok) return;
                const count = await appManager.restoreLayout(snapshot.windows || []);
                notifications.notify({ title: 'Layout restored', body: `${plural(count, 'window')} reopened.`, appId: 'settings', iconName: 'layout', timeout: 3000 });
              },
            })
          ));
        });
      };
      loadSnapshots();

      const diagnostics = {
        windows: wm.list().length,
        vfsNodes: vfs.exportAll().length,
        notifications: notifications.getAll().length,
        clipboard: clipboard.count(),
        storage: db.degraded ? 'memory' : 'indexeddb',
      };

      return [
        h('div', { class: 'dev-hero' },
          h('span', { class: 'dev-hero__icon' }, icon('code', 24)),
          h('div', {},
            h('h2', { text: 'Developer tools' }),
            h('p', { text: 'Layout snapshots power Time Travel: quick restores of window arrangements. Snapshots store geometry and app state, never DOM clones.' })
          )
        ),
        group('Layout history', [
          h('div', { class: 'snapshot-list-wrap' },
            snapshotHost,
            h('div', { class: 'snapshot-actions' },
              h('button', {
                class: 'btn btn--ghost btn--sm', type: 'button', text: 'Refresh',
                onclick: loadSnapshots,
              }),
              h('button', {
                class: 'btn btn--danger btn--sm', type: 'button', text: 'Clear layout history',
                onclick: async () => {
                  const ok = await confirmDialog({ title: 'Clear layout history?', message: 'Time Travel snapshots will be deleted. Your current windows are not affected.', confirmText: 'Clear', danger: true });
                  if (!ok) return;
                  await db.setKV('layoutSnapshots', []);
                  loadSnapshots();
                },
              })
            )
          ),
        ]),
        group('Diagnostics', [
          infoRow('Open windows', String(diagnostics.windows)),
          infoRow('Filesystem nodes', String(diagnostics.vfsNodes)),
          infoRow('Notifications', String(diagnostics.notifications)),
          infoRow('Clipboard entries', String(diagnostics.clipboard)),
          infoRow('Storage backend', diagnostics.storage),
          settingRow({
            title: 'Download session snapshot',
            description: 'A JSON view of the current windows and their app state — useful for debugging.',
            iconName: 'download',
            control: actionButton({
              label: 'Download JSON', iconName: 'download',
              onClick: () => {
                downloadFile(
                  `horizon-session-${Date.now()}.json`,
                  JSON.stringify({ savedAt: new Date().toISOString(), windows: wm.serialize(), settings: settings.getAll() }, null, 2),
                  'application/json'
                );
              },
            }),
          }),
        ]),
        group('Experiments', [
          settingRow({
            title: 'Time Travel',
            description: 'Restore recent window layouts from the list above. Limited to 20 snapshots.',
            iconName: 'history',
            control: h('span', { class: 'badge badge--soft', text: 'Beta' }),
          }),
          settingRow({
            title: 'App grouping',
            description: 'Not implemented yet. A future build will group related windows into tabbed stacks.',
            iconName: 'window',
            control: h('span', { class: 'badge', text: 'Planned' }),
          }),
        ]),
        note('Developer settings are non-destructive unless you press a delete button.', 'info'),
      ];
    }

    const RENDERERS = {
      system: renderSystem,
      personalisation: renderPersonalisation,
      display: renderDisplay,
      accessibility: renderAccessibility,
      privacy: renderPrivacy,
      storage: renderStorage,
      developer: renderDeveloper,
    };

    // ── Navigation / rendering ──────────────────────────────────────────
    function renderNav() {
      clear(navHost);
      for (const section of SECTIONS) {
        const active = section.id === activeSection;
        navHost.appendChild(h('button', {
          class: `settings-nav${active ? ' is-active' : ''}`,
          type: 'button',
          'aria-current': active ? 'page' : undefined,
          onclick: () => setSection(section.id),
        }, icon(section.icon, 17), h('span', { text: section.label })));
      }
    }

    function render() {
      const section = SECTIONS.find((item) => item.id === activeSection) || SECTIONS[0];
      title.textContent = section.label;
      description.textContent = section.description;
      renderNav();
      clear(content);
      const rows = RENDERERS[activeSection]?.() || [];
      content.append(...rows.filter(Boolean));
      content.scrollTop = 0;
      syncControls();
      api.saveState({ section: activeSection });
    }

    /** @param {string} id */
    function setSection(id) {
      if (!SECTIONS.some((section) => section.id === id)) return;
      activeSection = id;
      render();
      main.scrollTop = 0;
      const firstNav = navHost.querySelector(`button:nth-child(${SECTIONS.findIndex((section) => section.id === id) + 1})`);
      firstNav?.focus?.({ preventScroll: true });
    }

    // Keep control states in sync with external changes (quick settings, terminal, etc.).
    function syncControls() {
      for (const el of content.querySelectorAll('[data-switch-key]')) {
        const key = el.getAttribute('data-switch-key') || '';
        const value = Boolean(settings.get(key));
        el.setAttribute('aria-checked', String(value));
        el.classList.toggle('is-on', value);
      }
      for (const groupEl of content.querySelectorAll('[data-segment-key]')) {
        const key = groupEl.getAttribute('data-segment-key') || '';
        const value = String(settings.get(key));
        for (const button of groupEl.querySelectorAll('[data-value]')) {
          const selected = button.getAttribute('data-value') === value;
          button.classList.toggle('is-selected', selected);
          button.setAttribute('aria-pressed', String(selected));
        }
      }
      for (const el of content.querySelectorAll('[data-theme-card]')) {
        const selected = el.getAttribute('data-theme-card') === settings.get('theme');
        el.classList.toggle('is-selected', selected);
        el.setAttribute('aria-pressed', String(selected));
      }
      for (const el of content.querySelectorAll('[data-accent]')) {
        const selected = el.getAttribute('data-accent') === settings.get('accent');
        el.classList.toggle('is-selected', selected);
        el.setAttribute('aria-pressed', String(selected));
      }
      for (const el of content.querySelectorAll('[data-wallpaper]')) {
        const selected = el.getAttribute('data-wallpaper') === settings.get('wallpaper') && !settings.get('customWallpaper');
        el.classList.toggle('is-selected', selected);
        el.setAttribute('aria-pressed', String(selected));
      }
      for (const el of content.querySelectorAll('[data-slider-key]')) {
        const key = el.getAttribute('data-slider-key') || '';
        if (document.activeElement === el) continue;
        const value = Number(settings.get(key));
        /** @type {HTMLInputElement} */ (el).value = String(Math.round(value * 100));
        const label = content.querySelector(`[data-value-for="${key}"]`);
        if (label) label.textContent = `${Math.round(value * 100)}%`;
      }
    }

    const offSettings = bus.on(Events.SETTINGS_CHANGED, () => syncControls());

    render();
    window.setTimeout(() => root.querySelector('.settings-nav')?.focus?.(), 0);

    return {
      onArgs(nextArgs) {
        if (nextArgs && SECTIONS.some((section) => section.id === nextArgs.section)) {
          setSection(nextArgs.section);
        }
      },
      unmount() {
        offSettings();
      },
    };
  },
};
