// @ts-check
import { h } from '../../ui/dom.js';
import { debounce, formatBytes, formatDateTime } from '../../core/utils.js';
import { vfs, ROOT_ID, isTextual } from '../../services/virtualFileSystem.js';
import { settings } from '../../services/settingsService.js';

const COMMANDS = ['help', 'clear', 'pwd', 'ls', 'cd', 'mkdir', 'touch', 'cat', 'echo', 'rm', 'mv', 'cp', 'open', 'edit', 'tree', 'date', 'whoami', 'theme', 'history', 'exit'];

/** @param {string} line */
function tokenize(line) {
  const tokens = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = regex.exec(line))) {
    tokens.push(match[1] ?? match[2] ?? match[3]);
  }
  return tokens;
}

/** @param {string} input @param {string} cwdId */
function promptFor(input, cwdId) {
  const path = vfs.pathString(cwdId);
  const prettyPath = path === '/' ? '~' : `~${path}`;
  return `${input}@horizon ${prettyPath} $`;
}

export const terminalApp = {
  id: 'terminal',
  name: 'Terminal',
  icon: 'terminal',
  singleInstance: false,
  defaultSize: { w: 920, h: 540 },
  minSize: { w: 460, h: 300 },

  /**
   * @param {HTMLElement} container
   * @param {any} api
   * @param {any} args
   */
  mount(container, api, args) {
    const saved = args.initialState && typeof args.initialState === 'object' ? args.initialState : {};
    let cwdId = typeof saved.cwdId === 'string' && vfs.get(saved.cwdId)?.type === 'folder' ? saved.cwdId : ROOT_ID;
    if (args.cwdId && vfs.get(args.cwdId)?.type === 'folder') cwdId = args.cwdId;
    /** @type {string[]} */
    let recall = Array.isArray(saved.recall) ? saved.recall.slice(0, 100) : [];
    let recallIndex = recall.length;
    let draft = '';

    const userName = (settings.get('user')?.name || 'user').split(' ')[0].toLowerCase();

    const screen = h('div', {
      class: 'term__screen',
      role: 'log',
      'aria-live': 'polite',
      'aria-label': 'Terminal output',
      tabindex: '0',
    });

    const banner = h('div', { class: 'term__banner' },
      h('div', { class: 'term__banner-title' }, 'Project Horizon ', h('span', { text: 'shell 0.9' })),
      h('div', { class: 'term__banner-text', text: 'A simulated environment. Every command here operates on the virtual filesystem — never your real computer.' }),
      h('div', { class: 'term__banner-text', text: 'Type "help" for the command list, or "tree" to explore.' })
    );

    const promptEl = h('span', { class: 'term__prompt', text: promptFor(userName, cwdId) });
    const input = h('input', {
      class: 'term__input',
      type: 'text',
      spellcheck: 'false',
      autocomplete: 'off',
      autocapitalize: 'off',
      'aria-label': 'Terminal command input',
    });
    const inputLine = h('div', { class: 'term__inputline' }, promptEl, input);
    const root = h('div', { class: 'term' }, screen, inputLine);
    container.appendChild(root);

    screen.appendChild(banner);

    /** @param {string} text @param {string} [className] */
    function addLine(text, className = '') {
      const line = h('div', { class: `term__line ${className}`.trim() });
      line.textContent = text;
      screen.appendChild(line);
      return line;
    }

    /** @param {string[]} lines @param {string} [className] */
    function addLines(lines, className = '') {
      for (const line of lines) addLine(line, className);
    }

    function scrollToEnd() {
      screen.scrollTop = screen.scrollHeight;
    }

    function updatePrompt() {
      promptEl.textContent = promptFor(userName, cwdId);
    }

    const persist = debounce(() => {
      api.saveState({ cwdId, recall: recall.slice(-100) });
    }, 300);

    /** @param {string} message */
    function error(message) {
      addLine(message, 'term__line--error');
    }

    /** @param {string[]} tokens */
    function handleHelp() {
      addLine('Available commands', 'term__line--heading');
      const rows = [
        ['help', 'Show this list'],
        ['clear', 'Clear the screen (Ctrl+L)'],
        ['pwd', 'Print the working directory'],
        ['ls [-l] [path]', 'List folder contents'],
        ['cd [path]', 'Change directory (.. for parent, ~ for home)'],
        ['mkdir <name>', 'Create a folder'],
        ['touch <name>', 'Create an empty file'],
        ['cat <file>', 'Print a file'],
        ['echo <text> [> file]', 'Print text, or write it to a file'],
        ['rm [-r] <path>', 'Remove a file or folder'],
        ['mv <src> <dest>', 'Move or rename'],
        ['cp <src> <dest>', 'Copy a file or folder'],
        ['open <path>', 'Open in Explorer or Notepad'],
        ['edit <file>', 'Open a file in Notepad'],
        ['tree [path]', 'Show the folder tree'],
        ['theme [light|dark|auto]', 'Change the desktop theme'],
        ['date / whoami', 'Show the date / current user'],
        ['history', 'Show recent commands'],
        ['exit', 'Close this terminal'],
      ];
      for (const [command, description] of rows) {
        const line = addLine('', 'term__line--table');
        line.append(h('span', { class: 'term__command', text: command }), h('span', { class: 'term__desc', text: description }));
      }
      addLine('Paths accept /, .., ~ and quoted names with spaces.', 'term__line--muted');
    }

    /** @param {string} [target] */
    function listDirectory(target = '.') {
      const node = vfs.resolvePath(target || '.', cwdId);
      if (!node) { error(`ls: ${target}: no such file or directory`); return; }
      if (node.type === 'file') { addLine(node.name); return; }
      const entries = vfs.list(node.id);
      if (entries.length === 0) { addLine('(empty folder)', 'term__line--muted'); return; }
      const flags = target.startsWith('-') ? '' : '';
      void flags;
      const columns = 3;
      const width = Math.max(...entries.map((entry) => entry.name.length + (entry.type === 'folder' ? 1 : 0))) + 4;
      for (let index = 0; index < entries.length; index += columns) {
        const chunk = entries.slice(index, index + columns);
        const line = addLine('');
        chunk.forEach((entry, position) => {
          line.appendChild(h('span', {
            class: entry.type === 'folder' ? 'term__dir' : 'term__file',
            text: `${entry.name}${entry.type === 'folder' ? '/' : ''}${position < chunk.length - 1 ? ' '.repeat(Math.max(2, width - entry.name.length - (entry.type === 'folder' ? 1 : 0))) : ''}`,
          }));
        });
      }
    }

    /** @param {string} [target] */
    function listLong(target = '.') {
      const node = vfs.resolvePath(target || '.', cwdId);
      if (!node) { error(`ls: ${target}: no such file or directory`); return; }
      if (node.type === 'file') { addLine(node.name); return; }
      const entries = vfs.list(node.id);
      if (entries.length === 0) { addLine('(empty folder)', 'term__line--muted'); return; }
      for (const entry of entries) {
        const kind = entry.type === 'folder' ? 'drwxr-xr-x' : '-rw-r--r--';
        const size = entry.type === 'folder' ? String(vfs.countChildren(entry.id)).padStart(3, ' ') : formatBytes(entry.size || 0).padStart(7, ' ');
        addLine(`${kind}  ${size}  ${formatDateTime(entry.updatedAt).padEnd(18, ' ')}  ${entry.name}${entry.type === 'folder' ? '/' : ''}`);
      }
    }

    /**
     * @param {string} arg
     * @param {string} sourceId
     * @returns {{parentId:string, name:string} | null}
     */
    function destinationFor(arg, sourceId) {
      const existing = vfs.resolvePath(arg, cwdId);
      if (existing && existing.type === 'folder') return { parentId: existing.id, name: vfs.get(sourceId)?.name || '' };
      const normalized = arg.replace(/\/+$/, '');
      const slash = normalized.lastIndexOf('/');
      const parentArg = slash === -1 ? '.' : (normalized.slice(0, slash) || '/');
      const name = slash === -1 ? normalized : normalized.slice(slash + 1);
      const parent = vfs.resolvePath(parentArg, cwdId);
      if (!parent || parent.type !== 'folder') return null;
      return { parentId: parent.id, name };
    }

    /** @param {string[]} tokens */
    function run(tokens) {
      const [command = '', ...params] = tokens;
      if (!command) return;
      recall = [...recall, command === '' ? '' : tokens.join(' ')].slice(-100);
      recallIndex = recall.length;
      draft = '';
      addLine(`${promptEl.textContent} ${tokens.join(' ')}`, 'term__line--cmd');

      switch (command.toLowerCase()) {
        case 'help':
          handleHelp();
          break;
        case 'clear':
          screen.replaceChildren(banner);
          break;
        case 'pwd':
          addLine(vfs.pathString(cwdId));
          break;
        case 'ls': {
          const flags = params.filter((param) => param.startsWith('-'));
          const targets = params.filter((param) => !param.startsWith('-'));
          if (flags.includes('-l')) listLong(targets[0] ?? '.');
          else listDirectory(targets[0] ?? '.');
          break;
        }
        case 'cd': {
          const target = params[0] ?? '~';
          const node = vfs.resolvePath(target, cwdId);
          if (!node) { error(`cd: ${target}: no such directory`); break; }
          if (node.type !== 'folder') { error(`cd: ${target}: not a directory`); break; }
          cwdId = node.id;
          updatePrompt();
          persist();
          break;
        }
        case 'mkdir': {
          if (params.length === 0) { error('mkdir: missing folder name'); break; }
          for (const name of params) {
            vfs.create({ parentId: cwdId, name, type: 'folder' })
              .then(() => addLine(`Created folder "${name}"`))
              .catch((err) => error(`mkdir: ${err instanceof Error ? err.message : String(err)}`));
          }
          break;
        }
        case 'touch': {
          if (params.length === 0) { error('touch: missing file name'); break; }
          for (const name of params) {
            const existing = vfs.resolvePath(name, cwdId);
            if (existing && existing.type === 'file') {
              vfs.write(existing.id, existing.content)
                .then(() => addLine(`Updated "${existing.name}"`))
                .catch((err) => error(`touch: ${err.message}`));
            } else if (existing) {
              error(`touch: ${name}: is a folder`);
            } else {
              vfs.create({ parentId: cwdId, name, type: 'file', content: '' })
                .then((node) => addLine(`Created "${node.name}"`))
                .catch((err) => error(`touch: ${err instanceof Error ? err.message : String(err)}`));
            }
          }
          break;
        }
        case 'cat': {
          if (!params[0]) { error('cat: missing file name'); break; }
          const node = vfs.resolvePath(params[0], cwdId);
          if (!node) { error(`cat: ${params[0]}: no such file`); break; }
          if (node.type === 'folder') { error(`cat: ${params[0]}: is a folder`); break; }
          if (!isTextual(node)) { error(`cat: ${params[0]}: binary file`); break; }
          const block = addLine(node.content || '(empty file)', 'term__line--pre');
          block.setAttribute('aria-label', `${node.name} contents`);
          break;
        }
        case 'echo': {
          const redirectIndex = params.indexOf('>');
          if (redirectIndex !== -1) {
            const target = params[redirectIndex + 1];
            const text = params.slice(0, redirectIndex).join(' ');
            if (!target) { error('echo: missing redirect target'); break; }
            const existing = vfs.resolvePath(target, cwdId);
            if (existing && existing.type === 'file') {
              vfs.write(existing.id, `${text}\n`).then(() => addLine(`Wrote ${text.length + 1} bytes to ${existing.name}`));
            } else if (existing) {
              error(`echo: ${target}: is a folder`);
            } else {
              vfs.create({ parentId: cwdId, name: target, type: 'file', content: `${text}\n` })
                .then((node) => addLine(`Wrote ${node.size} bytes to ${node.name}`))
                .catch((err) => error(`echo: ${err.message}`));
            }
          } else {
            addLine(params.join(' '));
          }
          break;
        }
        case 'rm': {
          const targets = params.filter((param) => !param.startsWith('-'));
          const recursive = params.includes('-r') || params.includes('-rf');
          if (!targets[0]) { error('rm: missing path'); break; }
          const node = vfs.resolvePath(targets[0], cwdId);
          if (!node) { error(`rm: ${targets[0]}: no such file`); break; }
          if (node.id === ROOT_ID) { error('rm: cannot remove the home folder'); break; }
          if (node.type === 'folder' && !recursive) { error(`rm: ${targets[0]}: is a folder (use -r)`); break; }
          vfs.remove(node.id)
            .then((count) => addLine(count > 1 ? `Removed ${count} items` : `Removed "${node.name}"`))
            .catch((err) => error(`rm: ${err.message}`));
          break;
        }
        case 'mv': {
          if (params.length < 2) { error('mv: usage: mv <source> <destination>'); break; }
          const source = vfs.resolvePath(params[0], cwdId);
          if (!source) { error(`mv: ${params[0]}: no such file`); break; }
          const dest = destinationFor(params[1], source.id);
          if (!dest) { error(`mv: ${params[1]}: invalid destination`); break; }
          try {
            if (dest.parentId !== source.parentId) {
              awaitMoveThenRename(source, dest.parentId, dest.name).catch((err) => error(`mv: ${err instanceof Error ? err.message : String(err)}`));
            } else if (dest.name && dest.name !== source.name) {
              vfs.rename(source.id, dest.name).then(() => addLine(`Renamed to "${dest.name}"`)).catch((err) => error(`mv: ${err.message}`));
            } else {
              addLine('mv: source and destination are the same', 'term__line--muted');
            }
          } catch (err) {
            error(`mv: ${err instanceof Error ? err.message : String(err)}`);
          }
          break;
        }
        case 'cp': {
          if (params.length < 2) { error('cp: usage: cp <source> <destination>'); break; }
          const source = vfs.resolvePath(params[0], cwdId);
          if (!source) { error(`cp: ${params[0]}: no such file`); break; }
          const dest = destinationFor(params[1], source.id);
          if (!dest) { error(`cp: ${params[1]}: invalid destination`); break; }
          vfs.copy(source.id, dest.parentId)
            .then(async (copy) => {
              if (dest.name && dest.name !== copy.name) await vfs.rename(copy.id, dest.name);
              addLine(`Copied to "${dest.parentId === cwdId ? dest.name : vfs.pathString(copy.id)}"`);
            })
            .catch((err) => error(`cp: ${err.message}`));
          break;
        }
        case 'open': {
          if (!params[0]) { error('open: missing path'); break; }
          const node = vfs.resolvePath(params[0], cwdId);
          if (!node) { error(`open: ${params[0]}: no such file`); break; }
          if (node.type === 'folder') api.openApp('explorer', { folderId: node.id });
          else if (isTextual(node)) api.openApp('notepad', { fileId: node.id });
          else error(`open: ${node.name}: no viewer for this file type`);
          break;
        }
        case 'edit': {
          if (!params[0]) { error('edit: missing file name'); break; }
          const node = vfs.resolvePath(params[0], cwdId);
          if (!node) { error(`edit: ${params[0]}: no such file`); break; }
          if (node.type !== 'file') { error(`edit: ${params[0]}: is a folder`); break; }
          api.openApp('notepad', { fileId: node.id });
          break;
        }
        case 'tree': {
          const start = vfs.resolvePath(params[0] || '.', cwdId);
          if (!start) { error(`tree: ${params[0] || '.'}: no such file`); break; }
          addLine(vfs.pathString(start.id), 'term__line--heading');
          let lines = 0;
          /** @param {string} id @param {string} prefix @param {number} depth */
          const walk = (id, prefix, depth) => {
            if (depth > 4 || lines > 200) return;
            const entries = vfs.list(id);
            entries.forEach((entry, index) => {
              if (lines > 200) return;
              const last = index === entries.length - 1;
              addLine(`${prefix}${last ? '└─ ' : '├─ '}${entry.name}${entry.type === 'folder' ? '/' : ''}`, entry.type === 'folder' ? 'term__dir' : '');
              lines += 1;
              if (entry.type === 'folder') walk(entry.id, `${prefix}${last ? '   ' : '│  '}`, depth + 1);
            });
          };
          walk(start.id, '', 0);
          if (lines > 200) addLine('… output truncated', 'term__line--muted');
          break;
        }
        case 'date':
          addLine(new Date().toString());
          break;
        case 'whoami':
          addLine(userName);
          break;
        case 'theme': {
          const value = (params[0] || '').toLowerCase();
          if (!['light', 'dark', 'auto'].includes(value)) { error('theme: use light, dark or auto'); break; }
          settings.update({ theme: value });
          addLine(`Theme set to ${value}`);
          break;
        }
        case 'history':
          recall.slice(-40).forEach((entry, index) => addLine(`${String(index + 1).padStart(3, ' ')}  ${entry}`));
          break;
        case 'exit':
          api.close();
          break;
        default:
          error(`command not found: ${command}. Type "help" for the list.`);
      }
    }

    /**
     * @param {any} source
     * @param {string} parentId
     * @param {string} name
     */
    async function awaitMoveThenRename(source, parentId, name) {
      await vfs.move(source.id, parentId);
      if (name && name !== source.name) await vfs.rename(source.id, name);
      addLine(`Moved "${source.name}" to ${vfs.pathString(source.id)}`);
    }

    /**
     * @param {KeyboardEvent} event
     */
    const onKeyDown = async (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const line = input.value;
        if (line.trim()) run(tokenize(line.trim()));
        input.value = '';
        scrollToEnd();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (recallIndex === recall.length) draft = input.value;
        recallIndex = Math.max(0, recallIndex - 1);
        input.value = recall[recallIndex] ?? '';
        input.setSelectionRange(input.value.length, input.value.length);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        recallIndex = Math.min(recall.length, recallIndex + 1);
        input.value = recallIndex === recall.length ? draft : recall[recallIndex];
        input.setSelectionRange(input.value.length, input.value.length);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const value = input.value;
        const parts = value.split(/\s+/);
        if (parts.length <= 1) {
          const matches = COMMANDS.filter((command) => command.startsWith(value));
          if (matches.length === 1) input.value = matches[0] + ' ';
          else if (matches.length > 1) addLine(matches.join('  '), 'term__line--muted');
        } else {
          const prefix = parts[parts.length - 1];
          const slash = prefix.lastIndexOf('/');
          const dirArg = slash === -1 ? '.' : (prefix.slice(0, slash) || '/');
          const namePrefix = slash === -1 ? prefix : prefix.slice(slash + 1);
          const dir = vfs.resolvePath(dirArg, cwdId);
          if (dir && dir.type === 'folder') {
            const matches = vfs.list(dir.id).filter((node) => node.name.toLowerCase().startsWith(namePrefix.toLowerCase()));
            if (matches.length === 1) {
              const completed = `${slash === -1 ? '' : prefix.slice(0, slash + 1)}${matches[0].name}${matches[0].type === 'folder' ? '/' : ''}`;
              parts[parts.length - 1] = completed;
              input.value = parts.join(' ');
            } else if (matches.length > 1) {
              addLine(matches.map((node) => node.name).join('  '), 'term__line--muted');
            }
          }
        }
        scrollToEnd();
      } else if (event.key === 'l' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        screen.replaceChildren(banner);
      } else if (event.key === 'c' && event.ctrlKey) {
        event.preventDefault();
        addLine(`${promptEl.textContent} ${input.value}^C`);
        input.value = '';
        scrollToEnd();
      }
    };

    input.addEventListener('keydown', onKeyDown);
    screen.addEventListener('pointerdown', () => input.focus({ preventScroll: true }));

    input.focus({ preventScroll: true });
    scrollToEnd();
    persist();

    return {
      onFocus() {
        input.focus({ preventScroll: true });
      },
      unmount() {
        persist.cancel();
      },
    };
  },
};
