// Settings: age groups, money defaults, backup/restore, reset.

import * as store from '../store.js';
import { h, add, setTitle } from '../utils/dom.js';
import { icon } from '../ui/icons.js';
import { buildForm, openFormModal, setFieldError } from '../ui/form.js';
import { confirmDialog, openModal } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { CURRENCIES, plural } from '../utils/format.js';
import { formatDate, daysBetween, todayISO, localDateOf } from '../utils/date.js';
import { ageGroupUsage, ageGroupUsageLabel, ageGroupRemovalBlocker, ageGroupNameError } from '../models/players.js';
import { renameAgeGroup, deleteArchivedOlderThan, retentionPlan } from '../actions.js';
import {
  exportBackup,
  prepareBackup,
  readBackupFile,
  validateBackup,
  backupToState,
  isEncryptedBackup,
  decryptBackup,
  latestChangeAt,
  compareBackupAge,
  MIN_PASSPHRASE,
} from '../backup.js';
import { loadDemoData } from '../demo.js';
import { pageHead, rerenderView, DELETE_ALSO_REMOVES, minuteOptions } from './shared.js';
import { BOOKING_LENGTHS } from '../models/bookings.js';
import { APP_VERSION } from '../version.js';

export function render(container) {
  setTitle('Settings');
  const settings = store.getSettings();
  const meta = store.getMeta();

  container.append(pageHead('Settings'));
  add(
    container,
    backupCard(meta),
    ageGroupsCard(settings),
    preferencesCard(settings),
    yourDataCard(),
    demoCard(),
    aboutCard(),
    dangerCard(),
    h(
      'p',
      { class: 'muted', style: { fontSize: 'var(--fs-sm)', textAlign: 'center' } },
      'Academy Coach stores everything on this device only. Export a backup regularly.',
    ),
  );
}

// ---------- backup ----------

function backupCard(meta) {
  const last = localDateOf(meta.lastExportAt) || null;
  const age = last ? daysBetween(last, todayISO()) : null;
  const undo = store.getUndoCopyInfo();
  const fileInput = h('input', {
    type: 'file',
    accept: 'application/json,.json',
    class: 'visually-hidden',
    id: 'import-file',
  });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) await importFile(file);
  });

  return h(
    'section',
    { class: 'card' },
    h('h3', {}, 'Backup'),
    h(
      'p',
      { class: age === null || age > 14 ? 'warn-text' : 'muted' },
      last
        ? `Last export: ${formatDate(last)}${age > 0 ? ` (${plural(age, 'day')} ago)` : ' (today)'}`
        : 'No backup exported yet.',
    ),
    h(
      'div',
      { class: 'row' },
      h(
        'button',
        {
          class: 'btn btn-pitch',
          type: 'button',
          onclick: async () => {
            const result = await exportBackup();
            if (result === 'shared') toast('Backup shared — check it was saved');
            else if (result === 'downloaded') toast('Backup downloaded');
          },
        },
        icon('download'),
        'Export backup',
      ),
      h('button', { class: 'btn', type: 'button', onclick: openEncryptedExport }, icon('lock'), 'Export encrypted…'),
      h(
        'label',
        {
          class: 'btn',
          for: 'import-file',
          role: 'button',
          tabindex: '0',
          onkeydown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInput.click();
            }
          },
        },
        icon('upload'),
        'Import backup',
      ),
      fileInput,
    ),
    h(
      'p',
      { class: 'muted hint-line' },
      'A plain backup can be read by anyone who gets the file. Use an encrypted backup before emailing it or putting it in cloud storage.',
    ),
    undo
      ? h(
          'div',
          { class: 'undo-import' },
          h(
            'p',
            {},
            `Before your last import (${formatDateTime(undo.savedAt)}) you had ${countsSummary(undo.counts)}.`,
          ),
          h(
            'div',
            { class: 'row' },
            h('button', { class: 'btn', type: 'button', onclick: undoImport }, icon('restore'), 'Undo last import'),
            h(
              'button',
              {
                class: 'btn btn-ghost btn-sm',
                type: 'button',
                onclick: () => {
                  store.discardUndoCopy();
                  toast('Undo copy discarded');
                },
              },
              'Discard undo copy',
            ),
          ),
        )
      : null,
  );
}

function formatDateTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function countsSummary(counts) {
  return [
    plural(counts.players || 0, 'player'),
    plural(counts.sessions || 0, 'session'),
    plural(counts.bookings || 0, 'booking'),
    plural(counts.ratings || 0, 'rating'),
    plural(counts.drills || 0, 'drill'),
  ].join(', ');
}

/** A passphrase input with its own error line underneath (R30). */
function passwordField(label, id, autocomplete) {
  const input = h('input', { class: 'input', type: 'password', id, autocomplete, minlength: MIN_PASSPHRASE });
  const error = h('span', { class: 'error', hidden: true, role: 'alert' });
  const showError = (message) => setFieldError(input, error, message);
  return { input, showError, field: h('div', { class: 'field' }, h('label', { for: id }, label), input, error) };
}

/**
 * Two steps on purpose: encrypting takes a moment, and iOS only opens the
 * share sheet straight after a tap, so "Save file" is its own tap.
 */
function openEncryptedExport() {
  const pass = passwordField('Passphrase', 'backup-pass', 'new-password');
  const again = passwordField('Repeat passphrase', 'backup-pass-2', 'new-password');
  const error = h('p', {
    class: 'error',
    role: 'alert',
    hidden: true,
    style: { color: 'var(--c-bad)', fontWeight: 600 },
  }); // only for a failure to encrypt; field errors sit under their field
  const status = h('p', { class: 'muted', role: 'status' });
  const encryptBtn = h('button', { class: 'btn btn-primary', type: 'button' }, icon('lock'), 'Encrypt backup');
  const saveBtn = h(
    'button',
    { class: 'btn btn-primary', type: 'button', hidden: true },
    icon('download'),
    'Save file',
  );
  let prepared = null;

  const reset = () => {
    prepared = null;
    saveBtn.hidden = true;
    encryptBtn.hidden = false;
    status.textContent = '';
    error.hidden = true;
  };
  pass.input.addEventListener('input', reset);
  again.input.addEventListener('input', reset);

  const m = openModal({
    title: 'Encrypted backup',
    body: [
      h(
        'p',
        {},
        `Choose a passphrase of at least ${MIN_PASSPHRASE} characters. You'll need it to import the backup. If you forget it, nobody can open the file.`,
      ),
      pass.field,
      again.field,
      error,
      status,
    ],
    footer: h(
      'div',
      { class: 'form-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel'),
      encryptBtn,
      saveBtn,
    ),
  });

  encryptBtn.addEventListener('click', async () => {
    const p = pass.input.value;
    const tooShort = p.length < MIN_PASSPHRASE ? `Use at least ${MIN_PASSPHRASE} characters.` : '';
    const mismatch = !tooShort && p !== again.input.value ? 'The passphrases do not match.' : '';
    pass.showError(tooShort);
    again.showError(mismatch);
    if (tooShort || mismatch) {
      (tooShort ? pass : again).input.focus();
      return;
    }
    error.hidden = true;
    encryptBtn.disabled = true;
    status.textContent = 'Encrypting…';
    try {
      prepared = await prepareBackup({ passphrase: p });
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      status.textContent = '';
      return;
    } finally {
      encryptBtn.disabled = false;
    }
    status.textContent = 'Encrypted. Now save the file.';
    encryptBtn.hidden = true;
    saveBtn.hidden = false;
    saveBtn.focus();
  });

  saveBtn.addEventListener('click', async () => {
    if (!prepared) return;
    const result = await exportBackup({ prepared });
    if (result === 'cancelled') return;
    toast(result === 'shared' ? 'Encrypted backup shared — check it was saved' : 'Encrypted backup downloaded');
    m.close();
  });
}

/** Ask for the passphrase until it decrypts, or the coach cancels. @returns {Promise<object|null>} */
function decryptWithPrompt(wrapper) {
  return new Promise((resolve) => {
    let result = null;
    const pass = passwordField('Passphrase', 'import-pass', 'current-password');
    const unlock = h(
      'button',
      { class: 'btn btn-primary', type: 'submit', form: 'unlock-form' },
      icon('lock'),
      'Unlock backup',
    );
    const exported = wrapper.exportedAt ? ` (exported ${formatDateTime(wrapper.exportedAt)})` : '';
    const form = h(
      'form',
      { id: 'unlock-form', class: 'form' },
      h('p', {}, `This backup is encrypted${exported}. Enter its passphrase.`),
      pass.field,
    );
    const m = openModal({
      title: 'Encrypted backup',
      body: form,
      footer: h(
        'div',
        { class: 'form-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, 'Cancel'),
        unlock,
      ),
      onClose: () => resolve(result),
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      unlock.disabled = true;
      try {
        result = await decryptBackup(wrapper, pass.input.value);
        m.close();
      } catch (err) {
        pass.showError(err.message);
        pass.input.select();
      } finally {
        unlock.disabled = false;
      }
    });
    requestAnimationFrame(() => pass.input.focus());
  });
}

async function importFile(file) {
  let data;
  try {
    data = await readBackupFile(file);
  } catch (err) {
    toast(err.message, { type: 'error' });
    return;
  }
  if (isEncryptedBackup(data)) {
    data = await decryptWithPrompt(data);
    if (!data) return;
  }
  const { ok, errors, counts } = validateBackup(data);
  if (!ok) {
    toast(`Import failed: ${errors[0]}`, { type: 'error', duration: 5000 });
    return;
  }

  // Which is newer: the backup, or what's on this device?
  const latest = latestChangeAt(store.snapshot());
  const { older } = compareBackupAge(data.exportedAt, latest);
  const dates = [
    `Backup exported: ${formatDateTime(data.exportedAt) || 'unknown'}`,
    `Latest change on this device: ${latest ? formatDateTime(latest) : 'none yet'}`,
  ].join('\n');
  const olderNote = older
    ? '\n\nThis backup is OLDER than the data on this device. Anything changed since it was exported will be replaced.'
    : '';
  const confirmed = await confirmDialog({
    title: 'Replace all data?',
    message: `This backup contains ${countsSummary(counts)}.\n\n${dates}${olderNote}\n\nYour current data is kept as an undo copy, so you can go back from Settings.`,
    confirmLabel: 'Replace data',
    danger: true,
  });
  if (!confirmed) return;
  // Never import without a way back: if the undo copy can't be saved (storage full), stop.
  if (!store.saveUndoCopy()) return;
  try {
    if (store.replaceAll(backupToState(data))) toast('Backup restored. You can undo this in Settings.');
  } catch (err) {
    toast(err.message || 'Import failed', { type: 'error' });
  }
}

async function undoImport() {
  const info = store.getUndoCopyInfo();
  if (!info) return;
  const ok = await confirmDialog({
    title: 'Undo last import?',
    message: `Your data goes back to how it was before the import (${formatDateTime(info.savedAt)}): ${countsSummary(info.counts)}.\n\nAnything changed since the import will be lost.`,
    confirmLabel: 'Undo import',
    danger: true,
  });
  if (ok && store.restoreUndoCopy()) toast('Import undone');
}

// ---------- age groups ----------

function ageGroupsCard(settings) {
  const players = store.getAll('players');
  const input = h('input', {
    class: 'input',
    placeholder: 'e.g. U17 or Girls U12',
    'aria-label': 'New age group',
    maxlength: 24,
  });
  const addError = h('span', { class: 'error', hidden: true, role: 'alert' });
  input.addEventListener('input', () => setFieldError(input, addError, ''));
  const addGroup = (e) => {
    e.preventDefault();
    const name = input.value.trim();
    const error = ageGroupNameError(name, settings.ageGroups); // by the field, not a toast (R30)
    setFieldError(input, addError, error);
    if (error) {
      input.focus();
      return;
    }
    if (store.updateSettings({ ageGroups: [...settings.ageGroups, name] })) toast(`Added ${name}`);
  };

  return h(
    'section',
    { class: 'card' },
    h('h3', {}, 'Age groups'),
    h(
      'ul',
      { class: 'list' },
      settings.ageGroups.map((g, i) => {
        const usage = ageGroupUsage(players, g);
        return h(
          'li',
          {},
          h(
            'div',
            { class: 'list-item has-actions', style: { cursor: 'default' } },
            h(
              'div',
              { class: 'grow' },
              h('div', { class: 'title' }, g),
              h('div', { class: 'sub' }, ageGroupUsageLabel(usage)),
            ),
            h(
              'div',
              { class: 'row-actions' }, // moves to its own line as one group when the name needs room
              h(
                'button',
                {
                  class: 'btn btn-ghost btn-icon btn-sm',
                  type: 'button',
                  'aria-label': `Move ${g} up`,
                  disabled: i === 0,
                  dataset: { focusKey: `group-up-${g}` },
                  onclick: () => moveGroup(settings.ageGroups, i, -1),
                },
                icon('arrow-up'),
              ),
              h(
                'button',
                {
                  class: 'btn btn-ghost btn-icon btn-sm',
                  type: 'button',
                  'aria-label': `Rename ${g}`,
                  onclick: () => renameGroup(g, settings.ageGroups),
                },
                icon('edit'),
              ),
              // Stays enabled when in use: a disabled button can't explain itself on touch screens.
              h(
                'button',
                {
                  class: 'btn btn-ghost btn-icon btn-sm',
                  type: 'button',
                  'aria-label': `Remove ${g}`,
                  disabled: settings.ageGroups.length === 1,
                  onclick: () => removeGroup(g, settings.ageGroups, usage),
                },
                icon('trash'),
              ),
            ),
          ),
        );
      }),
    ),
    h(
      'div',
      { class: 'field add-group', style: { marginTop: 'var(--s-3)' } },
      h(
        'form',
        { class: 'row', onsubmit: addGroup, novalidate: true },
        h('div', { style: { flex: 1 } }, input),
        h('button', { class: 'btn btn-primary', type: 'submit', 'aria-label': 'Add age group' }, icon('plus'), 'Add'),
      ),
      addError,
    ),
  );
}

async function removeGroup(group, groups, usage) {
  const blocker = ageGroupRemovalBlocker(group, usage);
  if (blocker) {
    await confirmDialog({
      title: `Can't remove ${group} yet`,
      message: blocker,
      confirmLabel: 'Back to age groups',
      cancelLabel: null,
    });
    return;
  }
  if (store.updateSettings({ ageGroups: groups.filter((x) => x !== group) })) toast(`Removed ${group}`);
}

function moveGroup(groups, i, delta) {
  const next = groups.slice();
  [next[i], next[i + delta]] = [next[i + delta], next[i]];
  store.updateSettings({ ageGroups: next });
}

function renameGroup(oldName, groups) {
  openFormModal({
    title: `Rename ${oldName}`,
    draftKey: `agegroup:${oldName}`,
    values: { name: oldName },
    fields: [{ name: 'name', label: 'New name', required: true }],
    normalize: (v) => ({ name: String(v.name || '').trim() }),
    validate: ({ name }) => {
      const error = ageGroupNameError(name, groups, oldName);
      return error ? { name: error } : {};
    },
    onSave: ({ name }) => (name === oldName ? true : renameAgeGroup(oldName, name)),
    saveLabel: 'Rename age group',
    savedMessage: 'Age group renamed',
  });
}

// ---------- preferences ----------

function preferencesCard(settings) {
  const { form, read, showErrors } = buildForm(
    [
      {
        name: 'currency',
        label: 'Currency',
        type: 'select',
        placeholderOption: false,
        options: [...new Set([settings.currency, ...CURRENCIES])],
      },
      [
        { name: 'defaultPrice', label: '1-1 default price', type: 'number', min: 0, step: '0.01' },
        {
          name: 'defaultDuration',
          label: '1-1 default minutes',
          type: 'select', // native picker: a wheel on iOS
          numeric: true,
          placeholderOption: false,
          options: minuteOptions(BOOKING_LENGTHS, settings.defaultDuration),
        },
      ],
    ],
    settings,
  );
  form.append(
    h('div', { class: 'form-actions' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save preferences')),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = read();
    const errors = {};
    if (!(v.defaultPrice >= 0)) errors.defaultPrice = 'Enter 0 or more';
    if (!(v.defaultDuration >= 5)) errors.defaultDuration = 'At least 5 minutes';
    if (showErrors(errors)) return;
    if (
      store.updateSettings({
        currency: v.currency,
        defaultPrice: v.defaultPrice,
        defaultDuration: Math.round(v.defaultDuration),
      })
    ) {
      toast('Preferences saved');
    }
  });
  return h('section', { class: 'card' }, h('h3', {}, 'Preferences'), form);
}

// ---------- demo + reset ----------

function demoCard() {
  if (!store.isEmpty()) return null; // only on a blank slate: demo data must not mix with real data
  return h(
    'section',
    { class: 'card' },
    h('h3', {}, 'Try it out'),
    h(
      'p',
      { class: 'muted' },
      'Load a small sample squad with drills, sessions, bookings and ratings. You can reset it afterwards.',
    ),
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        onclick: () => {
          if (loadDemoData()) {
            toast('Demo data loaded');
            location.hash = '#/players';
          }
        },
      },
      icon('ball'),
      'Load demo data',
    ),
  );
}

// ---------- your data (privacy) ----------

const RETENTION_MONTHS = [6, 12, 24];
const retentionUi = { months: 12 };

function yourDataCard() {
  const players = store.getAll('players');
  const archived = players.filter((p) => p.archived).length;
  const n = (c) => store.getAll(c).length;
  const old = retentionPlan(retentionUi.months).toDelete; // excludes players with refunds due
  const setAside = store.getSetAsideInfo();

  const select = h(
    'select',
    { class: 'select', id: 'retention-months', dataset: { focusKey: 'retention' } },
    RETENTION_MONTHS.map((m) => h('option', { value: String(m), selected: m === retentionUi.months }, `${m} months`)),
  );
  select.addEventListener('change', () => {
    retentionUi.months = Number(select.value);
    // No data changed, so re-render this view directly.
    const view = document.getElementById('view');
    if (view) rerenderView(view, render);
  });

  return h(
    'section',
    { class: 'card your-data' },
    h('h3', {}, 'Your data'),
    h('h4', {}, 'What is stored'),
    h(
      'ul',
      { class: 'points' },
      h(
        'li',
        {},
        `Players (${players.length}, ${archived} archived): name, age group, position, joined date, parent name, phone and email, notes.`,
      ),
      h(
        'li',
        {},
        `Group sessions (${n('sessions')}): date and time, age group, theme, location, notes, drill plan and attendance.`,
      ),
      h(
        'li',
        {},
        `Drills (${n('drills')}): name, length, equipment, coaching points, suitable age groups, setup notes.`,
      ),
      h(
        'li',
        {},
        `1-1 bookings (${n('bookings')}): date and time, focus area, location, notes, price, payment and refund status, responsible adult, drop-off / collection.`,
      ),
      h('li', {}, `Skill ratings (${n('ratings')}): scores, notes and which session they were made from.`),
      h('li', {}, 'Settings: age group names, currency and 1-1 defaults.'),
    ),
    h('h4', {}, 'Where'),
    h(
      'ul',
      { class: 'points' },
      h('li', {}, 'Only in this browser, on this device. There is no account or server, and no analytics or tracking.'),
      h(
        'li',
        {},
        'The app itself is downloaded from GitHub Pages, which may log visits like any website. Your data never leaves the device unless you export it.',
      ),
      h(
        'li',
        {},
        'Backups are files you create. A plain backup can be read by anyone who has it; an encrypted one needs its passphrase.',
      ),
      h(
        'li',
        {},
        'After an import, an undo copy of your previous data stays on this device for up to 7 days. It is removed sooner if you undo or discard it, or permanently delete a player.',
      ),
      h(
        'li',
        {},
        "If saved data ever can't be read, a copy is set aside instead of being overwritten. It stays for up to 30 days, and is removed sooner if you delete it here or permanently delete a player.",
      ),
    ),
    setAside.length
      ? h(
          'div',
          { class: 'undo-import set-aside' },
          h(
            'p',
            {},
            `Set-aside data: ${plural(setAside.length, 'copy', 'copies')} that couldn't be read (from ${formatDate(localDateOf(setAside[0].savedAt))}).`,
          ),
          h(
            'button',
            { class: 'btn', type: 'button', onclick: deleteSetAsideData },
            icon('trash'),
            'Delete set-aside data',
          ),
        )
      : null,
    h('h4', {}, 'How to delete'),
    h(
      'ul',
      { class: 'points' },
      h('li', {}, 'One player: archive them, then use "Delete permanently" on their page.'),
      h('li', {}, 'Everything: "Delete all data" below. That also removes the undo copy and any set-aside data.'),
      h('li', {}, "Or clear this site's data in your browser settings, or remove the home-screen app."),
    ),
    h('h4', {}, 'Archived players'),
    h(
      'div',
      { class: 'row retention' },
      h('label', { for: 'retention-months' }, 'Archived for more than'),
      select,
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          disabled: !old.length,
          onclick: () => deleteOldArchived(retentionUi.months),
        },
        icon('trash'),
        old.length ? `Delete ${plural(old.length, 'archived player')}` : 'None to delete',
      ),
    ),
  );
}

async function deleteSetAsideData() {
  const ok = await confirmDialog({
    title: 'Delete set-aside data?',
    message:
      "This removes the copy of data the app couldn't read. It can't be undone. Your current data isn't affected.",
    confirmLabel: 'Delete set-aside data',
    danger: true,
  });
  if (ok) {
    store.deleteSetAside();
    toast('Set-aside data deleted');
  }
}

async function deleteOldArchived(months) {
  // Same plan as the button and the delete itself: the names shown are exactly who goes.
  const { toDelete, kept } = retentionPlan(months);
  if (!toDelete.length) return;
  const list = (ps) => ps.map((p) => `• ${p.name}${p.ageGroup ? ` (${p.ageGroup})` : ''}`).join('\n');
  const keptNote = kept.length ? `\n\nKept, because a refund is still due:\n${list(kept)}` : '';
  const ok = await confirmDialog({
    title: `Delete ${plural(toDelete.length, 'archived player')}?`,
    message: `Archived more than ${months} months ago. These players will be permanently deleted, with their ratings, 1-1 bookings and attendance:\n${list(toDelete)}${keptNote}\n\n${DELETE_ALSO_REMOVES}`,
    confirmLabel: 'Delete permanently',
    danger: true,
  });
  if (!ok) return;
  const result = deleteArchivedOlderThan(months);
  if (!result.ok) return;
  const parts = [`Deleted ${plural(result.deleted.length, 'player')}`];
  if (result.skipped.length) parts.push(`kept ${result.skipped.join(', ')} (refund due)`);
  toast(parts.join('; '), {
    icon: result.skipped.length ? 'warning' : null,
    duration: result.skipped.length ? 6000 : 2600,
  });
}

// ---------- about ----------

/** Which build is running: stamped by the deploy with the commit, 'dev' locally. */
function aboutCard() {
  const isDev = APP_VERSION === 'dev';
  return h(
    'section',
    { class: 'card about' },
    h('h3', {}, 'About'),
    h('p', { dataset: { version: APP_VERSION } }, isDev ? 'Development build' : `Version ${APP_VERSION}`),
    h(
      'p',
      { class: 'muted hint-line' },
      'Updates arrive automatically: the new version is used the next time you open the app.',
    ),
  );
}

function dangerCard() {
  return h(
    'section',
    { class: 'card danger-card' },
    h('h3', {}, 'Reset'),
    h('p', { class: 'muted' }, 'Delete every player, session, booking, rating and drill from this device.'),
    h(
      'button',
      {
        class: 'btn btn-danger',
        type: 'button',
        onclick: async () => {
          const ok = await confirmDialog({
            title: 'Delete ALL data?',
            message: 'This cannot be undone. Export a backup first if you might need it.',
            confirmLabel: 'Delete everything',
            danger: true,
          });
          if (!ok) return;
          if (store.resetAll()) toast('All data deleted');
        },
      },
      icon('trash'),
      'Delete all data',
    ),
  );
}
