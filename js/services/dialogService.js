// @ts-check
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { bus, Events } from '../core/eventBus.js';

/**
 * Modal dialogs built on native <dialog>, so focus trapping, Escape handling
 * and top-layer stacking come from the browser engine.
 */

/**
 * @typedef {{ label: string, value: any, variant?: 'primary'|'ghost'|'danger', autofocus?: boolean }} DialogAction
 */

/**
 * @param {{
 *   title: string,
 *   description?: string,
 *   content?: HTMLElement,
 *   actions?: DialogAction[],
 *   dismissible?: boolean,
 *   className?: string,
 *   beforeSubmit?: () => boolean,
 *   onMount?: (dialog: HTMLDialogElement) => void,
 *   labelledBy?: string,
 * }} options
 * @returns {Promise<any>}
 */
export function openDialog({
  title,
  description = '',
  content,
  actions = [{ label: 'Close', value: null, variant: 'primary' }],
  dismissible = true,
  className = '',
  beforeSubmit,
  onMount,
  labelledBy,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (/** @type {any} */ value) => {
      if (settled) return;
      settled = true;
      resolve(value);
      bus.emit(Events.DIALOG_CLOSED, { title });
    };

    const titleId = `dialog-title-${Math.random().toString(36).slice(2, 8)}`;
    const dialog = /** @type {HTMLDialogElement & { _result?: any }} */ (h('dialog', { class: `dialog ${className}`.trim() }));
    dialog.setAttribute('aria-labelledby', labelledBy || titleId);

    const closeButton = dismissible
      ? h('button', {
          class: 'icon-btn dialog__close',
          type: 'button',
          'aria-label': 'Close dialog',
          onclick: () => dialog.close('dismiss'),
        }, icon('close', 18))
      : null;

    const card = h('div', { class: 'dialog__card' },
      h('div', { class: 'dialog__head' },
        h('div', {},
          h('h2', { class: 'dialog__title', id: titleId, text: title }),
          description ? h('p', { class: 'dialog__desc', text: description }) : null
        ),
        closeButton
      )
    );

    if (content) {
      const body = h('div', { class: 'dialog__body' });
      body.appendChild(content);
      card.appendChild(body);
    }

    const footer = h('div', { class: 'dialog__actions' });
    for (const action of actions) {
      const btn = h('button', {
        class: action.variant === 'primary' ? 'btn btn--primary'
          : action.variant === 'danger' ? 'btn btn--danger' : 'btn btn--ghost',
        type: 'submit',
        value: String(action.value ?? ''),
        text: action.label,
      });
      if (action.autofocus) btn.setAttribute('autofocus', '');
      footer.appendChild(btn);
    }
    card.appendChild(footer);

    const form = h('form', { method: 'dialog', class: 'dialog__form' }, card);
    dialog.appendChild(form);

    /** Resolve and remove immediately — never depend on the native close event. */
    const settleAndRemove = (/** @type {any} */ value) => {
      finish(value);
      try { if (dialog.open) dialog.close('resolved'); } catch { /* ignore */ }
      dialog.remove();
    };

    const closeWithDismiss = () => settleAndRemove(null);

    if (closeButton) {
      closeButton.onclick = closeWithDismiss;
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (beforeSubmit && beforeSubmit() === false) return;
      const submitter = /** @type {HTMLButtonElement | null} */ (event.submitter);
      const raw = submitter?.value ?? '';
      const action = actions.find((item) => String(item.value ?? '') === raw);
      settleAndRemove(action ? action.value : null);
    });

    // Fallback for browsers that close the dialog themselves (e.g. form quirks).
    dialog.addEventListener('close', () => {
      if (!settled) finish(dialog.returnValue === 'dismiss' ? null : undefined);
      dialog.remove();
    });

    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && dismissible) {
        event.preventDefault();
        closeWithDismiss();
      }
    });

    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (dismissible) closeWithDismiss();
    });

    document.body.appendChild(dialog);
    try { dialog.showModal(); } catch { /* extremely old browser */ }
    bus.emit(Events.DIALOG_OPENED, { title });
    onMount?.(dialog);

    window.setTimeout(() => {
      const preferred = dialog.querySelector('[autofocus], .dialog__body input, .dialog__body textarea, .dialog__body select');
      if (preferred instanceof HTMLElement) {
        preferred.focus();
        if (preferred instanceof HTMLInputElement && preferred.type === 'text') preferred.select();
      } else {
        footer.querySelector('.btn--primary')?.focus?.();
      }
    }, 0);
  });
}

/**
 * @param {{ title: string, message?: string, confirmText?: string }} options
 */
export function alertDialog({ title, message = '', confirmText = 'OK' }) {
  return openDialog({
    title,
    content: message ? h('p', { class: 'dialog__text', text: message }) : undefined,
    actions: [{ label: confirmText, value: true, variant: 'primary' }],
  });
}

/**
 * @param {{ title: string, message?: string, confirmText?: string, cancelText?: string, danger?: boolean }} options
 * @returns {Promise<boolean>}
 */
export async function confirmDialog({ title, message = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false }) {
  const result = await openDialog({
    title,
    content: message ? h('p', { class: 'dialog__text', text: message }) : undefined,
    actions: [
      { label: cancelText, value: false, variant: 'ghost' },
      { label: confirmText, value: true, variant: danger ? 'danger' : 'primary', autofocus: true },
    ],
  });
  return result === true;
}

/**
 * @param {{
 *   title: string,
 *   message?: string,
 *   label?: string,
 *   value?: string,
 *   placeholder?: string,
 *   confirmText?: string,
 *   validate?: (value: string) => string | null,
 *   danger?: boolean,
 * }} options
 * @returns {Promise<string | null>}
 */
export async function promptDialog({
  title,
  message = '',
  label = 'Name',
  value = '',
  placeholder = '',
  confirmText = 'Save',
  validate,
  danger = false,
}) {
  const input = h('input', {
    class: 'field__input',
    type: 'text',
    value,
    placeholder,
    'aria-label': label,
    autocomplete: 'off',
    spellcheck: 'false',
    autofocus: true,
  });
  const error = h('p', { class: 'field__error', role: 'alert' });
  const content = h('div', { class: 'field' },
    message ? h('p', { class: 'dialog__text', text: message }) : null,
    h('label', { class: 'field__label', text: label }),
    input,
    error
  );

  /** @type {string | null} */
  let result = null;
  const validateNow = () => {
    const raw = input.value.trim();
    if (!raw) {
      error.textContent = 'Please enter a value.';
      input.focus();
      return false;
    }
    const problem = validate?.(raw) || null;
    if (problem) {
      error.textContent = problem;
      input.focus();
      return false;
    }
    result = raw;
    return true;
  };

  const outcome = await openDialog({
    title,
    content,
    actions: [
      { label: 'Cancel', value: 'cancel', variant: 'ghost' },
      { label: confirmText, value: 'ok', variant: danger ? 'danger' : 'primary' },
    ],
    beforeSubmit: validateNow,
    onMount: () => {
      input.addEventListener('input', () => { error.textContent = ''; });
    },
  });

  return outcome === 'ok' ? result : null;
}

/**
 * Dialog that renders arbitrary content and resolves with the chosen action
 * value. Build `content` with DOM helpers — never with raw user HTML.
 * @param {{ title: string, description?: string, content: HTMLElement, actions: DialogAction[], className?: string, labelledBy?: string, beforeSubmit?: () => boolean }} options
 */
export function customDialog(options) {
  return openDialog(options);
}
