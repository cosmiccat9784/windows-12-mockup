// @ts-check
/**
 * Safe DOM builder. User-provided values must be passed as `text` or as
 * children — never through `html`, which is reserved for trusted constants
 * (our own icon markup).
 */

/**
 * @param {string} tag
 * @param {Record<string, any> | null} [attrs]
 * @param {...(Node | string | number | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs = null, ...children) {
  const el = document.createElement(tag);

  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      switch (key) {
        case 'class':
          el.className = String(value);
          break;
        case 'text':
          el.textContent = String(value);
          break;
        case 'html':
          el.innerHTML = String(value);
          break;
        case 'dataset':
          Object.assign(el.dataset, value);
          break;
        case 'style':
          if (typeof value === 'object') Object.assign(el.style, value);
          else el.setAttribute('style', String(value));
          break;
        case 'ref':
          if (typeof value === 'function') value(el);
          break;
        default:
          if (key.startsWith('on') && typeof value === 'function') {
            el.addEventListener(key.slice(2).toLowerCase(), value);
          } else if (value === true) {
            el.setAttribute(key, '');
          } else {
            el.setAttribute(key, String(value));
          }
      }
    }
  }

  append(el, children);
  return el;
}

/**
 * @param {HTMLElement} el
 * @param {Array<Node | string | number | null | undefined | false>} children
 */
export function append(el, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) {
      append(el, child);
    } else if (child instanceof Node) {
      el.appendChild(child);
    } else {
      el.appendChild(document.createTextNode(String(child)));
    }
  }
}

/**
 * Build an SVG icon. Names come from our own icon registry, so injecting
 * the resulting markup is safe.
 * @param {string} svg
 * @param {number} [size]
 * @returns {HTMLElement}
 */
export function svgBox(svg, size = 20) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.style.width = `${size}px`;
  span.style.height = `${size}px`;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = svg;
  return span;
}

/**
 * @param {string} selector
 * @param {ParentNode} [root]
 */
export function qs(selector, root = document) {
  const el = root.querySelector(selector);
  if (!(el instanceof HTMLElement)) throw new Error(`Missing element: ${selector}`);
  return el;
}

/**
 * Remove every child.
 * @param {HTMLElement} el
 */
export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/**
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 */
export function span(className, text) {
  return h('span', { class: className, text });
}

/**
 * Create a button with an icon and label.
 * @param {{ icon?: HTMLElement, label?: string, title?: string, className?: string, onClick?: (e: MouseEvent) => void, variant?: string }} options
 */
export function button({ icon, label, title, className = '', onClick, variant = '' }) {
  const el = h('button', {
    class: `btn ${variant} ${className}`.trim(),
    type: 'button',
    title: title || undefined,
    'aria-label': title || label || undefined,
    onclick: onClick,
  });
  if (icon) el.appendChild(icon);
  if (label) el.appendChild(h('span', { class: 'btn__label', text: label }));
  return el;
}
