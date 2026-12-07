// Group session + attendance domain logic. Pure functions.

import { isISODate, isTime, compareISO } from '../utils/date.js';
import { sortPlayers, joinedDate } from './players.js';

export const ATTENDANCE = ['present', 'late', 'absent'];
export const ATTENDANCE_LABEL = { present: 'Present', late: 'Late', absent: 'Absent' };

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

export function normalizeSession(input = {}) {
  return {
    ...(input.id ? { id: input.id } : {}),
    date: str(input.date),
    time: str(input.time),
    ageGroup: str(input.ageGroup),
    location: str(input.location),
    title: str(input.title),
    drillIds: Array.isArray(input.drillIds) ? input.drillIds.filter((id) => typeof id === 'string' && id) : [],
    attendance: cleanAttendance(input.attendance),
    notes: str(input.notes),
  };
}

function cleanAttendance(att) {
  if (!att || typeof att !== 'object' || Array.isArray(att)) return {};
  return Object.fromEntries(Object.entries(att).filter(([, v]) => ATTENDANCE.includes(v)));
}

export function validateSession(s) {
  const errors = {};
  if (!isISODate(s.date)) errors.date = 'Pick a date';
  if (s.time && !isTime(s.time)) errors.time = 'Use HH:MM';
  if (!s.ageGroup) errors.ageGroup = 'Pick an age group';
  return errors;
}

/** Tap cycle: unmarked → present → late → absent → unmarked */
export function nextAttendance(current) {
  if (!current) return 'present';
  const i = ATTENDANCE.indexOf(current);
  return i === -1 || i === ATTENDANCE.length - 1 ? null : ATTENDANCE[i + 1];
}

export function setAttendance(session, playerId, status) {
  const attendance = { ...session.attendance };
  if (status) attendance[playerId] = status;
  else delete attendance[playerId];
  return { ...session, attendance };
}

/**
 * Give `status` to every listed player who has no mark yet. Marks already
 * taken (e.g. Late, Absent) are never overwritten.
 */
export function markUnmarked(session, playerIds, status = 'present') {
  const attendance = { ...session.attendance };
  for (const id of playerIds) if (!attendance[id]) attendance[id] = status;
  return { ...session, attendance };
}

/**
 * Players to show on the register: active players in the age group, plus
 * anyone who already has a mark (a guest from another group, or a player
 * archived since, so past registers keep their history).
 */
export function sessionRoster(players, session) {
  const marked = new Set(Object.keys(session.attendance || {}));
  return sortPlayers(players.filter((p) => marked.has(p.id) || (!p.archived && p.ageGroup === session.ageGroup)));
}

export function attendanceSummary(session, roster) {
  const out = { present: 0, late: 0, absent: 0, unmarked: 0, total: roster.length };
  for (const p of roster) {
    const s = session.attendance?.[p.id];
    if (s && out[s] !== undefined) out[s]++;
    else out.unmarked++;
  }
  return out;
}

export function sessionDrills(session, drills) {
  const byId = new Map(drills.map((d) => [d.id, d]));
  return session.drillIds.map((id) => byId.get(id)).filter(Boolean);
}

export function totalDuration(session, drills) {
  return sessionDrills(session, drills).reduce((sum, d) => sum + (Number(d.durationMin) || 0), 0);
}

export function moveDrill(session, index, delta) {
  const ids = session.drillIds.slice();
  const to = index + delta;
  if (index < 0 || index >= ids.length || to < 0 || to >= ids.length) return session;
  [ids[index], ids[to]] = [ids[to], ids[index]];
  return { ...session, drillIds: ids };
}

export function removeDrillAt(session, index) {
  return { ...session, drillIds: session.drillIds.filter((_, i) => i !== index) };
}

export function sortSessions(sessions, dir = 'asc') {
  const m = dir === 'asc' ? 1 : -1;
  return sessions
    .slice()
    .sort((a, b) => m * (compareISO(a.date, b.date) || (a.time || '').localeCompare(b.time || '')));
}

/** How a session is named in Back links, the rating run and History. */
export function sessionLabel(session) {
  return session.title || `${session.ageGroup} training`;
}

/**
 * Has the session started? Earlier days yes, later days no; today from its
 * start time (`now` is 'HH:MM'; a session with no time counts from 00:00).
 */
export function sessionStarted(session, { today, now }) {
  if (session.date !== today) return session.date < today;
  return (session.time || '00:00') <= now;
}

/** Who to rate after a session: marked Present or Late (guests too), not archived. */
export function playersToRate(session, players) {
  const att = session.attendance || {};
  return sortPlayers(players.filter((p) => !p.archived && (att[p.id] === 'present' || att[p.id] === 'late')));
}

/**
 * The session's Ratings card: of the players to rate (Present/Late, not
 * archived), who has a rating on the session's date, and who not. A rating
 * that wasn't made from this session (by hand, or at another session that
 * day) still counts, marked `separate`. One rating per player per date.
 * @returns {{ rated: { player, rating, separate }[], notRated: player[] }}
 */
export function sessionRatings(session, players, ratings) {
  const rated = [];
  const notRated = [];
  for (const player of playersToRate(session, players)) {
    const rating = ratings.find((r) => r.playerId === player.id && r.date === session.date);
    if (rating) rated.push({ player, rating, separate: rating.sessionId !== session.id });
    else notRated.push(player);
  }
  return { rated, notRated };
}

/** The run button's label: "Rate players (9)" → "Continue rating (2 left)" → "Rate again". */
export function rateButtonLabel(rated, total) {
  if (!rated) return `Rate players (${total})`;
  if (rated < total) return `Continue rating (${total - rated} left)`;
  return 'Rate again';
}

export function splitUpcomingPast(sessions, today) {
  return {
    upcoming: sortSessions(
      sessions.filter((s) => s.date >= today),
      'asc',
    ),
    past: sortSessions(
      sessions.filter((s) => s.date < today),
      'desc',
    ),
  };
}

/**
 * Attendance record for one player. Counts sessions up to `today` where the
 * register was taken and either the player was marked, or they were eligible
 * (same age group) AND had already joined (on/after joinedOn, falling back to
 * the local date of createdAt). An explicit mark always counts.
 */
export function playerAttendance(sessions, player, today) {
  const joined = joinedDate(player);
  const relevant = sessions.filter((s) => {
    if (s.date > today || Object.keys(s.attendance || {}).length === 0) return false;
    if (s.attendance?.[player.id]) return true;
    return s.ageGroup === player.ageGroup && (!joined || s.date >= joined);
  });
  let attended = 0;
  for (const s of relevant) {
    const st = s.attendance?.[player.id];
    if (st === 'present' || st === 'late') attended++;
  }
  return {
    attended,
    total: relevant.length,
    pct: relevant.length ? Math.round((attended / relevant.length) * 100) : null,
  };
}
