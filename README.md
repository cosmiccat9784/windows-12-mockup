# Project Horizon — Windows 12

A browser-based desktop simulation with real windows, a virtual filesystem,
persistent local data, and five working applications.

No frameworks. No build step. HTML, CSS, vanilla JavaScript and native ES modules.

![Project Horizon desktop](docs/preview.png)

## Try it

```bash
python3 -m http.server 8080
```

Open **http://localhost:8080** in a modern desktop browser.

ES modules require an HTTP server — opening `index.html` directly from disk
will not work.

Alternatives:

```bash
npx serve . -l 8080     # if Node is available
python -m http.server 8080
```

## What's inside

- **Desktop shell** — custom wallpapers, draggable icons, clock widget, context menus.
- **Window manager** — drag, eight-way resize, snap left/right, maximise, restore,
  minimise, focus order, per-window state and session restore.
- **Floating dock** — Start, search, pinned and running apps, live indicators,
  Clipboard Canvas, show-desktop control, optional magnification.
- **Start launcher** — search across apps, files and actions; pinned grid, recent
  apps, recent files and quick actions.
- **Status bar** — active app, window switcher, tray, quick settings, calendar,
  notifications, live clock.
- **Five applications** — File Explorer, Notepad, Terminal, Calculator, Settings.
- **Virtual filesystem** — folders, text files, copy/rename/delete, search,
  previews, import from your real files, download to your real files.
- **Persistence** — IndexedDB for files, settings, layouts, clipboard history and
  notifications; localStorage for the theme applied before first paint.
- **Innovation features** — Focus Fog, Clipboard Canvas, Time Travel layout
  snapshots, live file previews.

## Keyboard

| Shortcut | Action |
| --- | --- |
| `Ctrl + Space` / `Ctrl + K` | Open the launcher |
| `Escape` | Close the launcher, menus, panels or dialog |
| `Alt + Tab` / `Alt + Shift + Tab` | Cycle windows |
| `Alt + Left / Right` | Snap the active window |
| `Alt + Up` | Maximise / restore the active window |
| `Ctrl + Alt + T` | New terminal |
| `Ctrl + Shift + V` | Clipboard Canvas (when not typing) |
| `Ctrl + S` | Save in Notepad |
| `Ctrl + O` | Open a document in Notepad |
| `F2` / `Delete` | Rename / delete in Explorer |
| `Ctrl + F` | Focus Explorer search |

On macOS, use the same shortcuts with `Ctrl` where shown. `Ctrl + Space` may be
captured by the operating system's Spotlight shortcut.

## The applications

### File Explorer

Breadcrumb navigation, back/forward/up, grid and list views, sortable columns,
quick-access sidebar, global search, file previews, internal copy/cut/paste,
drag files onto folders, real-file import (picker or drag-and-drop), download,
properties and full keyboard operation.

### Notepad

Multiple tabs, autosave for file-backed documents, unsaved-change indicators,
line/column and word counts, virtual file picker, `Ctrl + S`, `Ctrl + O`, and a
discard-changes guard before closing.

### Terminal

A simulated shell over the virtual filesystem. It never runs real OS commands.

```
help  clear  pwd  ls [-l]  cd  mkdir  touch  cat  echo [> file]
rm [-r]  mv  cp  open  edit  tree  theme  date  whoami  history  exit
```

Tab completion, command history, `Ctrl + L` to clear, `Ctrl + C` to cancel a line.

### Calculator

Keyboard-driven arithmetic with a safe expression parser (no `eval`),
percentages, sign toggle, decimal support, a 30-entry history drawer, and
copy-result.

### Settings

Seven sections: System, Personalisation, Display, Accessibility, Privacy,
Storage, Developer. Theme (light/dark/auto), five accents, six wallpapers plus
custom upload, dock/icon sizing, text scale, brightness, reduced motion,
reduced transparency, Focus Fog, notification controls, storage usage,
persistent-storage request, JSON backup/restore and layout history.

## Architecture

```
/
├── index.html
├── css/
│   ├── tokens.css      Design tokens, themes, accents, reduced transparency
│   ├── base.css        Reset, typography, shared controls, dialogs, boot
│   ├── shell.css       Wallpapers, desktop, status bar, lock screen
│   ├── windows.css     Window chrome, states, resize handles, focus fog
│   ├── dock.css        Floating dock
│   ├── launcher.css    Start launcher
│   ├── panels.css      Menus, panels, calendar, clipboard, toasts
│   └── apps.css        Explorer, Notepad, Calculator, Terminal, Settings
├── js/
│   ├── main.js         Boot sequence and global shortcuts
│   ├── core/           Event bus, IndexedDB, localStorage, store, utils
│   ├── ui/             Safe DOM builder, icon registry, app tiles
│   ├── services/       Windows, apps, virtual FS, settings, dialogs,
│   │                   notifications, clipboard
│   ├── shell/          Desktop, dock, launcher, status bar, panels,
│   │                   context menus, lock screen
│   └── apps/           explorer/, notepad/, terminal/, calculator/, settings/
└── README.md
```

### Principles

- **Services own state.** Shell components subscribe through the event bus.
- **Applications follow one contract.** `mount(container, api, args)` returns
  optional `canClose`, `onFocus`, `onArgs` and `unmount` hooks.
- **Targeted updates.** Input and drag paths update only the affected DOM.
- **Persistence is debounced.** Window movement never writes to IndexedDB per frame.
- **Cleanup matters.** Per-window `AbortController`s release listeners on close.
- **No unsafe injection.** User and file content is rendered with `textContent`;
  `innerHTML` is reserved for the trusted icon registry.

## Data and backups

Everything lives in your browser:

| Store | Contents |
| --- | --- |
| `project-horizon` IndexedDB → `vfs` | Virtual files and folders |
| `project-horizon` IndexedDB → `kv` | Settings, session, desktop positions, snapshots, recents |
| `project-horizon` IndexedDB → `clipboard` | Clipboard history |
| `localStorage` → `w12:prefs` | Theme and accent for the first paint |

**Backups:** Settings › Storage › Export backup downloads a JSON bundle with
files, preferences, clipboard and history. Import replaces local data and
reloads the desktop.

Browser storage is not guaranteed. Browsers may evict site data when disk space
is low; the Storage section explains how to request persistence, but no website
can promise data will survive forever. Export backups for anything important.

## Browser support

Built for current Chromium-based browsers (Chrome, Edge, Arc), Firefox and Safari.
It needs ES modules, IndexedDB, CSS `backdrop-filter`, CSS custom properties and
native `<dialog>`. Older browsers fall back gracefully where possible; without
IndexedDB the desktop runs in-memory and warns you that data will not persist.

The simulation runs locally. The only external requests are the Inter and
JetBrains Mono font files from Google Fonts; with no network those fall back to
system fonts.

## Honest limitations

- This is **not** an operating system. The terminal and file tools never touch
  real system files or run real commands.
- Real file access is user-initiated through file pickers, drag-and-drop and
  downloads. The File System Access API is not required.
- Files are text-oriented. Binary images are previewed as placeholders rather
  than decoded.
- Explorer select-all / multi-select is not implemented.
- App grouping (tabbed window stacks), Living Spaces, Desktop Pets and a
  painting app are planned but not built.
- Layout snapshots (Time Travel) store serialisable geometry and app state, not
  arbitrary JavaScript runtime state.
- Browser storage can be cleared by the user or the browser.

## Accessibility

- Full keyboard navigation and visible focus rings.
- Native dialogs for correct modal semantics and focus containment.
- Labelled controls, roving menus and live regions for status messages.
- `prefers-reduced-motion` respected automatically, plus a manual override.
- Reduced transparency, text scaling to 125%, and AA-contrast text colours.
- State is communicated with text and shape, not colour alone.

## Testing notes

Verified in a real browser during development:

- clean boot with no console errors;
- opening all five apps together;
- pointer dragging, eight-way resizing, snapping and maximise/restore;
- minimised-window session restore and maximised-window normal-bounds restore;
- Notepad autosave, tab dirty state and the discard-changes prompt;
- Explorer folder creation, rename prompt, context menus, list/grid views;
- terminal `ls`, `pwd`, `cat`, `mkdir` and error paths;
- calculator arithmetic and history;
- launcher search, keyboard focus and file launch;
- quick settings, calendar, clipboard history and notification toasts;
- theme/accent/wallpaper changes, text scale and reduced transparency;
- backup export/import and theme persistence across reloads;
- 820 × 1180 tablet layout and 600 × 900 launcher layout.

## Development

Useful debug surface (deliberately tiny):

```js
horizon.open('notepad', { fileId: 'n_welcome_root' });
horizon.notify({ title: 'Hello', body: 'From the console' });
horizon.version;
```

To reset while developing, use **Settings › Storage › Reset all local data**, or
clear site data for `localhost` in the browser.

---

Project Horizon · Windows 12 simulation · Tactile Glass / Fluent 3.0
