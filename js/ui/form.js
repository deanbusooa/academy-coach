// Config-driven forms. A field config looks like:
//   { name, label, type, required, options, placeholder, hint, rows, min, max, step }
// type: text | number | date | time | tel | email | textarea | select | checkbox | chips
// Put several configs in an array to lay them out side by side on wider screens.

import { h } from '../utils/dom.js';
import { openModal, confirmDialog } from './modal.js';
import { icon } from './icons.js';
import { toast } from './toast.js';
import { getDraft, setDraft, clearDraft } from './drafts.js';

const asOptions = (options = []) => options.map((o) => (typeof o === 'object' ? o : { value: o, label: o }));

function control(f, value) {
  const id = `f-${f.name}-${Math.random().toString(36).slice(2, 7)}`;
  const common = { id, name: f.name, required: f.required || null, placeholder: f.placeholder || null };

  switch (f.type) {
    case 'textarea':
      return { id, el: h('textarea', { ...common, class: 'textarea', rows: f.rows || 3 }, value ?? '') };
    case 'select': {
      const opts = asOptions(f.options);
      return {
        id,
        el: h(
          'select',
          { ...common, class: 'select' },
          f.placeholderOption !== false ? h('option', { value: '' }, f.placeholderOption || 'Select…') : null,
          opts.map((o) => h('option', { value: o.value, selected: String(o.value) === String(value ?? '') }, o.label)),
        ),
      };
    }
    case 'checkbox':
      return { id, el: h('input', { ...common, type: 'checkbox', checked: Boolean(value) }) };
    case 'chips': {
      const selected = new Set(value || []);
      const wrap = h(
        'div',
        { class: 'chips', dataset: { chips: f.name }, role: 'group' },
        asOptions(f.options).map((o) => {
          const b = h(
            'button',
            {
              type: 'button',
              class: 'chip',
              'aria-pressed': String(selected.has(o.value)),
              dataset: { value: o.value },
            },
            o.label,
          );
          b.addEventListener('click', () =>
            b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')),
          );
          return b;
        }),
      );
      return { id, el: wrap };
    }
    default: {
      const listId = f.suggestions ? `${id}-list` : null;
      const input = h('input', {
        ...common,
        list: listId,
        class: 'input',
        type: f.type || 'text',
        value: value ?? '',
        min: f.min ?? null,
        max: f.max ?? null,
        step: f.step ?? null,
        inputmode: f.inputmode || (f.type === 'number' ? 'decimal' : null),
        autocomplete: f.autocomplete || 'off',
      });
      const datalist = listId
        ? h(
            'datalist',
            { id: listId },
            f.suggestions.map((s) => h('option', { value: s })),
          )
        : null;
      return { id, el: [input, datalist] };
    }
  }
}

function fieldEl(f, values) {
  const { id, el } = control(f, values[f.name]);
  if (f.type === 'checkbox') {
    return h(
      'div',
      { class: 'field', dataset: { field: f.name } },
      h('label', { class: 'switch', for: id }, el, f.label),
      f.hint ? h('span', { class: 'hint' }, f.hint) : null,
      h('span', { class: 'error', hidden: true }),
    );
  }
  return h(
    'div',
    { class: 'field', dataset: { field: f.name } },
    f.type === 'chips'
      ? h('span', { class: 'label' }, f.label)
      : h('label', { for: id }, f.label, f.required ? ' *' : ''),
    el,
    f.hint ? h('span', { class: 'hint' }, f.hint) : null,
    h('span', { class: 'error', hidden: true }),
  );
}

let errorSeq = 0;
/**
 * Show (or, with no message, clear) the error for one field, next to it (R30):
 * the message element gets an id, and the control aria-invalid="true" plus
 * aria-describedby pointing at the message, so screen readers announce it.
 */
export function setFieldError(control, messageEl, message) {
  if (!messageEl.id) messageEl.id = `field-error-${++errorSeq}`;
  messageEl.textContent = message || '';
  messageEl.hidden = !message;
  const ids = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && x !== messageEl.id);
  if (message) {
    control.setAttribute('aria-invalid', 'true');
    ids.push(messageEl.id);
  } else control.removeAttribute('aria-invalid');
  if (ids.length) control.setAttribute('aria-describedby', ids.join(' '));
  else control.removeAttribute('aria-describedby');
}

/** @returns {{ form: HTMLFormElement, read: () => object, showErrors: (errors) => boolean }} */
export function buildForm(fields, values = {}) {
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    fields.map((f) =>
      Array.isArray(f)
        ? h(
            'div',
            { class: ['form-row', `cols-${Math.min(f.length, 3)}`] },
            f.map((x) => fieldEl(x, values)),
          )
        : fieldEl(f, values),
    ),
  );

  const flat = fields.flat();

  function read() {
    const out = {};
    for (const f of flat) {
      if (f.type === 'chips') {
        out[f.name] = [...form.querySelectorAll(`[data-chips="${f.name}"] .chip[aria-pressed="true"]`)].map(
          (b) => b.dataset.value,
        );
        continue;
      }
      const el = form.elements[f.name];
      if (!el) continue;
      if (f.type === 'checkbox') out[f.name] = el.checked;
      // numeric: a <select> of numbers (e.g. a minutes picker) reads back as a number.
      else if (f.type === 'number' || f.numeric) out[f.name] = el.value === '' ? '' : Number(el.value);
      else out[f.name] = el.value;
    }
    return out;
  }

  /** Show messages; returns true when there were errors. */
  function showErrors(errors = {}) {
    let firstBad = null;
    for (const fieldWrap of form.querySelectorAll('[data-field]')) {
      const msg = errors[fieldWrap.dataset.field];
      const control = fieldWrap.querySelector('input, select, textarea, [data-chips]');
      fieldWrap.classList.toggle('invalid', Boolean(msg));
      setFieldError(control, fieldWrap.querySelector('.error'), msg);
      if (msg && !firstBad) firstBad = fieldWrap;
    }
    if (firstBad) {
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      firstBad.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      firstBad.querySelector('input, select, textarea, button')?.focus({ preventScroll: true });
    }
    return Boolean(firstBad);
  }

  return { form, read, showErrors };
}

/**
 * A form's record was permanently deleted (e.g. in another tab) since it was
 * offered: drop its draft and say the changes weren't saved. Also used by
 * forms built outside openFormModal (the rating form).
 */
export function refuseDeletedRecord(recordLabel, draftKey) {
  clearDraft(draftKey);
  toast(`This ${recordLabel} was deleted on another tab — your changes weren't saved`, {
    type: 'error',
    duration: 6000,
  });
}

/**
 * Standard add/edit sheet.
 * onSave(record) is called with the normalised record once validation passes;
 * return false from it (e.g. store write failed) to keep the sheet open.
 * onDelete (optional) shows a delete button; return false from it to keep the sheet open.
 * draftKey (e.g. 'player:new', 'booking:<id>'): if Back closes the form with
 *   unsaved changes they're kept in memory and restored next time it opens.
 * reopen: how "Resume" opens the form again (default: the same options); pass
 *   the view's own opener when it adds behaviour after openFormModal returns.
 * current: () => the record as stored NOW (for edit forms). Saving writes only
 *   the fields edited in this form onto it, so a change made meanwhile (e.g.
 *   archived in another tab) isn't undone by the form's older copy (R23).
 *   Drafts keep only edited fields too, and are laid onto the current record.
 * toFormValues(record) → the record in the form's shape, for fields edited
 *   differently from how they're stored (the drill form edits equipment as
 *   one line per item; it's stored as an array). Applied to `values` and to
 *   every current() read, so the form starts from, compares with, drafts onto
 *   and saves over the same shape; normalize() turns it back. Without it the
 *   stored array reached the textarea as run-together text.
 * recordLabel (e.g. 'player', '1-1 booking'): with current(), if the record
 *   was permanently deleted (e.g. in another tab) the save is refused with
 *   "This <recordLabel> was deleted on another tab — your changes weren't
 *   saved", the form closes and its draft is dropped. Opening or resuming a
 *   form for a deleted record does the same instead of opening it (returns null).
 * warn(record) (optional) → null | { message, details?: string[], confirmLabel }:
 *   a problem that doesn't block saving but must be confirmed (e.g. a clash).
 *   The first submit shows it in the form and turns the save button into
 *   confirmLabel; submitting again saves. Changing any field resets that.
 */
export function openFormModal(options) {
  const {
    title,
    fields,
    values = {},
    normalize = (x) => x,
    validate = () => ({}),
    onSave,
    onDelete,
    leftAction,
    saveLabel, // default: "Save <recordLabel>" (buttons say what they do, R31)
    savedMessage = 'Saved',
    before,
    after,
    warn,
    draftKey,
    reopen = () => openFormModal(options),
    current,
    toFormValues = (record) => record,
    recordLabel = 'record',
  } = options;
  const saveText = saveLabel || (recordLabel === 'record' ? 'Save' : `Save ${recordLabel}`);
  // current() returning nothing = the record was deleted since the form was
  // offered: never save it back (that would recreate it), and drop any draft.
  const deleted = () => Boolean(current) && !current();
  const refuseDeleted = () => refuseDeletedRecord(recordLabel, draftKey);
  if (deleted()) {
    refuseDeleted();
    return null;
  }
  // Start from the record as stored now (not a copy the view rendered earlier),
  // in the form's shape.
  const base = toFormValues(current?.() ?? values);
  const baseline = buildForm(fields, base).read();
  // A draft kept when Back closed this form earlier (R25) holds only the
  // fields that were edited; lay them onto the current record. It counts as
  // unsaved changes because they differ from the stored values.
  const draft = getDraft(draftKey);
  const { form, read, showErrors } = buildForm(fields, draft ? { ...base, ...draft.edits } : base);
  /** Only the fields changed in this form (by name), compared with what was stored at open. */
  const edits = () =>
    Object.fromEntries(Object.entries(read()).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(baseline[k])));
  const submitId = `submit-${Date.now()}`;
  form.id = submitId;

  // Optional footer action on the left. `onDelete` is shorthand for a red Delete button.
  // leftAction: { label, icon, danger, run } — run() may return false to keep the sheet open.
  const left =
    leftAction ||
    (onDelete
      ? {
          label: recordLabel === 'record' ? 'Delete' : `Delete ${recordLabel}`,
          icon: 'trash',
          danger: true,
          run: onDelete,
        }
      : null);

  const actions = h(
    'div',
    { class: 'form-actions' },
    left
      ? h(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost left',
            style: left.danger ? { color: 'var(--c-bad)' } : null,
            onclick: async () => {
              const result = await left.run();
              if (result !== false) m.close();
            },
          },
          left.icon ? icon(left.icon) : null,
          left.label,
        )
      : null,
    h('button', { type: 'button', class: 'btn', onclick: () => m.requestClose() }, 'Cancel'),
    h(
      'button',
      { type: 'submit', class: 'btn btn-primary', form: submitId, dataset: { role: 'save' } },
      icon('check'),
      saveText,
    ),
  );

  // Confirm-to-save warning (see `warn` above).
  const saveBtn = actions.querySelector('[data-role="save"]');
  const warning = h('div', { class: 'form-warning', role: 'alert', hidden: true });
  form.append(warning);
  let warningConfirmed = false;
  const clearWarning = () => {
    if (warning.hidden) return;
    warning.hidden = true;
    warningConfirmed = false;
    saveBtn.replaceChildren(icon('check'), saveText);
  };
  form.addEventListener('input', clearWarning);
  form.addEventListener('change', clearWarning);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (deleted()) {
      m.close(); // nothing left to edit; onClose drops the draft
      refuseDeleted();
      return;
    }
    // Edited fields onto the record as stored right now (R23).
    const record = normalize({ ...(current ? toFormValues(current()) : base), ...edits() });
    if (showErrors(validate(record))) return;
    const w = warn?.(record);
    if (w && !warningConfirmed) {
      warning.replaceChildren(
        h('strong', {}, icon('warning', 'note-icon'), w.message),
        w.details?.length
          ? h(
              'ul',
              {},
              w.details.map((d) => h('li', {}, d)),
            )
          : null,
      );
      warning.hidden = false;
      warningConfirmed = true;
      saveBtn.replaceChildren(icon('check'), w.confirmLabel || 'Save anyway');
      warning.scrollIntoView({ block: 'nearest' });
      return;
    }
    try {
      // onSave returns false when the store could not save (the store's
      // save-error handler has already told the user): keep the sheet open.
      if (onSave(record) === false) return;
      m.close();
      if (savedMessage) toast(savedMessage);
    } catch (err) {
      toast(err.message || 'Could not save', { type: 'error' });
    }
  });

  // Unsaved changes = anything different from the values the sheet opened with.
  const isDirty = () => Object.keys(edits()).length > 0;
  let keptDraft = false;
  const m = openModal({
    title,
    body: [before, form, after].filter(Boolean),
    footer: actions,
    isDirty,
    // Back closes at once (R25): keep what was typed, offer to resume.
    onBackDismiss: () => {
      if (!draftKey || !isDirty()) return;
      keptDraft = true;
      setDraft(draftKey, { edits: edits() });
      toast('Draft kept', { action: { label: 'Resume', onClick: reopen } });
    },
    // Any other close (Save, Discard, closing an unchanged form) ends the draft.
    onClose: () => {
      if (!keptDraft) clearDraft(draftKey);
    },
  });
  return m;
}

export { confirmDialog };
