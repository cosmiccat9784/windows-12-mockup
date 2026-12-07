// @ts-check
import { db } from '../core/database.js';
import { bus, Events } from '../core/eventBus.js';
import { uid, formatBytes } from '../core/utils.js';

export const ROOT_ID = 'root';

const INVALID_CHARS = /[\\/:*?"<>|]/;
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'json', 'js', 'css', 'html', 'svg', 'csv', 'log', 'ini', 'yml', 'yaml']);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif']);
const CODE_EXTENSIONS = new Set(['js', 'css', 'html', 'json', 'py', 'java', 'c', 'cpp', 'sh', 'bat', 'ts']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac']);

/**
 * @typedef {{
 *   id: string, parentId: string | null, name: string, type: 'file'|'folder',
 *   ext: string, content: string, size: number, createdAt: number, updatedAt: number, system?: boolean
 * }} VfsNode
 */

/** @param {string} name */
export function extensionOf(name) {
  const index = name.lastIndexOf('.');
  if (index <= 0 || index === name.length - 1) return '';
  return name.slice(index + 1).toLowerCase();
}

/** @param {VfsNode} node */
export function fileKind(node) {
  if (node.type === 'folder') return 'folder';
  const ext = node.ext || extensionOf(node.name);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  return 'file';
}

/** @param {VfsNode} node */
export function isTextual(node) {
  const kind = fileKind(node);
  return kind === 'text' || kind === 'markdown' || kind === 'code';
}

class VirtualFileSystem {
  constructor() {
    /** @type {Map<string, VfsNode>} */
    this.nodes = new Map();
    this.ready = false;
  }

  async init() {
    const rows = await db.getAll('vfs');
    if (!rows || rows.length === 0) {
      await this._seed();
    } else {
      this.nodes = new Map(rows.map((node) => [node.id, /** @type {any} */ (node)]));
      if (!this.nodes.has(ROOT_ID)) {
        const root = this._rootNode();
        this.nodes.set(ROOT_ID, root);
        await db.put('vfs', root);
      }
    }
    this.ready = true;
    bus.emit(Events.VFS_CHANGED, { type: 'ready' });
  }

  /** @returns {VfsNode} */
  _rootNode() {
    const now = Date.now();
    return {
      id: ROOT_ID, parentId: null, name: 'Home', type: 'folder', ext: '', content: '',
      size: 0, createdAt: now, updatedAt: now, system: true,
    };
  }

  _seed() {
    const now = Date.now();
    const day = 86_400_000;
    /** @type {Omit<VfsNode, 'size'>[]} */
    const raw = [
      this._rootNode(),
      { id: 'n_desktop', parentId: ROOT_ID, name: 'Desktop', type: 'folder', ext: '', content: '', createdAt: now - 30 * day, updatedAt: now - day },
      { id: 'n_documents', parentId: ROOT_ID, name: 'Documents', type: 'folder', ext: '', content: '', createdAt: now - 30 * day, updatedAt: now - day },
      { id: 'n_downloads', parentId: ROOT_ID, name: 'Downloads', type: 'folder', ext: '', content: '', createdAt: now - 30 * day, updatedAt: now - 4 * day },
      { id: 'n_pictures', parentId: ROOT_ID, name: 'Pictures', type: 'folder', ext: '', content: '', createdAt: now - 30 * day, updatedAt: now - 9 * day },
      { id: 'n_projects', parentId: ROOT_ID, name: 'Projects', type: 'folder', ext: '', content: '', createdAt: now - 30 * day, updatedAt: now - 2 * day },

      { id: 'n_welcome_root', parentId: ROOT_ID, name: 'Welcome.txt', type: 'file', ext: 'txt', createdAt: now - 20 * day, updatedAt: now - 2 * day, content:
`Welcome to Project Horizon.

This isn't a screenshot — it's a working desktop running entirely in your browser.

Try this:
  • Double-click a desktop icon, or open the Start launcher.
  • Drag windows by their title bar, or drag them to a screen edge to snap.
  • Use the terminal to explore the virtual filesystem (try: help, ls, tree).
  • Open Settings to switch themes, accents and wallpapers.
  • Copy something, then open Clipboard Canvas from the status bar.

Everything you create lives locally in IndexedDB. Use Settings › Storage to
export a backup at any time.

Built with HTML, CSS and vanilla JavaScript. No frameworks.
` },
      { id: 'n_getting_started', parentId: ROOT_ID, name: 'Getting Started.md', type: 'file', ext: 'md', createdAt: now - 20 * day, updatedAt: now - day, content:
`# Getting started

Project Horizon is a simulation — no real operating-system calls are made.
The files here live in a virtual filesystem backed by IndexedDB.

## Quick actions

- **Open the launcher** — press the Start button, or Ctrl/Cmd + Space.
- **Launch Terminal** — Ctrl + Alt + T.
- **Clipboard Canvas** — Ctrl + Shift + V.
- **Snap a window** — drag it to an edge, or press Alt + Left/Right.
- **Show the desktop** — click the thin handle at the far right of the dock.

## Keyboard

| Shortcut | Action |
| --- | --- |
| Ctrl + Space | Open the launcher |
| Escape | Close menus and panels |
| Alt + Tab | Cycle windows |
| Alt + Left/Right | Snap the focused window |
| Ctrl + Alt + T | New terminal |
| Ctrl + Shift + V | Clipboard Canvas |

## Notes

The editor autosaves file-backed tabs to the virtual filesystem. Untitled
tabs keep their content in the session and prompt before closing.

Enjoy exploring.
` },

      { id: 'n_desktop_scratch', parentId: 'n_desktop', name: 'Scratchpad.md', type: 'file', ext: 'md', createdAt: now - 8 * day, updatedAt: now - 3 * 3_600_000, content:
`# Scratchpad

Ideas for the desktop:

- [ ] Add more snap layouts
- [ ] Desktop pets (maybe)
- [ ] A tiny painting app
- [x] Clipboard canvas

Remember: ship the small, working version first.
` },

      { id: 'n_doc_welcome', parentId: 'n_documents', name: 'Welcome.md', type: 'file', ext: 'md', createdAt: now - 14 * day, updatedAt: now - day, content:
`# Hello, Arlo

This is your documents folder in the Horizon virtual filesystem.

## What lives here

Everything is stored in your browser. Nothing is uploaded anywhere.

## A few things worth trying

1. Create a folder, drop a few notes inside.
2. Open Terminal and run \`tree\` to see the whole structure.
3. Export a backup from **Settings › Storage**.

> Tip: Notepad autosaves after you pause typing.
` },
      { id: 'n_doc_ideas', parentId: 'n_documents', name: 'Project Ideas.md', type: 'file', ext: 'md', createdAt: now - 12 * day, updatedAt: now - 2 * day, content:
`# Project ideas

## Small and finishable

- A pomodoro timer widget on the desktop
- A palette generator that saves swatches to Pictures
- A daily journal app with entries stored in Documents

## Bigger

- Split view / app grouping
- A simple markdown preview pane for Notepad
- "Living" wallpapers that react to the time of day

## Notes

The best feature is the one that removes a step from a common task.
` },
      { id: 'n_doc_brief', parentId: 'n_documents', name: 'Horizon brief.md', type: 'file', ext: 'md', createdAt: now - 9 * day, updatedAt: now - 9 * day, content:
`# Project Horizon — design notes

## Identity

Tactile Glass: layered surfaces, restrained blur, confident type.
Prism Blue is the primary accent; teal and amber are supporting notes.

## Principles

1. The desktop should feel fast before it feels clever.
2. Every visible control does something real.
3. Motion explains state; it never decorates.
4. Accessibility is part of the design, not a pass at the end.

## Open questions

- How much transparency is too much?
- Does the dock need magnification, or is scale-on-hover enough?
- Where does the command palette live?
` },
      { id: 'n_notes', parentId: 'n_documents', name: 'Notes', type: 'folder', ext: '', content: '', createdAt: now - 10 * day, updatedAt: now - day },
      { id: 'n_note_meeting', parentId: 'n_notes', name: 'Meeting notes.txt', type: 'file', ext: 'txt', createdAt: now - 6 * day, updatedAt: now - 6 * day, content:
`Design review — desktop shell

Present: Arlo, plus a room full of imaginary specialists.

Decisions
- Dock stays compact; magnification is subtle.
- Window controls stay on the right.
- Snap previews use the accent colour at low opacity.
- The launcher closes on outside click, Escape, or launch.

Follow-ups
- Verify contrast on glass surfaces in light mode.
- Check reduced-motion behaviour for window open/close.
- Write down the keyboard map somewhere discoverable.
` },
      { id: 'n_note_ideas', parentId: 'n_notes', name: 'Ideas.txt', type: 'file', ext: 'txt', createdAt: now - 5 * day, updatedAt: now - 2 * day, content:
`Random notes

- The live pill could show the current window and jump between windows.
- A tiny "focus" mode that fogs everything but the active window.
- Desktop clock widget should be optional.
- Terminal could support tab completion. (It does.)
- Maybe a canvas for clipboard history? (Also done.)
` },

      { id: 'n_downloads_changelog', parentId: 'n_downloads', name: 'changelog.txt', type: 'file', ext: 'txt', createdAt: now - 4 * day, updatedAt: now - 4 * day, content:
`Project Horizon — build notes

v0.9
- Window manager: drag, resize, snap, minimize, maximize
- Dock, launcher, status bar, quick settings, calendar
- Explorer, Notepad, Calculator, Settings, Terminal
- Virtual filesystem with persistence and export/import
- Clipboard Canvas, Focus Fog, layout history

v0.8
- Design tokens, themes, accents
- IndexedDB storage layer with in-memory fallback

v0.7
- Initial shell and desktop grid
` },
      { id: 'n_downloads_wallpapers', parentId: 'n_downloads', name: 'wallpaper-concepts.md', type: 'file', ext: 'md', createdAt: now - 4 * day, updatedAt: now - 3 * day, content:
`# Wallpaper concepts

- **Aurora** — deep navy with slow ribbons of blue and teal.
- **Nebula** — violet and indigo, softer, more atmospheric.
- **Ember** — warm dusk; amber fading into crimson.
- **Graphite** — quiet, almost monochrome. Good for long sessions.
- **Daybreak** — pale sky, peach light. Pairs with the light theme.
- **Meadow** — soft green haze. Calm without being boring.

These are all CSS gradients — no image downloads, no layout shift.
` },

      { id: 'n_pictures_notes', parentId: 'n_pictures', name: 'Wallpaper notes.md', type: 'file', ext: 'md', createdAt: now - 9 * day, updatedAt: now - 9 * day, content:
`# Pictures

There are no binary photos seeded here yet.

You can set your own image as the wallpaper in
**Settings › Personalisation › Wallpaper**. Images are downscaled and stored
locally in IndexedDB — they never leave your machine.
` },

      { id: 'n_projects_horizon', parentId: 'n_projects', name: 'horizon', type: 'folder', ext: '', content: '', createdAt: now - 7 * day, updatedAt: now - day },
      { id: 'n_proj_readme', parentId: 'n_projects_horizon', name: 'README.md', type: 'file', ext: 'md', createdAt: now - 7 * day, updatedAt: now - day, content:
`# horizon

The desktop simulation you're looking at.

## Run it

\`\`\`sh
python -m http.server 8080
\`\`\`

Then open http://localhost:8080.

ES modules require a server; opening index.html directly will not work.

## Structure

- \`css/\` — design tokens and component styles
- \`js/core/\` — event bus, storage, database, utilities
- \`js/services/\` — window manager, apps, files, settings, dialogs
- \`js/shell/\` — desktop, dock, launcher, status bar, panels
- \`js/apps/\` — the bundled applications

## Principles

- No frameworks, no build step.
- Services own state; the shell subscribes.
- Every control does something real.
` },
      { id: 'n_proj_roadmap', parentId: 'n_projects_horizon', name: 'roadmap.txt', type: 'file', ext: 'txt', createdAt: now - 6 * day, updatedAt: now - 6 * day, content:
`Roadmap

Now
  [x] Window snapping
  [x] Persistence and session restore
  [x] Clipboard Canvas
  [x] Focus Fog
  [x] Layout history (Time Travel)

Next
  [ ] App grouping / tabbed window stacks
  [ ] Desktop pets (optional, lightweight)
  [ ] Richer file previews
  [ ] Living Spaces (multiple desktops)
` },
      { id: 'n_proj_experiments', parentId: 'n_projects', name: 'experiments.txt', type: 'file', ext: 'txt', createdAt: now - 3 * day, updatedAt: now - 3 * day, content:
`Experiments

- Try a 4-column window grid instead of free placement?
- Should the dock auto-hide when a window is maximized?
- Light theme wallpaper: keep dark or follow the theme?
- A command palette (Ctrl+K) that can launch apps, open files, and toggle settings.
` },
    ];

    /** @type {VfsNode[]} */
    const nodes = raw.map((node) => {
      const content = node.content || '';
      return {
        ...node,
        content,
        size: node.type === 'file' ? new TextEncoder().encode(content).length : 0,
        system: node.id === ROOT_ID || Boolean(node.system),
      };
    });

    this.nodes = new Map(nodes.map((node) => [node.id, node]));
    return Promise.all(nodes.map((node) => db.put('vfs', node)));
  }

  /** @param {string} id */
  get(id) {
    return this.nodes.get(id) || null;
  }

  /** @param {string} id */
  requireNode(id) {
    const node = this.nodes.get(id);
    if (!node) throw new Error('That item no longer exists.');
    return node;
  }

  /**
   * @param {string} parentId
   * @returns {VfsNode[]}
   */
  list(parentId, sort = 'name') {
    const children = [...this.nodes.values()].filter((node) => node.parentId === parentId);
    return sortNodes(children, sort);
  }

  /** @param {string} parentId */
  countChildren(parentId) {
    let count = 0;
    for (const node of this.nodes.values()) if (node.parentId === parentId) count += 1;
    return count;
  }

  /**
   * @param {string} parentId
   * @param {string} name
   */
  findChild(parentId, name) {
    const target = name.toLowerCase();
    for (const node of this.nodes.values()) {
      if (node.parentId === parentId && node.name.toLowerCase() === target) return node;
    }
    return null;
  }

  /**
   * @param {string} parentId
   * @param {string} name
   * @returns {string} validated name
   */
  validateName(parentId, name, ignoreId = '') {
    const cleaned = String(name ?? '').trim();
    if (!cleaned) throw new Error('Name cannot be empty.');
    if (cleaned.length > 120) throw new Error('Name is too long (120 characters maximum).');
    if (cleaned === '.' || cleaned === '..') throw new Error('That name is reserved.');
    if (INVALID_CHARS.test(cleaned)) throw new Error('Names cannot contain \\ / : * ? " < > |');
    const existing = this.findChild(parentId, cleaned);
    if (existing && existing.id !== ignoreId) throw new Error(`"${cleaned}" already exists here.`);
    return cleaned;
  }

  /**
   * @param {{ parentId?: string, name: string, type?: 'file'|'folder', content?: string }} options
   * @returns {Promise<VfsNode>}
   */
  async create({ parentId = ROOT_ID, name, type = 'file', content = '' }) {
    const parent = this.requireNode(parentId);
    if (parent.type !== 'folder') throw new Error('You can only create items inside a folder.');
    const cleaned = this.validateName(parentId, name);
    const now = Date.now();
    /** @type {VfsNode} */
    const node = {
      id: uid('n'),
      parentId,
      name: cleaned,
      type,
      ext: type === 'file' ? extensionOf(cleaned) : '',
      content: type === 'file' ? String(content) : '',
      size: type === 'file' ? new TextEncoder().encode(String(content)).length : 0,
      createdAt: now,
      updatedAt: now,
      system: false,
    };
    this.nodes.set(node.id, node);
    const ok = await db.put('vfs', node);
    if (!ok) {
      this.nodes.delete(node.id);
      throw new Error('Browser storage is full or unavailable. The item was not created.');
    }
    this._changed('create', node);
    return node;
  }

  /**
   * @param {string} id
   * @param {string} content
   */
  async write(id, content) {
    const node = this.requireNode(id);
    if (node.type !== 'file') throw new Error('Only files can be edited.');
    node.content = String(content);
    node.size = new TextEncoder().encode(node.content).length;
    node.updatedAt = Date.now();
    const ok = await db.put('vfs', node);
    if (!ok) throw new Error('Browser storage is full or unavailable. Your edit could not be saved.');
    this._changed('write', node);
    return node;
  }

  /**
   * @param {string} id
   * @param {string} name
   */
  async rename(id, name) {
    const node = this.requireNode(id);
    if (node.id === ROOT_ID) throw new Error('The home folder cannot be renamed.');
    if (!node.parentId) throw new Error('This item cannot be renamed.');
    const cleaned = this.validateName(node.parentId, name, node.id);
    node.name = cleaned;
    node.ext = node.type === 'file' ? extensionOf(cleaned) : '';
    node.updatedAt = Date.now();
    await db.put('vfs', node);
    this._changed('rename', node);
    return node;
  }

  /**
   * @param {string} id
   * @returns {Promise<number>} number of removed nodes
   */
  async remove(id) {
    const node = this.requireNode(id);
    if (node.id === ROOT_ID) throw new Error('The home folder cannot be deleted.');
    const doomed = this._collectSubtree(id);
    for (const entry of doomed) this.nodes.delete(entry.id);
    await Promise.all(doomed.map((entry) => db.delete('vfs', entry.id)));
    bus.emit(Events.VFS_CHANGED, { type: 'delete', ids: doomed.map((entry) => entry.id), parentId: node.parentId });
    return doomed.length;
  }

  /**
   * @param {string} id
   * @param {string} destParentId
   */
  async move(id, destParentId) {
    const node = this.requireNode(id);
    const dest = this.requireNode(destParentId);
    if (node.id === ROOT_ID) throw new Error('The home folder cannot be moved.');
    if (dest.type !== 'folder') throw new Error('That destination is not a folder.');
    if (id === destParentId) throw new Error('An item cannot be moved into itself.');
    if (this._isDescendant(destParentId, id)) throw new Error('An item cannot be moved into its own subfolder.');
    if (node.parentId === destParentId) return node;
    this.validateName(destParentId, node.name, node.id);
    node.parentId = destParentId;
    node.updatedAt = Date.now();
    await db.put('vfs', node);
    this._changed('move', node);
    return node;
  }

  /**
   * Deep-copy a node into a folder.
   * @param {string} id
   * @param {string} destParentId
   * @returns {Promise<VfsNode>}
   */
  async copy(id, destParentId) {
    const source = this.requireNode(id);
    const dest = this.requireNode(destParentId);
    if (dest.type !== 'folder') throw new Error('That destination is not a folder.');
    const name = this._uniqueName(destParentId, source.name, source.type === 'file' ? source.ext : '');
    const clone = await this._cloneInto(source, destParentId, name);
    bus.emit(Events.VFS_CHANGED, { type: 'copy', ids: [clone.id], parentId: destParentId });
    return clone;
  }

  /**
   * @param {VfsNode} source
   * @param {string} parentId
   * @param {string} name
   * @returns {Promise<VfsNode>}
   */
  async _cloneInto(source, parentId, name) {
    const now = Date.now();
    const node = {
      ...source,
      id: uid('n'),
      parentId,
      name,
      ext: source.type === 'file' ? extensionOf(name) : '',
      createdAt: now,
      updatedAt: now,
      system: false,
    };
    this.nodes.set(node.id, node);
    await db.put('vfs', node);
    if (source.type === 'folder') {
      for (const child of [...this.nodes.values()].filter((entry) => entry.parentId === source.id)) {
        await this._cloneInto(child, node.id, child.name);
      }
    }
    return node;
  }

  /**
   * @param {string} parentId
   * @param {string} name
   * @param {string} ext
   */
  _uniqueName(parentId, name, ext) {
    const dot = ext ? `.${ext}` : '';
    const base = dot && name.toLowerCase().endsWith(dot) ? name.slice(0, -dot.length) : name;
    let candidate = `${base} copy${dot}`;
    let counter = 2;
    while (this.findChild(parentId, candidate)) {
      candidate = `${base} copy ${counter}${dot}`;
      counter += 1;
    }
    return candidate;
  }

  /** @param {string} id */
  _collectSubtree(id) {
    /** @type {VfsNode[]} */
    const out = [];
    const node = this.nodes.get(id);
    if (!node) return out;
    out.push(node);
    for (const child of [...this.nodes.values()].filter((entry) => entry.parentId === id)) {
      out.push(...this._collectSubtree(child.id));
    }
    return out;
  }

  /**
   * @param {string} maybeChild
   * @param {string} ancestor
   */
  _isDescendant(maybeChild, ancestor) {
    let current = this.nodes.get(maybeChild);
    while (current?.parentId) {
      if (current.parentId === ancestor) return true;
      current = this.nodes.get(current.parentId);
    }
    return false;
  }

  /**
   * Resolve a path string. Supports absolute paths, relative names and `..`.
   * @param {string} input
   * @param {string} [cwdId]
   * @returns {VfsNode | null}
   */
  resolvePath(input, cwdId = ROOT_ID) {
    let text = String(input ?? '').trim();
    if (!text || text === '.' || text === '~') return this.get(cwdId) || this.get(ROOT_ID);
    let current;
    if (text.startsWith('~')) {
      current = this.get(ROOT_ID);
      text = text.slice(1);
      if (text.startsWith('/')) text = text.slice(1);
    } else if (text.startsWith('/')) {
      current = this.get(ROOT_ID);
      text = text.slice(1);
    } else {
      current = this.get(cwdId) || this.get(ROOT_ID);
    }
    for (const part of text.split('/')) {
      if (!part || part === '.') continue;
      if (!current || current.type !== 'folder') return null;
      if (part === '..') {
        current = current.parentId ? this.get(current.parentId) : current;
        continue;
      }
      current = this.findChild(current.id, part);
      if (!current) return null;
    }
    return current || null;
  }

  /** @param {string} id */
  pathSegments(id) {
    /** @type {VfsNode[]} */
    const segments = [];
    let current = this.nodes.get(id);
    while (current && current.id !== ROOT_ID) {
      segments.unshift(current);
      current = current.parentId ? this.nodes.get(current.parentId) : undefined;
    }
    return segments;
  }

  /** @param {string} id */
  pathString(id) {
    const segments = this.pathSegments(id);
    return '/' + segments.map((node) => node.name).join('/');
  }

  /** @param {string} id */
  parentOf(id) {
    const node = this.nodes.get(id);
    return node?.parentId ? this.nodes.get(node.parentId) || null : null;
  }

  /**
   * @param {string} query
   * @param {string} [scopeId]
   * @returns {Array<VfsNode & { path: string }>}
   */
  search(query, scopeId = ROOT_ID) {
    const term = query.trim().toLowerCase();
    if (!term) return [];
    const scope = this.get(scopeId);
    /** @type {Array<VfsNode & { path: string }>} */
    const results = [];
    for (const node of this.nodes.values()) {
      if (node.id === scopeId) continue;
      if (!node.name.toLowerCase().includes(term)) continue;
      if (scope && scope.id !== ROOT_ID && !this._isDescendant(node.id, scope.id) && node.id !== scope.id) continue;
      results.push(Object.assign({}, node, { path: this.pathString(node.id) }));
      if (results.length >= 100) break;
    }
    return results.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** All text-like files, for open dialogs. */
  textFiles() {
    return [...this.nodes.values()]
      .filter((node) => node.type === 'file' && isTextual(node))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** @param {string} id */
  ensureUniqueChildName(parentId, name) {
    return this.validateName(parentId, name);
  }

  stats() {
    let files = 0;
    let folders = 0;
    let bytes = 0;
    for (const node of this.nodes.values()) {
      if (node.id === ROOT_ID) continue;
      if (node.type === 'folder') folders += 1;
      else { files += 1; bytes += node.size || 0; }
    }
    return { files, folders, bytes, readable: formatBytes(bytes) };
  }

  exportAll() {
    return [...this.nodes.values()];
  }

  /**
   * Replace the whole filesystem (used by backup restore).
   * @param {VfsNode[]} nodes
   */
  async importAll(nodes) {
    if (!Array.isArray(nodes) || nodes.length === 0) throw new Error('Backup contains no files.');
    if (!nodes.some((node) => node.id === ROOT_ID)) throw new Error('Backup is missing the home folder.');
    await db.clear('vfs');
    this.nodes = new Map();
    for (const node of nodes) {
      if (!node || typeof node.id !== 'string' || typeof node.name !== 'string') continue;
      /** @type {VfsNode} */
      const normalised = {
        id: node.id,
        parentId: node.parentId ?? null,
        name: node.name,
        type: node.type === 'folder' ? 'folder' : 'file',
        ext: node.ext || (node.type === 'file' ? extensionOf(node.name) : ''),
        content: typeof node.content === 'string' ? node.content : '',
        size: Number(node.size) || 0,
        createdAt: Number(node.createdAt) || Date.now(),
        updatedAt: Number(node.updatedAt) || Date.now(),
        system: Boolean(node.system),
      };
      this.nodes.set(normalised.id, normalised);
      await db.put('vfs', normalised);
    }
    this._changed('import', null);
  }

  /** @param {string} type @param {VfsNode | null} node */
  _changed(type, node) {
    bus.emit(Events.VFS_CHANGED, { type, node, parentId: node?.parentId ?? null, id: node?.id ?? null });
  }
}

/**
 * @param {VfsNode[]} nodes
 * @param {string} sort
 */
function sortNodes(nodes, sort = 'name') {
  const foldersFirst = (a, b) => (a.type === b.type ? 0 : a.type === 'folder' ? -1 : 1);
  const copy = [...nodes];
  if (sort === 'modified') {
    copy.sort((a, b) => foldersFirst(a, b) || b.updatedAt - a.updatedAt);
  } else if (sort === 'size') {
    copy.sort((a, b) => foldersFirst(a, b) || (b.size || 0) - (a.size || 0));
  } else if (sort === 'type') {
    copy.sort((a, b) => foldersFirst(a, b) || (a.ext || '').localeCompare(b.ext || '') || a.name.localeCompare(b.name));
  } else {
    copy.sort((a, b) => foldersFirst(a, b) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  }
  return copy;
}

export const vfs = new VirtualFileSystem();
export { formatBytes };
