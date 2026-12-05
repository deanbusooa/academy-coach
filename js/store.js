// Single source of truth for app data.
// The ONLY module that touches localStorage. Views read via getAll/get and
// write via upsert/remove/updateSettings; every write persists and notifies.

import { normalizePlayer } from './models/players.js';
import { normalizeDrill } from './models/drills.js';
import { normalizeSession } from './models/sessions.js';
import { normalizeBooking } from './models/bookings.js';
import { normalizeRating } from './models/ratings.js';

export const STORAGE_KEY = 'academyCoach.v1';
export const SCHEMA_VERSION = 1;
export const COLLECTIONS = ['players', 'drills', 'sessions', 'bookings', 'ratings'];

export const DEFAULT_AGE_GROUPS = ['U6', 'U7', 'U8', 'U9', 'U10', 'U11', 'U12', 'U13', 'U14', 'U15', 'U16'];

export function defaultSettings() {
  return {
    ageGroups: [...DEFAULT_AGE_GROUPS],
    currency: 'AUD',
    defaultPrice: 30,
    defaultDuration: 60,
  };
}

export function defaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    players: [],
    drills: [],
    sessions: [],
    bookings: [],
    ratings: [],
    settings: defaultSettings(),
    meta: { lastExportAt: null, createdAt: new Date().toISOString() },
  };
}

let state = defaultState();
let storage = null;
let listeners = new Set();
let batchDepth = 0;
let dirty = false;
let lastLoadWarning = null;
let blocked = false;

// ---------- lifecycle ----------

/**
 * Load state from storage. `opts.storage` lets tests inject an in-memory
 * Storage-like object ({getItem, setItem, removeItem}).
 */
export function init(opts = {}) {
  storage = opts.storage ?? globalThis.localStorage ?? null;
  listenForOtherTabs(opts.events !== undefined ? opts.events : typeof window !== 'undefined' ? window : null);
  listeners = new Set();
  batchDepth = 0;
  dirty = false;
  lastLoadWarning = null;
  blocked = false;
  state = defaultState();

  if (!storage) return state;
  expireUndoCopy(opts.now ?? new Date());
  expireSetAside(opts.now ?? new Date());
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return state;

  try {
    state = normalizeState(migrate(JSON.parse(raw)));
  } catch (err) {
    // Keep the unreadable data aside so nothing is silently lost.
    try {
      storage.setItem(`${STORAGE_KEY}.corrupt-${Date.now()}`, raw);
    } catch {
      /* ignore */
    }
    lastLoadWarning = 'Saved data could not be read and was set aside. Starting fresh — import a backup to restore.';
    console.error('[store] failed to load state', err);
    state = defaultState();
  }
  return state;
}

// ---------- other tabs ----------
// Each tab keeps state in memory. Without this, tab B's next write would save
// B's stale copy and silently erase whatever tab A saved in the meantime.

let eventTarget = null;

function listenForOtherTabs(target) {
  eventTarget?.removeEventListener('storage', onStorageEvent);
  eventTarget = target;
  eventTarget?.addEventListener('storage', onStorageEvent);
}

function onStorageEvent(e) {
  // key === null means another tab called localStorage.clear().
  if (e.key !== null && e.key !== STORAGE_KEY) return;
  if (e.storageArea && storage && e.storageArea !== storage) return;
  const raw = e.key === null ? storage?.getItem(STORAGE_KEY) : e.newValue;
  if (isFromNewerApp(raw)) {
    // Another tab runs a newer version (e.g. mid-update) and saved data this
    // version can't read. Saving from here would overwrite it, so stop (R21).
    blocked = true;
    reportBlocked();
    return;
  }
  let next;
  try {
    next = raw == null ? defaultState() : normalizeState(migrate(JSON.parse(raw)));
  } catch (err) {
    console.error('[store] ignoring unreadable change from another tab', err);
    return;
  }
  state = next;
  notify();
}

function isFromNewerApp(raw) {
  try {
    return Number(JSON.parse(raw)?.schemaVersion) > SCHEMA_VERSION;
  } catch {
    return false;
  }
}

// ---------- read-only after a newer tab (R21) ----------

export const BLOCKED_MESSAGE = 'Updated in another tab — reload to continue';
let blockedHandler = null;

/** Called (again on every refused write) once this tab must stop saving. app.js shows a banner. */
export function onBlocked(fn) {
  blockedHandler = fn || null;
}

/** True once another tab saved data from a newer app version; cleared by reloading (init). */
export function isBlocked() {
  return blocked;
}

function reportBlocked() {
  try {
    blockedHandler?.(BLOCKED_MESSAGE);
  } catch (e) {
    console.error('[store] blocked handler failed', e);
  }
}

export function getLoadWarning() {
  return lastLoadWarning;
}

/**
 * Upgrade older saved shapes to the current schema. Add a step per version:
 *   if (data.schemaVersion < 2) { ...; data.schemaVersion = 2; }
 */
export function migrate(data) {
  if (!data || typeof data !== 'object') throw new Error('State is not an object');
  const version = Number(data.schemaVersion) || 1;
  if (version > SCHEMA_VERSION) {
    throw new Error(`Data is from a newer version of the app (schema ${version}).`);
  }
  // No migrations yet — schema 1 is the first release.
  return { ...data, schemaVersion: SCHEMA_VERSION };
}

const NORMALIZERS = {
  players: normalizePlayer,
  drills: normalizeDrill,
  sessions: normalizeSession,
  bookings: normalizeBooking,
  ratings: normalizeRating,
};

/**
 * Run one stored record through its model normaliser. Known fields are
 * cleaned; unknown ones are kept as-is, so data written by a newer version
 * of the app (or another tab running one) survives a load → save cycle here.
 */
function normalizeRecord(collection, r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const id = typeof r.id === 'string' && r.id ? r.id : newId();
  const out = { ...r, ...NORMALIZERS[collection](r), id };
  for (const k of ['createdAt', 'updatedAt']) if (typeof out[k] !== 'string') delete out[k];
  return out;
}

function normalizeSettings(s) {
  const base = defaultSettings();
  if (!s || typeof s !== 'object' || Array.isArray(s)) return base;
  const groups = Array.isArray(s.ageGroups)
    ? [...new Set(s.ageGroups.filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim()))]
    : [];
  const num = (v, fallback, min) => (Number.isFinite(Number(v)) && Number(v) >= min ? Number(v) : fallback);
  return {
    ...base,
    ageGroups: groups.length ? groups : base.ageGroups,
    currency: typeof s.currency === 'string' && /^[A-Z]{3}$/.test(s.currency) ? s.currency : base.currency,
    defaultPrice: num(s.defaultPrice, base.defaultPrice, 0),
    defaultDuration: Math.round(num(s.defaultDuration, base.defaultDuration, 5)),
  };
}

/**
 * Make loaded/imported data safe for the views: every record goes through its
 * model's normalizeX(), non-objects are dropped, missing ids are assigned,
 * and settings fall back to defaults field by field.
 */
export function normalizeState(data) {
  const base = defaultState();
  const out = { ...base, schemaVersion: SCHEMA_VERSION };
  for (const c of COLLECTIONS) {
    out[c] = Array.isArray(data[c]) ? data[c].map((r) => normalizeRecord(c, r)).filter(Boolean) : [];
  }
  out.settings = normalizeSettings(data.settings);
  const meta = data.meta && typeof data.meta === 'object' ? data.meta : {};
  out.meta = {
    ...base.meta,
    lastExportAt: typeof meta.lastExportAt === 'string' ? meta.lastExportAt : null,
    createdAt: typeof meta.createdAt === 'string' ? meta.createdAt : base.meta.createdAt,
  };
  return out;
}

// ---------- subscriptions ----------

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------- save errors ----------

const defaultSaveErrorHandler = (err) => console.error('[store]', err.message, err.cause);
let saveErrorHandler = defaultSaveErrorHandler;

/**
 * The one place save failures are reported (app.js shows a toast). Writes never
 * throw on a failed save: they roll back and return null/false instead.
 */
export function onSaveError(fn) {
  saveErrorHandler = fn || defaultSaveErrorHandler;
}

function notify() {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch (err) {
      console.error('[store] listener failed', err);
    }
  }
}

/** @returns {boolean} true if saved (or no storage) */
function persist() {
  if (!storage) return true;
  if (blocked) {
    reportBlocked();
    return false;
  } // refused: state rolls back, nothing written
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (cause) {
    const err = new Error('Could not save — device storage may be full. Export a backup and free up space.', { cause });
    try {
      saveErrorHandler(err);
    } catch (e) {
      console.error('[store] save error handler failed', e);
    }
    return false;
  }
}

/**
 * Swap in the next state, save, then notify. If saving fails the previous
 * state is restored so memory never drifts from storage.
 * Inside a batch, only the swap happens; batch() saves once at the end.
 * @returns {boolean} whether the change was kept
 */
function apply(next) {
  if (batchDepth > 0) {
    state = next;
    dirty = true;
    return true;
  }
  const prev = state;
  state = next;
  if (!persist()) {
    state = prev;
    return false;
  }
  notify();
  return true;
}

/**
 * Group several writes into one save + one notification. All-or-nothing:
 * if the save fails, or fn throws, every write in the batch is rolled back.
 * afterSave (outermost batch only): runs once the writes are safely saved and
 * before the single notification, e.g. removing copies that a failed save
 * must keep (actions.deletePlayer). Never runs if the save fails.
 * @returns {boolean} whether the batch was saved (always true for nested batches)
 */
export function batch(fn, { afterSave } = {}) {
  const outermost = batchDepth === 0;
  const start = state;
  batchDepth++;
  try {
    fn();
  } catch (err) {
    batchDepth--;
    if (outermost) {
      state = start;
      dirty = false;
    }
    throw err;
  }
  batchDepth--;
  if (!outermost) return true;
  const changed = dirty;
  dirty = false;
  if (changed && !persist()) {
    state = start;
    return false;
  }
  if (afterSave) {
    batchDepth++; // anything afterSave changes joins this batch's one notification
    try {
      afterSave();
    } finally {
      batchDepth--;
    }
  }
  if (changed || dirty) {
    dirty = false;
    notify();
  }
  return true;
}

// ---------- reads ----------

function assertCollection(c) {
  if (!COLLECTIONS.includes(c)) throw new Error(`Unknown collection "${c}"`);
}

export function getAll(collection) {
  assertCollection(collection);
  return state[collection].slice();
}

export function get(collection, id) {
  assertCollection(collection);
  return state[collection].find((r) => r.id === id) ?? null;
}

/** True when no collection holds any record (settings don't count). */
export function isEmpty() {
  return COLLECTIONS.every((c) => state[c].length === 0);
}

export function getSettings() {
  return { ...state.settings, ageGroups: [...state.settings.ageGroups] };
}

export function getMeta() {
  return { ...state.meta };
}

// ---------- writes ----------

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Insert or replace a record by id.
 * @returns the stored record, or null if it could not be saved (state unchanged).
 */
export function upsert(collection, record) {
  assertCollection(collection);
  const now = new Date().toISOString();
  const list = state[collection];
  const idx = record.id ? list.findIndex((r) => r.id === record.id) : -1;
  let saved;
  let nextList;
  if (idx >= 0) {
    saved = { ...list[idx], ...record, updatedAt: now };
    nextList = list.map((r, i) => (i === idx ? saved : r));
  } else {
    saved = { ...record, id: record.id || newId(), createdAt: record.createdAt || now, updatedAt: now };
    nextList = [...list, saved];
  }
  return apply({ ...state, [collection]: nextList }) ? saved : null;
}

/**
 * Put records back exactly as they were (createdAt and updatedAt included),
 * replacing any with the same id. For Undo: restamping would change which
 * of several records counts as the latest. @returns {boolean}
 */
export function restore(collection, records) {
  assertCollection(collection);
  const ids = new Set(records.map((r) => r.id));
  const kept = state[collection].filter((r) => !ids.has(r.id));
  return apply({ ...state, [collection]: [...kept, ...records.map((r) => ({ ...r }))] });
}

/** @returns {boolean} false if nothing matched or the save failed */
export function remove(collection, id) {
  assertCollection(collection);
  const kept = state[collection].filter((r) => r.id !== id);
  if (kept.length === state[collection].length) return false;
  return apply({ ...state, [collection]: kept });
}

/** @returns {number} how many records were removed (0 if the save failed) */
export function removeWhere(collection, predicate) {
  assertCollection(collection);
  const kept = state[collection].filter((r) => !predicate(r));
  const removed = state[collection].length - kept.length;
  if (!removed) return 0;
  return apply({ ...state, [collection]: kept }) ? removed : 0;
}

/** @returns the new settings, or null if the save failed */
export function updateSettings(patch) {
  return apply({ ...state, settings: { ...state.settings, ...patch } }) ? getSettings() : null;
}

export function updateMeta(patch) {
  return apply({ ...state, meta: { ...state.meta, ...patch } });
}

// ---------- whole-state operations (backup) ----------

/** Deep copy of everything, for export. */
export function snapshot() {
  return JSON.parse(JSON.stringify(state));
}

/** Replace all data (used by import). Input must already be validated. @returns {boolean} */
export function replaceAll(data) {
  return apply(normalizeState(migrate(JSON.parse(JSON.stringify(data)))));
}

// ---------- "undo import" copy ----------
// Before an import replaces everything, the current data is kept under its own
// key so Settings can put it back. Only one copy is kept (the latest import).

export const UNDO_KEY = `${STORAGE_KEY}.undo-import`;
/** The undo copy holds a full second set of personal data, so it doesn't linger. */
export const UNDO_MAX_AGE_DAYS = 7;

/** Drop the undo copy if it's older than UNDO_MAX_AGE_DAYS (or unreadable). Runs on load. */
function expireUndoCopy(now) {
  const raw = storage.getItem(UNDO_KEY);
  if (!raw) return;
  let savedAt = NaN;
  try {
    savedAt = Date.parse(JSON.parse(raw).savedAt);
  } catch {
    /* unreadable: drop */
  }
  if (!(now - savedAt <= UNDO_MAX_AGE_DAYS * 86_400_000)) storage.removeItem(UNDO_KEY);
}

/** @returns {boolean} false if it couldn't be saved (e.g. storage full); reported via onSaveError. */
export function saveUndoCopy(now = new Date()) {
  if (!storage) return true;
  if (blocked) {
    reportBlocked();
    return false;
  }
  try {
    storage.setItem(UNDO_KEY, JSON.stringify({ savedAt: now.toISOString(), state }));
    return true;
  } catch (cause) {
    const err = new Error(
      "Couldn't keep an undo copy of your current data (device storage is full). Export a backup first.",
      { cause },
    );
    try {
      saveErrorHandler(err);
    } catch {
      /* ignore */
    }
    return false;
  }
}

/** @returns {{ savedAt: string, counts: Record<string, number> } | null} */
export function getUndoCopyInfo() {
  try {
    const copy = JSON.parse(storage?.getItem(UNDO_KEY) || 'null');
    if (!copy?.state) return null;
    const counts = Object.fromEntries(
      COLLECTIONS.map((c) => [c, Array.isArray(copy.state[c]) ? copy.state[c].length : 0]),
    );
    return { savedAt: copy.savedAt, counts };
  } catch {
    return null;
  }
}

/** Put back the data from before the last import, then forget the copy. @returns {boolean} */
export function restoreUndoCopy() {
  let copy;
  try {
    copy = JSON.parse(storage?.getItem(UNDO_KEY) || 'null');
  } catch {
    copy = null;
  }
  if (!copy?.state) return false;
  if (!apply(normalizeState(migrate(copy.state)))) return false;
  storage.removeItem(UNDO_KEY);
  notify(); // so Settings drops the "Undo last import" card
  return true;
}

/** Inside a batch, the re-render waits for the batch to finish. */
export function discardUndoCopy() {
  if (!storage?.getItem(UNDO_KEY)) return;
  storage.removeItem(UNDO_KEY);
  if (batchDepth > 0) dirty = true;
  else notify();
}

// ---------- set-aside (unreadable) data ----------
// When saved data can't be read on load, a full copy is kept under
// STORAGE_KEY.corrupt-<timestamp> instead of being overwritten. It holds the
// same personal data, so it is listed in Settings → Your data, expires after
// SET_ASIDE_MAX_AGE_DAYS, and is cleared when a player is permanently deleted.

export const SET_ASIDE_PREFIX = `${STORAGE_KEY}.corrupt-`;
export const SET_ASIDE_MAX_AGE_DAYS = 30;

function setAsideKeys() {
  return storageKeys().filter((k) => k.startsWith(SET_ASIDE_PREFIX));
}

/** Drop set-aside copies older than SET_ASIDE_MAX_AGE_DAYS (or with no readable date). Runs on load. */
function expireSetAside(now) {
  for (const key of setAsideKeys()) {
    const savedAt = Number(key.slice(SET_ASIDE_PREFIX.length));
    if (!(now - savedAt <= SET_ASIDE_MAX_AGE_DAYS * 86_400_000)) storage.removeItem(key);
  }
}

/** @returns {{ key: string, savedAt: string }[]} oldest first */
export function getSetAsideInfo() {
  return setAsideKeys()
    .map((key) => ({ key, ms: Number(key.slice(SET_ASIDE_PREFIX.length)) }))
    .filter((x) => Number.isFinite(x.ms))
    .sort((a, b) => a.ms - b.ms)
    .map(({ key, ms }) => ({ key, savedAt: new Date(ms).toISOString() }));
}

/** Delete every set-aside copy. Inside a batch, the re-render waits for the batch. */
export function deleteSetAside() {
  const keys = setAsideKeys();
  if (!keys.length) return;
  for (const key of keys) storage.removeItem(key);
  if (batchDepth > 0) dirty = true;
  else notify();
}

/** @returns {boolean} */
export function resetAll() {
  if (!apply(defaultState())) return false;
  // "Delete everything" means everything: also the undo-import copy and any
  // unreadable data that was set aside under STORAGE_KEY.corrupt-*.
  for (const key of storageKeys()) {
    if (key !== STORAGE_KEY && key.startsWith(`${STORAGE_KEY}.`)) storage.removeItem(key);
  }
  notify();
  return true;
}

function storageKeys() {
  if (!storage) return [];
  if (typeof storage.keys === 'function') return storage.keys(); // test double
  const out = [];
  for (let i = 0; i < storage.length; i++) out.push(storage.key(i));
  return out;
}
