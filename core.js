'use strict';
/* ARJO Focus core logic. Owner: A.R.J.
   Pure, dependency-free logic shared by the renderer and the test suite.
   No DOM, no filesystem, no network. In particular nothing here ever
   writes /etc/hosts: the blocklist only produces a preview snippet the
   user may copy and apply manually. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArjoFocusCore = api;
})(typeof self !== 'undefined' ? self : this, function () {

  const CAPS = Object.freeze({
    profiles: 20, tasks: 500, sessions: 5000, blocklist: 500,
    profileName: 60, taskTitle: 120, taskNotes: 1000, blockValue: 253,
    importBytes: 5 * 1024 * 1024, exportBytes: 5 * 1024 * 1024,
  });
  const LIMITS = Object.freeze({
    focusMin: [1, 480], shortMin: [1, 120], longMin: [1, 240],
    longEvery: [2, 12], dailyGoalMin: [0, 1440], volume: [0, 100],
    estimate: [1, 99], customMin: [1, 480],
  });
  const SOUNDS = Object.freeze(['chime', 'bell', 'soft', 'none']);
  const AMBIENT = Object.freeze(['none', 'rain', 'brown']);
  const KINDS = Object.freeze(['focus', 'short', 'long']);
  const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

  const clampInt = (v, lo, hi, fallback) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, Math.round(n)));
  };
  // Slice by code point so a cap can never split a surrogate pair and
  // leave a lone surrogate in stored/exported text.
  const cleanText = (v, max) => (typeof v === 'string'
    ? Array.from(v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()).slice(0, max).join('')
    : '');
  // Byte length, not UTF-16 code units: caps are byte caps.
  const utf8Bytes = v => (typeof TextEncoder === 'function'
    ? new TextEncoder().encode(v).length
    : unescape(encodeURIComponent(v)).length);
  // Largest timestamp a Date can represent usefully (9999-12-31 UTC).
  // Anything beyond makes toISOString()/date keys throw or go NaN.
  const MAX_TS = 253402300799999;
  const cleanTs = v => (Number.isFinite(v) && v >= 0 && v <= MAX_TS ? Math.floor(v) : null);
  const isId = v => typeof v === 'string' && ID_RE.test(v);
  let idCounter = 0;
  function makeId(prefix, now) {
    idCounter = (idCounter + 1) % 1000000;
    const t = Number.isFinite(now) ? Math.floor(now) : Date.now();
    return `${prefix}-${t.toString(36)}-${idCounter.toString(36)}-${Math.floor(Math.random() * 0xffffff).toString(36)}`;
  }

  function defaultProfile(id) {
    return {
      id: id || 'profile-default', name: 'Classic Pomodoro',
      focusMin: 25, shortMin: 5, longMin: 15, longEvery: 4,
      dailyGoalMin: 100, autoBreak: false, autoFocus: false,
      sound: 'chime', volume: 70, ambient: 'none',
    };
  }
  function presetProfiles() {
    return [
      defaultProfile('profile-default'),
      { ...defaultProfile('profile-deep'), name: 'Deep Work', focusMin: 50, shortMin: 10, longMin: 30, longEvery: 3, dailyGoalMin: 200 },
      { ...defaultProfile('profile-sprint'), name: 'Sprint', focusMin: 15, shortMin: 3, longMin: 10, longEvery: 4, dailyGoalMin: 60 },
      { ...defaultProfile('profile-study'), name: 'Study 90', focusMin: 90, shortMin: 15, longMin: 30, longEvery: 2, dailyGoalMin: 180 },
    ];
  }
  function normalizeProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !isId(raw.id)) return null;
    const d = defaultProfile(raw.id);
    const name = cleanText(raw.name, CAPS.profileName);
    return {
      id: raw.id,
      name: name || d.name,
      focusMin: clampInt(raw.focusMin, ...LIMITS.focusMin, d.focusMin),
      shortMin: clampInt(raw.shortMin, ...LIMITS.shortMin, d.shortMin),
      longMin: clampInt(raw.longMin, ...LIMITS.longMin, d.longMin),
      longEvery: clampInt(raw.longEvery, ...LIMITS.longEvery, d.longEvery),
      dailyGoalMin: clampInt(raw.dailyGoalMin, ...LIMITS.dailyGoalMin, d.dailyGoalMin),
      autoBreak: raw.autoBreak === true,
      autoFocus: raw.autoFocus === true,
      sound: SOUNDS.includes(raw.sound) ? raw.sound : d.sound,
      volume: clampInt(raw.volume, ...LIMITS.volume, d.volume),
      ambient: AMBIENT.includes(raw.ambient) ? raw.ambient : 'none',
    };
  }
  function normalizeTask(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !isId(raw.id)) return null;
    const title = cleanText(raw.title, CAPS.taskTitle);
    if (!title) return null;
    const createdAt = cleanTs(raw.createdAt) ?? 0;
    const done = raw.done === true;
    return {
      id: raw.id, title,
      notes: cleanText(raw.notes, CAPS.taskNotes),
      estimate: clampInt(raw.estimate, ...LIMITS.estimate, 1),
      done, createdAt,
      completedAt: done ? cleanTs(raw.completedAt) : null,
    };
  }
  function normalizeSession(raw, taskIds, profileIds) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !isId(raw.id)) return null;
    if (!KINDS.includes(raw.kind)) return null;
    const startedAt = cleanTs(Number(raw.startedAt));
    const endedAt = cleanTs(Number(raw.endedAt));
    if (startedAt === null || endedAt === null || endedAt < startedAt) return null;
    const plannedSec = clampInt(raw.plannedSec, 1, 480 * 60, 0);
    if (!plannedSec) return null;
    const wallSec = Math.floor((endedAt - startedAt) / 1000);
    // Actual time can never exceed the wall-clock span (+2s clock slack)
    // nor the planned length by more than that slack.
    const actualSec = Math.min(
      clampInt(raw.actualSec, 0, 480 * 60, 0),
      wallSec + 2, plannedSec + 2);
    return {
      id: raw.id, kind: raw.kind,
      profileId: profileIds && profileIds.has(raw.profileId) ? raw.profileId : null,
      taskId: taskIds && taskIds.has(raw.taskId) ? raw.taskId : null,
      plannedSec, actualSec,
      startedAt: Math.floor(startedAt), endedAt: Math.floor(endedAt),
      completed: raw.completed === true,
    };
  }

  /* Domain validation. Accepts a bare domain or a pasted URL and returns
     the bare lower-case domain, or null. Rejects IPs, localhost, shell
     metacharacters, whitespace/newline injection and label abuse, so a
     blocklist entry can never smuggle extra lines into a hosts snippet. */
  function normalizeDomain(input) {
    if (typeof input !== 'string') return null;
    let s = input.trim().toLowerCase();
    if (!s || s.length > CAPS.blockValue + 64) return null;
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');       // strip scheme
    s = s.split(/[/?#]/)[0];                              // strip path/query
    s = s.split('@').pop();                               // strip userinfo
    s = s.replace(/:\d+$/, '');                           // strip port
    s = s.replace(/\.$/, '');                             // trailing dot
    if (!s || s.length > CAPS.blockValue) return null;
    if (s === 'localhost' || s.endsWith('.localhost') || s.endsWith('.local') || s.endsWith('.internal')) return null;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return null;   // no raw IPs
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s)) return null;
    const labels = s.split('.');
    if (labels.some(l => l.length < 1 || l.length > 63)) return null;
    const tld = labels[labels.length - 1];
    if (!/^[a-z]{2,}$/.test(tld) && !/^xn--[a-z0-9-]+$/.test(tld)) return null;
    return s;
  }
  /* App entries are a stored list only (never enforced by killing or
     launching anything). Reject anything that could be a command line. */
  function normalizeAppName(input) {
    if (typeof input !== 'string') return null;
    if (/[\u0000-\u001f\u007f]/.test(input)) return null;
    const s = input.trim().replace(/\s+/g, ' ');
    if (!s || s.length > 120) return null;
    if (/[\u0000-\u001f\u007f;|&$`\\<>\n\r"']/.test(s)) return null;
    if (s.startsWith('-') || s.includes('..')) return null;
    return s;
  }
  function normalizeBlockEntry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !isId(raw.id)) return null;
    if (raw.kind !== 'site' && raw.kind !== 'app') return null;
    const value = raw.kind === 'site' ? normalizeDomain(raw.value) : normalizeAppName(raw.value);
    if (!value) return null;
    return {
      id: raw.id, kind: raw.kind, value,
      enabled: raw.enabled !== false,
      createdAt: cleanTs(raw.createdAt) ?? 0,
    };
  }

  function dedupeById(list) {
    const seen = new Set(); const out = [];
    for (const item of list) {
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id); out.push(item);
    }
    return out;
  }

  function defaultState() {
    const profiles = presetProfiles();
    return {
      version: 1, profiles, activeProfileId: profiles[0].id,
      tasks: [], sessions: [], blocklist: [],
      settings: { notifications: false, tickSound: false },
    };
  }

  /* Corrupt-data recovery: never throws. Salvages every valid entry,
     drops the rest, enforces caps (newest sessions kept), guarantees at
     least one profile and a valid active profile. `recovered` reports
     whether anything had to be repaired so the UI can say so honestly. */
  function normalizeState(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { state: base, recovered: raw != null, dropped: 0 };
    }
    let dropped = 0;
    const take = (list, fn, cap) => {
      if (!Array.isArray(list)) { if (list != null) dropped++; return []; }
      const mapped = list.map(fn);
      dropped += mapped.filter(x => x === null).length;
      const clean = dedupeById(mapped.filter(Boolean));
      dropped += mapped.filter(Boolean).length - clean.length;
      if (clean.length > cap) dropped += clean.length - cap;
      return clean.slice(0, cap);
    };
    let profiles = take(raw.profiles, normalizeProfile, CAPS.profiles);
    if (!profiles.length) { profiles = base.profiles; dropped++; }
    const profileIds = new Set(profiles.map(p => p.id));
    const tasks = take(raw.tasks, normalizeTask, CAPS.tasks);
    const taskIds = new Set(tasks.map(t => t.id));
    // No pre-cap before sorting: slicing first would drop the newest
    // sessions of an over-limit import before they can be kept.
    let sessions = take(raw.sessions, s => normalizeSession(s, taskIds, profileIds), Infinity);
    sessions.sort((a, b) => a.startedAt - b.startedAt);
    if (sessions.length > CAPS.sessions) {
      dropped += sessions.length - CAPS.sessions;
      sessions = sessions.slice(sessions.length - CAPS.sessions);
    }
    let blocklist = take(raw.blocklist, normalizeBlockEntry, CAPS.blocklist);
    // One entry per kind+value, case-insensitively.
    const seenBlock = new Set();
    blocklist = blocklist.filter(b => {
      const k = `${b.kind}:${b.value.toLowerCase()}`;
      if (seenBlock.has(k)) { dropped++; return false; }
      seenBlock.add(k); return true;
    });
    const settings = (raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings))
      ? { notifications: raw.settings.notifications === true, tickSound: raw.settings.tickSound === true }
      : { ...base.settings };
    const state = {
      version: 1, profiles,
      activeProfileId: profileIds.has(raw.activeProfileId) ? raw.activeProfileId : profiles[0].id,
      tasks, sessions, blocklist, settings,
    };
    return { state, recovered: dropped > 0, dropped };
  }

  function parseStateJson(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('The file is empty.');
    if (utf8Bytes(text) > CAPS.importBytes) throw new Error('The file is larger than 5 MB and was refused.');
    let raw;
    try { raw = JSON.parse(text); } catch { throw new Error('The file is not valid JSON.'); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The file does not contain an ARJO Focus backup.');
    if (!Array.isArray(raw.profiles) && !Array.isArray(raw.tasks) && !Array.isArray(raw.sessions)) {
      throw new Error('The file does not contain an ARJO Focus backup.');
    }
    return normalizeState(raw);
  }

  /* ---- Timer / phase logic ---- */
  function phaseMinutes(profile, kind) {
    if (kind === 'short') return profile.shortMin;
    if (kind === 'long') return profile.longMin;
    return profile.focusMin;
  }
  /* After a phase ends: focus -> short, or long every Nth focus;
     any break -> focus. cycleFocusDone counts focus phases already
     completed in this cycle including the one that just ended. */
  function nextPhase(kind, cycleFocusDone, profile) {
    if (kind !== 'focus') return { kind: 'focus', cycleFocusDone: cycleFocusDone % profile.longEvery };
    const done = Math.max(1, Math.floor(cycleFocusDone) || 1);
    if (done >= profile.longEvery) return { kind: 'long', cycleFocusDone: 0 };
    return { kind: 'short', cycleFocusDone: done };
  }
  function formatClock(totalSec) {
    const s = Math.max(0, Math.ceil(Number(totalSec) || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    return `${h > 0 ? h + ':' : ''}${mm}:${String(sec).padStart(2, '0')}`;
  }
  function formatMinutes(totalSec) {
    const min = Math.round((Number(totalSec) || 0) / 60);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }

  /* ---- Dates & statistics (local calendar days) ---- */
  function dateKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function dayStart(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDays(ts, n) { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); }

  function focusSecondsOn(sessions, key) {
    let total = 0;
    for (const s of sessions) if (s.kind === 'focus' && dateKey(s.startedAt) === key) total += s.actualSec;
    return total;
  }
  function dailySeries(sessions, days, now) {
    const count = clampInt(days, 1, 366, 14);
    const out = [];
    const today = dayStart(now == null ? Date.now() : now);
    const byDay = new Map();
    for (const s of sessions) {
      if (s.kind !== 'focus') continue;
      const k = dateKey(s.startedAt);
      byDay.set(k, (byDay.get(k) || 0) + s.actualSec);
    }
    for (let i = count - 1; i >= 0; i--) {
      const ts = addDays(today, -i);
      const key = dateKey(ts);
      out.push({ key, ts, focusSec: byDay.get(key) || 0 });
    }
    return out;
  }
  /* A streak day needs at least one completed focus session or 10 focus
     minutes. Current streak survives "today not done yet" by counting
     from yesterday in that case. */
  function streaks(sessions, now) {
    const active = new Set();
    const secByDay = new Map();
    for (const s of sessions) {
      if (s.kind !== 'focus') continue;
      const k = dateKey(s.startedAt);
      secByDay.set(k, (secByDay.get(k) || 0) + s.actualSec);
      if (s.completed) active.add(k);
    }
    for (const [k, sec] of secByDay) if (sec >= 600) active.add(k);
    const today = dayStart(now == null ? Date.now() : now);
    // Future-dated days (import or a wrong clock) are not streak days yet.
    for (const k of [...active]) if (k > dateKey(today)) active.delete(k);
    if (!active.size) return { current: 0, longest: 0, activeDays: 0 };
    let cursor = active.has(dateKey(today)) ? today : addDays(today, -1);
    let current = 0;
    while (active.has(dateKey(cursor))) { current++; cursor = addDays(cursor, -1); }
    const sorted = [...active].sort();
    let longest = 1, run = 1;
    for (let i = 1; i < sorted.length; i++) {
      const prev = new Date(sorted[i - 1] + 'T12:00:00').getTime();
      const cur = new Date(sorted[i] + 'T12:00:00').getTime();
      run = dateKey(addDays(prev, 1)) === sorted[i] && cur > prev ? run + 1 : 1;
      if (run > longest) longest = run;
    }
    return { current, longest, activeDays: active.size };
  }
  function computeStats(sessions, now) {
    const at = now == null ? Date.now() : now;
    const todayKey = dateKey(at);
    const weekStart = dayStart(addDays(at, -6));
    let totalFocusSec = 0, todayFocusSec = 0, weekFocusSec = 0;
    let focusCount = 0, completedFocus = 0, breakSec = 0;
    for (const s of sessions) {
      if (s.kind === 'focus') {
        totalFocusSec += s.actualSec; focusCount++;
        if (s.completed) completedFocus++;
        if (dateKey(s.startedAt) === todayKey) todayFocusSec += s.actualSec;
        if (s.startedAt >= weekStart && s.startedAt < addDays(dayStart(at), 1)) weekFocusSec += s.actualSec;
      } else breakSec += s.actualSec;
    }
    return {
      totalFocusSec, todayFocusSec, weekFocusSec, breakSec,
      focusCount, completedFocus,
      completionRate: focusCount ? Math.round((completedFocus / focusCount) * 100) : 0,
      avgFocusSec: focusCount ? Math.round(totalFocusSec / focusCount) : 0,
      ...streaks(sessions, at),
    };
  }
  function taskProgress(sessions, taskId) {
    let pomodoros = 0, focusSec = 0;
    for (const s of sessions) {
      if (s.taskId === taskId && s.kind === 'focus') {
        focusSec += s.actualSec;
        if (s.completed) pomodoros++;
      }
    }
    return { pomodoros, focusSec };
  }

  /* ---- Blocklist hosts snippet (preview / copy only) ---- */
  function hostsSnippet(blocklist, options) {
    const includeWww = !options || options.includeWww !== false;
    const domains = new Set();
    for (const b of blocklist || []) {
      if (!b || b.kind !== 'site' || b.enabled === false) continue;
      const d = normalizeDomain(b.value);
      if (!d) continue;
      domains.add(d);
      if (includeWww) {
        // Cover both forms: entering www.example.com must also cover the
        // bare domain, and a www. variant must stay a valid domain length.
        const bare = d.startsWith('www.') ? d.slice(4) : d;
        if (bare.includes('.')) domains.add(bare);
        if (!d.startsWith('www.') && d.length + 4 <= CAPS.blockValue) domains.add('www.' + d);
      }
    }
    const lines = [
      '# ARJO Focus blocklist snippet',
      '# Preview only: ARJO Focus never writes /etc/hosts.',
      '# To use it, paste these lines into /etc/hosts yourself,',
      '# then remove them again when you want the sites back.',
    ];
    for (const d of [...domains].sort()) lines.push(`0.0.0.0 ${d}`);
    if (!domains.size) lines.push('# (no enabled sites in the blocklist)');
    return lines.join('\n') + '\n';
  }

  /* ---- Export ---- */
  const csvCell = v => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula guard
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  function sessionsCsv(sessions, tasks, profiles) {
    const taskName = new Map((tasks || []).map(t => [t.id, t.title]));
    const profileName = new Map((profiles || []).map(p => [p.id, p.name]));
    const rows = [['started_at', 'ended_at', 'kind', 'planned_minutes', 'actual_minutes', 'completed', 'task', 'profile']];
    const sorted = [...(sessions || [])].sort((a, b) => a.startedAt - b.startedAt);
    for (const s of sorted) {
      rows.push([
        new Date(s.startedAt).toISOString(), new Date(s.endedAt).toISOString(), s.kind,
        (s.plannedSec / 60).toFixed(2), (s.actualSec / 60).toFixed(2),
        s.completed ? 'yes' : 'no',
        s.taskId ? (taskName.get(s.taskId) || '') : '',
        s.profileId ? (profileName.get(s.profileId) || '') : '',
      ]);
    }
    return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function exportJson(state, now) {
    return JSON.stringify({
      app: 'ARJO Focus', version: 1,
      exportedAt: new Date(now == null ? Date.now() : now).toISOString(),
      profiles: state.profiles, activeProfileId: state.activeProfileId,
      tasks: state.tasks, sessions: state.sessions,
      blocklist: state.blocklist, settings: state.settings,
    }, null, 2) + '\n';
  }

  function filterTasks(tasks, query, filter) {
    const q = cleanText(query, 120).toLowerCase();
    return (tasks || []).filter(t => {
      if (filter === 'open' && t.done) return false;
      if (filter === 'done' && !t.done) return false;
      if (q && !(t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q))) return false;
      return true;
    });
  }

  return {
    CAPS, LIMITS, SOUNDS, AMBIENT, KINDS,
    clampInt, cleanText, utf8Bytes, isId, makeId,
    defaultProfile, presetProfiles, normalizeProfile, normalizeTask,
    normalizeSession, normalizeDomain, normalizeAppName, normalizeBlockEntry,
    defaultState, normalizeState, parseStateJson,
    phaseMinutes, nextPhase, formatClock, formatMinutes,
    dateKey, dayStart, addDays, focusSecondsOn, dailySeries, streaks,
    computeStats, taskProgress, hostsSnippet, csvCell, sessionsCsv,
    exportJson, filterTasks,
  };
});
