import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const Core = createRequire(import.meta.url)('../core.js');

const session = (over = {}) => ({
  id: 's1', kind: 'focus', profileId: null, taskId: null,
  plannedSec: 1500, actualSec: 1500,
  startedAt: new Date(2026, 0, 5, 9, 0).getTime(),
  endedAt: new Date(2026, 0, 5, 9, 25).getTime(),
  completed: true, ...over,
});

/* ---------- defaults & normalization ---------- */
test('default state has presets and a valid active profile', () => {
  const s = Core.defaultState();
  assert.equal(s.profiles.length, 4);
  assert.ok(s.profiles.some(p => p.id === s.activeProfileId));
  assert.equal(Core.phaseMinutes(s.profiles[0], 'focus'), 25);
});

test('normalizeState never throws on garbage', () => {
  for (const raw of [null, undefined, 42, 'x', [], { profiles: 'no' }, { tasks: [null, 7, {}] }]) {
    const { state } = Core.normalizeState(raw);
    assert.ok(state.profiles.length >= 1);
    assert.ok(state.profiles.some(p => p.id === state.activeProfileId));
  }
});

test('corrupt entries are dropped, valid ones salvaged, count reported', () => {
  const { state, recovered, dropped } = Core.normalizeState({
    profiles: [{ id: 'p1', name: 'Mine', focusMin: 40 }, { id: 'bad id!' }, null],
    activeProfileId: 'missing',
    tasks: [{ id: 't1', title: 'Real task' }, { id: 't2', title: '   ' }, { title: 'no id' }],
    sessions: [session(), session({ id: 's2', kind: 'nap' }), session({ id: 's3', endedAt: 1 })],
    blocklist: [{ id: 'b1', kind: 'site', value: 'Example.COM' }, { id: 'b2', kind: 'site', value: 'not a domain' }],
  });
  assert.equal(recovered, true);
  assert.ok(dropped >= 5);
  assert.equal(state.profiles.length, 1);
  assert.equal(state.profiles[0].focusMin, 40);
  assert.equal(state.activeProfileId, 'p1');
  assert.deepEqual(state.tasks.map(t => t.id), ['t1']);
  assert.deepEqual(state.sessions.map(s => s.id), ['s1']);
  assert.deepEqual(state.blocklist.map(b => b.value), ['example.com']);
});

test('duplicate ids and duplicate blocklist values are removed', () => {
  const { state } = Core.normalizeState({
    profiles: [{ id: 'p1', name: 'A' }, { id: 'p1', name: 'B' }],
    tasks: [{ id: 't1', title: 'One' }, { id: 't1', title: 'Two' }],
    blocklist: [
      { id: 'b1', kind: 'site', value: 'example.com' },
      { id: 'b2', kind: 'site', value: 'EXAMPLE.com' },
      { id: 'b3', kind: 'app', value: 'example.com' },
    ],
  });
  assert.equal(state.profiles.length, 1);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.blocklist.length, 2);
});

test('caps are enforced, newest sessions kept', () => {
  const many = n => Array.from({ length: n }, (_, i) => i);
  const base = new Date(2026, 0, 1).getTime();
  const { state } = Core.normalizeState({
    profiles: many(30).map(i => ({ id: 'p' + i, name: 'P' + i })),
    tasks: many(600).map(i => ({ id: 't' + i, title: 'T' + i })),
    blocklist: many(600).map(i => ({ id: 'b' + i, kind: 'site', value: `site${i}.example.com` })),
    sessions: many(5200).map(i => session({
      id: 's' + i, startedAt: base + i * 3600000, endedAt: base + i * 3600000 + 1500000,
    })),
  });
  assert.equal(state.profiles.length, Core.CAPS.profiles);
  assert.equal(state.tasks.length, Core.CAPS.tasks);
  assert.equal(state.blocklist.length, Core.CAPS.blocklist);
  assert.equal(state.sessions.length, Core.CAPS.sessions);
  assert.equal(state.sessions[state.sessions.length - 1].id, 's5199');
});

test('profile numbers are clamped to their ranges', () => {
  const p = Core.normalizeProfile({
    id: 'p1', name: 'X', focusMin: 99999, shortMin: 0, longMin: -5,
    longEvery: 99, dailyGoalMin: 99999, volume: 500, sound: 'siren', ambient: 'ocean',
  });
  assert.equal(p.focusMin, 480);
  assert.equal(p.shortMin, 1);
  assert.equal(p.longMin, 1);
  assert.equal(p.longEvery, 12);
  assert.equal(p.dailyGoalMin, 1440);
  assert.equal(p.volume, 100);
  assert.equal(p.sound, 'chime');
  assert.equal(p.ambient, 'none');
});

test('session actual time cannot exceed wall clock or plan', () => {
  const s = Core.normalizeSession(session({ actualSec: 99999 }), new Set(), new Set());
  assert.ok(s.actualSec <= 1502);
  const dangling = Core.normalizeSession(session({ taskId: 'gone', profileId: 'gone' }), new Set(), new Set());
  assert.equal(dangling.taskId, null);
  assert.equal(dangling.profileId, null);
});

test('text is cleaned of control characters and capped', () => {
  const t = Core.normalizeTask({ id: 't1', title: 'a\u0000b\u001fc' + 'x'.repeat(300) });
  assert.ok(!/[\u0000-\u001f]/.test(t.title));
  assert.equal(t.title.length, Core.CAPS.taskTitle);
});

/* ---------- domain / app validation (injection surface) ---------- */
test('domains normalize from URLs and bare forms', () => {
  assert.equal(Core.normalizeDomain('Example.COM'), 'example.com');
  assert.equal(Core.normalizeDomain('https://www.Example.com/path?q=1#x'), 'www.example.com');
  assert.equal(Core.normalizeDomain('user@sub.example.co.uk:8080/x'), 'sub.example.co.uk');
  assert.equal(Core.normalizeDomain('example.com.'), 'example.com');
});

test('dangerous or invalid domains are rejected', () => {
  const bad = [
    '', ' ', 'localhost', 'foo.localhost', 'printer.local', '192.168.1.1',
    'example', 'exa mple.com', 'example.com\n0.0.0.0 bank.example',
    'example.com; rm -rf /', '$(reboot).com', '-example.com', 'example-.com',
    'example.c', 'example.123', 'a'.repeat(64) + '.com', 'exam_ple.com',
    'example..com', '.example.com', null, 42, {},
  ];
  for (const b of bad) assert.equal(Core.normalizeDomain(b), null, JSON.stringify(b));
});

test('app names reject command-line shapes', () => {
  assert.equal(Core.normalizeAppName('Chat app'), 'Chat app');
  for (const b of ['', 'app; rm', 'app | cat', '$(x)', '-rf', '../bin', 'a"b', "a'b", 'a`b`', 'a\\b', 'line\nbreak']) {
    assert.equal(Core.normalizeAppName(b), null, JSON.stringify(b));
  }
});

/* ---------- hosts snippet ---------- */
test('hosts snippet is sorted, deduped, www-aware, enabled sites only', () => {
  const list = [
    { id: '1', kind: 'site', value: 'zeta.example.com', enabled: true },
    { id: '2', kind: 'site', value: 'alpha.example.com', enabled: true },
    { id: '3', kind: 'site', value: 'www.alpha.example.com', enabled: true },
    { id: '4', kind: 'site', value: 'off.example.com', enabled: false },
    { id: '5', kind: 'app', value: 'Chat app', enabled: true },
    { id: '6', kind: 'site', value: 'evil.com\n0.0.0.0 x.example', enabled: true },
  ];
  const out = Core.hostsSnippet(list);
  assert.match(out, /never writes \/etc\/hosts/);
  assert.ok(out.includes('0.0.0.0 alpha.example.com\n'));
  assert.ok(out.includes('0.0.0.0 www.alpha.example.com\n'));
  assert.ok(!out.includes('off.example.com'));
  assert.ok(!out.includes('Chat'));
  assert.ok(!out.includes('evil'));
  const entries = out.split('\n').filter(l => l.startsWith('0.0.0.0 '));
  assert.deepEqual(entries, [...entries].sort());
  assert.equal(new Set(entries).size, entries.length);
  const noWww = Core.hostsSnippet(list, { includeWww: false });
  assert.ok(!noWww.includes('www.zeta'));
  assert.match(Core.hostsSnippet([]), /no enabled sites/);
});

/* ---------- timer phases ---------- */
test('phase cycle: focus, short breaks, long break every Nth', () => {
  const p = { ...Core.defaultProfile('p'), longEvery: 4 };
  assert.deepEqual(Core.nextPhase('focus', 1, p), { kind: 'short', cycleFocusDone: 1 });
  assert.deepEqual(Core.nextPhase('focus', 3, p), { kind: 'short', cycleFocusDone: 3 });
  assert.deepEqual(Core.nextPhase('focus', 4, p), { kind: 'long', cycleFocusDone: 0 });
  assert.deepEqual(Core.nextPhase('short', 2, p), { kind: 'focus', cycleFocusDone: 2 });
  assert.deepEqual(Core.nextPhase('long', 0, p), { kind: 'focus', cycleFocusDone: 0 });
});

test('clock and minute formatting', () => {
  assert.equal(Core.formatClock(1500), '25:00');
  assert.equal(Core.formatClock(61), '1:01');
  assert.equal(Core.formatClock(3661), '1:01:01');
  assert.equal(Core.formatClock(0), '0:00');
  assert.equal(Core.formatClock(-9), '0:00');
  assert.equal(Core.formatMinutes(1500), '25 min');
  assert.equal(Core.formatMinutes(5400), '1 h 30 min');
  assert.equal(Core.formatMinutes(7200), '2 h');
});

/* ---------- statistics & streaks ---------- */
test('stats count actual focus time, today, week, completion', () => {
  const now = new Date(2026, 0, 7, 18, 0).getTime(); // Wednesday
  const at = (d, h = 9) => new Date(2026, 0, d, h, 0).getTime();
  const sessions = [
    session({ id: 'a', startedAt: at(7), endedAt: at(7) + 1500000 }),
    session({ id: 'b', startedAt: at(7, 11), endedAt: at(7, 11) + 600000, actualSec: 600, completed: false }),
    session({ id: 'c', startedAt: at(5), endedAt: at(5) + 1500000 }),
    session({ id: 'd', kind: 'short', plannedSec: 300, actualSec: 300, startedAt: at(7, 10), endedAt: at(7, 10) + 300000 }),
    session({ id: 'e', startedAt: at(1) - 20 * 86400000, endedAt: at(1) - 20 * 86400000 + 1500000 }),
  ];
  const stats = Core.computeStats(sessions, now);
  assert.equal(stats.todayFocusSec, 2100);
  assert.equal(stats.weekFocusSec, 3600);
  assert.equal(stats.totalFocusSec, 5100);
  assert.equal(stats.focusCount, 4);
  assert.equal(stats.completedFocus, 3);
  assert.equal(stats.completionRate, 75);
  assert.equal(stats.breakSec, 300);
});

test('streak survives today-not-done-yet and counts longest run', () => {
  const at = d => new Date(2026, 0, d, 9, 0).getTime();
  const mk = (id, d, over = {}) => session({ id, startedAt: at(d), endedAt: at(d) + 1500000, ...over });
  const sessions = [mk('a', 1), mk('b', 2), mk('c', 3), mk('d', 5), mk('e', 6)];
  // Jan 7, nothing today: streak counts Jan 6+5.
  assert.deepEqual(Core.streaks(sessions, at(7)), { current: 2, longest: 3, activeDays: 5 });
  // Jan 6 evening: today counts.
  assert.equal(Core.streaks(sessions, at(6) + 3600000).current, 2);
  // A 10-minute unfinished session still makes an active day.
  const partial = [mk('x', 6, { completed: false, actualSec: 600 })];
  assert.equal(Core.streaks(partial, at(6)).current, 1);
  const tiny = [mk('y', 6, { completed: false, actualSec: 120 })];
  assert.equal(Core.streaks(tiny, at(6)).current, 0);
  assert.deepEqual(Core.streaks([], at(6)), { current: 0, longest: 0, activeDays: 0 });
});

test('daily series is ordered, zero-filled and focus-only', () => {
  const now = new Date(2026, 0, 7, 18, 0).getTime();
  const sessions = [
    session({ id: 'a', startedAt: new Date(2026, 0, 7, 9).getTime(), endedAt: new Date(2026, 0, 7, 9, 25).getTime() }),
    session({ id: 'b', kind: 'long', startedAt: new Date(2026, 0, 6, 9).getTime(), endedAt: new Date(2026, 0, 6, 9, 15).getTime(), actualSec: 900, plannedSec: 900 }),
  ];
  const series = Core.dailySeries(sessions, 7, now);
  assert.equal(series.length, 7);
  assert.equal(series[6].focusSec, 1500);
  assert.equal(series[5].focusSec, 0);
  assert.equal(series[0].key, '2026-01-01');
});

test('task progress counts completed pomodoros and all focus time', () => {
  const sessions = [
    session({ id: 'a', taskId: 't1' }),
    session({ id: 'b', taskId: 't1', actualSec: 600, completed: false }),
    session({ id: 'c', taskId: 't2' }),
    session({ id: 'd', taskId: 't1', kind: 'short', actualSec: 300, plannedSec: 300 }),
  ];
  assert.deepEqual(Core.taskProgress(sessions, 't1'), { pomodoros: 1, focusSec: 2100 });
});

/* ---------- export / import ---------- */
test('CSV escapes quotes and spreadsheet formulas', () => {
  const tasks = [{ id: 't1', title: '=SUM(A1:A9), "evil"' }];
  const csv = Core.sessionsCsv([session({ taskId: 't1' })], tasks, []);
  assert.ok(csv.startsWith('started_at,ended_at,kind,'));
  assert.ok(csv.includes(`"'=SUM(A1:A9), ""evil"""`));
  assert.ok(csv.endsWith('\r\n'));
  assert.equal(Core.csvCell('@cmd'), "'@cmd");
  assert.equal(Core.csvCell('plain'), 'plain');
});

test('JSON export round-trips through import validation', () => {
  const { state } = Core.normalizeState({
    profiles: [{ id: 'p1', name: 'Mine', focusMin: 40 }],
    tasks: [{ id: 't1', title: 'Task' }],
    sessions: [session({ profileId: 'p1', taskId: 't1' })],
    blocklist: [{ id: 'b1', kind: 'site', value: 'example.com' }],
  });
  const text = Core.exportJson(state, 0);
  const back = Core.parseStateJson(text);
  assert.equal(back.dropped, 0);
  assert.equal(back.state.profiles[0].focusMin, 40);
  assert.equal(back.state.sessions[0].taskId, 't1');
  assert.equal(back.state.blocklist[0].value, 'example.com');
});

test('import refuses empty, non-JSON, foreign and oversized files', () => {
  assert.throws(() => Core.parseStateJson(''), /empty/);
  assert.throws(() => Core.parseStateJson('{nope'), /not valid JSON/);
  assert.throws(() => Core.parseStateJson('{"hello":1}'), /does not contain/);
  assert.throws(() => Core.parseStateJson('x'.repeat(Core.CAPS.importBytes + 1)), /larger than 5 MB/);
});

test('task filtering by query and state', () => {
  const tasks = [
    { id: '1', title: 'Write report', notes: 'quarterly', done: false },
    { id: '2', title: 'Read book', notes: '', done: true },
  ];
  assert.equal(Core.filterTasks(tasks, 'report', 'all').length, 1);
  assert.equal(Core.filterTasks(tasks, 'QUARTERLY', 'all').length, 1);
  assert.equal(Core.filterTasks(tasks, '', 'open').length, 1);
  assert.equal(Core.filterTasks(tasks, '', 'done').length, 1);
});

test('generated ids are valid and unique in a burst', () => {
  const ids = new Set(Array.from({ length: 2000 }, () => Core.makeId('task')));
  assert.equal(ids.size, 2000);
  for (const id of ids) assert.ok(Core.isId(id));
});

/* Property-style fuzz: normalization output is always internally valid. */
test('fuzz: random garbage always normalizes to a valid state', () => {
  let seed = 1234567;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const junk = () => [null, 0, -1, 1e18, 'x', [], {}, true, NaN, 'a'.repeat(500)][Math.floor(rnd() * 10)];
  for (let round = 0; round < 300; round++) {
    const raw = {
      profiles: Array.from({ length: 6 }, () => ({ id: junk(), name: junk(), focusMin: junk(), sound: junk() })),
      tasks: Array.from({ length: 6 }, () => ({ id: junk(), title: junk(), estimate: junk() })),
      sessions: Array.from({ length: 6 }, () => ({ id: junk(), kind: junk(), startedAt: junk(), endedAt: junk(), plannedSec: junk(), actualSec: junk() })),
      blocklist: Array.from({ length: 6 }, () => ({ id: junk(), kind: junk(), value: junk() })),
      activeProfileId: junk(), settings: junk(),
    };
    const { state } = Core.normalizeState(raw);
    assert.ok(state.profiles.length >= 1 && state.profiles.length <= Core.CAPS.profiles);
    assert.ok(state.profiles.some(p => p.id === state.activeProfileId));
    for (const p of state.profiles) {
      assert.ok(p.focusMin >= 1 && p.focusMin <= 480);
      assert.ok(Core.SOUNDS.includes(p.sound));
    }
    for (const s of state.sessions) {
      assert.ok(Core.KINDS.includes(s.kind));
      assert.ok(s.endedAt >= s.startedAt && s.actualSec <= s.plannedSec + 2);
    }
    for (const b of state.blocklist) {
      if (b.kind === 'site') assert.equal(Core.normalizeDomain(b.value), b.value);
    }
    // Stats and exports must not throw on any normalized state.
    Core.computeStats(state.sessions);
    Core.sessionsCsv(state.sessions, state.tasks, state.profiles);
    Core.hostsSnippet(state.blocklist);
  }
});
