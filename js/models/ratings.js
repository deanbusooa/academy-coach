// Skill ratings / progress domain logic. Pure functions.

import { isISODate, compareISO } from '../utils/date.js';

// Each skill has a colour AND a marker shape, so its chart line can be told
// apart without seeing colour (R29). Shapes are drawn by ui/chart.js.
export const SKILLS = [
  { key: 'dribbling', label: 'Dribbling', color: 'var(--c-skill-1)', marker: 'circle' },
  { key: 'passing', label: 'Passing', color: 'var(--c-skill-2)', marker: 'square' },
  { key: 'firstTouch', label: 'First touch', color: 'var(--c-skill-3)', marker: 'triangle' },
  { key: 'shooting', label: 'Shooting', color: 'var(--c-skill-4)', marker: 'diamond' },
  { key: 'defending', label: 'Defending', color: 'var(--c-skill-5)', marker: 'triangle-down' },
  { key: 'fitness', label: 'Fitness', color: 'var(--c-skill-6)', marker: 'plus' },
];
export const SKILL_KEYS = SKILLS.map((s) => s.key);

/**
 * The progress chart's skill chips. `selected` is the set of chosen skill
 * keys; empty means "All". From All, a skill shows only that skill; more
 * skills add to it; a chosen skill is removed; removing the last one, or
 * the All chip (`key` ''), returns to All, so the chart is never empty.
 * @returns {Set<string>} a new set
 */
export function toggleChartSkill(selected, key) {
  if (!key) return new Set();
  const next = new Set(selected);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}
export const MIN_SCORE = 1;
export const MAX_SCORE = 5;

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

export function normalizeRating(input = {}) {
  const scores = {};
  for (const k of SKILL_KEYS) {
    const n = Number(input.scores?.[k]);
    if (Number.isFinite(n) && n > 0) scores[k] = Math.round(n);
  }
  return {
    ...(input.id ? { id: input.id } : {}),
    playerId: str(input.playerId),
    date: str(input.date),
    scores,
    notes: str(input.notes),
    // The session it was rated from (the rating run), '' when rated by hand.
    sessionId: typeof input.sessionId === 'string' ? input.sessionId : '',
  };
}

/** Outcome words of a rating run, in the order the summary counts them. */
const RUN_OUTCOMES = ['rated', 'updated', 'unchanged', 'skipped', 'not reached', 'not available'];

/** "7 rated · 1 updated · 2 skipped": only non-zero counts; undone ratings aren't counted. */
export function runSummary(results, sep = ' · ') {
  return RUN_OUTCOMES.map((o) => [o, results.filter((r) => r.outcome === o).length])
    .filter(([, n]) => n)
    .map(([o, n]) => `${n} ${o}`)
    .join(sep);
}

/** Each skill is optional, but at least one must be rated. */
export function validateRating(r) {
  const errors = {};
  if (!r.playerId) errors.playerId = 'Missing player';
  if (!isISODate(r.date)) errors.date = 'Pick a date';
  const vals = Object.entries(r.scores || {});
  if (!vals.length) errors.scores = 'Rate at least one skill';
  for (const [k, v] of vals) {
    if (!SKILL_KEYS.includes(k)) errors.scores = `Unknown skill "${k}"`;
    else if (!Number.isInteger(v) || v < MIN_SCORE || v > MAX_SCORE) errors.scores = 'Scores must be 1–5';
  }
  return errors;
}

/**
 * A player's ratings, oldest first, at most one per date. Older data may hold
 * duplicates for a date; the most recently saved one wins, so the chart,
 * history and averages agree.
 */
export function ratingsForPlayer(ratings, playerId) {
  const byDate = new Map();
  for (const r of ratings) {
    if (r.playerId !== playerId) continue;
    const seen = byDate.get(r.date);
    if (!seen || savedAt(r) >= savedAt(seen)) byDate.set(r.date, r);
  }
  return [...byDate.values()].sort((a, b) => compareISO(a.date, b.date));
}

const savedAt = (r) => r.updatedAt || r.createdAt || '';

/** The player's rating on `date`, ignoring `exceptId` (the one being edited). */
export function ratingOn(ratings, playerId, date, exceptId = null) {
  return (
    ratingsForPlayer(
      ratings.filter((r) => r.id !== exceptId),
      playerId,
    ).find((r) => r.date === date) ?? null
  );
}

export function average(scores) {
  const vals = SKILL_KEYS.map((k) => scores?.[k]).filter((v) => typeof v === 'number');
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

/** Chart series: one per skill, points sorted by date, skipping unrated entries. */
export function trendSeries(playerRatings) {
  const sorted = playerRatings.slice().sort((a, b) => compareISO(a.date, b.date));
  return SKILLS.map((s) => ({
    ...s,
    points: sorted.filter((r) => typeof r.scores?.[s.key] === 'number').map((r) => ({ x: r.date, y: r.scores[s.key] })),
  }));
}

/**
 * Why a rating can't be on `date`: 'missing', 'future' (after `today`),
 * 'before-joined' (before the player's Joined date), or null if it's fine.
 */
export function ratingDateProblem(date, { today, joined }) {
  if (!isISODate(date)) return 'missing';
  if (date > today) return 'future';
  if (joined && date < joined) return 'before-joined';
  return null;
}

/** The player's rating on that date (the most recently updated if there are several), or null. */
export function ratingOnDate(ratings, playerId, date) {
  const same = ratings.filter((r) => r.playerId === playerId && r.date === date);
  same.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return same[0] ?? null;
}

/** For the hints: each skill's most recent score from a rating dated before `date`, with that rating's date. */
export function scoresBefore(ratings, playerId, date) {
  const out = {};
  const earlier = ratingsForPlayer(ratings, playerId)
    .filter((r) => r.date < date)
    .sort((a, b) => compareISO(a.date, b.date));
  for (const r of earlier)
    for (const k of SKILL_KEYS) {
      if (typeof r.scores?.[k] === 'number') out[k] = { score: r.scores[k], date: r.date };
    }
  return out;
}

/**
 * What saving `after` over `before` (null = nothing yet) changes, as lines
 * for a confirm, in SKILLS order: "Defending 5 → 4", "Passing cleared",
 * "Shooting set to 3", then "Notes added/changed/cleared". [] = no change.
 */
export function ratingChanges(before, after) {
  const lines = [];
  for (const s of SKILLS) {
    const a = before?.scores?.[s.key];
    const b = after.scores?.[s.key];
    if (a === b || (a == null && b == null)) continue;
    if (b == null) lines.push(`${s.label} cleared`);
    else if (a == null) lines.push(`${s.label} set to ${b}`);
    else lines.push(`${s.label} ${a} → ${b}`);
  }
  const n0 = (before?.notes || '').trim();
  const n1 = (after.notes || '').trim();
  if (n0 !== n1) lines.push(!n0 ? 'Notes added' : !n1 ? 'Notes cleared' : 'Notes changed');
  return lines;
}

/** Most recent score per skill (from the latest rating that includes it). */
export function latestScores(playerRatings) {
  const out = {};
  const sorted = playerRatings.slice().sort((a, b) => compareISO(a.date, b.date));
  for (const r of sorted)
    for (const k of SKILL_KEYS) {
      if (typeof r.scores?.[k] === 'number') out[k] = r.scores[k];
    }
  return out;
}

/** What the anchor scores mean, shown under the 1–5 scale so coaches rate consistently. */
export const RUBRIC = [
  { score: 1, text: 'Rarely manages it, even unopposed' },
  { score: 3, text: 'Reliable in drills; sometimes in games' },
  { score: 5, text: 'Consistent in games, under pressure' },
];

/** Change per skill between the previous and the latest time it was scored. */
export function changeSinceLast(playerRatings) {
  const out = {};
  for (const s of trendSeries(playerRatings)) {
    const p = s.points;
    if (p.length >= 2) out[s.key] = p[p.length - 1].y - p[p.length - 2].y;
  }
  return out;
}

/** Change per skill between the first and the latest score. */
export function changeSinceFirst(playerRatings) {
  const series = trendSeries(playerRatings);
  const out = {};
  for (const s of series) {
    if (s.points.length >= 2) out[s.key] = s.points[s.points.length - 1].y - s.points[0].y;
  }
  return out;
}

export function uniqueDates(playerRatings) {
  return [...new Set(playerRatings.map((r) => r.date))].sort(compareISO);
}
