// @ts-check
import { h } from './dom.js';
import { icon, appGlyph } from './icons.js';

/** Stable visual metadata for each bundled app. */
export const APP_META = {
  explorer: { name: 'File Explorer', color: 'blue', glyph: 'folder' },
  notepad: { name: 'Notepad', color: 'teal', glyph: 'file-text' },
  terminal: { name: 'Terminal', color: 'graphite', glyph: 'terminal' },
  settings: { name: 'Settings', color: 'violet', glyph: 'settings' },
  calculator: { name: 'Calculator', color: 'amber', glyph: 'calculator' },
  clipboard: { name: 'Clipboard Canvas', color: 'crimson', glyph: 'clipboard' },
};

/**
 * A rounded gradient tile with an app glyph. Decorative — always pair with
 * a visible text label or an aria-label on the interactive parent.
 * @param {string} appId
 * @param {number} [size]
 */
export function appTile(appId, size = 36) {
  const meta = APP_META[appId] || { color: 'blue', glyph: appGlyph(appId) };
  return h('span', {
    class: `app-tile app-tile--${meta.color}`,
    style: { width: `${size}px`, height: `${size}px`, borderRadius: `${Math.max(8, Math.round(size * 0.28))}px` },
    'aria-hidden': 'true',
  }, icon(meta.glyph, Math.round(size * 0.56)));
}

/**
 * @param {string} appId
 * @param {number} [size]
 */
export function appGlyphBox(appId, size = 18) {
  const meta = APP_META[appId] || { glyph: appGlyph(appId) };
  return icon(meta.glyph, size);
}

/** @param {string} appId */
export function appColor(appId) {
  return (APP_META[appId] || { color: 'blue' }).color;
}
