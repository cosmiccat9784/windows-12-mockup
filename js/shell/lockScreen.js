// @ts-check
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { settings } from '../services/settingsService.js';
import { trapFocus } from '../core/utils.js';

let overlay = /** @type {HTMLElement | null} */ (null);
let timer = 0;
/** @type {HTMLElement | null} */
let previousFocus = null;
/** @type {(() => void) | null} */
let keyCleanup = null;
/** @type {(() => void) | null} */
let releaseTrap = null;

function tick() {
  if (!overlay) return;
  const now = new Date();
  const use24 = settings.get('clock24h');
  const time = overlay.querySelector('.lockscreen__time');
  const date = overlay.querySelector('.lockscreen__date');
  if (time) {
    time.textContent = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: !use24 });
  }
  if (date) {
    date.textContent = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  }
}

export function showLockScreen() {
  if (overlay) return;
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const unlockButton = h('button', {
    class: 'btn btn--primary lockscreen__unlock',
    type: 'button',
    text: 'Unlock',
    onclick: () => hideLockScreen(),
  });

  const user = settings.get('user') || { name: 'Arlo Taylor', initials: 'AT' };

  overlay = h('div', {
    class: 'lockscreen',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Lock screen',
    tabindex: '-1',
  },
    h('div', { class: 'lockscreen__content' },
      h('div', { class: 'lockscreen__badge' }, icon('lock', 16), h('span', { text: 'Locked' })),
      h('div', { class: 'lockscreen__time', text: '--:--' }),
      h('div', { class: 'lockscreen__date', text: '' }),
      h('div', { class: 'lockscreen__user' },
        h('span', { class: 'lockscreen__avatar', 'aria-hidden': 'true', text: user.initials || 'AT' }),
        h('div', {},
          h('span', { class: 'lockscreen__name', text: user.name || 'Local profile' }),
          h('span', { class: 'lockscreen__hint', text: 'Project Horizon · local session' })
        )
      ),
      unlockButton,
      h('p', { class: 'lockscreen__foot', text: 'Press Enter or click anywhere to return to the desktop.' })
    )
  );

  document.body.appendChild(overlay);
  document.body.classList.add('is-locked');
  tick();
  timer = window.setInterval(tick, 1000);

  const onKey = (event) => {
    if (['Enter', 'Escape', ' ', 'Spacebar'].includes(event.key)) {
      event.preventDefault();
      hideLockScreen();
    }
  };
  document.addEventListener('keydown', onKey);
  keyCleanup = () => document.removeEventListener('keydown', onKey);

  overlay.addEventListener('pointerdown', (event) => {
    if (/** @type {HTMLElement} */ (event.target).closest('button') === unlockButton) return;
    hideLockScreen();
  });

  void overlay.offsetWidth;
  overlay.classList.add('is-visible');
  unlockButton.focus();
  releaseTrap = trapFocus(overlay);
}

export function hideLockScreen() {
  if (!overlay) return;
  const el = overlay;
  overlay = null;
  clearInterval(timer);
  keyCleanup?.();
  keyCleanup = null;
  releaseTrap?.();
  releaseTrap = null;
  el.classList.remove('is-visible');
  document.body.classList.remove('is-locked');
  window.setTimeout(() => el.remove(), 320);
  if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  previousFocus = null;
}

export function isLocked() {
  return Boolean(overlay);
}
