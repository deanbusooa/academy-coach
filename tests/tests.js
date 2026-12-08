// Unit tests for pure logic: utils, models, store, backup validation.
// Run in a browser via tests/index.html or with `node tests/run-node.mjs`.

import { FIXED_NOW } from './fixed-clock.js'; // first: a fixed "now" before any app module runs
import { test, assert, eq, eqFields, memoryStorage } from './harness.js';
import * as date from '../js/utils/date.js';
import { formatDuration, initials } from '../js/utils/format.js';
import * as players from '../js/models/players.js';
import * as drills from '../js/models/drills.js';
import * as sessions from '../js/models/sessions.js';
import * as bookings from '../js/models/bookings.js';
import * as ratings from '../js/models/ratings.js';
import * as store from '../js/store.js';
import {
  validateBackup,
  buildBackup,
  backupToState,
  backupFilename,
  exportBackup,
  prepareBackup,
  encryptBackup,
  decryptBackup,
  isEncryptedBackup,
  latestChangeAt,
  compareBackupAge,
} from '../js/backup.js';
import {
  deletePlayer,
  deleteDrill,
  renameAgeGroup,
  archivePlayer,
  saveRating,
  saveRatingChange,
  deleteRatingsOn,
  cancelBookingById,
  playerDependents,
  deleteArchivedOlderThan,
  retentionPlan,
  sessionsUsingDrill,
} from '../js/actions.js';
import { loadDemoData } from '../js/demo.js';
import { parseHash, matchRoute, href, backTarget } from '../js/router.js';
import { tapGuardOn, tooSoonAfter, TAP_GUARD_MS } from '../js/utils/tap-guard.js';

// ---------- utils ----------

test('date: startOfWeek returns Monday', () => {
  eq(date.startOfWeek('2026-11-26'), '2026-11-23'); // Thu → Mon
  eq(date.startOfWeek('2026-11-29'), '2026-11-23'); // Sun → previous Mon
  eq(date.startOfWeek('2026-11-23'), '2026-11-23');
});

test('date: addDays crosses month/year', () => {
  eq(date.addDays('2026-12-30', 3), '2027-01-02');
  eq(date.addDays('2026-03-01', -1), '2026-02-28');
});

test('date: isISODate rejects impossible dates', () => {
  assert(date.isISODate('2026-02-28'));
  assert(!date.isISODate('2026-02-30'));
  assert(!date.isISODate('26-1-1'));
});

test('date: time helpers', () => {
  eq(date.timeToMinutes('17:30'), 1050);
  eq(date.minutesToTime(1050 + 75), '18:45');
  assert(date.isTime('09:05') && !date.isTime('24:00'));
});

test('date: localDateOf uses the local calendar day, not UTC (regression)', () => {
  // Just after midnight and just before midnight local time: in any non-UTC
  // timezone one of these has a different UTC date, which .slice(0, 10) returned.
  eq(date.localDateOf(new Date(2026, 10, 26, 0, 30).toISOString()), '2026-11-26');
  eq(date.localDateOf(new Date(2026, 10, 26, 23, 30).toISOString()), '2026-11-26');
  eq(date.localDateOf(''), '');
  eq(date.localDateOf('not a date'), '');
  eq(date.localDateOf(null), '');
});

test('format: duration and initials', () => {
  eq(formatDuration(45), '45 min');
  eq(formatDuration(90), '1h 30m');
  eq(initials('leo de la cruz'), 'LC');
  eq(initials(''), '?');
});

// ---------- router ----------

test('router: parse and match with params + query', () => {
  const routes = [{ path: '/players' }, { path: '/players/:id' }];
  const { path, query } = parseHash('#/players/abc?x=1');
  eq(path, '/players/abc');
  eq(query, { x: '1' });
  const m = matchRoute(routes, path);
  eq(m.params, { id: 'abc' });
  eq(matchRoute(routes, '/nope'), null);
  eq(href('/bookings', { week: '2026-11-23', empty: '' }), '#/bookings?week=2026-11-23');
});

test('router: malformed %-escape does not throw (regression)', () => {
  const routes = [{ path: '/players/:id' }];
  eq(matchRoute(routes, '/players/%E0%A4%A'), null);
  eq(matchRoute(routes, '/players/%'), null);
  eq(matchRoute(routes, '/players/a%20b').params, { id: 'a b' });
});

// ---------- players ----------

test('players: normalize trims and validates', () => {
  const p = players.normalizePlayer({ name: '  Leo   Martins ', ageGroup: 'U9', parentEmail: 'bad' });
  eq(p.name, 'Leo Martins');
  const errs = players.validatePlayer(p);
  assert(errs.parentEmail, 'email error expected');
  assert(!errs.name && !errs.ageGroup);
  assert(players.validatePlayer(players.normalizePlayer({})).name);
});

test('players: filter by query and age group, sorted', () => {
  const list = [
    { id: '1', name: 'Zed', ageGroup: 'U9', position: 'Forward' },
    { id: '2', name: 'amy', ageGroup: 'U9', position: 'Defender' },
    { id: '3', name: 'Bob', ageGroup: 'U11', position: 'Forward' },
  ];
  eq(
    players.filterPlayers(list, {}).map((p) => p.id),
    ['2', '3', '1'],
  );
  eq(
    players.filterPlayers(list, { ageGroup: 'U9' }).map((p) => p.id),
    ['2', '1'],
  );
  eq(
    players.filterPlayers(list, { query: 'forw' }).map((p) => p.id),
    ['3', '1'],
  );
});

test('players: archived hidden by default, listed separately', () => {
  const list = [
    { id: '1', name: 'Active', ageGroup: 'U9' },
    { id: '2', name: 'Gone', ageGroup: 'U9', archived: true },
  ];
  eq(
    players.filterPlayers(list, {}).map((p) => p.id),
    ['1'],
  );
  eq(
    players.filterPlayers(list, { archived: true }).map((p) => p.id),
    ['2'],
  );
  eq(
    players.activePlayers(list).map((p) => p.id),
    ['1'],
  );
  eq(players.normalizePlayer({ name: 'x', archived: true }).archived, true);
  eq(players.normalizePlayer({ name: 'x', archived: 'yes' }).archived, false, 'only literal true archives');
  eq(players.normalizePlayer({ name: 'x' }).archived, false);
});

test('sessions: register hides archived players but keeps their past marks', () => {
  const ps = [
    { id: 'a', name: 'A', ageGroup: 'U9' },
    { id: 'b', name: 'B', ageGroup: 'U9', archived: true },
    { id: 'c', name: 'C', ageGroup: 'U9', archived: true },
  ];
  const s = sessions.normalizeSession({ date: '2026-11-01', ageGroup: 'U9', attendance: { c: 'present' } });
  eq(
    sessions.sessionRoster(ps, s).map((p) => p.id),
    ['a', 'c'],
  );
});

test('players: archiving keeps history; edit form round-trip keeps flag', () => {
  store.init({ storage: memoryStorage() });
  const p = store.upsert('players', players.normalizePlayer({ name: 'A', ageGroup: 'U9' }));
  store.upsert('ratings', { playerId: p.id, date: '2026-11-01', scores: { dribbling: 3 } });
  store.upsert('bookings', { playerId: p.id, date: '2026-11-01', startTime: '10:00' });
  store.upsert('players', { ...p, archived: true });
  eq(store.getAll('ratings').length, 1);
  eq(store.getAll('bookings').length, 1);
  // The edit sheet normalises { ...storedValues, ...formFields }; archived must survive.
  const edited = players.normalizePlayer({ ...store.get('players', p.id), name: 'A Renamed' });
  eq(edited.archived, true);
});

test('age group removal: counts active vs archived and explains (regression)', () => {
  const list = [
    { ageGroup: 'U9' },
    { ageGroup: 'U9' },
    { ageGroup: 'U9', archived: true },
    { ageGroup: 'U11', archived: true },
    { ageGroup: 'U12' },
  ];
  eq(players.ageGroupUsage(list, 'U9'), { active: 2, archived: 1 });
  eq(players.ageGroupUsage(list, 'U11'), { active: 0, archived: 1 });
  eq(players.ageGroupUsage(list, 'U7'), { active: 0, archived: 0 });

  eq(players.ageGroupUsageLabel({ active: 2, archived: 1 }), '2 players · 1 archived');
  eq(players.ageGroupUsageLabel({ active: 1, archived: 0 }), '1 player');
  eq(players.ageGroupUsageLabel({ active: 0, archived: 0 }), '0 players');

  eq(players.ageGroupRemovalBlocker('U7', { active: 0, archived: 0 }), null);
  const both = players.ageGroupRemovalBlocker('U9', { active: 2, archived: 1 });
  assert(both.startsWith('U9 still has 2 active players and 1 archived player.'), both);
  assert(
    /move the active players to another age group/.test(both) && /archived player \(Players → Archived\)/.test(both),
    both,
  );
  // Only archived players: the case that used to be a mystery ("0 players" but can't delete).
  const archivedOnly = players.ageGroupRemovalBlocker('U11', { active: 0, archived: 1 });
  eq(
    archivedOnly,
    'U11 still has 1 archived player. To remove U11, first move or permanently delete the archived player (Players → Archived).',
  );
  const activeOnly = players.ageGroupRemovalBlocker('U12', { active: 1, archived: 0 });
  eq(
    activeOnly,
    'U12 still has 1 active player. To remove U12, first move the active player to another age group (Players → player → Edit).',
  );
});

test('players: phone numbers in common written formats are accepted (R5 regression)', () => {
  const ok = (parentPhone) => !players.validatePlayer({ name: 'A', ageGroup: 'U9', parentPhone }).parentPhone;
  const accepted = [
    '(02) 9999 9999',
    '(02)9999-9999',
    '04.91 570 156',
    '0491.570.156',
    '0491-570-156',
    '0491 570 156',
    '+61 491 570 156',
    '+61 (0)2 9999 9999',
    '02 9999 9999',
    '9999 9999',
  ];
  const refused = [
    'call mum',
    '12345',
    '0491 570 156 ext 2',
    '+61 +61 491',
    '0491+570',
    '04#91 570 156',
    '+12345678901234567', // 17 digits: too long
  ];
  for (const n of accepted) assert(ok(n), `should accept "${n}"`);
  for (const n of refused) assert(!ok(n), `should refuse "${n}"`);
  // Accepted numbers still make a working tap-to-call link.
  eq(players.telHref('(02) 9999 9999'), 'tel:0299999999');
  eq(players.telHref('04.91 570 156'), 'tel:0491570156');
});

test('players: telHref strips formatting', () => {
  eq(players.telHref('+44 (0)7700 900-101'), 'tel:+4407700900101');
  eq(players.telHref(''), null);
});

// ---------- drills ----------

test('drills: lists from multi-line text, strips bullets', () => {
  const d = drills.normalizeDrill({
    name: 'Rondo',
    durationMin: '15',
    equipment: '- cones\n\n• bibs ',
    coachingPoints: ['  a ', ''],
  });
  eq(d.equipment, ['cones', 'bibs']);
  eq(d.coachingPoints, ['a']);
  eq(d.durationMin, 15);
  eq(drills.validateDrill(d), {});
  assert(drills.validateDrill(drills.normalizeDrill({ name: 'x', durationMin: 0 })).durationMin);
});

test('drills: age-group suitability (empty = all)', () => {
  const list = [
    { id: 'a', name: 'A', ageGroups: [], equipment: [], coachingPoints: [] },
    { id: 'b', name: 'B', ageGroups: ['U11'], equipment: ['cones'], coachingPoints: [] },
  ];
  eq(
    drills.filterDrills(list, { ageGroup: 'U9' }).map((d) => d.id),
    ['a'],
  );
  eq(
    drills.filterDrills(list, { query: 'cone' }).map((d) => d.id),
    ['b'],
  );
  eq(drills.equipmentFor([{ equipment: ['Cones', 'Bibs'] }, { equipment: ['cones'] }]), ['Bibs', 'Cones']);
});

// ---------- sessions ----------

test('sessions: attendance cycle', () => {
  eq(sessions.nextAttendance(undefined), 'present');
  eq(sessions.nextAttendance('present'), 'late');
  eq(sessions.nextAttendance('late'), 'absent');
  eq(sessions.nextAttendance('absent'), null);
});

test('sessions: markUnmarked keeps marks already taken (R1 regression)', () => {
  const s = sessions.normalizeSession({
    date: '2026-11-26',
    ageGroup: 'U9',
    attendance: { late: 'late', away: 'absent', here: 'present' },
  });
  const out = sessions.markUnmarked(s, ['late', 'away', 'here', 'new1', 'new2']);
  eq(out.attendance, { late: 'late', away: 'absent', here: 'present', new1: 'present', new2: 'present' });
  eq(s.attendance, { late: 'late', away: 'absent', here: 'present' }, 'input not mutated');
});

test('sessions: roster includes guests, summary counts', () => {
  const ps = [
    { id: '1', name: 'A', ageGroup: 'U9' },
    { id: '2', name: 'B', ageGroup: 'U9' },
    { id: '3', name: 'C', ageGroup: 'U11' },
  ];
  let s = sessions.normalizeSession({ date: '2026-11-26', ageGroup: 'U9' });
  eq(
    sessions.sessionRoster(ps, s).map((p) => p.id),
    ['1', '2'],
  );
  s = sessions.setAttendance(s, '3', 'present');
  s = sessions.setAttendance(s, '1', 'late');
  const roster = sessions.sessionRoster(ps, s);
  eq(
    roster.map((p) => p.id),
    ['1', '2', '3'],
  );
  eq(sessions.attendanceSummary(s, roster), { present: 1, late: 1, absent: 0, unmarked: 1, total: 3 });
  s = sessions.setAttendance(s, '1', null);
  assert(!('1' in s.attendance));
});

test('sessions: duration, reorder, remove', () => {
  const ds = [
    { id: 'a', durationMin: 10 },
    { id: 'b', durationMin: 15 },
  ];
  let s = sessions.normalizeSession({ drillIds: ['a', 'b', 'missing'] });
  eq(sessions.totalDuration(s, ds), 25);
  s = sessions.moveDrill(s, 0, 1);
  eq(s.drillIds, ['b', 'a', 'missing']);
  eq(sessions.moveDrill(s, 0, -1).drillIds, s.drillIds);
  eq(sessions.removeDrillAt(s, 2).drillIds, ['b', 'a']);
});

test('sessions: player attendance %', () => {
  const p = { id: 'p', ageGroup: 'U9' };
  const ss = [
    { date: '2026-11-01', ageGroup: 'U9', attendance: { p: 'present' } },
    { date: '2026-11-08', ageGroup: 'U9', attendance: { x: 'present' } }, // p unmarked → counts as missed
    { date: '2026-11-15', ageGroup: 'U9', attendance: { p: 'late' } },
    { date: '2026-11-22', ageGroup: 'U9', attendance: {} }, // register not taken → ignored
    { date: '2026-12-01', ageGroup: 'U9', attendance: { p: 'present' } }, // future → ignored
  ];
  eq(sessions.playerAttendance(ss, p, '2026-11-26'), { attended: 2, total: 3, pct: 67 });
});

test('sessions: attendance ignores sessions before the player joined (regression)', () => {
  // Joined 10 Nov (local). Built from local time so the test holds in any timezone.
  const p = { id: 'p', ageGroup: 'U9', createdAt: new Date(2026, 10, 10, 9, 0).toISOString() };
  const ss = [
    { date: '2026-11-01', ageGroup: 'U9', attendance: { x: 'present' } }, // before joining → ignored
    { date: '2026-11-03', ageGroup: 'U9', attendance: { p: 'present' } }, // explicitly marked → counts
    { date: '2026-11-10', ageGroup: 'U9', attendance: { x: 'present' } }, // join day, missed → counts
    { date: '2026-11-17', ageGroup: 'U9', attendance: { p: 'late' } },
  ];
  eq(sessions.playerAttendance(ss, p, '2026-11-26'), { attended: 2, total: 3, pct: 67 });
});

test('players: joinedOn drives attendance; defaults to the createdAt day', () => {
  // Entering an existing squad today: they joined months ago, so earlier sessions count.
  const p = players.normalizePlayer({
    id: 'p',
    name: 'A',
    ageGroup: 'U9',
    joinedOn: '2026-09-01',
    createdAt: new Date(2026, 10, 20, 9).toISOString(),
  });
  eq(p.joinedOn, '2026-09-01');
  const ss = [
    { date: '2026-08-25', ageGroup: 'U9', attendance: { x: 'present' } }, // before joining
    { date: '2026-10-01', ageGroup: 'U9', attendance: { x: 'present' } }, // missed
    { date: '2026-11-01', ageGroup: 'U9', attendance: { p: 'present' } },
  ];
  eq(sessions.playerAttendance(ss, p, '2026-11-26'), { attended: 1, total: 2, pct: 50 });

  eq(
    players.normalizePlayer({ name: 'B', createdAt: new Date(2026, 10, 20, 23, 30).toISOString() }).joinedOn,
    '2026-11-20',
  );
  eq(players.normalizePlayer({ name: 'C', joinedOn: '2026-02-30' }).joinedOn, '', 'invalid date dropped');
  eq(players.normalizePlayer({ name: 'D' }).joinedOn, '');
});

// ---------- bookings ----------

test('bookings: normalize/validate, end time', () => {
  const b = bookings.normalizeBooking({
    playerId: 'p',
    date: '2026-11-26',
    startTime: '16:30',
    durationMin: '45',
    price: '30.555',
    paid: 1,
  });
  eq(b.price, 30.56);
  eq(b.paid, true);
  eq(bookings.endTime(b), '17:15');
  eq(bookings.validateBooking(b), {});
  assert(bookings.validateBooking(bookings.normalizeBooking({})).playerId);
});

test('bookings: safeguarding fields; responsible adult defaults to the parent contact', () => {
  eq(
    bookings.defaultResponsibleAdult({ parentName: 'Ana Martins', parentPhone: '+61 491 570 156' }),
    'Ana Martins (+61 491 570 156)',
  );
  eq(bookings.defaultResponsibleAdult({ parentName: 'Ana Martins' }), 'Ana Martins');
  eq(bookings.defaultResponsibleAdult({ parentPhone: '+61 491 570 156' }), '(+61 491 570 156)');
  eq(bookings.defaultResponsibleAdult({}), '');
  eq(bookings.defaultResponsibleAdult(undefined), '');
  const b = bookings.normalizeBooking({ responsibleAdult: '  Grandad Joe ', handover: ' Collected at 5pm by Joe ' });
  eq([b.responsibleAdult, b.handover], ['Grandad Joe', 'Collected at 5pm by Joe']);
  eq([bookings.normalizeBooking({}).responsibleAdult, bookings.normalizeBooking({}).handover], ['', '']);
});

test('bookings: week filter, grouping, totals', () => {
  const list = [
    { id: '1', date: '2026-11-23', startTime: '17:00', price: 30, paid: true },
    { id: '2', date: '2026-11-23', startTime: '09:00', price: 25, paid: false },
    { id: '3', date: '2026-11-29', startTime: '10:00', price: 30, paid: false },
    { id: '4', date: '2026-11-30', startTime: '10:00', price: 30, paid: false },
  ];
  const wk = bookings.bookingsInWeek(list, '2026-11-23');
  eq(
    wk.map((b) => b.id),
    ['2', '1', '3'],
  );
  const byDay = bookings.groupByDay(wk, date.weekDays('2026-11-23'));
  eq(
    byDay['2026-11-23'].map((b) => b.id),
    ['2', '1'],
  );
  eq(bookings.totals(wk), { count: 3, paidCount: 1, unpaidCount: 2, total: 85, paid: 30, unpaid: 55 });
});

test('bookings: clash warning requires "Book anyway" (regression)', () => {
  const list = [
    { id: '1', date: '2026-11-26', startTime: '16:00', durationMin: 60 },
    { id: '2', date: '2026-11-26', startTime: '16:30', durationMin: 60 },
    bookings.cancelBooking({ id: '3', date: '2026-11-26', startTime: '16:15', durationMin: 60 }),
  ];
  const d = (b) => b.id;
  eq(bookings.clashWarning(list, { id: 'n', date: '2026-11-26', startTime: '17:30', durationMin: 30 }, d), null);
  eq(
    bookings.clashWarning(list, { id: 'n', date: '2026-11-26', startTime: '16:45', durationMin: 30 }, d),
    { message: 'This overlaps 2 other 1-1s:', details: ['1', '2'], confirmLabel: 'Book anyway' },
    'cancelled one ignored',
  );
  eq(
    bookings.clashWarning(list, { id: '1', date: '2026-11-26', startTime: '16:00', durationMin: 45 }, d).details,
    ['2'],
    'not with itself',
  );
});

test('bookings: clash detection', () => {
  const list = [{ id: '1', date: '2026-11-26', startTime: '16:00', durationMin: 60 }];
  eq(bookings.findClashes(list, { id: 'n', date: '2026-11-26', startTime: '16:30', durationMin: 30 }).length, 1);
  eq(bookings.findClashes(list, { id: 'n', date: '2026-11-26', startTime: '17:00', durationMin: 30 }).length, 0);
  eq(bookings.findClashes(list, { id: '1', date: '2026-11-26', startTime: '16:00', durationMin: 60 }).length, 0);
});

test('bookings: paid bookings are cancelled (refund due), unpaid can be deleted', () => {
  const at = (date, startTime, paid) => bookings.removalAction({ date, startTime, paid }, '2026-11-26', '18:00');
  eq(at('2026-12-01', '16:00', true), 'cancel', 'paid, future');
  eq(at('2026-11-26', '18:30', true), 'cancel', 'paid, later today');
  eq(at('2026-11-26', '18:00', true), 'delete-mistake', 'paid, starting now');
  eq(at('2026-11-20', '16:00', true), 'delete-mistake', 'paid, past: no cancel/refund');
  eq(at('2026-11-20', '16:00', false), 'delete', 'unpaid, past');
  eq(at('2026-12-01', '16:00', false), 'delete', 'unpaid, future');

  store.init({ storage: memoryStorage() });
  const paid = store.upsert(
    'bookings',
    bookings.normalizeBooking({
      playerId: 'p',
      date: '2026-12-01',
      startTime: '16:00',
      durationMin: 60,
      price: 35,
      paid: true,
    }),
  );
  const unpaid = store.upsert(
    'bookings',
    bookings.normalizeBooking({ playerId: 'p', date: '2026-12-02', startTime: '16:00', durationMin: 60, price: 30 }),
  );
  const saved = cancelBookingById(paid.id);
  eq([saved.status, saved.refundDue], ['cancelled', true]);
  eq(store.getAll('bookings').length, 2, 'kept on record');
  eq(
    bookings.bookingsInWeek(store.getAll('bookings'), '2026-11-30').map((b) => b.id),
    [unpaid.id],
    'off the calendar',
  );
  eq(bookings.refundsDueTotal(store.getAll('bookings')), 35);
  eq(cancelBookingById(paid.id), null, 'already cancelled');
  eq(cancelBookingById('missing'), null);
});

// ---------- ratings ----------

test('ratings: validate range and at-least-one', () => {
  const ok = ratings.normalizeRating({
    playerId: 'p',
    date: '2026-11-26',
    scores: { dribbling: 4, passing: '3', shooting: undefined },
  });
  eq(ok.scores, { dribbling: 4, passing: 3 });
  eq(ratings.validateRating(ok), {});
  assert(ratings.validateRating(ratings.normalizeRating({ playerId: 'p', date: '2026-11-26', scores: {} })).scores);
  assert(ratings.validateRating({ playerId: 'p', date: '2026-11-26', scores: { dribbling: 6 } }).scores);
});

test('ratings: trend series, latest, change', () => {
  const rs = [
    { playerId: 'p', date: '2026-10-01', scores: { dribbling: 2, passing: 3 } },
    { playerId: 'p', date: '2026-11-01', scores: { dribbling: 4 } },
    { playerId: 'q', date: '2026-11-01', scores: { dribbling: 1 } },
  ];
  const mine = ratings.ratingsForPlayer(rs, 'p');
  eq(mine.length, 2);
  const series = ratings.trendSeries(mine);
  eq(series.find((s) => s.key === 'dribbling').points, [
    { x: '2026-10-01', y: 2 },
    { x: '2026-11-01', y: 4 },
  ]);
  eq(series.find((s) => s.key === 'shooting').points, []);
  eq(ratings.latestScores(mine), { dribbling: 4, passing: 3 });
  eq(ratings.changeSinceFirst(mine), { dribbling: 2 });
  eq(ratings.average({ dribbling: 4, passing: 3 }), 3.5);
});

test('ratings: one per player per date — saving on a used date replaces it (regression)', () => {
  store.init({ storage: memoryStorage() });
  const R = (date, dribbling, extra = {}) =>
    ratings.normalizeRating({ playerId: 'p', date, scores: { dribbling }, ...extra });

  const first = saveRating(R('2026-11-20', 2));
  eq(first.replaced, false);
  const again = saveRating(R('2026-11-20', 4, { notes: 'second go' }));
  eq(again.replaced, true);
  eq(again.saved.id, first.saved.id, 'same record, not a new point');
  eq(store.getAll('ratings').length, 1);
  eq(store.get('ratings', first.saved.id).scores, { dribbling: 4 });
  eq(store.get('ratings', first.saved.id).notes, 'second go');

  // Other players and other dates are unaffected.
  saveRating(ratings.normalizeRating({ playerId: 'q', date: '2026-11-20', scores: { passing: 3 } }));
  const later = saveRating(R('2026-11-27', 5));
  eq(later.replaced, false);
  eq(store.getAll('ratings').length, 3);

  // Editing the 27th onto the 20th merges them: one rating left on the 20th, with the edited scores.
  const moved = saveRating({ ...store.get('ratings', later.saved.id), date: '2026-11-20' });
  eq(moved.replaced, true);
  const mine = store.getAll('ratings').filter((r) => r.playerId === 'p');
  eq(mine.length, 1);
  eq([mine[0].date, mine[0].scores.dribbling], ['2026-11-20', 5]);

  // Editing a rating on its own date is a plain update.
  eq(saveRating({ ...mine[0], notes: 'x' }).replaced, false);
  eq(store.getAll('ratings').filter((r) => r.playerId === 'p').length, 1);
});

test('ratings: legacy duplicates on a date collapse to the latest saved', () => {
  const list = [
    { id: 'a', playerId: 'p', date: '2026-11-20', scores: { dribbling: 2 }, updatedAt: '2026-11-20T10:00:00Z' },
    { id: 'b', playerId: 'p', date: '2026-11-20', scores: { dribbling: 4 }, updatedAt: '2026-11-20T18:00:00Z' },
    { id: 'c', playerId: 'p', date: '2026-11-27', scores: { dribbling: 5 } },
  ];
  eq(
    ratings.ratingsForPlayer(list, 'p').map((r) => r.id),
    ['b', 'c'],
  );
  eq(ratings.trendSeries(ratings.ratingsForPlayer(list, 'p'))[0].points, [
    { x: '2026-11-20', y: 4 },
    { x: '2026-11-27', y: 5 },
  ]);
  eq(ratings.ratingOn(list, 'p', '2026-11-20').id, 'b');
  eq(ratings.ratingOn(list, 'p', '2026-11-20', 'b').id, 'a', 'ignores the one being edited');
  eq(ratings.ratingOn(list, 'p', '2026-11-21'), null);

  // saveRating on that date also removes the stale duplicate.
  store.init({ storage: memoryStorage() });
  store.replaceAll({ schemaVersion: 1, ratings: list });
  saveRating(ratings.normalizeRating({ playerId: 'p', date: '2026-11-20', scores: { dribbling: 3 } }));
  eq(
    store
      .getAll('ratings')
      .filter((r) => r.date === '2026-11-20')
      .map((r) => r.scores.dribbling),
    [3],
  );
});

test('ratings: change since last vs since first; rubric anchors', () => {
  const rs = [
    { playerId: 'p', date: '2026-09-01', scores: { dribbling: 2, passing: 3 } },
    { playerId: 'p', date: '2026-10-01', scores: { dribbling: 4 } }, // passing not observed
    { playerId: 'p', date: '2026-11-01', scores: { dribbling: 3, passing: 4 } },
  ];
  eq(ratings.changeSinceFirst(rs), { dribbling: 1, passing: 1 });
  eq(ratings.changeSinceLast(rs), { dribbling: -1, passing: 1 }, 'last = previous time that skill was scored');
  eq(ratings.changeSinceLast(rs.slice(0, 1)), {});
  eq(
    ratings.RUBRIC.map((r) => r.score),
    [1, 3, 5],
  );
});

// ---------- store ----------

test('store: CRUD persists and notifies', () => {
  const storage = memoryStorage();
  store.init({ storage });
  let calls = 0;
  store.subscribe(() => calls++);
  const p = store.upsert('players', { name: 'A', ageGroup: 'U9' });
  assert(p.id && p.createdAt, 'id + createdAt assigned');
  store.upsert('players', { ...p, name: 'B' });
  eq(store.get('players', p.id).name, 'B');
  eq(calls, 2);
  const saved = JSON.parse(storage.getItem(store.STORAGE_KEY));
  eq(saved.players[0].name, 'B');
  store.remove('players', p.id);
  eq(store.getAll('players').length, 0);
});

test('store: reload from storage + defaults filled', () => {
  const storage = memoryStorage({
    [store.STORAGE_KEY]: JSON.stringify({ schemaVersion: 1, players: [{ id: 'x', name: 'X' }] }),
  });
  store.init({ storage });
  eq(store.getAll('players').length, 1);
  eq(store.getAll('drills'), []);
  assert(store.getSettings().ageGroups.includes('U9'));
});

test('store: malformed backup records are normalised (regression)', () => {
  store.init({ storage: memoryStorage() });
  store.replaceAll({
    schemaVersion: 1,
    players: [
      { id: 'p1', name: 42, ageGroup: null, createdAt: '2026-11-01T10:00:00.000Z' },
      'junk',
      null,
      { name: 'No Id' },
    ],
    drills: [{ id: 'd1', name: 'Rondo', equipment: 'cones\nbibs', coachingPoints: null, durationMin: '15' }],
    sessions: [
      { id: 's1', date: '2026-11-01', attendance: { p1: 'present', x: 'maybe' }, drillIds: null },
      { id: 's2', attendance: [] },
    ],
    bookings: [{ id: 'b1', price: 'free', paid: 'yes' }],
    ratings: [
      { id: 'r1', scores: null },
      { id: 'r2', scores: { dribbling: '4', bogus: 3 } },
    ],
    settings: { ageGroups: ['U9', 3, '', 'U9'], currency: 7, defaultPrice: -5 },
    meta: 'nope',
  });
  const loaded = store.getAll('players');
  eq(loaded.length, 2);
  eqFields(loaded[0], {
    id: 'p1',
    name: '42',
    ageGroup: '',
    position: '',
    parentName: '',
    parentPhone: '',
    parentEmail: '',
    notes: '',
    archived: false,
    archivedAt: null,
    joinedOn: date.localDateOf('2026-11-01T10:00:00.000Z'),
    createdAt: '2026-11-01T10:00:00.000Z',
  });
  assert(typeof loaded[1].id === 'string' && loaded[1].id, 'missing id assigned');
  eq(store.get('drills', 'd1').equipment, ['cones', 'bibs']);
  eq(store.get('drills', 'd1').coachingPoints, []);
  eq(store.get('sessions', 's1').attendance, { p1: 'present' });
  eq(store.get('sessions', 's1').drillIds, []);
  eq(store.get('sessions', 's2').attendance, {});
  eq(store.get('bookings', 'b1').price, 0);
  eq(store.get('bookings', 'b1').paid, true);
  eq(store.get('ratings', 'r1').scores, {});
  eq(store.get('ratings', 'r2').scores, { dribbling: 4 });
  const settings = store.getSettings();
  eq(settings.ageGroups, ['U9']);
  eq(settings.currency, store.defaultSettings().currency);
  eq(settings.defaultPrice, store.defaultSettings().defaultPrice);
  eq(store.getMeta().lastExportAt, null);
  // The functions views call must not throw on the result.
  players.filterPlayers(loaded, { query: 'x' });
  sessions.splitUpcomingPast(store.getAll('sessions'), '2026-11-26');
  sessions.sessionRoster(loaded, store.get('sessions', 's1'));
  drills.filterDrills(store.getAll('drills'), { query: 'cone' });
});

test('store: unknown record fields survive reload and import (regression)', () => {
  const storage = memoryStorage({
    [store.STORAGE_KEY]: JSON.stringify({
      schemaVersion: 1,
      players: [{ id: 'p', name: 'A', ageGroup: 'U9', shirtNumber: 7, kit: { size: 'S' }, createdAt: 5 }],
      sessions: [{ id: 's', date: '2026-11-01', ageGroup: 'U9', weather: 'rain' }],
    }),
  });
  store.init({ storage });
  eq(store.get('players', 'p').shirtNumber, 7);
  eq(store.get('players', 'p').kit, { size: 'S' });
  assert(!('createdAt' in store.get('players', 'p')), 'non-string createdAt dropped');
  eq(store.get('sessions', 's').weather, 'rain');
  // A save writes them back out.
  store.upsert('players', { ...store.get('players', 'p'), name: 'B' });
  eq(JSON.parse(storage.getItem(store.STORAGE_KEY)).players[0].shirtNumber, 7);
  // Same through import.
  store.replaceAll({ schemaVersion: 1, drills: [{ id: 'd', name: 'x', durationMin: 5, video: 'url' }] });
  eq(store.get('drills', 'd').video, 'url');
});

test('store: corrupt data is set aside, not lost', () => {
  const storage = memoryStorage({ [store.STORAGE_KEY]: '{not json' });
  store.init({ storage });
  assert(store.getLoadWarning());
  assert(storage.keys().some((k) => k.startsWith(`${store.STORAGE_KEY}.corrupt-`)));
});

test('store: batch notifies once', () => {
  store.init({ storage: memoryStorage() });
  let calls = 0;
  store.subscribe(() => calls++);
  store.batch(() => {
    store.upsert('drills', { name: 'a' });
    store.upsert('drills', { name: 'b' });
  });
  eq(calls, 1);
  eq(store.getAll('drills').length, 2);
});

test('store: failed save rolls back and reports via the handler (regression)', () => {
  const storage = memoryStorage();
  store.init({ storage });
  const errorsSeen = [];
  store.onSaveError((err) => errorsSeen.push(err.message));
  let notified = 0;
  store.subscribe(() => notified++);
  try {
    const p = store.upsert('players', { name: 'A', ageGroup: 'U9' });
    const savedJson = storage.getItem(store.STORAGE_KEY);
    notified = 0;
    storage.failing = true;

    eq(store.upsert('players', { ...p, name: 'Changed' }), null, 'update returns null');
    eq(store.get('players', p.id).name, 'A', 'update rolled back');
    eq(store.upsert('players', { name: 'New', ageGroup: 'U9' }), null);
    eq(store.getAll('players').length, 1, 'insert rolled back');
    eq(store.remove('players', p.id), false);
    eq(
      store.removeWhere('players', () => true),
      0,
    );
    eq(store.updateSettings({ currency: 'EUR' }), null);
    eq(store.replaceAll({ schemaVersion: 1 }), false);
    eq(store.resetAll(), false);
    eq(store.getAll('players').length, 1, 'still there after failed remove/reset');
    eq(store.getSettings().currency !== 'EUR', true);
    eq(notified, 0, 'no re-render for failed writes');
    eq(storage.getItem(store.STORAGE_KEY), savedJson, 'storage untouched');
    eq(errorsSeen.length, 7, 'one report per failed write');
    assert(/Could not save/.test(errorsSeen[0]));

    // Multi-collection batch is all-or-nothing.
    store.batch(() => {}); // empty batch is fine
    storage.failing = false;
    store.upsert('ratings', { playerId: p.id, date: '2026-11-01', scores: { dribbling: 3 } });
    storage.failing = true;
    eq(deletePlayer(p.id), false);
    eq(store.getAll('players').length, 1, 'batch rolled back: player');
    eq(store.getAll('ratings').length, 1, 'batch rolled back: rating');

    // Recovers once storage works again.
    storage.failing = false;
    assert(store.upsert('players', { ...p, name: 'B' }));
    eq(JSON.parse(storage.getItem(store.STORAGE_KEY)).players[0].name, 'B');
  } finally {
    store.onSaveError(null);
  }
});

test('store: picks up writes from another tab (regression: multi-tab data loss)', () => {
  const storage = memoryStorage();
  const events = new EventTarget();
  store.init({ storage, events });
  const mine = store.upsert('players', { name: 'Tab A', ageGroup: 'U9' });
  let notified = 0;
  store.subscribe(() => notified++);

  // Another tab saves its own state containing A's player plus a new one.
  const other = JSON.parse(storage.getItem(store.STORAGE_KEY));
  other.players.push({ id: 'from-b', name: 'Tab B', ageGroup: 'U9' });
  const fire = (key, newValue) => events.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
  fire('unrelated-key', '{}');
  eq(notified, 0, 'other keys ignored');
  fire(store.STORAGE_KEY, JSON.stringify(other));
  eq(notified, 1);
  eq(
    store
      .getAll('players')
      .map((p) => p.name)
      .sort(),
    ['Tab A', 'Tab B'],
  );

  // Our next write now keeps the other tab's player instead of erasing it.
  store.upsert('players', { ...mine, name: 'Tab A2' });
  eq(
    JSON.parse(storage.getItem(store.STORAGE_KEY))
      .players.map((p) => p.name)
      .sort(),
    ['Tab A2', 'Tab B'],
  );

  fire(store.STORAGE_KEY, '{garbage');
  eq(store.getAll('players').length, 2, 'unreadable change ignored');

  storage.removeItem(store.STORAGE_KEY);
  fire(null, null); // localStorage.clear() in another tab
  eq(store.getAll('players').length, 0);
  store.init({ storage: memoryStorage(), events: null }); // detach
});

test('store: data from a newer app version in another tab stops saving here (R21)', () => {
  const storage = memoryStorage();
  const events = new EventTarget();
  store.init({ storage, events });
  const mine = store.upsert('players', { name: 'Mine', ageGroup: 'U9' });
  const blocked = [];
  store.onBlocked((msg) => blocked.push(msg));
  const saveErrors = [];
  store.onSaveError((e) => saveErrors.push(e.message));
  try {
    const newer = JSON.stringify({
      schemaVersion: store.SCHEMA_VERSION + 1,
      players: [{ id: 'x', name: 'From newer app', future: true }],
    });
    storage.setItem(store.STORAGE_KEY, newer); // what the other tab saved
    events.dispatchEvent(Object.assign(new Event('storage'), { key: store.STORAGE_KEY, newValue: newer }));

    assert(store.isBlocked());
    eq(blocked, ['Updated in another tab — reload to continue']);
    eq(store.get('players', mine.id).name, 'Mine', 'state not replaced with data it cannot read');
    eq(store.upsert('players', { ...mine, name: 'Changed' }), null, 'write refused');
    eq(store.remove('players', mine.id), false);
    eq(store.saveUndoCopy(), false, 'no undo copy written either');
    eq(storage.getItem(store.STORAGE_KEY), newer, "the newer tab's data is never overwritten");
    eq(saveErrors, [], 'not reported as "storage full"');
    assert(blocked.length >= 2, 'each refused write re-shows the notice');
  } finally {
    store.onBlocked(null);
    store.onSaveError(null);
  }
  store.init({ storage: memoryStorage(), events: null });
  assert(!store.isBlocked(), 'a reload (init) clears it');
});

test('store: batch rolls back if its function throws', () => {
  store.init({ storage: memoryStorage() });
  store.upsert('drills', { name: 'keep' });
  let threw = false;
  try {
    store.batch(() => {
      store.upsert('drills', { name: 'temp' });
      throw new Error('boom');
    });
  } catch {
    threw = true;
  }
  assert(threw, 'error re-thrown');
  eq(
    store.getAll('drills').map((d) => d.name),
    ['keep'],
  );
  assert(store.upsert('drills', { name: 'after' }), 'store usable afterwards');
});

test('defaults: AUD currency; demo phones are +61 and valid (regression)', () => {
  eq(store.defaultSettings().currency, 'AUD');
  store.init({ storage: memoryStorage() });
  eq(store.getSettings().currency, 'AUD');
  assert(loadDemoData('2026-11-26'), 'demo data saved');
  const demo = store.getAll('players');
  assert(demo.length > 0);
  for (const p of demo) {
    assert(/^\+61 4\d{2} \d{3} \d{3}$/.test(p.parentPhone), `${p.name}: ${p.parentPhone}`);
    eq(players.validatePlayer(p), {}, p.name);
    assert(players.telHref(p.parentPhone).startsWith('tel:+614'));
  }
});

test('demo data only loads into a completely empty store (regression)', () => {
  for (const c of store.COLLECTIONS) {
    store.init({ storage: memoryStorage() });
    assert(store.isEmpty());
    const seeded = store.upsert(c, {
      id: `real-${c}`,
      name: 'Real',
      playerId: 'x',
      date: '2026-11-01',
      startTime: '10:00',
      scores: { dribbling: 3 },
    });
    assert(!store.isEmpty(), `${c} counts as data`);
    eq(loadDemoData('2026-11-26'), false, `refused with existing ${c}`);
    eq(store.getAll(c), [seeded], `${c} untouched`);
    for (const other of store.COLLECTIONS) if (other !== c) eq(store.getAll(other).length, 0, `no demo ${other} added`);
  }
  store.init({ storage: memoryStorage() });
  store.updateSettings({ currency: 'EUR' }); // settings alone don't count
  assert(store.isEmpty());
  assert(loadDemoData('2026-11-26'));
});

test('store: rejects data from a newer schema', () => {
  let threw = false;
  try {
    store.migrate({ schemaVersion: store.SCHEMA_VERSION + 1 });
  } catch {
    threw = true;
  }
  assert(threw);
});

// ---------- actions (cascades) ----------

test('actions: deletePlayer cascades', () => {
  store.init({ storage: memoryStorage() });
  const p = store.upsert('players', { name: 'A', ageGroup: 'U9' });
  const q = store.upsert('players', { name: 'B', ageGroup: 'U9' });
  store.upsert('ratings', { playerId: p.id, date: '2026-11-01', scores: { dribbling: 3 } });
  store.upsert('bookings', { playerId: p.id, date: '2026-11-01', startTime: '10:00' });
  store.upsert('bookings', { playerId: q.id, date: '2026-11-01', startTime: '11:00' });
  const s = store.upsert('sessions', {
    date: '2026-11-01',
    ageGroup: 'U9',
    drillIds: [],
    attendance: { [p.id]: 'present', [q.id]: 'late' },
  });
  deletePlayer(p.id);
  eq(
    store.getAll('players').map((x) => x.id),
    [q.id],
  );
  eq(store.getAll('ratings').length, 0);
  eq(store.getAll('bookings').length, 1);
  eq(store.get('sessions', s.id).attendance, { [q.id]: 'late' });
});

test('actions: archiving cancels only upcoming 1-1s', () => {
  eq(bookings.isUpcoming({ date: '2026-11-27', startTime: '09:00' }, '2026-11-26', '18:00'), true);
  eq(bookings.isUpcoming({ date: '2026-11-26', startTime: '18:30' }, '2026-11-26', '18:00'), true);
  eq(bookings.isUpcoming({ date: '2026-11-26', startTime: '18:00' }, '2026-11-26', '18:00'), false, 'started now');
  eq(bookings.isUpcoming({ date: '2026-11-25', startTime: '23:00' }, '2026-11-26', '18:00'), false);

  store.init({ storage: memoryStorage() });
  const p = store.upsert('players', { name: 'Leaving', ageGroup: 'U9' });
  const q = store.upsert('players', { name: 'Staying', ageGroup: 'U9' });
  const B = (playerId, date, startTime, paid = false) =>
    store.upsert('bookings', { playerId, date, startTime, durationMin: 60, price: 30, paid });
  const pastUnpaid = B(p.id, '2026-11-20', '16:00');
  const earlierToday = B(p.id, '2026-11-26', '09:00', true);
  const laterTodayUnpaid = B(p.id, '2026-11-26', '19:00');
  const nextWeekPaid = B(p.id, '2026-12-03', '16:00', true);
  const other = B(q.id, '2026-12-03', '17:00');

  eq(bookings.upcomingForPlayer(store.getAll('bookings'), p.id, '2026-11-26', '18:00').length, 2);
  assert(archivePlayer(p.id, { today: '2026-11-26', time: '18:00' }));
  eq(store.get('players', p.id).archived, true);

  // Nothing is deleted (regression): upcoming ones are cancelled, past ones untouched.
  eq(store.getAll('bookings').length, 5);
  const st = (b) => {
    const x = store.get('bookings', b.id);
    return [x.status ?? 'booked', Boolean(x.refundDue)];
  };
  eq(st(laterTodayUnpaid), ['cancelled', false], 'unpaid: cancelled, nothing to refund');
  eq(st(nextWeekPaid), ['cancelled', true], 'paid: cancelled with refund due');
  eq(st(pastUnpaid), ['booked', false], 'past unpaid kept as owed');
  eq(st(earlierToday), ['booked', false], 'already started: kept');
  eq(st(other), ['booked', false], 'other player untouched');
  eq(store.get('players', q.id).archived, undefined);
  eq(
    bookings.upcomingForPlayer(store.getAll('bookings'), p.id, '2026-11-26', '18:00'),
    [],
    'cancelled are not upcoming',
  );
  eq(archivePlayer('missing'), false);
});

test('bookings: cancelled ones leave calendar, totals, owed and clashes; refunds tracked (regression)', () => {
  const live = bookings.normalizeBooking({
    id: 'a',
    playerId: 'p',
    date: '2026-11-24',
    startTime: '16:00',
    durationMin: 60,
    price: 30,
    paid: true,
  });
  const unpaid = bookings.normalizeBooking({
    id: 'b',
    playerId: 'p',
    date: '2026-11-23',
    startTime: '10:00',
    durationMin: 60,
    price: 25,
  });
  const cancelledPaid = bookings.cancelBooking(
    bookings.normalizeBooking({
      id: 'c',
      playerId: 'p',
      date: '2026-11-25',
      startTime: '16:00',
      durationMin: 60,
      price: 40,
      paid: true,
    }),
    'T1',
  );
  const cancelledUnpaid = bookings.cancelBooking(
    bookings.normalizeBooking({
      id: 'd',
      playerId: 'p',
      date: '2026-11-23',
      startTime: '09:00',
      durationMin: 60,
      price: 20,
    }),
    'T1',
  );
  const list = [live, unpaid, cancelledPaid, cancelledUnpaid];

  eq(cancelledPaid.status, 'cancelled');
  eq(cancelledPaid.refundDue, true);
  eq(cancelledPaid.cancelledAt, 'T1');
  eq(cancelledUnpaid.refundDue, false);
  eq(live.status, 'booked');

  eq(
    bookings.bookingsInWeek(list, '2026-11-23').map((b) => b.id),
    ['b', 'a'],
    'calendar',
  );
  eq(bookings.totals(list), { count: 2, paidCount: 1, unpaidCount: 1, total: 55, paid: 30, unpaid: 25 }, 'totals');
  eq(
    bookings.unpaidBookings(list, '2026-11-26').map((b) => b.id),
    ['b'],
    'cancelled unpaid is not owed',
  );
  eq(
    bookings.findClashes(list, { id: 'n', date: '2026-11-25', startTime: '16:30', durationMin: 30 }),
    [],
    'cancelled slot is free',
  );

  eq(
    bookings.refundsDue(list).map((b) => b.id),
    ['c'],
  );
  const settled = bookings.markRefunded(cancelledPaid, 'T2');
  eq([settled.refundDue, settled.refundedAt, settled.status], [false, 'T2', 'cancelled']);
  eq(bookings.refundsDue([live, settled]), []);

  // Status/refund survive normalisation (reload, import, edit form).
  eq(bookings.normalizeBooking(cancelledPaid).status, 'cancelled');
  eq(bookings.normalizeBooking(cancelledPaid).refundDue, true);
  eq(bookings.normalizeBooking({ status: 'weird', refundDue: true }).status, 'booked');
  eq(bookings.normalizeBooking({ status: 'weird', refundDue: true }).refundDue, false, 'refund only on cancelled');
});

test('actions: deletePlayer is refused while the player has refunds due (regression)', () => {
  store.init({ storage: memoryStorage() });
  const p = store.upsert('players', { name: 'Owed', ageGroup: 'U9', archived: true });
  const paid = store.upsert(
    'bookings',
    bookings.cancelBooking({ playerId: p.id, date: '2026-12-01', startTime: '16:00', price: 30, paid: true }),
  );
  store.upsert(
    'bookings',
    bookings.cancelBooking({ playerId: p.id, date: '2026-12-02', startTime: '16:00', price: 30, paid: false }),
  ); // no refund
  store.upsert('ratings', { playerId: p.id, date: '2026-11-01', scores: { dribbling: 3 } });

  eq(
    bookings.refundsDueForPlayer(store.getAll('bookings'), p.id).map((b) => b.id),
    [paid.id],
  );
  eq(
    playerDependents(p.id).refundsDue.map((b) => b.id),
    [paid.id],
  );
  eq(
    bookings.refundsDueTotal(store.getAll('bookings').filter((b) => b.playerId === p.id)),
    30,
    'player page "Refund due"',
  );
  eq(deletePlayer(p.id), false, 'refused');
  assert(store.get('players', p.id), 'player kept');
  eq(store.getAll('bookings').length, 2);
  eq(store.getAll('ratings').length, 1);

  store.upsert('bookings', bookings.markRefunded(store.get('bookings', paid.id)));
  eq(playerDependents(p.id).refundsDue, []);
  eq(bookings.refundsDueTotal(store.getAll('bookings')), 0, 'refunded: no longer due');
  assert(deletePlayer(p.id), 'allowed once refunded');
  eq(store.get('players', p.id), null);
  eq(store.getAll('bookings').length, 0);
});

test('restore: message says cancelled upcoming 1-1s are not restored', () => {
  const list = [
    bookings.cancelBooking({ id: 'a', playerId: 'p', date: '2026-12-01', startTime: '16:00', paid: true }),
    bookings.cancelBooking({ id: 'b', playerId: 'p', date: '2026-12-08', startTime: '16:00' }),
    bookings.cancelBooking({ id: 'c', playerId: 'p', date: '2026-11-01', startTime: '16:00' }), // past: irrelevant
    { id: 'd', playerId: 'p', date: '2026-12-15', startTime: '16:00', status: 'booked' }, // not cancelled
    bookings.cancelBooking({ id: 'e', playerId: 'q', date: '2026-12-01', startTime: '16:00' }), // other player
  ];
  eq(
    bookings.cancelledUpcomingForPlayer(list, 'p', '2026-11-26', '12:00').map((b) => b.id),
    ['a', 'b'],
  );
  eq(bookings.restoredMessage('Leo', 0), 'Leo restored to the roster');
  eq(
    bookings.restoredMessage('Leo', 1),
    'Leo restored. Their 1 cancelled 1-1 is not restored: rebook on the 1-1s page if needed.',
  );
  eq(
    bookings.restoredMessage('Leo', 2),
    'Leo restored. Their 2 cancelled 1-1s are not restored: rebook on the 1-1s page if needed.',
  );
});

test('privacy: archive stamps archivedAt; delete archived players older than N months', () => {
  eq(players.monthsAgo(12, new Date('2026-11-26T12:00:00Z')).slice(0, 7), '2025-11');
  const list = [
    { id: 'a', name: 'Old', archived: true, archivedAt: '2025-01-10T00:00:00Z' },
    { id: 'b', name: 'Recent', archived: true, archivedAt: '2026-10-01T00:00:00Z' },
    { id: 'c', name: 'Legacy', archived: true, updatedAt: '2025-03-01T00:00:00Z' }, // no archivedAt
    { id: 'd', name: 'Active', archivedAt: '2020-01-01T00:00:00Z' },
  ];
  eq(
    players.archivedBefore(list, '2025-11-26T00:00:00Z').map((p) => p.id),
    ['c', 'a'],
  );
  eq(players.normalizePlayer({ name: 'x', archived: true, archivedAt: 'T' }).archivedAt, 'T');
  eq(players.normalizePlayer({ name: 'x', archived: false, archivedAt: 'T' }).archivedAt, null, 'only while archived');

  store.init({ storage: memoryStorage() });
  const now = new Date('2026-11-26T12:00:00Z');
  const P = (name, extra) => store.upsert('players', { name, ageGroup: 'U9', ...extra });
  const old = P('Old', { archived: true, archivedAt: '2025-01-10T00:00:00Z' });
  const owed = P('Owed', { archived: true, archivedAt: '2025-02-10T00:00:00Z' });
  const recent = P('Recent', { archived: true, archivedAt: '2026-10-01T00:00:00Z' });
  const active = P('Active', {});
  store.upsert('ratings', { playerId: old.id, date: '2025-01-01', scores: { dribbling: 3 } });
  store.upsert(
    'bookings',
    bookings.cancelBooking({ playerId: owed.id, date: '2025-03-01', startTime: '10:00', price: 30, paid: true }),
  );

  const result = deleteArchivedOlderThan(12, now);
  eq(result, { ok: true, deleted: ['Old'], skipped: ['Owed'] });
  eq(
    store
      .getAll('players')
      .map((p) => p.name)
      .sort(),
    ['Active', 'Owed', 'Recent'],
  );
  eq(store.getAll('ratings').length, 0, "old player's ratings deleted too");
  assert(store.get('players', recent.id) && store.get('players', active.id));
  eq(deleteArchivedOlderThan(12, now), { ok: true, deleted: [], skipped: ['Owed'] });

  // Archiving stamps archivedAt.
  assert(archivePlayer(active.id));
  assert(typeof store.get('players', active.id).archivedAt === 'string');
});

test('retention plan: exactly who is deleted, and who is kept for a refund', () => {
  store.init({ storage: memoryStorage() });
  const now = new Date('2026-11-30T12:00:00Z');
  const P = (name, archivedAt) =>
    store.upsert('players', { name, ageGroup: 'U9', archived: Boolean(archivedAt), archivedAt });
  P('Zed Old', '2025-01-01T00:00:00Z');
  P('Amy Old', '2025-02-01T00:00:00Z');
  const owed = P('Owen Owed', '2025-03-01T00:00:00Z');
  P('Rita Recent', '2026-11-01T00:00:00Z');
  P('Active', null);
  store.upsert(
    'bookings',
    bookings.cancelBooking({ playerId: owed.id, date: '2025-03-10', startTime: '10:00', price: 30, paid: true }),
  );

  const plan = retentionPlan(12, now);
  eq(
    plan.toDelete.map((p) => p.name),
    ['Amy Old', 'Zed Old'],
    'sorted, refund-due excluded',
  );
  eq(
    plan.kept.map((p) => p.name),
    ['Owen Owed'],
  );
  // The delete removes exactly the planned names.
  eq(deleteArchivedOlderThan(12, now), { ok: true, deleted: ['Amy Old', 'Zed Old'], skipped: ['Owen Owed'] });
});

test('privacy: set-aside (unreadable) data expires after 30 days and is listed (R6)', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  const day = 86_400_000;
  const key = (msAgo) => `${store.STORAGE_KEY}.corrupt-${now.getTime() - msAgo}`;
  const k29 = key(29 * day);
  const k31 = key(31 * day);
  const storage = memoryStorage({
    [k29]: '{"players":[{"name":"Kept for now"}]',
    [k31]: '{"players":[{"name":"Too old"}]',
    [`${store.STORAGE_KEY}.corrupt-notanumber`]: '{bad',
    unrelated: 'keep me',
  });
  store.init({ storage, now });
  assert(storage.getItem(k29), '29 days: kept');
  eq(storage.getItem(k31), null, '31 days: dropped');
  eq(storage.getItem(`${store.STORAGE_KEY}.corrupt-notanumber`), null, 'no readable date: dropped');
  eq(storage.getItem('unrelated'), 'keep me');
  eq(store.getSetAsideInfo(), [{ key: k29, savedAt: new Date(now.getTime() - 29 * day).toISOString() }]);

  let notified = 0;
  store.subscribe(() => notified++);
  store.deleteSetAside();
  eq(store.getSetAsideInfo(), []);
  eq(storage.getItem(k29), null);
  assert(notified >= 1, 'Settings re-renders');
});

test('privacy: permanently deleting a player clears set-aside data (R6)', () => {
  const storage = memoryStorage({ [`${store.STORAGE_KEY}.corrupt-${Date.now()}`]: '{"old":"copy"' });
  store.init({ storage });
  const owed = store.upsert('players', { name: 'Owed', ageGroup: 'U9', archived: true });
  store.upsert(
    'bookings',
    bookings.cancelBooking({ playerId: owed.id, date: '2026-12-01', startTime: '10:00', price: 30, paid: true }),
  );
  eq(deletePlayer(owed.id), false);
  eq(store.getSetAsideInfo().length, 1, 'kept when nothing was deleted');

  const gone = store.upsert('players', { name: 'Gone', ageGroup: 'U9' });
  assert(deletePlayer(gone.id));
  eq(store.getSetAsideInfo(), [], 'cleared by the delete');
});

test('a delete that fails to save keeps the undo copy and set-aside data (R10)', () => {
  const storage = memoryStorage({ [`${store.STORAGE_KEY}.corrupt-${Date.now()}`]: '{"old":"copy"' });
  store.init({ storage });
  const p = store.upsert('players', {
    name: 'Gone',
    ageGroup: 'U9',
    archived: true,
    archivedAt: '2024-01-01T00:00:00Z',
  });
  store.saveUndoCopy();
  store.onSaveError(() => {});
  try {
    storage.failing = true; // e.g. device storage full
    eq(deletePlayer(p.id), false, 'single delete not saved');
    assert(store.get('players', p.id), 'player still there');
    assert(store.getUndoCopyInfo(), 'undo copy kept: the import can still be undone');
    eq(store.getSetAsideInfo().length, 1, 'set-aside kept');

    eq(deleteArchivedOlderThan(12, new Date('2026-11-30T12:00:00Z')).deleted, [], 'retention delete not saved');
    assert(store.getUndoCopyInfo(), 'undo copy kept after failed retention delete');
    eq(store.getSetAsideInfo().length, 1, 'set-aside kept after failed retention delete');
  } finally {
    store.onSaveError(null);
  }
  storage.failing = false;
  assert(deletePlayer(p.id), 'saves once storage works');
  eq(store.getUndoCopyInfo(), null);
  eq(store.getSetAsideInfo(), []);
});

test('privacy: undo-import copy expires after 7 days (dropped on load)', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  const copy = (savedAt) => JSON.stringify({ savedAt, state: { schemaVersion: 1, players: [{ id: 'x', name: 'X' }] } });
  const load = (raw) => {
    const storage = memoryStorage(raw === undefined ? {} : { [store.UNDO_KEY]: raw });
    store.init({ storage, now });
    return storage.getItem(store.UNDO_KEY);
  };
  assert(load(copy('2026-11-24T12:00:00Z')), '6 days old: kept');
  assert(load(copy('2026-11-23T12:30:00Z')), 'just under 7 days: kept');
  eq(load(copy('2026-11-22T12:00:00Z')), null, '8 days old: dropped');
  eq(load('{not json'), null, 'unreadable: dropped');
  eq(load(JSON.stringify({ state: {} })), null, 'no date: dropped');
  eq(store.UNDO_MAX_AGE_DAYS, 7);
});

test('privacy: permanently deleting players clears the undo-import copy', () => {
  store.init({ storage: memoryStorage() });
  const p = store.upsert('players', {
    name: 'Gone',
    ageGroup: 'U9',
    archived: true,
    archivedAt: '2024-01-01T00:00:00Z',
  });
  const keep = store.upsert('players', { name: 'Stays', ageGroup: 'U9' });
  let notified = 0;
  store.subscribe(() => notified++);

  // Single delete.
  store.saveUndoCopy();
  assert(store.getUndoCopyInfo());
  assert(deletePlayer(p.id));
  eq(store.getUndoCopyInfo(), null, 'cleared by single delete');
  eq(notified, 1, 'one re-render for the whole delete');

  // Refused delete (refund due) leaves it alone.
  const owed = store.upsert('players', {
    name: 'Owed',
    ageGroup: 'U9',
    archived: true,
    archivedAt: '2024-01-01T00:00:00Z',
  });
  store.upsert(
    'bookings',
    bookings.cancelBooking({ playerId: owed.id, date: '2026-12-01', startTime: '10:00', price: 30, paid: true }),
  );
  store.saveUndoCopy();
  eq(deletePlayer(owed.id), false);
  assert(store.getUndoCopyInfo(), 'kept when nothing was deleted');

  // Retention delete that deletes nobody keeps it; one that deletes someone clears it.
  eq(deleteArchivedOlderThan(12, new Date('2026-11-30T12:00:00Z')).deleted, []);
  assert(store.getUndoCopyInfo(), 'kept: nobody deleted');
  store.upsert('players', { name: 'Old', ageGroup: 'U9', archived: true, archivedAt: '2024-06-01T00:00:00Z' });
  eq(deleteArchivedOlderThan(12, new Date('2026-11-30T12:00:00Z')).deleted, ['Old']);
  eq(store.getUndoCopyInfo(), null, 'cleared by retention delete');
  assert(store.get('players', keep.id));
});

test('privacy: "Delete all data" also removes the undo copy and set-aside corrupt data', () => {
  const storage = memoryStorage({ [`${store.STORAGE_KEY}.corrupt-123`]: '{bad', unrelated: 'keep me' });
  store.init({ storage });
  store.upsert('players', { name: 'A', ageGroup: 'U9' });
  store.saveUndoCopy();
  assert(store.resetAll());
  eq(store.getAll('players'), []);
  eq(store.getUndoCopyInfo(), null);
  eq(storage.keys().sort(), [store.STORAGE_KEY, 'unrelated'].sort());
});

test('actions: deleteDrill removes from plans; renameAgeGroup updates refs', () => {
  store.init({ storage: memoryStorage() });
  const d = store.upsert('drills', { name: 'a', ageGroups: ['U9'] });
  const s = store.upsert('sessions', { date: '2026-11-01', ageGroup: 'U9', drillIds: [d.id, 'other'], attendance: {} });
  const p = store.upsert('players', { name: 'A', ageGroup: 'U9' });
  renameAgeGroup('U9', 'U9 Girls');
  assert(store.getSettings().ageGroups.includes('U9 Girls') && !store.getSettings().ageGroups.includes('U9'));
  eq(store.get('players', p.id).ageGroup, 'U9 Girls');
  eq(store.get('sessions', s.id).ageGroup, 'U9 Girls');
  eq(store.get('drills', d.id).ageGroups, ['U9 Girls']);
  deleteDrill(d.id);
  eq(store.get('sessions', s.id).drillIds, ['other']);
});

// ---------- backup ----------

test('backup: round trip through validate + replaceAll', () => {
  store.init({ storage: memoryStorage() });
  store.upsert('players', { name: 'A', ageGroup: 'U9' });
  store.updateSettings({ currency: 'EUR' });
  const backup = JSON.parse(JSON.stringify(buildBackup(store.snapshot(), new Date('2026-11-26T10:00:00Z'))));
  const v = validateBackup(backup);
  assert(v.ok, v.errors.join(', '));
  eq(v.counts.players, 1);

  store.init({ storage: memoryStorage() });
  store.replaceAll(backupToState(backup));
  eq(store.getAll('players')[0].name, 'A');
  eq(store.getSettings().currency, 'EUR');
});

// Fakes for exportBackup: a navigator with/without file sharing, and a document that records downloads.
function fakeDoc() {
  const downloads = [];
  return {
    downloads,
    body: { append() {} },
    createElement: () => ({
      click() {
        downloads.push(this.download);
      },
      remove() {},
    }),
  };
}
function fakeNav({ canShare = true, shareError = null } = {}) {
  const shared = [];
  return {
    shared,
    canShare: ({ files }) => canShare && files.every((f) => f instanceof File),
    share: async (data) => {
      if (shareError) throw shareError;
      shared.push(data);
    },
  };
}
const named = (name) => Object.assign(new Error(name), { name });

test('backup export: share sheet on touch devices, download otherwise (regression)', async () => {
  store.init({ storage: memoryStorage() });
  store.upsert('players', { name: 'A', ageGroup: 'U9' });

  let nav = fakeNav();
  let doc = fakeDoc();
  eq(await exportBackup({ nav, doc, preferShare: true }), 'shared');
  eq(nav.shared.length, 1);
  const shared = nav.shared[0].files[0];
  assert(/^academy-coach-backup-\d{4}-\d{2}-\d{2}\.json$/.test(shared.name), shared.name);
  eq(JSON.parse(await shared.text()).players[0].name, 'A');
  eq(doc.downloads.length, 0);
  assert(store.getMeta().lastExportAt, 'counts as a backup');

  // Desktop (no coarse pointer): plain download even if share exists.
  nav = fakeNav();
  doc = fakeDoc();
  eq(await exportBackup({ nav, doc, preferShare: false }), 'downloaded');
  eq(nav.shared.length, 0);
  eq(doc.downloads.length, 1);

  // No file sharing support → download.
  doc = fakeDoc();
  eq(await exportBackup({ nav: fakeNav({ canShare: false }), doc, preferShare: true }), 'downloaded');
  eq(doc.downloads.length, 1);
  doc = fakeDoc();
  eq(await exportBackup({ nav: {}, doc, preferShare: true }), 'downloaded');

  // Share fails for another reason → falls back to download.
  doc = fakeDoc();
  eq(
    await exportBackup({ nav: fakeNav({ shareError: named('NotAllowedError') }), doc, preferShare: true }),
    'downloaded',
  );
  eq(doc.downloads.length, 1);

  // User cancels the sheet → nothing downloaded, not recorded as a backup.
  store.init({ storage: memoryStorage() });
  doc = fakeDoc();
  eq(await exportBackup({ nav: fakeNav({ shareError: named('AbortError') }), doc, preferShare: true }), 'cancelled');
  eq(doc.downloads.length, 0);
  eq(store.getMeta().lastExportAt, null);
});

const FAST = { iterations: 100_000 }; // the minimum decryptBackup accepts; real exports use 600k

test('backup encryption: round trip, nothing readable, wrong passphrase and tampering rejected', async () => {
  const payload = buildBackup({
    schemaVersion: 1,
    players: [{ id: 'p', name: 'Secret Name', parentPhone: '+61 491 570 156' }],
  });
  const wrapped = await encryptBackup(payload, 'correct horse 1', FAST);
  assert(isEncryptedBackup(wrapped));
  assert(!isEncryptedBackup(payload));
  const text = JSON.stringify(wrapped);
  assert(!text.includes('Secret Name') && !text.includes('491 570'), 'no plaintext in the file');
  eq(
    [wrapped.kdf.name, wrapped.kdf.hash, wrapped.kdf.iterations, wrapped.cipher.name],
    ['PBKDF2', 'SHA-256', 100_000, 'AES-GCM'],
  );
  eq(wrapped.exportedAt, payload.exportedAt, 'export date readable before unlocking');

  eq(await decryptBackup(wrapped, 'correct horse 1'), payload);

  const fails = async (w, pass) => {
    try {
      await decryptBackup(w, pass);
      return null;
    } catch (e) {
      return e.message;
    }
  };
  eq(await fails(wrapped, 'wrong passphrase'), 'Wrong passphrase, or the file is damaged.');
  const tampered = { ...wrapped, data: wrapped.data.slice(0, -4) + (wrapped.data.endsWith('AAAA') ? 'BBBB' : 'AAAA') };
  eq(await fails(tampered, 'correct horse 1'), 'Wrong passphrase, or the file is damaged.');
  assert(/format/.test(await fails({ ...wrapped, format: 2 }, 'correct horse 1')));

  let short = null;
  try {
    await encryptBackup(payload, 'short', FAST);
  } catch (e) {
    short = e.message;
  }
  assert(/at least 8/.test(short), short);

  // Same input twice gives different files (random salt + IV).
  const again = await encryptBackup(payload, 'correct horse 1', FAST);
  assert(again.data !== wrapped.data && again.kdf.salt !== wrapped.kdf.salt);
});

test('backup encryption: rejects out-of-range iterations and wrong-length salt/IV as a format error (regression)', async () => {
  const payload = buildBackup({ schemaVersion: 1, players: [{ id: 'p', name: 'A' }] });
  const good = await encryptBackup(payload, 'correct horse 1', FAST);
  const FORMAT = "This encrypted backup is in a format this version of the app can't read.";
  const err = async (w) => {
    try {
      await decryptBackup(w, 'correct horse 1');
      return 'decrypted';
    } catch (e) {
      return e.message;
    }
  };
  const withKdf = (kdf) => ({ ...good, kdf: { ...good.kdf, ...kdf } });
  const withIv = (iv) => ({ ...good, cipher: { ...good.cipher, iv } });
  const b64 = (n) => btoa(String.fromCharCode(...new Uint8Array(n)));

  eq(await err(good), 'decrypted');
  eq(await err(withKdf({ iterations: 99_999 })), FORMAT, 'too few iterations');
  eq(await err(withKdf({ iterations: 5_000_001 })), FORMAT, 'too many iterations (would freeze the device)');
  eq(await err(withKdf({ iterations: 1e9 })), FORMAT);
  eq(await err(withKdf({ iterations: 150_000.5 })), FORMAT, 'not an integer');
  eq(await err(withKdf({ iterations: '600000' })), FORMAT, 'not a number');
  eq(await err(withKdf({ salt: b64(8) })), FORMAT, 'salt too short');
  eq(await err(withKdf({ salt: b64(32) })), FORMAT, 'salt too long');
  eq(await err(withKdf({ salt: '%%%not base64' })), FORMAT, 'salt not base64');
  eq(await err(withIv(b64(16))), FORMAT, 'IV wrong length');
  eq(await err(withIv(undefined)), FORMAT, 'IV missing');
  eq(await err(withKdf({ hash: 'SHA-1' })), FORMAT, 'other hash');
  eq(await err({ ...good, data: '' }), FORMAT, 'no ciphertext');
  // Bounds themselves are accepted (checked without deriving a 5M-iteration key).
  eq(await err(withKdf({ iterations: 100_000 })), 'decrypted');
});

test('backup: prepareBackup encrypts with a passphrase and names the file', async () => {
  store.init({ storage: memoryStorage() });
  store.upsert('players', { name: 'Leo', ageGroup: 'U9' });
  const plain = await prepareBackup();
  eq([plain.encrypted, /\.encrypted\./.test(plain.filename)], [false, false]);
  eq(JSON.parse(plain.json).players[0].name, 'Leo');
  const enc = await prepareBackup({ passphrase: 'correct horse 1', iterations: 100_000 });
  assert(enc.encrypted && /^academy-coach-backup-\d{4}-\d{2}-\d{2}\.encrypted\.json$/.test(enc.filename), enc.filename);
  eq((await decryptBackup(JSON.parse(enc.json), 'correct horse 1')).players[0].name, 'Leo');
});

test('import safety: latest local change vs backup export date', () => {
  eq(latestChangeAt({ players: [], drills: [] }), null);
  const state = {
    players: [{ createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z' }],
    bookings: [{ createdAt: '2026-11-25T08:00:00Z' }],
    ratings: [{ updatedAt: '2026-11-24T09:00:00Z' }],
  };
  eq(latestChangeAt(state), '2026-11-25T08:00:00Z');
  eq(compareBackupAge('2026-11-22T00:00:00Z', '2026-11-25T08:00:00Z'), { older: true, known: true });
  eq(compareBackupAge('2026-11-26T00:00:00Z', '2026-11-25T08:00:00Z'), { older: false, known: true });
  eq(compareBackupAge(undefined, '2026-11-25T08:00:00Z'), { older: false, known: false });
  eq(compareBackupAge('2026-11-26T00:00:00Z', null), { older: false, known: false });
});

test('store: undo-import copy saves, restores and refuses when storage is full', () => {
  const storage = memoryStorage();
  store.init({ storage });
  const mine = store.upsert('players', { name: 'Mine', ageGroup: 'U9' });
  eq(store.getUndoCopyInfo(), null);

  assert(store.saveUndoCopy(new Date('2026-11-26T09:00:00Z')));
  store.replaceAll({
    schemaVersion: 1,
    players: [
      { id: 'imp', name: 'Imported' },
      { id: 'imp2', name: 'Imported 2' },
    ],
  });
  eq(
    store.getAll('players').map((p) => p.name),
    ['Imported', 'Imported 2'],
  );
  eq(store.getUndoCopyInfo().savedAt, '2026-11-26T09:00:00.000Z');
  eq(store.getUndoCopyInfo().counts.players, 1);

  let notified = 0;
  store.subscribe(() => notified++);
  assert(store.restoreUndoCopy());
  eq(
    store.getAll('players').map((p) => p.id),
    [mine.id],
  );
  eq(store.getUndoCopyInfo(), null, 'copy used up');
  assert(notified >= 1);
  eq(store.restoreUndoCopy(), false, 'nothing left to restore');

  store.saveUndoCopy();
  store.discardUndoCopy();
  eq(store.getUndoCopyInfo(), null);

  // Full storage: no copy, reported once, and the caller must not import.
  const errorsSeen = [];
  store.onSaveError((e) => errorsSeen.push(e.message));
  try {
    storage.failing = true;
    eq(store.saveUndoCopy(), false);
    eq(errorsSeen.length, 1);
    assert(/undo copy/.test(errorsSeen[0]));
  } finally {
    store.onSaveError(null);
  }
});

test('backup: rejects bad files', () => {
  assert(!validateBackup(null).ok);
  assert(!validateBackup([]).ok);
  assert(!validateBackup({ app: 'other', schemaVersion: 1 }).ok);
  assert(!validateBackup({ schemaVersion: 1, players: 'nope' }).ok);
  assert(!validateBackup({ schemaVersion: 1, players: [{ name: 'no id' }] }).ok);
  assert(!validateBackup({ schemaVersion: 99 }).ok);
  assert(validateBackup({ schemaVersion: 1 }).ok, 'empty but valid');
  eq(backupFilename('2026-11-26'), 'academy-coach-backup-2026-11-26.json');
});

test('players: monthsAgo clamps to the last day of a shorter month (R24)', () => {
  const local = (iso) => {
    const d = new Date(iso);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  };
  eq(local(players.monthsAgo(1, new Date(2026, 2, 31, 12))), [2026, 2, 28]); // 31 Mar → 28 Feb, not 3 Mar
  eq(local(players.monthsAgo(1, new Date(2028, 2, 31, 12))), [2028, 2, 29]); // leap year
  eq(local(players.monthsAgo(12, new Date(2028, 1, 29, 12))), [2027, 2, 28]); // 29 Feb → 28 Feb
  eq(local(players.monthsAgo(3, new Date(2026, 4, 15, 12))), [2026, 2, 15]); // ordinary day: unchanged
  eq(local(players.monthsAgo(14, new Date(2026, 3, 30, 12))), [2025, 2, 28]); // across a year
  const at = new Date(2026, 2, 31, 9, 30);
  eq(new Date(players.monthsAgo(1, at)).getHours(), 9); // time of day kept
});

test('players: ageGroupNameError allows a case-only rename, refuses duplicates (R9)', () => {
  const groups = ['u9', 'U11'];
  eq(players.ageGroupNameError('U9', groups, 'u9'), null); // rename u9 → U9: only the case changes
  eq(players.ageGroupNameError('u9', groups, 'u9'), null); // unchanged
  eq(players.ageGroupNameError('u11', groups, 'u9'), 'That age group exists'); // another group, any case
  eq(players.ageGroupNameError('U9', groups), 'That age group exists'); // adding: u9 exists
  eq(players.ageGroupNameError('U13', groups), null);
  eq(players.ageGroupNameError('', groups), 'Enter a name');
});

test('date: relativeDay says Today / Tomorrow / Yesterday, else the date (R22)', () => {
  eq(date.relativeDay('2026-12-03', '2026-12-03'), 'Today');
  eq(date.relativeDay('2026-12-04', '2026-12-03'), 'Tomorrow');
  eq(date.relativeDay('2026-12-02', '2026-12-03'), 'Yesterday');
  eq(date.relativeDay('2027-01-01', '2026-12-31'), 'Tomorrow'); // across a year
  eq(date.relativeDay('2026-12-10', '2026-12-03'), date.formatDate('2026-12-10'));
  eq(date.relativeDay('2026-11-26', '2026-12-03'), date.formatDate('2026-11-26'));
});

test('date: formatWeekRange shows the month once in a month, both across months and years (R22)', () => {
  // Locale-independent: compare with formatDate's own output.
  const d = (iso) => date.formatDate(iso, { day: 'numeric' });
  const dm = (iso) => date.formatDate(iso, { day: 'numeric', month: 'short' });
  const full = (iso) => date.formatDate(iso, { day: 'numeric', month: 'short', year: 'numeric' });
  eq(date.formatWeekRange('2026-12-07'), `${d('2026-12-07')} – ${full('2026-12-13')}`);
  eq(date.formatWeekRange('2026-11-30'), `${dm('2026-11-30')} – ${full('2026-12-06')}`);
  eq(date.formatWeekRange('2026-12-28'), `${dm('2026-12-28')} – ${full('2027-01-03')}`);
  assert(date.formatWeekRange('2026-12-28').includes('2027'), 'end year shown');
});

test('actions: sessionsUsingDrill counts the session plans a drill is in (R22)', () => {
  store.init({ storage: memoryStorage() });
  const a = store.upsert('drills', { name: 'a' });
  const b = store.upsert('drills', { name: 'b' });
  store.upsert('sessions', { date: '2026-12-01', ageGroup: 'U9', drillIds: [a.id, b.id], attendance: {} });
  store.upsert('sessions', { date: '2026-12-08', ageGroup: 'U9', drillIds: [a.id], attendance: {} });
  store.upsert('sessions', { date: '2026-12-15', ageGroup: 'U9', drillIds: [], attendance: {} });
  eq(sessionsUsingDrill(a.id), 2);
  eq(sessionsUsingDrill(b.id), 1);
  eq(sessionsUsingDrill('missing'), 0);
});

test('clock: unit tests run at the fixed "now", not the real date', () => {
  const p = (n) => String(n).padStart(2, '0');
  const expected = `${FIXED_NOW.getFullYear()}-${p(FIXED_NOW.getMonth() + 1)}-${p(FIXED_NOW.getDate())}`;
  eq(date.todayISO(), expected);
  assert(Math.abs(Date.now() - FIXED_NOW.getTime()) < 60_000, 'Date.now() is the fixed time');
});

test('ratings: chart skill chips — All, add, remove, last removed returns to All', () => {
  const t = ratings.toggleChartSkill;
  const all = new Set(); // empty = All
  eq([...t(all, 'passing')], ['passing']); // from All: only that skill
  eq([...t(new Set(['passing']), 'shooting')], ['passing', 'shooting']); // add
  eq([...t(new Set(['passing', 'shooting']), 'passing')], ['shooting']); // remove
  eq([...t(new Set(['shooting']), 'shooting')], []); // last one → All
  eq([...t(new Set(['passing', 'fitness']), '')], []); // the All chip
  const before = new Set(['passing']);
  t(before, 'fitness');
  eq([...before], ['passing'], 'returns a new set');
});

// ---------- rating form: dates, modes, hints, change lines ----------

test('players: joinedDate is joinedOn, else the local day of createdAt', () => {
  eq(players.joinedDate({ joinedOn: '2026-11-03' }), '2026-11-03');
  eq(players.joinedDate({ createdAt: new Date(2026, 10, 1, 9, 0).toISOString() }), '2026-11-01');
});

test('ratings: ratingDateProblem — missing, future, before Joined, or fine', () => {
  const ctx = { today: '2026-11-25', joined: '2026-11-03' };
  eq(ratings.ratingDateProblem('', ctx), 'missing');
  eq(ratings.ratingDateProblem('2026-11-26', ctx), 'future');
  eq(ratings.ratingDateProblem('2026-11-02', ctx), 'before-joined');
  eq(ratings.ratingDateProblem('2026-11-03', ctx), null);
  eq(ratings.ratingDateProblem('2026-11-25', ctx), null);
});

test("ratings: ratingOnDate finds that player's rating on that date only", () => {
  const list = [
    { id: 'a', playerId: 'p', date: '2026-11-22', scores: { passing: 4 } },
    { id: 'b', playerId: 'q', date: '2026-11-21', scores: { passing: 2 } },
  ];
  eq(ratings.ratingOnDate(list, 'p', '2026-11-22')?.id, 'a');
  eq(ratings.ratingOnDate(list, 'p', '2026-11-21'), null);
});

test('ratings: scoresBefore gives each skill its latest score before the date, with that date', () => {
  const list = [
    { id: 'a', playerId: 'p', date: '2026-11-20', scores: { dribbling: 4, passing: 3 } },
    { id: 'b', playerId: 'p', date: '2026-11-28', scores: { dribbling: 5 } },
    { id: 'c', playerId: 'p', date: '2026-12-02', scores: { passing: 4 } },
    { id: 'x', playerId: 'q', date: '2026-11-29', scores: { passing: 1 } },
  ];
  eq(ratings.scoresBefore(list, 'p', '2026-12-02'), {
    dribbling: { score: 5, date: '2026-11-28' },
    passing: { score: 3, date: '2026-11-20' },
  });
  eq(ratings.scoresBefore(list, 'p', '2026-11-20'), {});
});

test('ratings: ratingChanges lists changed, cleared, set scores and notes, in skill order', () => {
  eq(
    ratings.ratingChanges(
      { scores: { defending: 5, passing: 3 }, notes: 'a' },
      { scores: { defending: 4, shooting: 3 }, notes: '' },
    ),
    ['Passing cleared', 'Shooting set to 3', 'Defending 5 → 4', 'Notes cleared'],
  );
  eq(ratings.ratingChanges({ scores: { passing: 3 }, notes: 'x' }, { scores: { passing: 3 }, notes: 'x' }), []);
  eq(ratings.ratingChanges({ scores: { passing: 3 }, notes: 'x' }, { scores: { passing: 3 }, notes: 'y' }), [
    'Notes changed',
  ]);
  eq(ratings.ratingChanges(null, { scores: { fitness: 2 }, notes: 'good' }), ['Fitness set to 2', 'Notes added']);
});

// ---------- saveRatingChange: one save (rating + Joined date) with all-or-nothing Undo ----------

function ratingStore() {
  const storage = memoryStorage();
  store.init({ storage });
  const p = store.upsert('players', { name: 'Leo', ageGroup: 'U9', joinedOn: '2026-11-03' });
  return { storage, p };
}
const rec = (playerId, date, scores, notes = '') => ratings.normalizeRating({ playerId, date, scores, notes });

test('saveRatingChange: a new rating is saved; Undo removes it', () => {
  const { p } = ratingStore();
  const res = saveRatingChange({ rating: rec(p.id, '2026-11-21', { shooting: 3 }) });
  assert(res && res.saved.id, 'saved');
  eq(store.getAll('ratings').length, 1);
  eq(res.undo(), true);
  eq(store.getAll('ratings').length, 0);
});

test('saveRatingChange: amending a date keeps the record id/createdAt; Undo restores the old scores', () => {
  const { p } = ratingStore();
  const old = store.upsert('ratings', rec(p.id, '2026-11-22', { passing: 4, defending: 5 }));
  const res = saveRatingChange({ rating: rec(p.id, '2026-11-22', { defending: 4 }) });
  eq(res.saved.id, old.id);
  eq(res.saved.createdAt, old.createdAt);
  eq(store.get('ratings', old.id).scores, { defending: 4 });
  eq(res.undo(), true);
  eq(store.get('ratings', old.id).scores, { passing: 4, defending: 5 });
});

test('saveRatingChange: two ratings on one date (old data) become one; Undo restores both', () => {
  const { p } = ratingStore();
  store.upsert('ratings', rec(p.id, '2026-11-22', { passing: 4 }));
  store.upsert('ratings', rec(p.id, '2026-11-22', { passing: 2 }));
  const res = saveRatingChange({ rating: rec(p.id, '2026-11-22', { passing: 3 }) });
  eq(store.getAll('ratings').length, 1);
  eq(res.undo(), true);
  eq(
    store
      .getAll('ratings')
      .map((r) => r.scores.passing)
      .sort(),
    [2, 4],
  );
});

test('saveRatingChange: moving the Joined date is part of the same save, and Undo restores both together', () => {
  const { p } = ratingStore();
  let notified = 0;
  const off = store.subscribe(() => notified++);
  const res = saveRatingChange({ rating: rec(p.id, '2026-11-01', { shooting: 3 }), joinedOn: '2026-11-01' });
  eq(notified, 1, 'one save, one re-render');
  eq(store.get('players', p.id).joinedOn, '2026-11-01');
  eq(store.getAll('ratings').length, 1);
  notified = 0;
  eq(res.undo(), true);
  eq(notified, 1, 'undo is one save too');
  eq(store.get('players', p.id).joinedOn, '2026-11-03');
  eq(store.getAll('ratings').length, 0);
  off?.();
});

test('saveRatingChange: Undo is refused once the rating changed since (e.g. another tab)', () => {
  const { p } = ratingStore();
  const res = saveRatingChange({ rating: rec(p.id, '2026-11-21', { shooting: 3 }) });
  store.upsert('ratings', { ...store.get('ratings', res.saved.id), notes: 'edited later' });
  eq(res.undo(), false);
  eq(store.get('ratings', res.saved.id).notes, 'edited later');
});

test('saveRatingChange: a failed save changes nothing and returns null', () => {
  const { storage, p } = ratingStore();
  store.onSaveError(() => {});
  try {
    storage.failing = true;
    eq(saveRatingChange({ rating: rec(p.id, '2026-11-21', { shooting: 3 }), joinedOn: '2026-11-01' }), null);
    eq(store.getAll('ratings').length, 0);
    eq(store.get('players', p.id).joinedOn, '2026-11-03');
  } finally {
    store.onSaveError(null);
  }
});

test('saveRatingChange: Undo with same-day duplicates keeps the same rating counting for that date (frozen clock)', () => {
  const { p } = ratingStore();
  store.upsert('ratings', rec(p.id, '2026-11-22', { passing: 2 }));
  store.upsert('ratings', rec(p.id, '2026-11-22', { passing: 4 })); // later: the one that counts
  const counted = () => ratings.ratingOnDate(store.getAll('ratings'), p.id, '2026-11-22').scores.passing;
  eq(counted(), 4);
  const realNow = Date.now;
  const frozen = realNow.call(Date);
  Date.now = () => frozen; // a real browser often stamps a whole batch in the same millisecond
  try {
    const res = saveRatingChange({ rating: rec(p.id, '2026-11-22', { passing: 3 }) });
    eq(res.undo(), true);
  } finally {
    Date.now = realNow;
  }
  eq(counted(), 4, 'after Undo the same rating counts as before');
});

test('deleteRatingsOn removes every rating the player has on that date, in one save', () => {
  const { p } = ratingStore();
  store.upsert('ratings', rec(p.id, '2026-11-22', { passing: 2 }));
  store.upsert('ratings', rec(p.id, '2026-11-22', { passing: 4 }));
  store.upsert('ratings', rec(p.id, '2026-11-21', { passing: 1 }));
  let notified = 0;
  const off = store.subscribe(() => notified++);
  eq(deleteRatingsOn(p.id, '2026-11-22'), true);
  off();
  eq(notified, 1);
  eq(
    store.getAll('ratings').map((r) => r.date),
    ['2026-11-21'],
  );
});

test('bookings: 75- and 90-minute 1-1s end and clash where they should (was duration-pickers.spec.js)', () => {
  const at = (startTime, durationMin, id) => ({ id, date: '2026-11-27', startTime, durationMin, status: 'booked' });
  for (const [mins, end] of [
    [75, '17:15'],
    [90, '17:30'],
  ]) {
    const booked = at('16:00', mins, 'a');
    eq(bookings.endTime(booked), end);
    const [h, m] = end.split(':').map(Number);
    const tenBefore = `${String(h).padStart(2, '0')}:${String(m - 10).padStart(2, '0')}`;
    eq(
      bookings.findClashes([booked], at(tenBefore, 60, 'b')).length,
      1,
      `${mins} min: starting 10 min before the end clashes`,
    );
    eq(bookings.findClashes([booked], at(end, 60, 'b')).length, 0, `${mins} min: starting exactly at the end doesn't`);
  }
});

// ---------- rating run + Back ----------

test('sessions: sessionStarted — earlier days, today from its start time, never later days', () => {
  const at = { today: '2026-11-25', now: '12:00' };
  const s = (date, time) => ({ date, time });
  eq(sessions.sessionStarted(s('2026-11-24', '18:00'), at), true, 'yesterday evening');
  eq(sessions.sessionStarted(s('2026-11-25', '11:59'), at), true, 'started a minute ago');
  eq(sessions.sessionStarted(s('2026-11-25', '12:00'), at), true, 'starts now');
  eq(sessions.sessionStarted(s('2026-11-25', '12:01'), at), false, 'later today');
  eq(sessions.sessionStarted(s('2026-11-25', ''), at), true, 'today, no time');
  eq(sessions.sessionStarted(s('2026-11-26', '09:00'), at), false, 'tomorrow');
});

test('sessions: playersToRate — present and late (guests too), not absent, unmarked or archived', () => {
  const p = (id, name, ageGroup, archived = false) => ({ id, name, ageGroup, archived });
  const roster = [
    p('a', 'Alfie', 'U9'),
    p('b', 'Ben', 'U9'),
    p('c', 'Cara', 'U9'),
    p('d', 'Dan', 'U9'),
    p('g', 'Gus', 'U11'),
    p('x', 'Xavi', 'U9', true),
  ];
  const session = {
    ageGroup: 'U9',
    attendance: { a: 'present', b: 'late', c: 'absent', g: 'present', x: 'present' },
  };
  eq(
    sessions.playersToRate(session, roster).map((pl) => pl.name),
    ['Alfie', 'Ben', 'Gus'],
  );
});

test('ratings: normalizeRating keeps sessionId (default empty)', () => {
  eq(ratings.normalizeRating({ sessionId: 's1' }).sessionId, 's1');
  eq(ratings.normalizeRating({}).sessionId, '');
  eq(ratings.normalizeRating({ sessionId: 7 }).sessionId, '');
});

test('ratings: runSummary counts outcomes in a fixed order, skipping zeros and undone', () => {
  const r = (outcome) => ({ playerId: outcome, name: outcome, outcome });
  const list = ['rated', 'skipped', 'rated', 'updated', 'skipped'].map(r);
  eq(ratings.runSummary(list), '2 rated · 1 updated · 2 skipped');
  eq(ratings.runSummary(list, ', '), '2 rated, 1 updated, 2 skipped');
  eq(ratings.runSummary([]), '');
  eq(ratings.runSummary([r('rated'), r('undone')]), '1 rated');
  eq(
    ratings.runSummary(['not available', 'not reached', 'unchanged', 'skipped', 'updated', 'rated'].map(r)),
    '1 rated · 1 updated · 1 unchanged · 1 skipped · 1 not reached · 1 not available',
  );
});

test('router: backTarget follows the history entry, else the fallback', () => {
  const fb = { hash: '#/players', label: 'Players' };
  eq(backTarget({ from: { hash: '#/sessions/s1', label: 'U9 training' } }, fb), {
    hash: '#/sessions/s1',
    label: 'U9 training',
    viaHistory: true,
  });
  eq(backTarget(null, fb), { ...fb, viaHistory: false });
  eq(backTarget({ acModal: 1 }, fb), { ...fb, viaHistory: false });
});

test("sessions: sessionLabel is the title, or '<age group> training'", () => {
  eq(sessions.sessionLabel({ title: 'Finishing', ageGroup: 'U9' }), 'Finishing');
  eq(sessions.sessionLabel({ title: '', ageGroup: 'U9' }), 'U9 training');
});

test('sessions: sessionRatings — any rating on the session date counts; ones not made from this session are "separate"', () => {
  const p = (id, name, archived = false) => ({ id, name, ageGroup: 'U9', archived });
  const players = [p('a', 'Ava'), p('b', 'Ben'), p('c', 'Cara'), p('d', 'Dan'), p('e', 'Eve'), p('x', 'Xavi', true)];
  const session = {
    id: 's1',
    date: '2026-11-18',
    attendance: { a: 'present', b: 'late', c: 'present', d: 'absent', e: 'present', x: 'present' },
  };
  const ratings = [
    { id: 'r1', playerId: 'b', date: '2026-11-18', sessionId: 's1', scores: { passing: 3 } },
    { id: 'r2', playerId: 'a', date: '2026-11-18', sessionId: '', scores: { passing: 4 } }, // by hand that day
    { id: 'r3', playerId: 'c', date: '2026-11-18', sessionId: 's2', scores: { passing: 2 } }, // another session that day
    { id: 'r4', playerId: 'd', date: '2026-11-18', sessionId: 's1', scores: { passing: 5 } }, // now absent: not listed
    { id: 'r5', playerId: 'e', date: '2026-11-17', sessionId: 's1', scores: { passing: 5 } }, // another day: not this date
  ];
  const out = sessions.sessionRatings(session, players, ratings);
  eq(
    out.rated.map((x) => [x.player.name, x.rating.id, x.separate]),
    [
      ['Ava', 'r2', true],
      ['Ben', 'r1', false],
      ['Cara', 'r3', true],
    ],
  );
  eq(
    out.notRated.map((x) => x.name),
    ['Eve'],
  );
});

test('sessions: rateButtonLabel follows progress', () => {
  eq(sessions.rateButtonLabel(0, 9), 'Rate players (9)');
  eq(sessions.rateButtonLabel(7, 9), 'Continue rating (2 left)');
  eq(sessions.rateButtonLabel(9, 9), 'Rate again');
});

test('tap guard: on by default; the test switch works only in a dev build', () => {
  // Explicit values: in the browser runner the fixtures have already set the switch.
  eq(tapGuardOn('dev', false), true);
  eq(tapGuardOn('dev', true), false); // browser tests (served from the repo)
  eq(tapGuardOn('6982e7ee79bc', true), true); // a deployed build ignores the switch
  eq(tapGuardOn('6982e7ee79bc', false), true);
  eq(tapGuardOn('dev', 'yes'), true); // only the exact switch value
  eq(TAP_GUARD_MS, 400);
  eq(tooSoonAfter(1000, 1399, true), true);
  eq(tooSoonAfter(1000, 1400, true), false);
  eq(tooSoonAfter(1000, 1001, false), false); // guard off: never too soon
});
