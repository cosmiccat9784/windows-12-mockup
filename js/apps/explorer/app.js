// @ts-check
import { h, clear } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import {
  clamp, formatBytes, formatDate, formatDateTime,
  debounce, downloadFile, readFileText, plural, isTypingTarget,
} from '../../core/utils.js';
import { bus, Events } from '../../core/eventBus.js';
import { vfs, ROOT_ID, fileKind, isTextual, extensionOf } from '../../services/virtualFileSystem.js';
import { notifications } from '../../services/notificationService.js';
import { confirmDialog, promptDialog, openDialog } from '../../services/dialogService.js';
import { showMenu } from '../../shell/contextMenus.js';

const QUICK_LINKS = [
  { id: 'root', label: 'Home', iconName: 'home' },
  { id: 'n_desktop', label: 'Desktop', iconName: 'monitor' },
  { id: 'n_documents', label: 'Documents', iconName: 'file-text' },
  { id: 'n_downloads', label: 'Downloads', iconName: 'download' },
  { id: 'n_pictures', label: 'Pictures', iconName: 'image' },
  { id: 'n_projects', label: 'Projects', iconName: 'code' },
];

const TEXT_IMPORT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'json', 'js', 'css', 'html', 'csv', 'log', 'yml', 'yaml', 'svg', 'xml', 'ini']);
const SOFT_LIMIT = 5 * 1024 * 1024;

/** @param {any} node */
function iconFor(node) {
  if (node.type === 'folder') return 'folder';
  const kind = fileKind(node);
  if (kind === 'image') return 'image';
  if (kind === 'audio') return 'music';
  if (kind === 'code') return 'code';
  if (kind === 'markdown' || kind === 'text') return 'file-text';
  return 'file';
}

/** @param {any} node */
function typeLabel(node) {
  if (node.type === 'folder') return 'Folder';
  const ext = (node.ext || extensionOf(node.name)).toUpperCase();
  return ext ? `${ext} file` : 'File';
}

/**
 * @param {string} name
 * @param {string} ext
 */
function withExtension(name, ext) {
  if (!ext) return name;
  return name.toLowerCase().endsWith(`.${ext}`) ? name : `${name}.${ext}`;
}

export const explorerApp = {
  id: 'explorer',
  name: 'File Explorer',
  icon: 'folder',
  singleInstance: false,
  defaultSize: { w: 980, h: 640 },
  minSize: { w: 560, h: 380 },

  /**
   * @param {HTMLElement} container
   * @param {any} api
   * @param {any} args
   */
  mount(container, api, args) {
    const saved = args.initialState && typeof args.initialState === 'object' ? args.initialState : {};
    const startId = typeof args.folderId === 'string' && vfs.get(args.folderId)?.type === 'folder'
      ? args.folderId
      : (typeof saved.currentId === 'string' && vfs.get(saved.currentId)?.type === 'folder' ? saved.currentId : ROOT_ID);

    let currentId = startId;
    let history = [currentId];
    let historyIndex = 0;
    let view = saved.view === 'list' ? 'list' : 'grid';
    let sort = ['name', 'modified', 'size', 'type'].includes(saved.sort) ? saved.sort : 'name';
    let sortDir = saved.sortDir === 'desc' ? 'desc' : 'asc';
    let previewEnabled = saved.preview !== false;
    let selectedId = /** @type {string | null} */ (null);
    let query = '';
    /** @type {{id:string, mode:'copy'|'cut'} | null} */
    let clip = null;

    // ── DOM skeleton ────────────────────────────────────────────────────
    const backButton = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Back', title: 'Back' }, icon('chevron-left', 17));
    const forwardButton = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Forward', title: 'Forward' }, icon('chevron-right', 17));
    const upButton = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Up one level', title: 'Up one level' }, icon('arrow-up', 17));
    const breadcrumb = h('nav', { class: 'explorer__breadcrumb', 'aria-label': 'Folder path' });
    const searchInput = h('input', {
      class: 'explorer__search-input',
      type: 'search',
      placeholder: 'Search files',
      'aria-label': 'Search files',
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const newButton = h('button', { class: 'btn btn--primary btn--sm', type: 'button' }, icon('plus', 15), h('span', { text: 'New' }));
    const viewButton = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Switch to list view', title: 'Switch view' }, icon('list', 17));
    const previewButton = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Toggle preview pane', 'aria-pressed': String(previewEnabled), title: 'Preview pane' }, icon('panel-right', 17));
    const moreButton = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'More actions', title: 'More' }, icon('more', 18));

    const sidebar = h('aside', { class: 'explorer__sidebar', 'aria-label': 'Quick access' });
    const listHead = h('div', { class: 'explorer__listhead' });
    const listHost = h('div', { class: 'explorer__list', role: 'listbox', 'aria-label': 'Files', tabindex: '-1' });
    const statusBar = h('div', { class: 'explorer__status' });
    const previewHost = h('aside', { class: 'explorer__preview', 'aria-label': 'Preview', hidden: !previewEnabled });
    const contentTitle = h('div', { class: 'explorer__content-title' });
    const contentMeta = h('div', { class: 'explorer__content-meta' });

    const fileInput = h('input', {
      type: 'file',
      multiple: true,
      hidden: true,
      accept: '.txt,.md,.markdown,.json,.js,.css,.html,.csv,.log,.yml,.yaml,.svg',
    });

    const explorer = h('div', { class: 'explorer', tabindex: '-1' },
      h('div', { class: 'explorer__toolbar' },
        h('div', { class: 'explorer__nav' }, backButton, forwardButton, upButton),
        breadcrumb,
        h('div', { class: 'explorer__search' }, icon('search', 15), searchInput),
        h('div', { class: 'explorer__actions' }, newButton, viewButton, previewButton, moreButton)
      ),
      h('div', { class: 'explorer__body' },
        sidebar,
        h('section', { class: 'explorer__content' },
          h('div', { class: 'explorer__content-head' }, contentTitle, contentMeta),
          listHead,
          listHost,
          statusBar
        ),
        previewHost
      ),
      fileInput
    );
    container.appendChild(explorer);

    // ── Data helpers ────────────────────────────────────────────────────
    function folderNode() {
      return vfs.get(currentId) || vfs.get(ROOT_ID);
    }

    function baseItems() {
      if (query.trim()) {
        return vfs.search(query).map((node) => ({ node, path: node.path }));
      }
      let items = vfs.list(currentId, sort).map((node) => ({ node, path: vfs.pathString(node.id) }));
      if (sortDir === 'desc') {
        const folders = items.filter((item) => item.node.type === 'folder');
        const files = items.filter((item) => item.node.type !== 'folder');
        items = [...folders, ...files.reverse()];
      }
      return items;
    }

    function selectedNode() {
      return selectedId ? vfs.get(selectedId) : null;
    }

    function statsText() {
      const node = folderNode();
      if (query.trim()) {
        const count = baseItems().length;
        return `${plural(count, 'result')} for “${query.trim()}”`;
      }
      const children = vfs.list(node.id);
      const folders = children.filter((entry) => entry.type === 'folder').length;
      const files = children.length - folders;
      return `${plural(folders, 'folder')} · ${plural(files, 'file')}`;
    }

    // ── Sidebar ─────────────────────────────────────────────────────────
    function renderSidebar() {
      const links = h('div', { class: 'sidebar-links' });
      for (const link of QUICK_LINKS) {
        const target = vfs.get(link.id);
        if (!target) continue;
        const active = currentId === link.id;
        links.appendChild(h('button', {
          class: `sidebar-link${active ? ' is-active' : ''}`,
          type: 'button',
          'aria-current': active ? 'page' : undefined,
          onclick: () => navigate(link.id),
        }, icon(link.iconName, 16), h('span', { text: link.label })));
      }

      const stats = vfs.stats();
      const used = Math.min(100, Math.round((stats.bytes / SOFT_LIMIT) * 100));
      sidebar.replaceChildren(
        h('div', { class: 'sidebar-section' },
          h('div', { class: 'sidebar-heading', text: 'Quick access' }),
          links
        ),
        h('div', { class: 'sidebar-section sidebar-section--footer' },
          h('div', { class: 'sidebar-heading', text: 'Virtual files' }),
          h('div', { class: 'sidebar-storage' },
            h('div', { class: 'sidebar-storage__bar' }, h('span', { style: { width: `${Math.max(2, used)}%` } })),
            h('div', { class: 'sidebar-storage__text', text: `${formatBytes(stats.bytes)} in ${plural(stats.files, 'file')}` })
          ),
          h('button', {
            class: 'sidebar-link sidebar-link--muted',
            type: 'button',
            onclick: () => api.openApp('settings', { section: 'storage' }),
          }, icon('database', 16), h('span', { text: 'Storage settings' }))
        )
      );
    }

    // ── Breadcrumb ──────────────────────────────────────────────────────
    function renderBreadcrumb() {
      clear(breadcrumb);
      const segments = vfs.pathSegments(currentId);
      breadcrumb.appendChild(h('button', {
        class: 'crumb',
        type: 'button',
        'aria-current': segments.length === 0 ? 'page' : undefined,
        onclick: () => navigate(ROOT_ID),
      }, icon('home', 14), h('span', { text: 'Home' })));

      for (const segment of segments) {
        breadcrumb.appendChild(h('span', { class: 'crumb__sep', 'aria-hidden': 'true' }, icon('chevron-right', 13)));
        breadcrumb.appendChild(h('button', {
          class: 'crumb',
          type: 'button',
          'aria-current': segment.id === currentId ? 'page' : undefined,
          text: segment.name,
          onclick: () => navigate(segment.id),
        }));
      }

      if (query.trim()) {
        breadcrumb.appendChild(h('span', { class: 'crumb__sep', 'aria-hidden': 'true' }, icon('search', 12)));
        breadcrumb.appendChild(h('span', { class: 'crumb crumb--query', text: `Search: ${query.trim()}` }));
      }
    }

    // ── File list ───────────────────────────────────────────────────────
    function renderList() {
      clear(listHost);
      listHost.dataset.view = view;
      const items = baseItems();

      contentTitle.textContent = query.trim() ? 'Search results' : (folderNode().id === ROOT_ID ? 'Home' : folderNode().name);
      contentMeta.textContent = statsText();

      renderListHead();
      previewButton.setAttribute('aria-pressed', String(previewEnabled));
      previewHost.hidden = !previewEnabled;
      viewButton.replaceChildren(icon(view === 'grid' ? 'list' : 'layout-grid', 17));
      viewButton.setAttribute('aria-label', view === 'grid' ? 'Switch to list view' : 'Switch to grid view');

      if (items.length === 0) {
        listHost.appendChild(query.trim()
          ? h('div', { class: 'explorer__empty' },
              h('span', { class: 'explorer__empty-icon' }, icon('search', 26)),
              h('p', { text: `No results for “${query.trim()}”` }),
              h('span', { text: 'Search checks every file and folder in the virtual filesystem.' }),
              h('button', {
                class: 'btn btn--ghost btn--sm', type: 'button', text: 'Clear search',
                onclick: () => { query = ''; searchInput.value = ''; renderAll(); },
              })
            )
          : h('div', { class: 'explorer__empty' },
              h('span', { class: 'explorer__empty-icon' }, icon('folder', 28)),
              h('p', { text: 'This folder is empty' }),
              h('span', { text: 'Create a folder, start a document, or drop a text file here.' }),
              h('div', { class: 'explorer__empty-actions' },
                h('button', { class: 'btn btn--primary btn--sm', type: 'button', text: 'New folder', onclick: createFolder }),
                h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'New document', onclick: createFile })
              )
            ));
        renderStatus();
        renderPreview();
        return;
      }

      const fragment = document.createDocumentFragment();
      for (const item of items) {
        fragment.appendChild(renderItem(item.node, item.path));
      }
      listHost.appendChild(fragment);
      renderStatus();
      renderPreview();
    }

    /** @param {any} node @param {string} path */
    function renderItem(node, path) {
      const selected = node.id === selectedId;
      const childCount = node.type === 'folder' ? vfs.countChildren(node.id) : 0;

      const button = h('button', {
        class: `file-item file-item--${fileKind(node)}${selected ? ' is-selected' : ''}`,
        type: 'button',
        role: 'option',
        'aria-selected': String(selected),
        dataset: { id: node.id },
        draggable: 'true',
        onclick: () => select(node.id),
        ondblclick: () => openNode(node),
        oncontextmenu: (event) => {
          event.preventDefault();
          select(node.id);
          openItemMenu(node, { x: event.clientX, y: event.clientY }, button);
        },
        onkeydown: (event) => {
          if (event.key === 'F2') { event.preventDefault(); renameNode(node); }
          else if (event.key === 'Delete') { event.preventDefault(); deleteNode(node); }
        },
        ondragstart: (event) => {
          event.dataTransfer?.setData('text/plain', node.id);
          event.dataTransfer?.setData('application/x-horizon-file', node.id);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        },
        ondragover: (event) => {
          if (node.type === 'folder') {
            event.preventDefault();
            event.stopPropagation();
            button.classList.add('is-drop-target');
          }
        },
        ondragleave: () => button.classList.remove('is-drop-target'),
        ondrop: (event) => {
          event.preventDefault();
          event.stopPropagation();
          button.classList.remove('is-drop-target');
          const dragged = event.dataTransfer?.getData('application/x-horizon-file');
          if (dragged && node.type === 'folder' && dragged !== node.id) {
            vfs.move(dragged, node.id)
              .then(() => { notifications.notify({ title: 'Moved', body: `Into ${node.name}`, appId: 'explorer', iconName: 'folder', timeout: 2400 }); select(dragged); })
              .catch((err) => api.alert({ title: 'Could not move', message: err.message }));
          }
        },
      },
        h('span', { class: `file-icon file-icon--${fileKind(node)}` }, icon(iconFor(node), view === 'grid' ? 26 : 18)),
        h('span', { class: 'file-item__text' },
          h('span', { class: 'file-item__name', text: node.name }),
          h('span', { class: 'file-item__sub', text: query.trim() ? path : (node.type === 'folder' ? plural(childCount, 'item') : formatBytes(node.size || 0)) })
        ),
        h('span', { class: 'file-item__col file-item__col--date', text: formatDate(node.updatedAt) }),
        h('span', { class: 'file-item__col file-item__col--type', text: typeLabel(node) }),
        h('span', { class: 'file-item__col file-item__col--size', text: node.type === 'folder' ? plural(childCount, 'item') : formatBytes(node.size || 0) })
      );

      return button;
    }

    function renderListHead() {
      clear(listHead);
      if (view !== 'list') {
        listHead.hidden = true;
        return;
      }
      listHead.hidden = false;
      const columns = [
        { id: 'name', label: 'Name' },
        { id: 'modified', label: 'Modified' },
        { id: 'type', label: 'Type' },
        { id: 'size', label: 'Size' },
      ];
      for (const column of columns) {
        const active = sort === column.id;
        listHead.appendChild(h('button', {
          class: `listhead__cell listhead__cell--${column.id}${active ? ' is-active' : ''}`,
          type: 'button',
          'aria-label': `Sort by ${column.label}${active ? (sortDir === 'asc' ? ', descending' : ', ascending') : ''}`,
          onclick: () => {
            if (sort === column.id) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
            else { sort = column.id; sortDir = 'asc'; }
            renderList();
            persist();
          },
        }, h('span', { text: column.label }), active ? icon(sortDir === 'asc' ? 'chevron-up' : 'chevron-down', 12) : null));
      }
      // Spacer cells to align with the row layout.
      listHead.appendChild(h('span', { class: 'listhead__cell listhead__cell--pad' }));
    }

    function renderStatus() {
      const node = selectedNode();
      const items = baseItems();
      const fragment = h('div', { class: 'explorer__status-text' },
        h('span', { text: plural(items.length, 'item') }),
        node ? h('span', { class: 'explorer__status-selected', text: `· ${node.name}${node.type === 'file' ? ` (${formatBytes(node.size || 0)})` : ''}` }) : null
      );
      const actions = h('div', { class: 'explorer__status-actions' });
      if (clip) {
        const source = vfs.get(clip.id);
        if (source) {
          actions.appendChild(h('span', { class: 'clip-chip', title: `Clipboard: ${source.name}` },
            icon(clip.mode === 'cut' ? 'external' : 'copy', 12),
            h('span', { text: `${clip.mode === 'cut' ? 'Cut' : 'Copied'}: ${source.name}` })
          ));
        }
      }
      statusBar.replaceChildren(fragment, actions);
    }

    // ── Selection / preview ─────────────────────────────────────────────
    /** @param {string} id */
    function select(id) {
      selectedId = id;
      for (const el of listHost.querySelectorAll('.file-item')) {
        const isSelected = el.getAttribute('data-id') === id;
        el.classList.toggle('is-selected', isSelected);
        el.setAttribute('aria-selected', String(isSelected));
      }
      renderStatus();
      renderPreview();
    }

    function renderPreview() {
      if (!previewEnabled) return;
      const node = selectedNode();
      clear(previewHost);
      if (!node) {
        previewHost.appendChild(h('div', { class: 'preview-empty' },
          h('span', { class: 'preview-empty__icon' }, icon('eye', 24)),
          h('p', { text: 'Nothing selected' }),
          h('span', { text: 'Choose a file or folder to see its details here.' })
        ));
        return;
      }

      const info = h('dl', { class: 'preview-facts' },
        h('div', {}, h('dt', { text: 'Type' }), h('dd', { text: typeLabel(node) })),
        h('div', {}, h('dt', { text: 'Size' }), h('dd', { text: node.type === 'folder' ? `${vfs.countChildren(node.id)} items` : formatBytes(node.size || 0) })),
        h('div', {}, h('dt', { text: 'Modified' }), h('dd', { text: formatDateTime(node.updatedAt) })),
        h('div', {}, h('dt', { text: 'Created' }), h('dd', { text: formatDateTime(node.createdAt) })),
        h('div', {}, h('dt', { text: 'Location' }), h('dd', { text: vfs.parentOf(node.id) ? vfs.pathString(vfs.parentOf(node.id)?.id || ROOT_ID) : '/' }))
      );

      const header = h('div', { class: 'preview-head' },
        h('span', { class: `file-icon file-icon--${fileKind(node)} file-icon--large` }, icon(iconFor(node), 24)),
        h('div', { class: 'preview-head__text' },
          h('h3', { class: 'preview-title', text: node.name }),
          h('span', { class: 'preview-subtitle', text: typeLabel(node) })
        )
      );

      const actions = h('div', { class: 'preview-actions' },
        h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => openNode(node) },
          icon(node.type === 'folder' ? 'folder-open' : 'external', 14), h('span', { text: node.type === 'folder' ? 'Open' : 'Open in Notepad' })),
        node.type === 'file'
          ? h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => downloadNode(node) }, icon('download', 14), h('span', { text: 'Save' }))
          : null
      );

      let body;
      if (node.type === 'folder') {
        const children = vfs.list(node.id).slice(0, 6);
        body = h('div', { class: 'preview-folder' },
          h('div', { class: 'preview-section-label', text: `${plural(vfs.countChildren(node.id), 'item')} in this folder` }),
          children.length === 0
            ? h('p', { class: 'preview-muted', text: 'Empty folder' })
            : h('ul', { class: 'preview-children' }, ...children.map((child) => h('li', {},
                icon(iconFor(child), 13),
                h('span', { text: child.name })
              )))
        );
      } else if (isTextual(node)) {
        const excerpt = node.content.slice(0, 4000);
        body = h('div', { class: 'preview-text' },
          h('pre', { text: excerpt || '(empty file)' }),
          node.content.length > 4000 ? h('div', { class: 'preview-muted', text: 'Preview truncated' }) : null
        );
      } else if (fileKind(node) === 'image') {
        body = h('div', { class: 'preview-image' },
          icon('image', 32),
          h('p', { text: 'Image preview' }),
          h('span', { text: 'Binary images are not rendered in this simulation.' })
        );
      } else {
        body = h('div', { class: 'preview-muted preview-muted--block', text: 'No preview is available for this file type.' });
      }

      previewHost.append(header, actions, info, body);
    }

    // ── Navigation ──────────────────────────────────────────────────────
    /** @param {string} id @param {{push?: boolean}} [options] */
    function navigate(id, { push = true } = {}) {
      const node = vfs.get(id);
      if (!node || node.type !== 'folder') return;
      currentId = id;
      query = '';
      searchInput.value = '';
      selectedId = null;
      if (push) {
        history = history.slice(0, historyIndex + 1);
        history.push(id);
        historyIndex = history.length - 1;
      }
      renderAll();
      persist();
    }

    function goBack() {
      if (historyIndex <= 0) return;
      historyIndex -= 1;
      currentId = history[historyIndex];
      query = '';
      searchInput.value = '';
      renderAll();
      persist();
    }

    function goForward() {
      if (historyIndex >= history.length - 1) return;
      historyIndex += 1;
      currentId = history[historyIndex];
      query = '';
      searchInput.value = '';
      renderAll();
      persist();
    }

    function goUp() {
      if (currentId === ROOT_ID) return;
      const parent = vfs.parentOf(currentId);
      navigate(parent ? parent.id : ROOT_ID);
    }

    function renderNavState() {
      backButton.disabled = historyIndex <= 0;
      forwardButton.disabled = historyIndex >= history.length - 1;
      upButton.disabled = currentId === ROOT_ID;
      backButton.style.opacity = backButton.disabled ? '.4' : '';
      forwardButton.style.opacity = forwardButton.disabled ? '.4' : '';
      upButton.style.opacity = upButton.disabled ? '.4' : '';
    }

    function renderAll() {
      renderNavState();
      renderBreadcrumb();
      renderSidebar();
      renderList();
    }

    // ── Actions ─────────────────────────────────────────────────────────
    /** @param {any} node */
    function openNode(node) {
      if (node.type === 'folder') {
        navigate(node.id);
        return;
      }
      if (isTextual(node)) {
        api.openApp('notepad', { fileId: node.id });
        return;
      }
      selectedId = node.id;
      if (!previewEnabled) {
        previewEnabled = true;
        previewButton.setAttribute('aria-pressed', 'true');
        previewHost.hidden = false;
      }
      select(node.id);
      notifications.notify({
        title: 'Preview only',
        body: `${node.name} cannot be edited in this simulation yet.`,
        appId: 'explorer',
        iconName: 'eye',
        timeout: 3200,
      });
    }

    async function createFolder() {
      const name = await promptDialog({
        title: 'New folder',
        label: 'Folder name',
        value: 'New folder',
        confirmText: 'Create',
        validate: (value) => {
          try { vfs.validateName(currentId, value); return null; } catch (err) { return /** @type {Error} */ (err).message; }
        },
      });
      if (!name) return;
      try {
        const node = await vfs.create({ parentId: currentId, name, type: 'folder' });
        select(node.id);
        renderList();
        notifications.notify({ title: 'Folder created', body: node.name, appId: 'explorer', iconName: 'folder', timeout: 2400 });
      } catch (err) {
        await api.alert({ title: 'Could not create folder', message: err instanceof Error ? err.message : String(err) });
      }
    }

    async function createFile() {
      const name = await promptDialog({
        title: 'New document',
        label: 'File name',
        value: 'New document.txt',
        confirmText: 'Create',
        validate: (value) => {
          try { vfs.validateName(currentId, value); return null; } catch (err) { return /** @type {Error} */ (err).message; }
        },
      });
      if (!name) return;
      try {
        const node = await vfs.create({ parentId: currentId, name, type: 'file', content: '' });
        select(node.id);
        renderList();
        notifications.notify({ title: 'Document created', body: node.name, appId: 'explorer', iconName: 'file-text', timeout: 2400 });
      } catch (err) {
        await api.alert({ title: 'Could not create file', message: err instanceof Error ? err.message : String(err) });
      }
    }

    /** @param {any} node */
    async function renameNode(node) {
      const name = await promptDialog({
        title: 'Rename',
        label: 'New name',
        value: node.name,
        confirmText: 'Rename',
        validate: (value) => {
          try { vfs.validateName(node.parentId, value, node.id); return null; } catch (err) { return /** @type {Error} */ (err).message; }
        },
      });
      if (!name) return;
      try {
        await vfs.rename(node.id, name);
        select(node.id);
        renderAll();
      } catch (err) {
        await api.alert({ title: 'Could not rename', message: err instanceof Error ? err.message : String(err) });
      }
    }

    /** @param {any} node */
    async function deleteNode(node) {
      const descendants = node.type === 'folder' ? vfs.list(node.id).length : 0;
      const ok = await confirmDialog({
        title: `Delete “${node.name}”?`,
        message: node.type === 'folder'
          ? `This folder${descendants ? ` and everything inside it (${descendants} item${descendants === 1 ? '' : 's'})` : ''} will be removed from the virtual filesystem.`
          : 'This file will be removed from the virtual filesystem.',
        confirmText: 'Delete',
        danger: true,
      });
      if (!ok) return;
      try {
        await vfs.remove(node.id);
        if (selectedId === node.id) selectedId = null;
        renderAll();
        notifications.notify({ title: 'Deleted', body: node.name, appId: 'explorer', iconName: 'trash', timeout: 2400 });
      } catch (err) {
        await api.alert({ title: 'Could not delete', message: err instanceof Error ? err.message : String(err) });
      }
    }

    /** @param {any} node */
    function downloadNode(node) {
      if (node.type !== 'file') {
        notifications.notify({ title: 'Folders cannot be downloaded', body: 'Open the folder and download individual files.', appId: 'explorer', iconName: 'folder' });
        return;
      }
      downloadFile(node.name, node.content, isTextual(node) ? 'text/plain' : 'application/octet-stream');
      notifications.notify({ title: 'Download started', body: node.name, appId: 'explorer', iconName: 'download', timeout: 2600 });
    }

    /** @param {any} node */
    async function showProperties(node) {
      const content = h('dl', { class: 'facts' },
        h('div', {}, h('dt', { text: 'Name' }), h('dd', { text: node.name })),
        h('div', {}, h('dt', { text: 'Type' }), h('dd', { text: typeLabel(node) })),
        h('div', {}, h('dt', { text: 'Location' }), h('dd', { text: node.parentId ? vfs.pathString(node.parentId) : '/' })),
        h('div', {}, h('dt', { text: 'Size' }), h('dd', { text: node.type === 'folder' ? `${vfs.countChildren(node.id)} direct items` : formatBytes(node.size || 0) })),
        h('div', {}, h('dt', { text: 'Created' }), h('dd', { text: formatDateTime(node.createdAt) })),
        h('div', {}, h('dt', { text: 'Modified' }), h('dd', { text: formatDateTime(node.updatedAt) })),
        h('div', {}, h('dt', { text: 'Path' }), h('dd', { text: vfs.pathString(node.id) }))
      );
      await openDialog({
        title: 'Properties',
        content,
        actions: [{ label: 'Close', value: true, variant: 'primary' }],
      });
    }

    /** @param {any} node */
    function copyNode(node, mode = 'copy') {
      clip = { id: node.id, mode };
      renderStatus();
      api.copyText(node.name, 'Explorer');
      notifications.notify({
        title: mode === 'cut' ? 'Cut to clipboard' : 'Copied',
        body: node.name,
        appId: 'explorer',
        iconName: mode === 'cut' ? 'external' : 'copy',
        timeout: 2200,
        silent: true,
      });
    }

    /** @param {string} [targetId] */
    async function pasteInto(targetId = currentId) {
      if (!clip) return;
      const target = vfs.get(targetId);
      if (!target || target.type !== 'folder') return;
      try {
        if (clip.mode === 'cut') {
          const node = vfs.get(clip.id);
          if (!node) throw new Error('The item is no longer available.');
          await vfs.move(node.id, targetId);
          notifications.notify({ title: 'Moved', body: `Into ${target.name}`, appId: 'explorer', iconName: 'folder', timeout: 2400 });
          clip = null;
        } else {
          const copy = await vfs.copy(clip.id, targetId);
          notifications.notify({ title: 'Pasted', body: copy.name, appId: 'explorer', iconName: 'copy', timeout: 2400 });
          clip = null;
          if (targetId === currentId) select(copy.id);
        }
        renderAll();
      } catch (err) {
        await api.alert({ title: 'Could not paste', message: err instanceof Error ? err.message : String(err) });
      }
    }

    /** @param {any} node @param {{x?:number,y?:number}} position @param {HTMLElement} trigger */
    function openItemMenu(node, position, trigger) {
      const isFolder = node.type === 'folder';
      showMenu([
        { label: 'Open', iconName: isFolder ? 'folder-open' : 'external', action: () => openNode(node) },
        !isFolder && isTextual(node) ? {
          label: 'Open in Notepad', iconName: 'file-text', action: () => api.openApp('notepad', { fileId: node.id }),
        } : null,
        isFolder ? {
          label: 'Open in Terminal', iconName: 'terminal', action: () => api.openApp('terminal', { cwdId: node.id }),
        } : null,
        { separator: true },
        { label: 'Copy', iconName: 'copy', shortcut: 'Ctrl C', action: () => copyNode(node, 'copy') },
        { label: 'Cut', iconName: 'external', shortcut: 'Ctrl X', action: () => copyNode(node, 'cut') },
        isFolder && clip ? { label: 'Paste into folder', iconName: 'clipboard', action: () => pasteInto(node.id) } : null,
        { label: 'Rename', iconName: 'edit', shortcut: 'F2', action: () => renameNode(node) },
        {
          label: 'Duplicate', iconName: 'copy', action: async () => {
            try {
              const copy = await vfs.copy(node.id, node.parentId || currentId);
              select(copy.id);
              renderAll();
            } catch (err) {
              await api.alert({ title: 'Could not duplicate', message: err instanceof Error ? err.message : String(err) });
            }
          },
        },
        !isFolder ? { label: 'Download', iconName: 'download', action: () => downloadNode(node) } : null,
        { separator: true },
        { label: 'Properties', iconName: 'info', action: () => showProperties(node) },
        { separator: true },
        { label: 'Delete', iconName: 'trash', danger: true, shortcut: 'Del', action: () => deleteNode(node) },
      ].filter(Boolean), { x: position.x, y: position.y, trigger, label: `${node.name} menu` });
    }

    // ── Import ──────────────────────────────────────────────────────────
    /** @param {FileList | File[]} files */
    async function importFiles(files) {
      let imported = 0;
      let skipped = 0;
      for (const file of [...files]) {
        const ext = extensionOf(file.name);
        const textual = file.type.startsWith('text/') || TEXT_IMPORT_EXTENSIONS.has(ext);
        if (!textual) { skipped += 1; continue; }
        if (file.size > 512 * 1024) { skipped += 1; continue; }
        try {
          const content = await readFileText(file);
          let name = file.name.replace(/[\\/:*?"<>|]/g, '-');
          name = withExtension(name, '');
          const existing = vfs.findChild(currentId, name);
          if (existing) {
            const dot = name.lastIndexOf('.');
            const base = dot > 0 ? name.slice(0, dot) : name;
            const suffix = dot > 0 ? name.slice(dot) : '';
            let counter = 2;
            while (vfs.findChild(currentId, `${base} (${counter})${suffix}`)) counter += 1;
            name = `${base} (${counter})${suffix}`;
          }
          await vfs.create({ parentId: currentId, name, type: 'file', content });
          imported += 1;
        } catch {
          skipped += 1;
        }
      }
      renderAll();
      notifications.notify({
        title: imported > 0 ? `Imported ${plural(imported, 'file')}` : 'Nothing imported',
        body: skipped > 0
          ? `${skipped} file${skipped === 1 ? '' : 's'} skipped (binary or larger than 512 KB).`
          : 'Files were copied into this folder.',
        appId: 'explorer',
        iconName: 'upload',
        timeout: 3600,
      });
    }

    fileInput.addEventListener('change', () => {
      if (fileInput.files) importFiles(fileInput.files);
      fileInput.value = '';
    });

    // ── Toolbar wiring ──────────────────────────────────────────────────
    backButton.addEventListener('click', goBack);
    forwardButton.addEventListener('click', goForward);
    upButton.addEventListener('click', goUp);

    viewButton.addEventListener('click', () => {
      view = view === 'grid' ? 'list' : 'grid';
      renderList();
      persist();
    });

    previewButton.addEventListener('click', () => {
      previewEnabled = !previewEnabled;
      previewButton.setAttribute('aria-pressed', String(previewEnabled));
      previewHost.hidden = !previewEnabled;
      renderPreview();
      persist();
    });

    newButton.addEventListener('click', () => {
      showMenu([
        { label: 'New folder', iconName: 'folder-plus', action: createFolder },
        { label: 'New document', iconName: 'file-plus', action: createFile },
        { label: 'Import files…', iconName: 'upload', action: () => fileInput.click() },
        { separator: true },
        { label: 'Open this folder in Terminal', iconName: 'terminal', action: () => api.openApp('terminal', { cwdId: currentId }) },
      ], { anchor: newButton, align: 'end', trigger: newButton, label: 'New item' });
    });

    moreButton.addEventListener('click', () => {
      const node = selectedNode();
      showMenu([
        { heading: 'Sort by' },
        { label: 'Name', iconName: 'list', checked: sort === 'name', action: () => { sort = 'name'; renderList(); persist(); } },
        { label: 'Date modified', iconName: 'clock', checked: sort === 'modified', action: () => { sort = 'modified'; renderList(); persist(); } },
        { label: 'Type', iconName: 'file', checked: sort === 'type', action: () => { sort = 'type'; renderList(); persist(); } },
        { label: 'Size', iconName: 'database', checked: sort === 'size', action: () => { sort = 'size'; renderList(); persist(); } },
        { separator: true },
        { label: 'Toggle preview pane', iconName: 'panel-right', checked: previewEnabled, action: () => previewButton.click() },
        { label: 'Import files…', iconName: 'upload', action: () => fileInput.click() },
        node ? { label: 'Download selected', iconName: 'download', action: () => downloadNode(node) } : null,
        node ? { label: 'Properties', iconName: 'info', action: () => showProperties(node) } : null,
        { separator: true },
        { label: 'Open in Terminal', iconName: 'terminal', action: () => api.openApp('terminal', { cwdId: currentId }) },
      ].filter(Boolean), { anchor: moreButton, align: 'end', trigger: moreButton, label: 'Explorer options' });
    });

    let searchTimer = 0;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        query = searchInput.value;
        selectedId = null;
        renderBreadcrumb();
        renderList();
      }, 110);
    });

    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        searchInput.value = '';
        query = '';
        renderBreadcrumb();
        renderList();
        searchInput.blur();
      } else if (event.key === 'ArrowDown') {
        const first = listHost.querySelector('.file-item');
        if (first instanceof HTMLElement) { event.preventDefault(); first.focus(); }
      }
    });

    // Context menu for blank list space.
    listHost.addEventListener('contextmenu', (event) => {
      if (/** @type {HTMLElement} */ (event.target).closest('.file-item')) return;
      event.preventDefault();
      showMenu([
        { label: 'New folder', iconName: 'folder-plus', action: createFolder },
        { label: 'New document', iconName: 'file-plus', action: createFile },
        { label: 'Import files…', iconName: 'upload', action: () => fileInput.click() },
        { separator: true },
        { label: 'Paste', iconName: 'clipboard', disabled: !clip, action: () => pasteInto() },
        { separator: true },
        { label: 'Refresh', iconName: 'refresh', action: renderAll },
      ], { x: event.clientX, y: event.clientY, label: 'Folder menu' });
    });

    // Keyboard navigation on the list.
    listHost.addEventListener('keydown', (event) => {
      if (isTypingTarget(event.target)) return;
      const items = [...listHost.querySelectorAll('.file-item')];
      if (items.length === 0) return;
      const active = document.activeElement instanceof HTMLElement
        ? document.activeElement.closest('.file-item')
        : null;
      const index = active ? items.indexOf(active) : -1;

      if (['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key)) {
        event.preventDefault();
        const columns = view === 'grid' ? Math.max(1, Math.floor(listHost.clientWidth / 150)) : 1;
        let delta = 0;
        if (event.key === 'ArrowDown') delta = columns;
        if (event.key === 'ArrowUp') delta = -columns;
        if (event.key === 'ArrowRight') delta = 1;
        if (event.key === 'ArrowLeft') delta = -1;
        const next = items[clamp(index === -1 ? 0 : index + delta, 0, items.length - 1)];
        if (next instanceof HTMLElement) {
          next.focus();
          const id = next.getAttribute('data-id');
          if (id) select(id);
        }
      } else if (event.key === 'Enter') {
        const node = selectedNode();
        if (node) { event.preventDefault(); openNode(node); }
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        goUp();
      } else if (event.key === 'F2') {
        const node = selectedNode();
        if (node) { event.preventDefault(); renameNode(node); }
      } else if (event.key === 'Delete') {
        const node = selectedNode();
        if (node) { event.preventDefault(); deleteNode(node); }
      } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        const node = selectedNode();
        event.preventDefault();
        if (node && active) {
          const rect = active.getBoundingClientRect();
          openItemMenu(node, { x: rect.left + 20, y: rect.top + 20 }, /** @type {HTMLElement} */ (active));
        }
      }
    });

    // App-wide shortcuts.
    /** @param {KeyboardEvent} event */
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && query) {
        query = '';
        searchInput.value = '';
        renderBreadcrumb();
        renderList();
      }
      if (isTypingTarget(event.target)) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchInput.focus();
        searchInput.select();
      } else if (modifier && event.key.toLowerCase() === 'c' && selectedId) {
        const node = selectedNode();
        if (node) { event.preventDefault(); copyNode(node, 'copy'); }
      } else if (modifier && event.key.toLowerCase() === 'x' && selectedId) {
        const node = selectedNode();
        if (node) { event.preventDefault(); copyNode(node, 'cut'); }
      } else if (modifier && event.key.toLowerCase() === 'v') {
        event.preventDefault();
        pasteInto();
      }
    };
    container.addEventListener('keydown', onKeyDown);

    // Drag & drop import onto the explorer body.
    const content = explorer.querySelector('.explorer__content');
    if (content instanceof HTMLElement) {
      content.addEventListener('dragover', (event) => {
        if (event.dataTransfer?.types.includes('Files')) {
          event.preventDefault();
          explorer.classList.add('is-dragover');
        }
      });
      content.addEventListener('dragleave', (event) => {
        if (!content.contains(/** @type {Node} */ (event.relatedTarget))) explorer.classList.remove('is-dragover');
      });
      content.addEventListener('drop', (event) => {
        event.preventDefault();
        explorer.classList.remove('is-dragover');
        if (event.dataTransfer?.files?.length) importFiles(event.dataTransfer.files);
      });
    }

    // ── Persistence ─────────────────────────────────────────────────────
    const persist = () => {
      api.saveState({ currentId, view, sort, sortDir, preview: previewEnabled });
    };

    renderAll();
    persist();
    const refreshFromDisk = debounce(() => {
      if (!explorer.isConnected) return;
      if (!vfs.get(currentId)) {
        currentId = ROOT_ID;
        history = [ROOT_ID];
        historyIndex = 0;
      }
      if (selectedId && !vfs.get(selectedId)) selectedId = null;
      renderAll();
    }, 90);
    const offVfs = bus.on(Events.VFS_CHANGED, refreshFromDisk);
    window.setTimeout(() => explorer.focus({ preventScroll: true }), 0);

    return {
      onFocus() {
        renderNavState();
      },
      unmount() {
        offVfs();
        refreshFromDisk.cancel();
      },
    };
  },
};
