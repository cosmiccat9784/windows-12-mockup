// @ts-check
import { h, clear } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { debounce } from '../../core/utils.js';

/**
 * Safe arithmetic evaluator — no eval(). Supports + - * /, parentheses,
 * decimals, unary minus and postfix percentages.
 * @param {string} source
 * @returns {number}
 */
function evaluate(source) {
  const s = source.replace(/\s+/g, '');
  if (!s) throw new Error('Enter a calculation');
  if (!/^[0-9+\-*/%.()]+$/.test(s)) throw new Error('Invalid characters');
  let i = 0;

  const peek = () => s[i];
  const eat = (char) => {
    if (s[i] === char) { i += 1; return true; }
    return false;
  };

  /** @returns {number} */
  const parseExpression = () => {
    let value = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = s[i++];
      const right = parseTerm();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  };

  /** @returns {number} */
  const parseTerm = () => {
    let value = parseUnary();
    while (peek() === '*' || peek() === '/') {
      const op = s[i++];
      const right = parseUnary();
      if (op === '/' && right === 0) throw new Error('Cannot divide by zero');
      value = op === '*' ? value * right : value / right;
    }
    return value;
  };

  /** @returns {number} */
  const parseUnary = () => {
    let sign = 1;
    while (peek() === '-') { sign *= -1; i += 1; }
    while (peek() === '+') i += 1;
    let value = parsePrimary() * sign;
    while (peek() === '%') { i += 1; value /= 100; }
    return value;
  };

  /** @returns {number} */
  const parsePrimary = () => {
    if (eat('(')) {
      const value = parseExpression();
      if (!eat(')')) throw new Error('Missing closing bracket');
      return value;
    }
    const match = /^\d*\.?\d+/.exec(s.slice(i));
    if (!match) throw new Error('Invalid expression');
    i += match[0].length;
    return Number(match[0]);
  };

  const result = parseExpression();
  if (i !== s.length) throw new Error('Invalid expression');
  if (!Number.isFinite(result)) throw new Error('Result is not a number');
  return Number(result.toPrecision(12));
}

/** @param {number|string} value */
function formatNumber(value) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return 'Error';
  if (Math.abs(number) >= 1e15 || (Math.abs(number) < 1e-9 && number !== 0)) {
    return number.toExponential(6).replace(/\.?0+e/, 'e');
  }
  return String(Number(number.toPrecision(12)));
}

/** @param {string} expression */
function pretty(expression) {
  return expression
    .replace(/\*/g, ' × ')
    .replace(/\//g, ' ÷ ')
    .replace(/\+/g, ' + ')
    .replace(/(?<!^)-/g, ' − ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const calculatorApp = {
  id: 'calculator',
  name: 'Calculator',
  icon: 'calculator',
  singleInstance: true,
  defaultSize: { w: 372, h: 584 },
  minSize: { w: 320, h: 480 },

  /**
   * @param {HTMLElement} container
   * @param {any} api
   * @param {any} args
   */
  mount(container, api, args) {
    const saved = args.initialState && typeof args.initialState === 'object' ? args.initialState : null;
    let expression = typeof saved?.expr === 'string' ? saved.expr : '';
    /** @type {Array<{expr:string,result:string,at:number}>} */
    let history = Array.isArray(saved?.history) ? saved.history.slice(0, 30) : [];
    let note = 'Ready';
    let justEvaluated = false;

    const expressionEl = h('div', {
      class: 'calc__expression',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    });
    const noteEl = h('div', { class: 'calc__note', text: note });
    const historyHost = h('div', { class: 'calc__history-list' });

    const display = h('div', { class: 'calc__display' },
      h('div', { class: 'calc__display-head' },
        h('span', { class: 'calc__mode', text: 'Standard' }),
        h('div', { class: 'calc__display-actions' },
          h('button', {
            class: 'icon-btn',
            type: 'button',
            'aria-label': 'Copy result',
            title: 'Copy result',
            onclick: async () => {
              const text = expression || '0';
              await api.copyText(text, 'Calculator result');
              note = 'Copied to clipboard';
              noteEl.textContent = note;
            },
          }, icon('copy', 15)),
          h('button', {
            class: 'icon-btn',
            type: 'button',
            'aria-label': 'Toggle calculation history',
            'aria-pressed': 'false',
            title: 'History',
            onclick: (event) => {
              const open = root.classList.toggle('calc--history');
              /** @type {HTMLElement} */ (event.currentTarget).setAttribute('aria-pressed', String(open));
              if (open) historyHost.querySelector('button')?.focus?.();
            },
          }, icon('history', 16))
        )
      ),
      noteEl,
      expressionEl
    );

    /** @type {HTMLDivElement} */
    const root = h('div', { class: 'calc', tabindex: '0', 'aria-label': 'Calculator' });

    const keys = h('div', { class: 'calc__keys' });

    const KEY_LAYOUT = [
      { label: 'AC', action: 'clear', variant: 'soft', aria: 'Clear all' },
      { label: '⌫', action: 'back', variant: 'soft', aria: 'Backspace' },
      { label: '%', action: '%', variant: 'soft', aria: 'Percent' },
      { label: '÷', action: '/', variant: 'operator', aria: 'Divide' },
      { label: '7', action: '7', aria: '7' },
      { label: '8', action: '8', aria: '8' },
      { label: '9', action: '9', aria: '9' },
      { label: '×', action: '*', variant: 'operator', aria: 'Multiply' },
      { label: '4', action: '4', aria: '4' },
      { label: '5', action: '5', aria: '5' },
      { label: '6', action: '6', aria: '6' },
      { label: '−', action: '-', variant: 'operator', aria: 'Subtract' },
      { label: '1', action: '1', aria: '1' },
      { label: '2', action: '2', aria: '2' },
      { label: '3', action: '3', aria: '3' },
      { label: '+', action: '+', variant: 'operator', aria: 'Add' },
      { label: '±', action: 'negate', variant: 'soft', aria: 'Change sign' },
      { label: '0', action: '0', aria: '0' },
      { label: '.', action: '.', aria: 'Decimal point' },
      { label: '=', action: 'equals', variant: 'equals', aria: 'Equals' },
    ];

    for (const key of KEY_LAYOUT) {
      keys.appendChild(h('button', {
        class: `calc__key${key.variant ? ` calc__key--${key.variant}` : ''}`,
        type: 'button',
        'aria-label': key.aria,
        text: key.label,
        onclick: () => press(key.action),
      }));
    }

    const historyPanel = h('aside', { class: 'calc__history', 'aria-label': 'Calculation history' },
      h('div', { class: 'calc__history-head' },
        h('h3', { text: 'History' }),
        h('button', {
          class: 'text-button text-button--danger',
          type: 'button',
          text: 'Clear',
          onclick: () => {
            history = [];
            renderHistory();
            persist();
          },
        })
      ),
      historyHost
    );

    root.append(display, keys, historyPanel);
    container.appendChild(root);

    function renderHistory() {
      clear(historyHost);
      if (history.length === 0) {
        historyHost.appendChild(h('div', { class: 'calc__history-empty' },
          h('p', { text: 'No calculations yet' }),
          h('span', { text: 'Results you work out appear here.' })
        ));
        return;
      }
      for (const entry of history) {
        historyHost.appendChild(h('button', {
          class: 'calc__history-item',
          type: 'button',
          title: 'Use this result',
          onclick: () => {
            expression = entry.result;
            justEvaluated = true;
            note = `${pretty(entry.expr)} =`;
            updateDisplay();
            persist();
          },
        },
          h('span', { class: 'calc__history-expr', text: pretty(entry.expr) }),
          h('span', { class: 'calc__history-result', text: entry.result })
        ));
      }
    }

    function updateDisplay() {
      expressionEl.textContent = expression ? pretty(expression) : '0';
      expressionEl.classList.toggle('is-long', expression.length > 16);
      noteEl.textContent = note;
      expressionEl.classList.remove('is-error');
      persist();
    }

    /** @param {string} action */
    function press(action) {
      if (action === 'clear') {
        expression = '';
        note = 'Cleared';
        justEvaluated = false;
      } else if (action === 'back') {
        if (justEvaluated) {
          expression = '';
          justEvaluated = false;
        } else {
          expression = expression.slice(0, -1);
        }
        note = 'Ready';
      } else if (action === 'equals') {
        try {
          const value = evaluate(expression);
          const result = formatNumber(value);
          const previous = expression;
          expression = result;
          note = `${pretty(previous)} =`;
          justEvaluated = true;
          history = [{ expr: previous, result, at: Date.now() }, ...history].slice(0, 30);
          renderHistory();
        } catch (err) {
          note = err instanceof Error ? err.message : 'Invalid calculation';
          expressionEl.classList.add('is-error');
          root.classList.remove('calc--shake');
          void root.offsetWidth;
          root.classList.add('calc--shake');
        }
      } else if (action === 'negate') {
        const match = /(-?\d*\.?\d+)$/.exec(expression);
        if (match) {
          const original = match[0];
          const replacement = original.startsWith('-') ? original.slice(1) : `-${original}`;
          expression = expression.slice(0, -original.length) + replacement;
          justEvaluated = false;
          note = 'Sign changed';
        }
      } else if (action === '.') {
        const lastNumber = /(\d*\.?\d*)$/.exec(expression)?.[0] || '';
        if (justEvaluated) {
          expression = '0.';
          justEvaluated = false;
        } else if (!lastNumber.includes('.')) {
          if (!lastNumber) expression += '0';
          expression += '.';
        }
        note = 'Ready';
      } else if (['+', '-', '*', '/'].includes(action)) {
        if (!expression) {
          if (action === '-') expression = '-';
        } else if (/[+\-*/]$/.test(expression)) {
          expression = expression.slice(0, -1) + action;
        } else if (/[.]$/.test(expression)) {
          expression = expression.slice(0, -1) + action;
        } else if (/[%]$/.test(expression)) {
          expression += action;
        } else {
          expression += action;
        }
        justEvaluated = false;
        note = 'Ready';
      } else if (action === '%') {
        if (/\d$/.test(expression)) {
          expression += '%';
          note = 'Percent';
        }
      } else {
        // Digit
        if (justEvaluated) {
          expression = action;
          justEvaluated = false;
        } else {
          // Avoid absurdly long input.
          if (expression.replace(/[^0-9]/g, '').length > 24) return;
          if (/(^|[+\-*/(])0$/.test(expression) && action !== '0') {
            expression = expression.slice(0, -1) + action;
          } else if (expression === '0' && action !== '0') {
            expression = action;
          } else {
            expression += action;
          }
        }
        note = 'Ready';
      }
      updateDisplay();
    }

    const persist = debounce(() => {
      api.saveState({ expr: expression, history: history.slice(0, 30) });
    }, 400);

    const shortcuts = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key;
      let action = '';
      if (/^\d$/.test(key)) action = key;
      else if (key === '.') action = '.';
      else if (key === '+') action = '+';
      else if (key === '-') action = '-';
      else if (key === '*' || key === 'x' || key === 'X') action = '*';
      else if (key === '/') action = '/';
      else if (key === '%') action = '%';
      else if (key === 'Enter' || key === '=') action = 'equals';
      else if (key === 'Backspace') action = 'back';
      else if (key === 'Escape' || key === 'c' || key === 'C') action = 'clear';
      else if (key === 'n' || key === 'N') action = 'negate';
      if (action) {
        event.preventDefault();
        press(action);
      }
    };
    root.addEventListener('keydown', shortcuts);

    expressionEl.addEventListener('animationend', () => root.classList.remove('calc--shake'));

    renderHistory();
    updateDisplay();
    note = 'Ready';
    noteEl.textContent = note;
    window.setTimeout(() => root.focus({ preventScroll: true }), 0);

    return {
      unmount() {
        persist.cancel();
      },
    };
  },
};

export { evaluate, formatNumber };
