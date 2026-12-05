// Player domain logic. Pure functions — no DOM, no store access.

import { isISODate, localDateOf } from '../utils/date.js';

export const POSITIONS = ['Goalkeeper', 'Defender', 'Midfielder', 'Forward', 'Utility'];

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

export function normalizePlayer(input = {}) {
  return {
    ...(input.id ? { id: input.id } : {}),
    name: str(input.name).replace(/\s+/g, ' '),
    ageGroup: str(input.ageGroup),
    position: str(input.position),
    parentName: str(input.parentName),
    parentPhone: str(input.parentPhone),
    parentEmail: str(input.parentEmail),
    notes: str(input.notes),
    // Archived players leave the roster/registers/pickers but keep all their history.
    archived: input.archived === true,
    // When they were archived (for "delete archived players older than N months").
    archivedAt: input.archived === true && typeof input.archivedAt === 'string' ? input.archivedAt : null,
    // When they joined the squad (attendance counts from here). Older records
    // without one fall back to the day they were added to the app.
    joinedOn: isISODate(input.joinedOn) ? input.joinedOn : localDateOf(input.createdAt),
  };
}

/**
 * A phone number as people write it: digits with spaces, brackets, dots or
 * dashes, optionally starting with +. 6–15 digits (15 is the international
 * maximum). E.g. "(02) 9999 9999", "04.91 570 156", "+61 491 570 156".
 */
export function isPhoneNumber(value) {
  const s = String(value).trim();
  if (!/^\+?[\d\s().-]+$/.test(s)) return false;
  const digits = s.replace(/\D/g, '').length;
  return digits >= 6 && digits <= 15;
}

/** @returns {Record<string,string>} field → message; empty object when valid. */
export function validatePlayer(p) {
  const errors = {};
  if (!p.name) errors.name = 'Name is required';
  else if (p.name.length > 80) errors.name = 'Keep the name under 80 characters';
  if (!p.ageGroup) errors.ageGroup = 'Pick an age group';
  if (p.parentEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.parentEmail)) errors.parentEmail = 'That email looks wrong';
  if (p.parentPhone && !isPhoneNumber(p.parentPhone)) errors.parentPhone = 'That phone number looks wrong';
  return errors;
}

/** The date attendance (and ratings) count from: joinedOn, else the local day the player was added. */
export function joinedDate(player) {
  return player.joinedOn || localDateOf(player.createdAt);
}

export function sortPlayers(players) {
  return players.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export function activePlayers(players) {
  return players.filter((p) => !p.archived);
}

/** `archived: true` lists only archived players; by default they are hidden. */
export function filterPlayers(players, { query = '', ageGroup = '', archived = false } = {}) {
  const q = query.trim().toLowerCase();
  return sortPlayers(players).filter((p) => {
    if (Boolean(p.archived) !== archived) return false;
    if (ageGroup && p.ageGroup !== ageGroup) return false;
    if (!q) return true;
    return [p.name, p.position, p.parentName].some((f) => (f || '').toLowerCase().includes(q));
  });
}

/** Sanitise a phone number for a tel: link. */
export function telHref(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : null;
}

/** How many active and archived players are in an age group. */
export function ageGroupUsage(players, group) {
  let active = 0;
  let archived = 0;
  for (const p of players) {
    if (p.ageGroup !== group) continue;
    if (p.archived) archived++;
    else active++;
  }
  return { active, archived };
}

/**
 * Why an age group can't be removed yet, in words a coach can act on, or null.
 * Archived players still belong to their group, so they block removal too.
 */
export function ageGroupRemovalBlocker(group, { active, archived }) {
  if (!active && !archived) return null;
  const n = (count, word) => `${count} ${word} player${count === 1 ? '' : 's'}`;
  const who = [active && n(active, 'active'), archived && n(archived, 'archived')].filter(Boolean).join(' and ');
  const steps = [];
  if (active)
    steps.push(`move the active ${active === 1 ? 'player' : 'players'} to another age group (Players → player → Edit)`);
  if (archived) {
    steps.push(
      `${active ? 'and ' : ''}move or permanently delete the archived ${archived === 1 ? 'player' : 'players'} (Players → Archived)`,
    );
  }
  return `${group} still has ${who}. To remove ${group}, first ${steps.join(', ')}.`;
}

/**
 * Why `name` can't be used as an age group, or null. When renaming, pass
 * `oldName`: it isn't a clash with itself, so "u9" → "U9" is allowed (R9).
 */
export function ageGroupNameError(name, groups, oldName = null) {
  if (!name) return 'Enter a name';
  const lower = name.toLowerCase();
  if (groups.some((g) => g !== oldName && g.toLowerCase() === lower)) return 'That age group exists';
  return null;
}

/** Short label for a group's player count, e.g. "3 players · 1 archived". */
export function ageGroupUsageLabel({ active, archived }) {
  const main = `${active} player${active === 1 ? '' : 's'}`;
  return archived ? `${main} · ${archived} archived` : main;
}

/**
 * ISO timestamp `months` calendar months before `now` (same time of day).
 * A day the target month doesn't have becomes its last day: 31 Mar − 1 month
 * is 28/29 Feb, not 3 Mar (R24).
 */
export function monthsAgo(months, now = new Date()) {
  const d = new Date(now);
  const day = d.getDate();
  d.setDate(1); // no overflow while changing month
  d.setMonth(d.getMonth() - months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d.toISOString();
}

/**
 * Archived players archived before `cutoffIso`. Players archived before
 * archivedAt existed fall back to their last update.
 */
export function archivedBefore(players, cutoffIso) {
  return sortPlayers(
    players.filter((p) => {
      if (!p.archived) return false;
      const at = p.archivedAt || p.updatedAt || p.createdAt;
      return typeof at === 'string' && at < cutoffIso;
    }),
  );
}

export function countByAgeGroup(players) {
  const out = {};
  for (const p of players) out[p.ageGroup] = (out[p.ageGroup] || 0) + 1;
  return out;
}
