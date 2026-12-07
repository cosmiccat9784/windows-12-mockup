// @ts-check
import { h, clear } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { debounce, uid, clamp } from '../../core/utils.js';
import { vfs, isTextual } from '../../services/virtualFileSystem.js';
import { notifications } from '../../services/notificationService.js';
import { openDialog, confirmDialog, promptDialog } from '../../services/dialogService.js';

const AUTOSAVE_DELAY = 850;

export const notepadApp = {
  id: 'notepad',
  name: 'Notepad',
  icon: 'file-text',
  singleInstance: false,
  defaultSize: { w: 820, h: 600 },
  minSize: { w: 420, h: 300 },

  /**
   * @param {HTMLElement} container
   * @param {any} api
   * @param {any} args
   */
  mount(container, api, args) {
    const restored = args.initialState && typeof args.initialState === 'object' ? args.initialState : null;

    /**
     * @typedef {{ key:string, fileId:string|null, name:string, content:string, saved:string, dirty:boolean }} Tab
     */

    /** @type {Tab[]} */
    let tabs = [];
    let activeIndex = 0;

    /** @param {Partial<Tab>} [seed] @returns {Tab} */
    function createTab(seed = {}) {
      return {
        key: uid('tab'),
        fileId: seed.fileId ?? null,
        name: seed.name ?? nextUntitledName(),
        content: seed.content ?? '',
        saved: seed.saved ?? seed.content ?? '',
        dirty: seed.dirty ?? false,
      };
    }

    function nextUntitledName() {
      if (!tabs.some((tab) => tab.name === 'Untitled')) return 'Untitled';
      let counter = 2;
      while (tabs.some((tab) => tab.name === `Untitled ${counter}`)) counter += 1;
      return `Untitled ${counter}`;
    }

    // Rehydrate from the previous session.
    if (restored && Array.isArray(restored.tabs) && restored.tabs.length > 0) {
      for (const item of restored.tabs) {
        let content = typeof item.content === 'string' ? item.content : '';
        let saved = content;
        let name = typeof item.name === 'string' ? item.name : 'Untitled';
        let fileId = typeof item.fileId === 'string' ? item.fileId : null;
        let dirty = Boolean(item.dirty);
        const node = fileId ? vfs.get(fileId) : null;
        if (node && node.type === 'file') {
          saved = node.content;
          name = node.name;
          if (!dirty) content = node.content;
        } else if (fileId) {
          fileId = null;
          dirty = true;
        }
        tabs.push(createTab({ fileId, name, content, saved, dirty }));
      }
      activeIndex = clamp(Number(restored.activeIndex) || 0, 0, tabs.length - 1);
    }

    if (tabs.length === 0) {
      tabs.push(createTab());
    }

    // ── DOM ──────────────────────────────────────────────────────────────
    const tabsHost = h('div', { class: 'note-tabs', role: 'tablist', 'aria-label': 'Open documents' });
    const editor = h('textarea', {
      class: 'note-editor',
      spellcheck: 'true',
      'aria-label': 'Document text',
      placeholder: 'Start writing…',
    });
    const statusText = h('div', { class: 'note-status__text' });
    const caretText = h('div', { class: 'note-status__caret', 'aria-live': 'off' });
    const saveStateEl = h('div', { class: 'note-status__save' });

    const toolbar = h('div', { class: 'note-toolbar' },
      h('div', { class: 'note-toolbar__actions' },
        h('button', {
          class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => openPicker(),
        }, icon('folder-open', 15), h('span', { text: 'Open' })),
        h('button', {
          class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => saveActive(),
        }, icon('save', 15), h('span', { text: 'Save' })),
        h('button', {
          class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => saveActive({ saveAs: true }),
        }, icon('file-plus', 15), h('span', { text: 'Save as' }))
      ),
      h('div', { class: 'note-toolbar__meta' }, saveStateEl)
    );

    const root = h('div', { class: 'notepad' },
      h('div', { class: 'note-tabbar' },
        tabsHost,
        h('button', {
          class: 'note-tabbar__new',
          type: 'button',
          'aria-label': 'New tab',
          title: 'New tab (Alt+N)',
          onclick: () => newTab(),
        }, icon('plus', 15))
      ),
      toolbar,
      h('div', { class: 'note-editor-wrap' }, editor),
      h('div', { class: 'note-status' }, statusText, caretText, h('div', { class: 'note-status__spacer' }))
    );

    container.appendChild(root);

    // ── Rendering ────────────────────────────────────────────────────────
    function renderTabs() {
      clear(tabsHost);
      tabs.forEach((tab, index) => {
        const active = index === activeIndex;
        const wrapper = h('div', { class: `note-tab${active ? ' is-active' : ''}`, role: 'presentation' },
          h('button', {
            class: 'note-tab__label',
            type: 'button',
            role: 'tab',
            'aria-selected': String(active),
            title: tab.name,
            onclick: () => activate(index),
            onauxclick: (event) => { if (event.button === 1) closeTab(index); },
          },
            h('span', { class: 'note-tab__name', text: tab.name }),
            h('span', { class: 'note-tab__dot', hidden: !tab.dirty, 'aria-label': 'Unsaved changes' })
          ),
          h('button', {
            class: 'note-tab__close',
            type: 'button',
            'aria-label': `Close ${tab.name}`,
            onclick: (event) => { event.stopPropagation(); closeTab(index); },
          }, icon('close', 12))
        );
        tabsHost.appendChild(wrapper);
      });
    }

    function activate(index) {
      if (index === activeIndex && editor.value === tabs[index]?.content) return;
      // Persist the current editor contents first.
      const current = tabs[activeIndex];
      if (current) current.content = editor.value;
      activeIndex = clamp(index, 0, tabs.length - 1);
      const tab = tabs[activeIndex];
      editor.value = tab.content;
      renderTabs();
      updateStatus();
      updateTitle();
      api.saveState(sessionState());
      editor.focus({ preventScroll: true });
    }

    function updateTitle() {
      const tab = tabs[activeIndex];
      if (!tab) {
        api.setTitle('Notepad');
        return;
      }
      api.setTitle(`${tab.name}${tab.dirty ? ' •' : ''} — Notepad`);
    }

    function updateStatus() {
      const tab = tabs[activeIndex];
      if (!tab) return;
      const content = editor.value;
      const words = content.trim() ? content.trim().split(/\s+/).length : 0;
      const position = editor.selectionStart || 0;
      const before = content.slice(0, position);
      const line = before.split('\n').length;
      const column = position - before.lastIndexOf('\n');
      caretText.textContent = `Ln ${line}, Col ${column}`;
      statusText.textContent = `${words} word${words === 1 ? '' : 's'} · ${content.length} character${content.length === 1 ? '' : 's'}`;
      if (tab.fileId && tab.dirty) {
        setSaveState('Unsaved changes', 'dirty');
      } else if (tab.fileId) {
        setSaveState('Saved', 'saved');
      } else {
        setSaveState('Not saved yet', 'idle');
      }
    }

    /** @param {string} text @param {'saved'|'dirty'|'idle'|'saving'} state */
    function setSaveState(text, state) {
      saveStateEl.textContent = text;
      saveStateEl.dataset.state = state;
    }

    const persistSession = debounce(() => api.saveState(sessionState()), 450);

    function sessionState() {
      return {
        tabs: tabs.map((tab) => ({
          fileId: tab.fileId,
          name: tab.name,
          content: tab.content,
          dirty: tab.dirty,
        })),
        activeIndex,
      };
    }

    // ── Editing ──────────────────────────────────────────────────────────
    editor.addEventListener('input', () => {
      const tab = tabs[activeIndex];
      if (!tab) return;
      tab.content = editor.value;
      tab.dirty = tab.content !== tab.saved;
      renderTabs();
      updateTitle();
      updateStatus();
      persistSession();
      if (tab.fileId && tab.dirty) scheduleAutosave(tab);
    });

    editor.addEventListener('keyup', updateStatus);
    editor.addEventListener('click', updateStatus);
    editor.addEventListener('select', updateStatus);

    const autosaveTimers = new Map();
    /** @param {Tab} tab */
    function scheduleAutosave(tab) {
      const existing = autosaveTimers.get(tab.key);
      if (existing) clearTimeout(existing);
      autosaveTimers.set(tab.key, window.setTimeout(async () => {
        autosaveTimers.delete(tab.key);
        if (!tab.fileId || !tab.dirty) return;
        setSaveState('Saving…', 'saving');
        try {
          const snapshot = tab.content;
          await vfs.write(tab.fileId, snapshot);
          tab.saved = snapshot;
          tab.dirty = tab.content !== snapshot;
          if (tabs.includes(tab)) {
            renderTabs();
            updateTitle();
            if (tabs[activeIndex] === tab) updateStatus();
            persistSession();
          }
        } catch (err) {
          setSaveState('Save failed', 'dirty');
          notifications.notify({
            title: 'Autosave failed',
            body: err instanceof Error ? err.message : 'The file could not be written.',
            appId: 'notepad',
            iconName: 'file-text',
          });
        }
      }, AUTOSAVE_DELAY));
    }

    function newTab() {
      const tab = createTab();
      tabs.push(tab);
      activeIndex = tabs.length - 1;
      editor.value = tab.content;
      renderTabs();
      updateStatus();
      updateTitle();
      persistSession();
      editor.focus({ preventScroll: true });
    }

    /**
     * @param {string} fileId
     * @returns {boolean} whether it was already open
     */
    function openFileInTab(fileId) {
      const existing = tabs.findIndex((tab) => tab.fileId === fileId);
      if (existing !== -1) {
        activate(existing);
        return true;
      }
      const node = vfs.get(fileId);
      if (!node || node.type !== 'file') return false;
      if (!isTextual(node)) {
        notifications.notify({ title: 'Cannot open this file', body: 'Notepad only opens text-based files.', appId: 'notepad', iconName: 'file-text' });
        return false;
      }
      const tab = createTab({ fileId, name: node.name, content: node.content, saved: node.content });
      tabs.push(tab);
      activeIndex = tabs.length - 1;
      editor.value = tab.content;
      renderTabs();
      updateStatus();
      updateTitle();
      persistSession();
      return false;
    }

    async function closeTab(index) {
      const tab = tabs[index];
      if (!tab) return;
      if (tab.dirty) {
        const ok = await confirmDialog({
          title: 'Discard changes?',
          message: `“${tab.name}” has unsaved changes. Closing it will discard them.`,
          confirmText: 'Discard',
          danger: true,
        });
        if (!ok) return;
      }
      const timer = autosaveTimers.get(tab.key);
      if (timer) { clearTimeout(timer); autosaveTimers.delete(tab.key); }
      const wasActive = index === activeIndex;
      tabs.splice(index, 1);
      if (tabs.length === 0) {
        api.close();
        return;
      }
      if (wasActive) {
        activeIndex = Math.min(index, tabs.length - 1);
        editor.value = tabs[activeIndex].content;
        updateStatus();
      } else if (index < activeIndex) {
        activeIndex -= 1;
      }
      renderTabs();
      updateTitle();
      persistSession();
    }

    // ── Saving ───────────────────────────────────────────────────────────
    /**
     * @param {{ saveAs?: boolean }} [options]
     * @returns {Promise<boolean>}
     */
    async function saveActive({ saveAs = false } = {}) {
      const tab = tabs[activeIndex];
      if (!tab) return false;
      tab.content = editor.value;
      if (!tab.fileId || saveAs) {
        const name = await promptDialog({
          title: saveAs ? 'Save a copy' : 'Save document',
          message: 'Saved files live in Documents in the virtual filesystem.',
          label: 'File name',
          value: tab.fileId ? tab.name : (tab.name.startsWith('Untitled') ? 'Untitled.md' : tab.name),
          confirmText: 'Save',
          validate: (value) => {
            try { vfs.validateName('n_documents', value); return null; } catch (err) { return /** @type {Error} */ (err).message; }
          },
        });
        if (!name) return false;
        try {
          const node = await vfs.create({ parentId: 'n_documents', name, type: 'file', content: tab.content });
          tab.fileId = node.id;
          tab.name = node.name;
          tab.saved = tab.content;
          tab.dirty = false;
          renderTabs();
          updateStatus();
          updateTitle();
          persistSession();
          notifications.notify({ title: 'Saved to Documents', body: node.name, appId: 'notepad', iconName: 'file-text', timeout: 2600 });
          return true;
        } catch (err) {
          await api.alert({
            title: 'Could not save',
            message: err instanceof Error ? err.message : 'The file could not be saved.',
          });
          return false;
        }
      }

      try {
        await vfs.write(tab.fileId, tab.content);
        tab.saved = tab.content;
        tab.dirty = false;
        renderTabs();
        updateStatus();
        updateTitle();
        setSaveState('Saved', 'saved');
        persistSession();
        return true;
      } catch (err) {
        await api.alert({
          title: 'Could not save',
          message: err instanceof Error ? err.message : 'The file could not be written.',
        });
        return false;
      }
    }

    // ── Open picker ──────────────────────────────────────────────────────
    async function openPicker() {
      /** @type {string | null} */
      let selected = null;
      const list = h('div', { class: 'picker-list', role: 'listbox', 'aria-label': 'Files' });

      const render = (query = '') => {
        clear(list);
        const files = vfs.textFiles().filter((file) => file.name.toLowerCase().includes(query.toLowerCase()));
        if (files.length === 0) {
          list.appendChild(h('div', { class: 'picker-empty' },
            h('p', { text: query ? 'No matching files' : 'No text files yet' }),
            h('span', { text: query ? 'Try a different name.' : 'Create one in Notepad or File Explorer.' })
          ));
          return;
        }
        for (const file of files) {
          const active = selected === file.id;
          const button = h('button', {
            class: `picker-row${active ? ' is-selected' : ''}`,
            type: 'button',
            role: 'option',
            'aria-selected': String(active),
            onclick: () => { selected = file.id; render(query); },
            ondblclick: () => {
              selected = file.id;
              const primary = /** @type {HTMLElement | null} */ (list.closest('dialog')?.querySelector('.btn--primary'));
              primary?.click();
            },
          },
            h('span', { class: 'picker-row__icon' }, icon(file.ext === 'md' ? 'file-text' : 'file', 17)),
            h('span', { class: 'picker-row__body' },
              h('span', { class: 'picker-row__name', text: file.name }),
              h('span', { class: 'picker-row__path', text: vfs.pathString(file.id) })
            ),
            h('span', { class: 'picker-row__meta', text: `${file.content.length} characters` })
          );
          list.appendChild(button);
        }
      };

      const search = h('input', {
        class: 'field__input',
        type: 'search',
        placeholder: 'Find a file',
        'aria-label': 'Find a file',
        oninput: (event) => render(/** @type {HTMLInputElement} */ (event.target).value),
      });

      render();
      const content = h('div', { class: 'picker' }, search, list);
      const error = h('p', { class: 'field__error', role: 'alert' });
      content.appendChild(error);

      const outcome = await openDialog({
        title: 'Open a document',
        description: 'Text files in the virtual filesystem.',
        content,
        actions: [
          { label: 'Cancel', value: 'cancel', variant: 'ghost' },
          { label: 'Open', value: 'open', variant: 'primary' },
        ],
        beforeSubmit: () => {
          if (!selected) {
            error.textContent = 'Select a file first.';
            return false;
          }
          return true;
        },
      });

      if (outcome === 'open' && selected) {
        openFileInTab(selected);
      }
    }

    // ── Toolbar shortcuts ────────────────────────────────────────────────
    /** @param {KeyboardEvent} event */
    const onKeyDown = (event) => {
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && !event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveActive();
      } else if (modifier && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        openPicker();
      } else if (event.altKey && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        newTab();
      } else if (event.altKey && event.key.toLowerCase() === 'w') {
        event.preventDefault();
        closeTab(activeIndex);
      }
    };
    container.addEventListener('keydown', onKeyDown);

    // ── Boot ─────────────────────────────────────────────────────────────
    editor.value = tabs[activeIndex]?.content ?? '';
    renderTabs();
    updateStatus();
    updateTitle();

    if (typeof args.fileId === 'string') {
      openFileInTab(args.fileId);
    }

    // Persist the initial state so a restored window reopens its tabs.
    api.saveState(sessionState());

    window.setTimeout(() => {
      editor.focus({ preventScroll: true });
      editor.setSelectionRange(editor.value.length, editor.value.length);
      updateStatus();
    }, 0);

    return {
      async canClose() {
        // File-backed tabs can always be flushed safely before closing.
        for (const tab of tabs) {
          if (tab.fileId && tab.dirty) {
            try {
              await vfs.write(tab.fileId, tab.content);
              tab.saved = tab.content;
              tab.dirty = false;
            } catch { /* fall through to the prompt */ }
          }
        }
        const dirtyTabs = tabs.filter((tab) => tab.dirty);
        if (dirtyTabs.length === 0) return true;
        return confirmDialog({
          title: 'Discard unsaved changes?',
          message: `${dirtyTabs.length} document${dirtyTabs.length === 1 ? ' has' : 's have'} never been saved. Closing Notepad will discard ${dirtyTabs.length === 1 ? 'it' : 'them'}.`,
          confirmText: 'Discard and close',
          danger: true,
        });
      },
      onFocus() {
        editor.focus({ preventScroll: true });
      },
      unmount() {
        persistSession.flush?.();
        persistSession.cancel();
        for (const timer of autosaveTimers.values()) clearTimeout(timer);
        autosaveTimers.clear();
      },
    };
  },
};
