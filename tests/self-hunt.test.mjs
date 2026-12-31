import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const Core = require('../core.js');
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const session = (over = {}) => ({
  id: 's1', kind: 'focus', profileId: null, taskId: null,
  plannedSec: 1500, actualSec: 1500,
  startedAt: new Date(2026, 0, 5, 9, 0).getTime(),
  endedAt: new Date(2026, 0, 5, 9, 25).getTime(),
  completed: true, ...over,
});

test('over-limit import keeps the newest sessions, not the first slice', () => {
  const sessions = Array.from({ length: 12000 }, (_, i) => session({
    id: 's' + i, startedAt: i * 60000, endedAt: i * 60000 + 60000,
    plannedSec: 60, actualSec: 60,
  }));
  const { state } = Core.normalizeState({ profiles: Core.presetProfiles(), tasks: [], sessions, blocklist: [] });
  assert.equal(state.sessions.length, Core.CAPS.sessions);
  assert.equal(state.sessions[state.sessions.length - 1].id, 's11999');
});

test('unrepresentable timestamps are dropped so CSV/stats never throw', () => {
  const { state, dropped } = Core.normalizeState({
    profiles: Core.presetProfiles(), tasks: [],
    sessions: [session({ startedAt: 9e15, endedAt: 9e15 + 60000 }), session({ id: 'ok' })],
    blocklist: [],
  });
  assert.equal(state.sessions.length, 1);
  assert.ok(dropped >= 1);
  assert.doesNotThrow(() => Core.sessionsCsv(state.sessions, [], []));
  assert.doesNotThrow(() => Core.computeStats(state.sessions));
  const task = Core.normalizeTask({ id: 't1', title: 'X', createdAt: 9e15, done: true, completedAt: 9e15 });
  assert.equal(task.createdAt, 0);
  assert.equal(task.completedAt, null);
});

test('future-dated sessions do not inflate this week or streaks', () => {
  const now = new Date(2026, 0, 7, 18, 0).getTime();
  const future = session({
    startedAt: now + 30 * 86400000, endedAt: now + 30 * 86400000 + 3600000,
    plannedSec: 3600, actualSec: 3600,
  });
  const stats = Core.computeStats([future], now);
  assert.equal(stats.weekFocusSec, 0);
  assert.equal(stats.todayFocusSec, 0);
  assert.equal(stats.current, 0);
  assert.equal(stats.longest, 0);
  assert.equal(stats.activeDays, 0);
});

test('text caps slice by code point, never splitting a surrogate pair', () => {
  const title = Core.cleanText('a'.repeat(119) + '\u{1F600}\u{1F600}', Core.CAPS.taskTitle);
  assert.equal(Array.from(title).length, Core.CAPS.taskTitle);
  assert.ok(!/[\ud800-\udbff]$/.test(title));
  assert.ok(title.endsWith('\u{1F600}'));
});

test('import cap is a UTF-8 byte cap, not a character cap', () => {
  const text = JSON.stringify({
    profiles: [], tasks: [], sessions: [], pad: 'é'.repeat(2700000),
  });
  assert.ok(text.length < Core.CAPS.importBytes);
  assert.ok(Core.utf8Bytes(text) > Core.CAPS.importBytes);
  assert.throws(() => Core.parseStateJson(text), /larger than 5 MB/);
});

test('hosts snippet covers bare+www and never emits an over-long domain', () => {
  const out = Core.hostsSnippet([{ id: 'b1', kind: 'site', value: 'www.example.com', enabled: true }]);
  assert.ok(out.includes('0.0.0.0 example.com\n'));
  assert.ok(out.includes('0.0.0.0 www.example.com\n'));
  const long = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(57), 'com'].join('.');
  assert.equal(long.length, 253);
  const out2 = Core.hostsSnippet([{ id: 'b2', kind: 'site', value: long, enabled: true }]);
  for (const line of out2.split('\n').filter(l => l.startsWith('0.0.0.0 '))) {
    assert.ok(line.slice(8).length <= 253, line);
  }
  assert.ok(!out2.includes('www.' + long));
});

test('max-size state exports under the import cap and round-trips', () => {
  const now = Date.now();
  const state = Core.defaultState();
  state.tasks = Array.from({ length: Core.CAPS.tasks }, (_, i) => ({
    id: 'task-' + i, title: 'é'.repeat(120), notes: 'é'.repeat(1000),
    estimate: 99, done: false, createdAt: now, completedAt: null,
  }));
  state.sessions = Array.from({ length: Core.CAPS.sessions }, (_, i) => ({
    id: 'session-' + i, kind: 'focus', profileId: 'profile-default', taskId: 'task-1',
    plannedSec: 28800, actualSec: 28800, startedAt: now - i * 1000, endedAt: now, completed: true,
  }));
  state.blocklist = Array.from({ length: Core.CAPS.blocklist }, (_, i) => ({
    id: 'block-' + i, kind: 'site', value: 'a'.repeat(50) + i + '.example.com', enabled: true, createdAt: now,
  }));
  const text = Core.exportJson(state);
  assert.ok(Core.utf8Bytes(text) <= Core.CAPS.importBytes, 'export must not exceed own import cap');
  const back = Core.parseStateJson(text);
  assert.equal(back.state.tasks.length, Core.CAPS.tasks);
  assert.equal(back.state.sessions.length, Core.CAPS.sessions);
  assert.equal(back.state.blocklist.length, Core.CAPS.blocklist);
});

test('afterPack normalizes install permissions 755/644/755 (deb umask lesson)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arjo-focus-pack-'));
  try {
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'app.bin'), 'x');
    fs.writeFileSync(path.join(dir, 'sub', 'data.txt'), 'x');
    fs.chmodSync(dir, 0o2770);
    fs.chmodSync(path.join(dir, 'sub'), 0o770);
    fs.chmodSync(path.join(dir, 'app.bin'), 0o770);
    fs.chmodSync(path.join(dir, 'sub', 'data.txt'), 0o660);
    const afterPack = require('../scripts/after-pack.js').default;
    await afterPack({ appOutDir: dir });
    const mode = p => fs.statSync(p).mode & 0o777;
    assert.equal(mode(dir), 0o755);
    assert.equal(mode(path.join(dir, 'sub')), 0o755);
    assert.equal(mode(path.join(dir, 'app.bin')), 0o755);
    assert.equal(mode(path.join(dir, 'sub', 'data.txt')), 0o644);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('packaging wiring: afterPack, umask 022, lockfile, no escaping build files', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.build.afterPack, 'scripts/after-pack.js');
  assert.match(pkg.scripts['dist:linux'], /^umask 022 && electron-builder/);
  for (const file of pkg.build.files) {
    assert.ok(!file.startsWith('../'), `build file escapes package: ${file}`);
    assert.ok(fs.existsSync(path.join(root, file)), `build file exists: ${file}`);
  }
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].devDependencies.electron, pkg.devDependencies.electron);
  assert.ok(lock.packages['node_modules/electron'].version.startsWith('45.'));
  const ignore = read('.gitignore');
  for (const entry of ['node_modules/', 'dist/', '.env']) assert.ok(ignore.includes(entry), entry);
  assert.ok(!ignore.includes('package-lock'), 'lockfile must not be ignored');
});

test('main process: single instance, signals, export guards, notifications', () => {
  const main = read('main.js');
  assert.match(main, /requestSingleInstanceLock/);
  assert.match(main, /'SIGTERM'/);
  assert.match(main, /'SIGINT'/);
  assert.match(main, /backgroundThrottling:\s*false/);
  assert.match(main, /permission === 'notifications'/);
  assert.match(main, /isSymbolicLink/);
  assert.match(main, /nlink > 1/);
  assert.match(main, /open\(tmp, 'wx'/);
  assert.match(main, /createHash\('sha256'\)/);
  assert.match(main, /exportBusy/);
  assert.match(main, /closeDialogOpen/);
  for (const url of [
    'https://github.com/ARJ-CODEX', 'https://github.com/ARJ-CODEX/',
    'https://arj-apps.pages.dev', 'https://arj-apps.pages.dev/',
    'https://arj-donate.pages.dev', 'https://arj-donate.pages.dev/',
  ]) assert.ok(main.includes(`'${url}'`), url);
});

test('renderer: paused phase cannot be silently discarded', () => {
  const app = read('app.js');
  assert.match(app, /function timerInProgress\(\)/);
  // Every length/profile/import change guards on running OR paused.
  assert.ok((app.match(/timerInProgress\(\)/g) || []).length >= 10);
  assert.ok(!/if \(timer\.running\) \{ toast\('Pause or finish/.test(app));
  assert.match(app, /timer\.taskId = \$\('taskSelect'\)\.value/);
  assert.match(app, /profileId: timer\.profileId/);
  assert.match(app, /performance\.now\(\) \+ timer\.remainingSec/);
  assert.match(app, /setInterval\(step, 250\)/);
  assert.match(app, /Under 5 seconds, so nothing was recorded/);
  assert.match(app, /function commit\(before/);
  assert.match(app, /rolled back to the last saved data/);
  assert.match(app, /if \(modalResolve\) return Promise\.resolve\(false\)/);
  assert.match(app, /modalScrim'\)\.hidden \|\| \$\('drawer'\)\.classList\.contains\('open'\)/);
  assert.match(app, /Core\.utf8Bytes\(content\) > Core\.CAPS\.exportBytes/);
  assert.match(read('index.html'), /id="drawer"[^>]*inert/);
});

/* Regression: Chromium starts a quit on SIGTERM/SIGINT without calling
   Node signal handlers, so a running-timer close guard hung signal
   exit behind an unseen Stay/Exit dialog (probe-verified >8s hang).
   before-quit must confirm exit and arm a hard stop, while a plain
   window close while running must still ask. Loads the real main.js
   with a mocked electron module and drives its actual handlers. */
test('guard-armed quit: before-quit confirms exit, plain close still asks', async () => {
  const Module = require('node:module');
  const { pathToFileURL } = require('node:url');
  const appHandlers = {}; const ipc = {}; const signalHandlers = {};
  let win = null; let dialogCalls = 0; let quitCalls = 0; const exitCodes = [];
  class FakeWindow {
    constructor() {
      win = this; this.handlers = {};
      this.webContents = { on() {}, setWindowOpenHandler() {},
        session: { setPermissionRequestHandler() {} }, send() {} };
    }
    removeMenu() {} loadFile() {} isDestroyed() { return false; }
    on(ev, fn) { this.handlers[ev] = fn; }
    static getAllWindows() { return []; }
  }
  const electronMock = {
    app: { requestSingleInstanceLock: () => true, setPath() {},
      on: (ev, fn) => { appHandlers[ev] = fn; },
      whenReady: () => Promise.resolve(),
      quit: () => { quitCalls += 1; }, exit: code => { exitCodes.push(code); } },
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (ch, fn) => { ipc[ch] = fn; } },
    dialog: { showMessageBox: () => { dialogCalls += 1; return new Promise(() => {}); } },
    shell: { openExternal: async () => {} },
  };
  const origLoad = Module._load; const origOnce = process.once;
  const savedEnv = process.env.ARJO_FOCUS_SMOKE_SCREENSHOT;
  delete process.env.ARJO_FOCUS_SMOKE_SCREENSHOT;
  Module._load = function (req, ...rest) {
    if (req === 'electron') return electronMock;
    return origLoad.call(this, req, ...rest);
  };
  process.once = (sig, fn) => { signalHandlers[sig] = fn; return process; };
  try {
    delete require.cache[require.resolve('../main.js')];
    require('../main.js');
  } finally {
    Module._load = origLoad; process.once = origOnce;
    if (savedEnv !== undefined) process.env.ARJO_FOCUS_SMOKE_SCREENSHOT = savedEnv;
  }
  await new Promise(r => setImmediate(r)); // whenReady: registerIpc + createWindow
  assert.ok(win && win.handlers.close, 'window with close guard created');
  assert.equal(typeof appHandlers['before-quit'], 'function', 'before-quit handler registered');
  assert.equal(typeof signalHandlers.SIGTERM, 'function');
  assert.equal(typeof signalHandlers.SIGINT, 'function');
  // Arm the guard exactly as the renderer does when a timer starts.
  const indexUrl = pathToFileURL(path.join(root, 'index.html')).href;
  ipc['af:set-running']({ sender: win.webContents, senderFrame: { url: indexUrl } }, true);
  const closeEvent = () => ({ prevented: false, preventDefault() { this.prevented = true; } });
  // Plain close while running: guard asks (Stay/Exit), close prevented.
  const plain = closeEvent(); win.handlers.close(plain);
  assert.equal(plain.prevented, true, 'plain close while running is guarded');
  assert.equal(dialogCalls, 1);
  // Quit sequence (what Chromium starts on SIGTERM/SIGINT): before-quit
  // confirms exit and arms the hard stop; the next close passes.
  const timers = []; const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return { unref() {} }; };
  try { appHandlers['before-quit'](); } finally { globalThis.setTimeout = origSetTimeout; }
  const duringQuit = closeEvent(); win.handlers.close(duringQuit);
  assert.equal(duringQuit.prevented, false, 'close during quit is not blocked by the guard');
  assert.equal(dialogCalls, 1, 'no second dialog during quit');
  assert.equal(timers.length, 1, 'hard-stop timer armed');
  assert.ok(timers[0].ms <= 2000, 'hard stop within 2s');
  timers[0].fn();
  assert.deepEqual(exitCodes, [0], 'hard stop exits 0 if quit stalls');
  // Node signal handler (when it does fire) still quits promptly.
  signalHandlers.SIGTERM();
  assert.equal(quitCalls, 1);
});

/* Regression (reviewer DO NOT SEND, fresh2): recordSession() toasted a
   save failure, then finishPhase() in the same call stack unconditionally
   toasted success into the single toast element, so the failure was never
   seen and the in-memory-only session was silently lost on restart.
   These tests load the real app.js in a fake DOM with a throwing
   localStorage.setItem and assert the FINAL toast. */
class FakeEl {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {};
    this.style = {}; this.attrs = {}; this.listeners = {}; this._classes = new Set();
    this.textContent = ''; this.hidden = false; this.value = '';
    this.checked = false; this.disabled = false;
    this.classList = {
      add: (...c) => c.forEach(x => this._classes.add(x)),
      remove: (...c) => c.forEach(x => this._classes.delete(x)),
      contains: c => this._classes.has(c),
      toggle: (c, f) => {
        if (f === undefined) f = !this._classes.has(c);
        if (f) this._classes.add(c); else this._classes.delete(c);
        return f;
      },
    };
  }
  get className() { return [...this._classes].join(' '); }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get options() { return this.children; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  dispatch(ev, e = {}) {
    for (const fn of this.listeners[ev] || []) fn({ preventDefault() {}, target: this, ...e });
  }
  click() { this.dispatch('click'); }
  appendChild(c) { this.children.push(c); return c; }
  append(...cs) { this.children.push(...cs); }
  replaceChildren(...cs) { this.children = [...cs]; }
  remove() {}
  focus() {}
  select() {}
  contains() { return false; }
  querySelectorAll() { return []; }
  getContext() {
    return new Proxy({}, {
      get: (t, p) => (p in t ? t[p] : () => {}),
      set: (t, p, v) => { t[p] = v; return true; },
    });
  }
}

function bootRenderer({ failSave = false, notification = undefined } = {}) {
  const byId = new Map();
  const tabs = ['focus', 'short', 'long'].map(p => {
    const e = new FakeEl('button'); e.dataset.phase = p; return e;
  });
  const navs = ['focus', 'tasks', 'blocklist', 'stats', 'profiles', 'guide'].map(v => {
    const e = new FakeEl('button'); e.dataset.view = v; return e;
  });
  const store = new Map();
  const intervals = [];
  let perf = 1000000;
  const document = {
    title: '', activeElement: null, body: new FakeEl('body'),
    getElementById(id) {
      if (!byId.has(id)) {
        const e = new FakeEl('div');
        if (id === 'modalScrim') e.hidden = true;
        byId.set(id, e);
      }
      return byId.get(id);
    },
    createElement: tag => new FakeEl(tag),
    querySelectorAll: sel => (sel === '.phase-tab' ? tabs : sel === '.nav-item' ? navs : []),
    addEventListener() {},
    execCommand: () => true,
  };
  const sandbox = {
    console, document, ArjoFocusCore: Core, Notification: notification,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        if (failSave) throw new Error('QuotaExceededError');
        store.set(k, String(v));
      },
      removeItem: k => store.delete(k),
    },
    performance: { now: () => perf },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => ({ unref() {} }),
    clearTimeout: () => {},
    setInterval: fn => { intervals.push(fn); return intervals.length; },
    clearInterval: () => {},
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('app.js'), sandbox, { filename: 'app.js' });
  return {
    byId, store, sandbox,
    advance: ms => { perf += ms; },
    runIntervals: () => { for (const fn of [...intervals]) fn(); },
    toast: () => byId.get('toast').textContent,
  };
}

test('session-finish save failure is the final toast, not overwritten by success (skip)', () => {
  const h = bootRenderer({ failSave: true });
  h.byId.get('startPauseBtn').click();
  h.advance(10000);
  h.byId.get('skipBtn').click();
  assert.match(h.toast(), /saving failed/);
  assert.match(h.toast(), /Export a JSON backup from Statistics now/);
  assert.doesNotMatch(h.toast(), /time spent was recorded/);
  assert.equal(h.sandbox.__arjoFocus.counts().sessions, 1, 'session kept in memory');
  assert.equal(h.store.size, 0, 'nothing was persisted');
});

test('session-finish save failure is the final toast, not overwritten by success (complete)', () => {
  const h = bootRenderer({ failSave: true });
  h.byId.get('startPauseBtn').click();
  h.advance(25 * 60 * 1000 + 1000); // past the 25-minute focus phase
  h.runIntervals(); // interval fallback drives finishPhase(true)
  assert.match(h.toast(), /Focus complete, but saving failed/);
  assert.match(h.toast(), /Export a JSON backup from Statistics now/);
  assert.doesNotMatch(h.toast(), /Next:/);
  assert.equal(h.sandbox.__arjoFocus.counts().sessions, 1, 'session kept in memory');
  assert.equal(h.store.size, 0, 'nothing was persisted');
});

test('session finish with a working save still toasts recorded and persists', () => {
  const h = bootRenderer({ failSave: false });
  h.byId.get('startPauseBtn').click();
  h.advance(10000);
  h.byId.get('skipBtn').click();
  assert.match(h.toast(), /time spent was recorded/);
  assert.doesNotMatch(h.toast(), /saving failed/);
  assert.equal(JSON.parse(h.store.get('arjo-focus-v1')).sessions.length, 1);
});

test('under-5s skip after an earlier failed save does not claim a session save failure', () => {
  const h = bootRenderer({ failSave: true });
  // Earlier unrelated failed commit leaves saveFailed set.
  const tick = h.byId.get('tickCheck');
  tick.checked = true;
  tick.dispatch('change');
  assert.match(h.toast(), /rolled back/);
  h.byId.get('startPauseBtn').click();
  h.advance(2000);
  h.byId.get('skipBtn').click();
  assert.match(h.toast(), /Under 5 seconds, so nothing was recorded/);
  assert.doesNotMatch(h.toast(), /saving failed/);
});

test('notification-denied save failure is not overwritten by the stay-off toast', async () => {
  const notification = {
    permission: 'default',
    requestPermission: async () => 'denied',
  };
  const h = bootRenderer({ failSave: true, notification });
  const check = h.byId.get('notifyCheck');
  check.checked = true;
  check.dispatch('change');
  await new Promise(r => setImmediate(r));
  assert.match(h.toast(), /saving failed/);
  assert.match(h.toast(), /Export a JSON backup/);
});
