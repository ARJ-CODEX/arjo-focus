'use strict';
/* ARJO Focus renderer. Owner: A.R.J.
   Local-only state with backup + corrupt-data recovery, honest save
   reporting (success is shown only after a verified write), WebAudio
   sounds, and a blocklist that is preview/copy only. */
(function () {
  const Core = window.ArjoFocusCore;
  const $ = id => document.getElementById(id);
  const STORE_KEY = 'arjo-focus-v1';
  const BACKUP_KEY = 'arjo-focus-v1-backup';

  /* ---------- state load / save ---------- */
  let state;
  let loadNotice = '';
  function loadState() {
    let rawText = null;
    try { rawText = localStorage.getItem(STORE_KEY); } catch { /* storage unavailable */ }
    if (rawText) {
      try {
        const { state: s, recovered, dropped } = Core.normalizeState(JSON.parse(rawText));
        if (recovered) loadNotice = `Stored data needed repair: ${dropped} invalid entr${dropped === 1 ? 'y was' : 'ies were'} dropped and everything valid was kept.`;
        return s;
      } catch {
        // Primary copy is corrupt: try the backup before giving up.
        try {
          const backup = localStorage.getItem(BACKUP_KEY);
          if (backup) {
            const { state: s } = Core.normalizeState(JSON.parse(backup));
            loadNotice = 'The main saved data was damaged, so ARJO Focus restored the backup copy. Recent changes after that backup may be missing.';
            return s;
          }
        } catch { /* fall through */ }
        loadNotice = 'Saved data was damaged beyond recovery, so ARJO Focus started fresh with the built-in profiles. Export a JSON backup regularly to protect your history.';
        return Core.defaultState();
      }
    }
    return Core.defaultState();
  }
  state = loadState();

  let saveFailed = false;
  function save(showError) {
    const text = JSON.stringify(state);
    try {
      const previous = localStorage.getItem(STORE_KEY);
      if (previous && previous !== text) {
        try { JSON.parse(previous); localStorage.setItem(BACKUP_KEY, previous); } catch { /* keep older backup */ }
      }
      localStorage.setItem(STORE_KEY, text);
      if (localStorage.getItem(STORE_KEY) !== text) throw new Error('read-back mismatch');
      saveFailed = false;
      return true;
    } catch (e) {
      saveFailed = true;
      if (showError !== false) toast('Could not save: storage is full or unavailable. Export a JSON backup now so nothing is lost.');
      return false;
    }
  }

  /* Snapshot/rollback: a mutation whose save fails must not stay on
     screen as if it were stored. commit() restores the pre-mutation
     state and re-renders when the write did not verify. */
  function snapshot() { return JSON.stringify(state); }
  function commit(before, successMessage) {
    if (save()) { if (successMessage) toast(successMessage); return true; }
    try { state = JSON.parse(before); } catch { /* keep current */ }
    renderAll();
    toast('Could not save, so the change was rolled back to the last saved data. Export a JSON backup from Statistics.');
    return false;
  }

  /* ---------- helpers ---------- */
  let toastTimer = null;
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
  }
  function activeProfile() {
    return state.profiles.find(p => p.id === state.activeProfileId) || state.profiles[0];
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(label, className, onClick) {
    const b = el('button', className || 'btn small', label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  /* Confirm modal: resolves true/false, focus-trapped loosely, Esc cancels. */
  let modalResolve = null;
  function confirmDialog(title, body, confirmLabel) {
    if (modalResolve) return Promise.resolve(false); // one dialog at a time
    return new Promise(resolve => {
      modalResolve = resolve;
      $('modalTitle').textContent = title;
      $('modalBody').textContent = body;
      $('modalConfirm').textContent = confirmLabel || 'Confirm';
      $('modalScrim').hidden = false;
      $('modalCancel').focus();
    });
  }
  function closeModal(result) {
    $('modalScrim').hidden = true;
    if (modalResolve) { const r = modalResolve; modalResolve = null; r(result); }
  }
  $('modalCancel').addEventListener('click', () => closeModal(false));
  $('modalConfirm').addEventListener('click', () => closeModal(true));
  $('modalScrim').addEventListener('click', e => { if (e.target === $('modalScrim')) closeModal(false); });

  /* ---------- navigation / drawer ---------- */
  const VIEWS = ['focus', 'tasks', 'blocklist', 'stats', 'profiles', 'guide'];
  let currentView = 'focus';
  function showView(view) {
    if (!VIEWS.includes(view)) return;
    currentView = view;
    for (const v of VIEWS) $('view-' + v).hidden = v !== view;
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('is-active', b.dataset.view === view));
    if (view === 'stats') renderStats();
    if (view === 'blocklist') renderBlocklist();
    closeDrawer();
  }
  function openDrawer() {
    $('drawer').classList.add('open');
    $('drawer').removeAttribute('inert');
    $('drawer').setAttribute('aria-hidden', 'false');
    $('scrim').hidden = false;
    $('menuBtn').setAttribute('aria-expanded', 'true');
    $('drawerClose').focus();
  }
  function closeDrawer() {
    if (!$('drawer').classList.contains('open')) return;
    $('drawer').classList.remove('open');
    $('drawer').setAttribute('inert', '');
    if ($('drawer').contains(document.activeElement)) $('menuBtn').focus();
    $('drawer').setAttribute('aria-hidden', 'true');
    $('scrim').hidden = true;
    $('menuBtn').setAttribute('aria-expanded', 'false');
  }
  $('menuBtn').addEventListener('click', openDrawer);
  $('drawerClose').addEventListener('click', closeDrawer);
  $('scrim').addEventListener('click', closeDrawer);
  document.querySelectorAll('.nav-item').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));

  /* ---------- sound (WebAudio, generated locally) ---------- */
  let audioCtx = null;
  let ambientNodes = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function tone(freq, startIn, dur, gainPeak, type) {
    const ctx = ensureAudio(); if (!ctx) return false;
    const t0 = ctx.currentTime + startIn;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak), t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
    return true;
  }
  function playSound(kind, volume) {
    if (kind === 'none' || volume <= 0) return;
    const v = (volume / 100) * 0.5;
    if (kind === 'bell') { tone(880, 0, 1.6, v); tone(1318, 0, 1.1, v * 0.5); tone(880, 0.55, 1.4, v * 0.8); }
    else if (kind === 'soft') { tone(523.25, 0, 0.9, v * 0.7); tone(783.99, 0.28, 1.0, v * 0.6); }
    else { tone(659.25, 0, 0.7, v); tone(880, 0.22, 0.7, v); tone(1318.5, 0.44, 1.0, v * 0.9); }
  }
  function startAmbient(kind, volume) {
    stopAmbient();
    if (kind === 'none' || volume <= 0) return;
    const ctx = ensureAudio(); if (!ctx) return;
    const seconds = 4;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      if (kind === 'brown') { last = (last + 0.02 * white) / 1.02; data[i] = last * 3.2; }
      else data[i] = white * 0.55;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer; source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = kind === 'rain' ? 'bandpass' : 'lowpass';
    filter.frequency.value = kind === 'rain' ? 1400 : 420;
    const gain = ctx.createGain();
    gain.gain.value = (volume / 100) * (kind === 'rain' ? 0.10 : 0.16);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start();
    ambientNodes = { source, gain };
  }
  function stopAmbient() {
    if (!ambientNodes) return;
    try { ambientNodes.source.stop(); } catch { /* already stopped */ }
    try { ambientNodes.source.disconnect(); ambientNodes.gain.disconnect(); } catch { /* noop */ }
    ambientNodes = null;
  }
  function notify(title, body) {
    if (!state.settings.notifications) return;
    try {
      if (window.Notification && Notification.permission === 'granted') new Notification(title, { body });
    } catch { /* notifications are best-effort */ }
  }

  /* ---------- timer ---------- */
  const RING_C = 603.19;
  const timer = {
    kind: 'focus', plannedSec: 25 * 60, remainingSec: 25 * 60,
    running: false, startedAt: null, endsAtPerf: null, elapsedBeforePause: 0,
    cycleFocusDone: 0, customMin: null, recorded: true, raf: 0, interval: 0, lastTickSec: -1,
    taskId: null, profileId: null,
  };
  function phaseName(kind) { return kind === 'focus' ? 'Focus' : kind === 'short' ? 'Short break' : 'Long break'; }
  function setPhase(kind, customMin) {
    const profile = activeProfile();
    timer.kind = kind;
    timer.customMin = kind === 'focus' && customMin ? customMin : null;
    const minutes = timer.customMin || Core.phaseMinutes(profile, kind);
    timer.plannedSec = minutes * 60;
    timer.remainingSec = timer.plannedSec;
    timer.running = false;
    timer.startedAt = null; timer.endsAtPerf = null; timer.elapsedBeforePause = 0;
    timer.recorded = true; timer.lastTickSec = -1;
    timer.taskId = null; timer.profileId = null;
    stopAmbient();
    cancelAnimationFrame(timer.raf);
    clearInterval(timer.interval);
    if (window.arjoFocus) window.arjoFocus.setRunning(false);
    renderTimer();
  }
  /* A phase is in progress while running OR paused with time on it.
     Length/profile/import changes must not silently discard it. */
  function timerInProgress() { return Boolean(timer.startedAt && !timer.recorded); }
  function elapsedSec() {
    if (timer.running && timer.endsAtPerf !== null) {
      const remaining = Math.max(0, (timer.endsAtPerf - performance.now()) / 1000);
      return Math.min(timer.plannedSec, timer.plannedSec - remaining);
    }
    return timer.elapsedBeforePause;
  }
  function recordSession(completed) {
    if (timer.recorded || !timer.startedAt) return false;
    timer.recorded = true;
    const actual = Math.max(0, Math.min(timer.plannedSec, Math.round(elapsedSec())));
    if (actual < 5 && !completed) return false; // accidental starts are not history
    state.sessions.push({
      id: Core.makeId('session'),
      kind: timer.kind,
      profileId: timer.profileId,
      taskId: timer.kind === 'focus' && state.tasks.some(t => t.id === timer.taskId) ? timer.taskId : null,
      plannedSec: timer.plannedSec, actualSec: actual,
      startedAt: timer.startedAt,
      // A backwards clock jump must not create endedAt < startedAt.
      endedAt: Math.max(Date.now(), timer.startedAt + actual * 1000),
      completed: completed === true,
    });
    if (state.sessions.length > Core.CAPS.sessions) {
      state.sessions = state.sessions.slice(state.sessions.length - Core.CAPS.sessions);
    }
    // No toast here: finishPhase() runs in the same call stack and its
    // toast is the one the user sees, so it branches on saveFailed.
    save(false);
    renderTopStats();
    return true;
  }
  function finishPhase(completed) {
    const finishedKind = timer.kind;
    const wasCustom = timer.customMin;
    const wasRecorded = recordSession(completed);
    timer.running = false;
    stopAmbient();
    cancelAnimationFrame(timer.raf);
    clearInterval(timer.interval);
    if (window.arjoFocus) window.arjoFocus.setRunning(false);
    const profile = activeProfile();
    if (completed) {
      playSound(profile.sound, profile.volume);
      notify('ARJO Focus', finishedKind === 'focus' ? 'Focus session complete. Time for a break.' : 'Break over. Ready for the next focus session?');
    }
    const doneCount = finishedKind === 'focus'
      ? timer.cycleFocusDone + (completed ? 1 : 0)
      : timer.cycleFocusDone;
    const next = completed || finishedKind !== 'focus'
      ? Core.nextPhase(finishedKind, Math.max(1, doneCount), profile)
      : { kind: 'focus', cycleFocusDone: timer.cycleFocusDone };
    timer.cycleFocusDone = finishedKind === 'focus' && !completed
      ? timer.cycleFocusDone
      : next.cycleFocusDone;
    setPhase(next.kind, null);
    if (finishedKind === 'focus' && wasCustom) $('customNote').hidden = true;
    // wasRecorded means recordSession() attempted the save, so
    // saveFailed reflects that write. A failed save must be the final
    // message, never overwritten by a success toast: the session is
    // only in memory and is lost on restart unless exported.
    toast(wasRecorded && saveFailed
      ? `${phaseName(finishedKind)} ${completed ? 'complete' : 'skipped'}, but saving failed, so this session is only in memory and will be lost on restart. Export a JSON backup from Statistics now.`
      : completed
        ? `${phaseName(finishedKind)} complete. Next: ${phaseName(next.kind).toLowerCase()}.`
        : wasRecorded
          ? `${phaseName(finishedKind)} skipped. The time spent was recorded.`
          : `${phaseName(finishedKind)} skipped. Under 5 seconds, so nothing was recorded.`);
    const auto = completed && ((next.kind !== 'focus' && profile.autoBreak) || (next.kind === 'focus' && profile.autoFocus));
    if (auto) startTimer();
    if (currentView === 'stats') renderStats();
    renderTasks();
  }
  function startTimer() {
    if (timer.running) return;
    ensureAudio();
    if (!timer.startedAt) {
      timer.startedAt = Date.now();
      timer.recorded = false;
      timer.elapsedBeforePause = 0;
      // Attribution is captured at start, not read back at the end.
      timer.taskId = $('taskSelect').value || null;
      timer.profileId = activeProfile().id;
    }
    timer.running = true;
    // Monotonic deadline: wall-clock changes cannot stretch/shrink a phase.
    timer.endsAtPerf = performance.now() + timer.remainingSec * 1000;
    if (window.arjoFocus) window.arjoFocus.setRunning(true);
    const profile = activeProfile();
    if (timer.kind === 'focus') startAmbient(profile.ambient, profile.volume);
    tickLoop();
    renderTimer();
  }
  function pauseTimer() {
    if (!timer.running) return;
    timer.remainingSec = Math.max(0, (timer.endsAtPerf - performance.now()) / 1000);
    timer.elapsedBeforePause = Math.min(timer.plannedSec, timer.plannedSec - timer.remainingSec);
    timer.running = false;
    stopAmbient();
    cancelAnimationFrame(timer.raf);
    clearInterval(timer.interval);
    if (window.arjoFocus) window.arjoFocus.setRunning(false);
    renderTimer();
  }
  function tickLoop() {
    cancelAnimationFrame(timer.raf);
    clearInterval(timer.interval);
    const step = () => {
      if (!timer.running) return;
      timer.remainingSec = Math.max(0, (timer.endsAtPerf - performance.now()) / 1000);
      const whole = Math.ceil(timer.remainingSec);
      if (state.settings.tickSound && whole !== timer.lastTickSec && whole > 0) {
        tone(1200, 0, 0.05, (activeProfile().volume / 100) * 0.06);
      }
      timer.lastTickSec = whole;
      renderClock();
      if (timer.remainingSec <= 0) { finishPhase(true); return; }
    };
    const rafStep = () => { step(); if (timer.running) timer.raf = requestAnimationFrame(rafStep); };
    timer.raf = requestAnimationFrame(rafStep);
    // Interval fallback so a hidden/minimized window still finishes on time.
    timer.interval = setInterval(step, 250);
  }
  function renderClock() {
    $('clock').textContent = Core.formatClock(timer.remainingSec);
    const frac = timer.plannedSec > 0 ? 1 - timer.remainingSec / timer.plannedSec : 0;
    const ring = $('ringFg');
    const shown = Math.min(1, Math.max(0, frac)) * RING_C;
    ring.setAttribute('stroke-dasharray', `${shown} ${RING_C}`);
    ring.classList.toggle('break', timer.kind !== 'focus');
    document.title = timer.running
      ? `${Core.formatClock(timer.remainingSec)} ${phaseName(timer.kind)} - ARJO Focus`
      : 'ARJO Focus';
  }
  function renderTimer() {
    renderClock();
    const profile = activeProfile();
    document.querySelectorAll('.phase-tab').forEach(tab => {
      const active = tab.dataset.phase === timer.kind;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.disabled = timerInProgress();
    });
    const label = timer.running
      ? `${phaseName(timer.kind)} in progress`
      : timer.startedAt && !timer.recorded
        ? `${phaseName(timer.kind)} paused`
        : timer.kind === 'focus' ? 'Ready to focus' : `Ready for a ${phaseName(timer.kind).toLowerCase()}`;
    $('phaseLabel').textContent = timer.customMin ? `${label} - custom ${timer.customMin} min` : label;
    $('startPauseBtn').textContent = timer.running
      ? 'Pause'
      : timer.startedAt && !timer.recorded ? 'Resume' : `Start ${phaseName(timer.kind).toLowerCase()}`;
    $('skipBtn').disabled = !timer.startedAt || timer.recorded;
    const dots = $('cycleDots');
    dots.replaceChildren();
    for (let i = 0; i < profile.longEvery; i++) {
      const d = el('i', i < timer.cycleFocusDone ? 'done' : '');
      dots.appendChild(d);
    }
    dots.setAttribute('aria-label', `${timer.cycleFocusDone} of ${profile.longEvery} focus sessions in this cycle complete`);
    $('profileSelect').disabled = timerInProgress();
    $('taskSelect').disabled = timerInProgress();
  }
  $('startPauseBtn').addEventListener('click', () => { timer.running ? pauseTimer() : startTimer(); });
  $('skipBtn').addEventListener('click', () => { if (timer.startedAt && !timer.recorded) finishPhase(false); });
  $('resetBtn').addEventListener('click', async () => {
    if (timer.startedAt && !timer.recorded && elapsedSec() >= 5) {
      const ok = await confirmDialog('Reset without recording?',
        'This phase has time on it. Resetting discards it without adding anything to your history. Use Skip instead to record the time spent.',
        'Discard and reset');
      if (!ok) return;
    }
    timer.recorded = true;
    setPhase(timer.kind, timer.customMin);
    toast('Timer reset. Nothing was recorded.');
  });
  document.querySelectorAll('.phase-tab').forEach(tab => tab.addEventListener('click', () => {
    if (timerInProgress()) return;
    setPhase(tab.dataset.phase, null);
  }));
  document.querySelectorAll('.preset').forEach(b => b.addEventListener('click', () => {
    if (timerInProgress()) { toast('Finish, skip or reset the current phase before changing its length.'); return; }
    const min = Number(b.dataset.min);
    setPhase('focus', min === activeProfile().focusMin ? null : min);
    $('customNote').hidden = min === activeProfile().focusMin;
    $('customNote').textContent = `One-off ${min}-minute focus session. Your profile is unchanged.`;
  }));
  $('customForm').addEventListener('submit', e => {
    e.preventDefault();
    if (timerInProgress()) { toast('Finish, skip or reset the current phase before changing its length.'); return; }
    const min = Core.clampInt($('customMin').value, ...Core.LIMITS.customMin, 0);
    if (!min || String(min) !== String(Number($('customMin').value))) {
      toast('Enter a whole number of minutes between 1 and 480.');
      return;
    }
    setPhase('focus', min);
    $('customNote').hidden = false;
    $('customNote').textContent = `One-off ${min}-minute focus session. Your profile is unchanged.`;
  });

  /* ---------- top stats / setup controls ---------- */
  function renderTopStats() {
    const stats = Core.computeStats(state.sessions);
    $('topToday').textContent = `Today ${Core.formatMinutes(stats.todayFocusSec)}`;
    $('topStreak').textContent = `Streak ${stats.current} day${stats.current === 1 ? '' : 's'}`;
  }
  function renderProfileSelect() {
    const sel = $('profileSelect');
    sel.replaceChildren();
    for (const p of state.profiles) {
      const opt = el('option', '', `${p.name} (${p.focusMin}/${p.shortMin}/${p.longMin})`);
      opt.value = p.id;
      sel.appendChild(opt);
    }
    sel.value = state.activeProfileId;
    const p = activeProfile();
    $('soundSelect').value = p.sound;
    $('volumeRange').value = String(p.volume);
    $('volumeOut').textContent = String(p.volume);
    $('ambientSelect').value = p.ambient;
  }
  function renderTaskSelect(keep) {
    const sel = $('taskSelect');
    const previous = keep ? sel.value : '';
    sel.replaceChildren();
    const none = el('option', '', 'No task'); none.value = '';
    sel.appendChild(none);
    for (const t of state.tasks.filter(t => !t.done)) {
      const opt = el('option', '', t.title);
      opt.value = t.id;
      sel.appendChild(opt);
    }
    sel.value = [...sel.options].some(o => o.value === previous) ? previous : '';
  }
  $('profileSelect').addEventListener('change', () => {
    if (timerInProgress()) { $('profileSelect').value = state.activeProfileId; return; }
    const before = snapshot();
    state.activeProfileId = $('profileSelect').value;
    timer.cycleFocusDone = 0;
    commit(before, `Profile "${activeProfile().name}" is now active.`);
    renderProfileSelect(); renderProfiles();
    setPhase('focus', null);
  });
  function updateActiveProfileSound(patch) {
    const before = snapshot();
    const p = activeProfile();
    Object.assign(p, patch);
    if (!commit(before)) { renderProfileSelect(); return; }
    if (timer.running && timer.kind === 'focus') startAmbient(p.ambient, p.volume);
  }
  $('soundSelect').addEventListener('change', () => updateActiveProfileSound({ sound: $('soundSelect').value }));
  $('ambientSelect').addEventListener('change', () => updateActiveProfileSound({ ambient: $('ambientSelect').value }));
  $('volumeRange').addEventListener('input', () => { $('volumeOut').textContent = $('volumeRange').value; });
  $('volumeRange').addEventListener('change', () => updateActiveProfileSound({ volume: Number($('volumeRange').value) }));
  $('testSoundBtn').addEventListener('click', () => {
    const p = activeProfile();
    if (p.sound === 'none' || p.volume === 0) { toast('Sound is silent or volume is 0, so there is nothing to test.'); return; }
    playSound(p.sound, p.volume);
  });
  $('tickCheck').addEventListener('change', () => {
    const before = snapshot();
    state.settings.tickSound = $('tickCheck').checked;
    commit(before);
  });
  $('notifyCheck').addEventListener('change', async () => {
    const wanted = $('notifyCheck').checked;
    if (wanted && window.Notification && Notification.permission === 'default') {
      const result = await Notification.requestPermission().catch(() => 'denied');
      if (result !== 'granted') {
        $('notifyCheck').checked = false;
        state.settings.notifications = false;
        // Same pattern as session finish: a failed save must not be
        // overwritten by the plain "stay off" message.
        toast(save(false)
          ? 'Desktop notifications were not granted, so they stay off.'
          : 'Desktop notifications were not granted and saving failed, so this setting may revert on restart. Export a JSON backup from Statistics.');
        return;
      }
    }
    if (wanted && window.Notification && Notification.permission === 'denied') {
      $('notifyCheck').checked = false;
      toast('Notifications are blocked for this app in the system settings, so they stay off.');
      return;
    }
    const before = snapshot();
    state.settings.notifications = wanted;
    commit(before, wanted ? 'Desktop notifications on.' : 'Desktop notifications off.');
  });

  /* ---------- tasks ---------- */
  let editingTaskId = null;
  function renderTasks() {
    const list = $('taskList');
    const visible = Core.filterTasks(state.tasks, $('taskSearch').value, $('taskFilter').value);
    list.replaceChildren();
    for (const t of visible) {
      const progress = Core.taskProgress(state.sessions, t.id);
      const item = el('li', 'item');
      const check = el('input'); check.type = 'checkbox'; check.checked = t.done;
      check.setAttribute('aria-label', `Mark "${t.title}" ${t.done ? 'open' : 'done'}`);
      check.addEventListener('change', () => {
        const before = snapshot();
        t.done = check.checked;
        t.completedAt = t.done ? Date.now() : null;
        commit(before, t.done ? `Task "${t.title}" done.` : `Task "${t.title}" reopened.`);
        renderTasks(); renderTaskSelect(true);
      });
      const main = el('div', 'item-main');
      main.appendChild(el('div', 'item-title' + (t.done ? ' done' : ''), t.title));
      const sub = `${progress.pomodoros} of ${t.estimate} pomodoros - ${Core.formatMinutes(progress.focusSec)} focused`
        + (t.notes ? ` - ${t.notes}` : '');
      main.appendChild(el('div', 'item-sub', sub));
      const actions = el('div', 'item-actions');
      if (!t.done) actions.appendChild(button('Focus', 'btn small primary', () => {
        if (timerInProgress()) { toast('A phase is already in progress; its task is fixed until it ends.'); return; }
        showView('focus');
        renderTaskSelect(false);
        $('taskSelect').value = t.id;
        toast(`Task "${t.title}" selected for the next session.`);
      }));
      actions.appendChild(button('Edit', 'btn small', () => {
        editingTaskId = t.id;
        $('taskTitle').value = t.title;
        $('taskEstimate').value = String(t.estimate);
        $('taskNotes').value = t.notes;
        $('taskSubmit').textContent = 'Save task';
        $('taskCancelEdit').hidden = false;
        $('taskTitle').focus();
      }));
      actions.appendChild(button('Delete', 'btn small danger', async () => {
        const ok = await confirmDialog('Delete task?',
          `"${t.title}" will be deleted. Sessions already recorded keep their time but lose the task link.`, 'Delete task');
        if (!ok) return;
        const before = snapshot();
        state.tasks = state.tasks.filter(x => x.id !== t.id);
        for (const s of state.sessions) if (s.taskId === t.id) s.taskId = null;
        commit(before, 'Task deleted.');
        renderTasks(); renderTaskSelect(true);
      }));
      item.append(check, main, actions);
      list.appendChild(item);
    }
    $('taskEmpty').hidden = visible.length > 0;
    $('taskCount').textContent = `${state.tasks.filter(t => !t.done).length} open, ${state.tasks.filter(t => t.done).length} done, ${state.tasks.length} of ${Core.CAPS.tasks} tasks.`;
    renderTaskSelect(true);
  }
  $('taskForm').addEventListener('submit', e => {
    e.preventDefault();
    const title = Core.cleanText($('taskTitle').value, Core.CAPS.taskTitle);
    if (!title) { toast('Give the task a title first.'); $('taskTitle').focus(); return; }
    const estimate = Core.clampInt($('taskEstimate').value, ...Core.LIMITS.estimate, 1);
    const notes = Core.cleanText($('taskNotes').value, Core.CAPS.taskNotes);
    if (editingTaskId) {
      const t = state.tasks.find(x => x.id === editingTaskId);
      if (!t) { toast('That task no longer exists.'); }
      else {
        const before = snapshot();
        t.title = title; t.estimate = estimate; t.notes = notes;
        commit(before, 'Task saved.');
      }
      editingTaskId = null;
      $('taskSubmit').textContent = 'Add task';
      $('taskCancelEdit').hidden = true;
    } else {
      if (state.tasks.length >= Core.CAPS.tasks) { toast(`Task limit reached (${Core.CAPS.tasks}). Delete some tasks first.`); return; }
      const before = snapshot();
      state.tasks.unshift({ id: Core.makeId('task'), title, notes, estimate, done: false, createdAt: Date.now(), completedAt: null });
      commit(before, `Task "${title}" added.`);
    }
    e.target.reset();
    $('taskEstimate').value = '1';
    renderTasks();
  });
  $('taskCancelEdit').addEventListener('click', () => {
    editingTaskId = null;
    $('taskForm').reset(); $('taskEstimate').value = '1';
    $('taskSubmit').textContent = 'Add task';
    $('taskCancelEdit').hidden = true;
  });
  $('taskSearch').addEventListener('input', renderTasks);
  $('taskFilter').addEventListener('change', renderTasks);

  /* ---------- blocklist ---------- */
  function renderBlockedChips() {
    const enabled = state.blocklist.filter(b => b.enabled);
    const list = $('blockedList');
    list.replaceChildren();
    for (const b of enabled.slice(0, 30)) list.appendChild(el('li', '', b.value));
    if (enabled.length > 30) list.appendChild(el('li', '', `+${enabled.length - 30} more`));
    $('blockedEmpty').hidden = enabled.length > 0;
  }
  function renderBlocklist() {
    const q = Core.cleanText($('blockSearch').value, 120).toLowerCase();
    const visible = state.blocklist.filter(b => !q || b.value.toLowerCase().includes(q));
    const list = $('blockList');
    list.replaceChildren();
    for (const b of visible) {
      const item = el('li', 'item');
      item.appendChild(el('span', 'badge' + (b.enabled ? '' : ' off'), b.kind === 'site' ? 'Site' : 'App'));
      const main = el('div', 'item-main');
      main.appendChild(el('div', 'item-title', b.value));
      main.appendChild(el('div', 'item-sub', b.enabled ? 'On the avoid list during focus sessions' : 'Disabled - kept in the list, not shown during sessions'));
      const actions = el('div', 'item-actions');
      actions.appendChild(button(b.enabled ? 'Disable' : 'Enable', 'btn small', () => {
        const before = snapshot();
        b.enabled = !b.enabled;
        commit(before, b.enabled ? `"${b.value}" is back on the avoid list.` : `"${b.value}" disabled.`);
        renderBlocklist(); renderBlockedChips();
      }));
      actions.appendChild(button('Delete', 'btn small danger', async () => {
        const ok = await confirmDialog('Remove from blocklist?', `"${b.value}" will be removed from the list.`, 'Remove');
        if (!ok) return;
        const before = snapshot();
        state.blocklist = state.blocklist.filter(x => x.id !== b.id);
        commit(before, 'Removed from the blocklist.');
        renderBlocklist(); renderBlockedChips();
      }));
      item.append(main, actions);
      list.appendChild(item);
    }
    $('blockEmpty').hidden = visible.length > 0;
    $('blockCount').textContent = `${state.blocklist.length} of ${Core.CAPS.blocklist} entries (${state.blocklist.filter(b => b.enabled).length} enabled).`;
    $('hostsPreview').textContent = Core.hostsSnippet(state.blocklist, { includeWww: $('wwwCheck').checked });
  }
  $('blockKind').addEventListener('change', () => {
    const site = $('blockKind').value === 'site';
    $('blockValueLabel').textContent = site ? 'Domain (e.g. example.com)' : 'App name (stored list only)';
    $('blockValue').placeholder = site ? 'example.com' : 'e.g. Chat app';
  });
  $('blockForm').addEventListener('submit', e => {
    e.preventDefault();
    const kind = $('blockKind').value;
    const value = kind === 'site' ? Core.normalizeDomain($('blockValue').value) : Core.normalizeAppName($('blockValue').value);
    if (!value) {
      toast(kind === 'site'
        ? 'That is not a valid domain. Use a form like example.com (no spaces, no IP address, no localhost).'
        : 'That app name is not accepted. Use a plain name without symbols like ; | & $ or quotes.');
      return;
    }
    if (state.blocklist.some(b => b.kind === kind && b.value.toLowerCase() === value.toLowerCase())) {
      toast(`"${value}" is already in the blocklist.`);
      return;
    }
    if (state.blocklist.length >= Core.CAPS.blocklist) { toast(`Blocklist limit reached (${Core.CAPS.blocklist}).`); return; }
    const before = snapshot();
    state.blocklist.unshift({ id: Core.makeId('block'), kind, value, enabled: true, createdAt: Date.now() });
    commit(before, `"${value}" added to the blocklist.`);
    $('blockValue').value = '';
    renderBlocklist(); renderBlockedChips();
  });
  $('blockSearch').addEventListener('input', renderBlocklist);
  $('wwwCheck').addEventListener('change', renderBlocklist);
  $('copyHostsBtn').addEventListener('click', async () => {
    const text = Core.hostsSnippet(state.blocklist, { includeWww: $('wwwCheck').checked });
    try {
      await navigator.clipboard.writeText(text);
      toast('Hosts snippet copied. ARJO Focus has not changed /etc/hosts; paste it there yourself only if you want to apply it.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      toast(ok ? 'Hosts snippet copied.' : 'Copy failed. Select the preview text and copy it manually.');
    }
  });

  /* ---------- export / import (via main-process save dialog) ---------- */
  async function exportFile(filename, content, successLabel) {
    if (Core.utf8Bytes(content) > Core.CAPS.exportBytes) { toast('Export refused: the data is larger than 5 MB.'); return; }
    if (window.arjoFocus && window.arjoFocus.exportFile) {
      const result = await window.arjoFocus.exportFile(filename, content);
      if (result && result.ok) toast(`${successLabel} saved to ${result.path}.`);
      else if (result && result.canceled) toast('Export canceled. Nothing was written.');
      else toast(`Export failed: ${(result && result.error) || 'unknown error'}. Nothing was written.`);
      return;
    }
    // Plain-browser fallback (development only): download via blob.
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(`${successLabel} download started.`);
  }
  $('downloadHostsBtn').addEventListener('click', () =>
    exportFile('arjo-focus-hosts-snippet.txt', Core.hostsSnippet(state.blocklist, { includeWww: $('wwwCheck').checked }), 'Hosts snippet'));
  $('exportCsvBtn').addEventListener('click', () =>
    exportFile('arjo-focus-sessions.csv', Core.sessionsCsv(state.sessions, state.tasks, state.profiles), 'Sessions CSV'));
  $('exportJsonBtn').addEventListener('click', () =>
    exportFile('arjo-focus-backup.json', Core.exportJson(state), 'Backup JSON'));
  $('importFile').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (timerInProgress()) { toast('Finish, skip or reset the current phase before importing a backup.'); return; }
    if (file.size > Core.CAPS.importBytes) { toast('Import refused: the file is larger than 5 MB.'); return; }
    let parsed;
    try {
      parsed = Core.parseStateJson(await file.text());
    } catch (err) {
      toast(`Import failed: ${err.message} Your current data is unchanged.`);
      return;
    }
    const s = parsed.state;
    const ok = await confirmDialog('Replace everything with this backup?',
      `The backup holds ${s.profiles.length} profiles, ${s.tasks.length} tasks, ${s.sessions.length} sessions and ${s.blocklist.length} blocklist entries`
      + (parsed.dropped ? `, with ${parsed.dropped} invalid entries dropped` : '')
      + '. Your current data will be replaced. This cannot be undone.',
      'Replace my data');
    if (!ok) { toast('Import canceled. Your current data is unchanged.'); return; }
    if (timerInProgress()) { toast('A phase started meanwhile, so the import was canceled. Your current data is unchanged.'); return; }
    const before = snapshot();
    state = s;
    timer.cycleFocusDone = 0;
    if (!commit(before, 'Backup imported and saved.')) { setPhase('focus', null); return; }
    renderAll();
    setPhase('focus', null);
  });
  $('clearHistoryBtn').addEventListener('click', async () => {
    if (!state.sessions.length) { toast('Session history is already empty.'); return; }
    const ok = await confirmDialog('Clear session history?',
      `All ${state.sessions.length} recorded sessions will be deleted. Tasks, profiles and the blocklist stay. This cannot be undone.`,
      'Clear history');
    if (!ok) return;
    const before = snapshot();
    state.sessions = [];
    commit(before, 'Session history cleared.');
    renderStats(); renderTopStats(); renderTasks();
  });

  /* ---------- statistics ---------- */
  function drawChart(series) {
    const canvas = $('chart');
    const width = canvas.clientWidth || canvas.parentElement.clientWidth - 36;
    const height = 220;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(280, Math.floor(width * dpr));
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const w = canvas.width / dpr, h = height;
    ctx.clearRect(0, 0, w, h);
    const maxMin = Math.max(10, activeProfile().dailyGoalMin || 0, ...series.map(d => d.focusSec / 60));
    const padL = 38, padB = 26, padT = 14;
    const plotW = w - padL - 10, plotH = h - padB - padT;
    ctx.strokeStyle = '#4a241a'; ctx.fillStyle = '#c9a68f';
    ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const y = padT + plotH - (plotH * i) / 4;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      ctx.fillText(String(Math.round((maxMin * i) / 4)), padL - 6, y + 4);
    }
    const slot = plotW / series.length;
    const barW = Math.max(3, Math.min(34, slot * 0.62));
    const goalMin = activeProfile().dailyGoalMin;
    series.forEach((d, i) => {
      const minutes = d.focusSec / 60;
      const barH = (minutes / maxMin) * plotH;
      const x = padL + slot * i + (slot - barW) / 2;
      const y = padT + plotH - barH;
      const grad = ctx.createLinearGradient(0, y, 0, padT + plotH);
      grad.addColorStop(0, '#ff3b42'); grad.addColorStop(1, '#8f0f16');
      ctx.fillStyle = minutes > 0 ? grad : '#3a1a12';
      const drawH = minutes > 0 ? Math.max(2, barH) : 2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, padT + plotH - drawH, barW, drawH, 3);
      else ctx.rect(x, padT + plotH - drawH, barW, drawH);
      ctx.fill();
      if (series.length <= 14 || i % 5 === 0 || i === series.length - 1) {
        ctx.fillStyle = '#c9a68f'; ctx.textAlign = 'center';
        const label = new Date(d.ts).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
        ctx.fillText(label, x + barW / 2, h - 8);
      }
    });
    if (goalMin > 0 && goalMin <= maxMin) {
      const y = padT + plotH - (goalMin / maxMin) * plotH;
      ctx.strokeStyle = '#f5b921'; ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffd76a'; ctx.textAlign = 'left';
      ctx.fillText(`Goal ${goalMin} min`, padL + 4, Math.max(11, y - 5));
    }
  }
  function renderStats() {
    const stats = Core.computeStats(state.sessions);
    const profile = activeProfile();
    const goalPct = profile.dailyGoalMin > 0
      ? Math.min(100, Math.round((stats.todayFocusSec / 60 / profile.dailyGoalMin) * 100)) : null;
    const cards = [
      [Core.formatMinutes(stats.todayFocusSec), goalPct === null ? 'Focused today' : `Focused today - ${goalPct}% of ${profile.dailyGoalMin} min goal`],
      [Core.formatMinutes(stats.weekFocusSec), 'Focused in the last 7 days'],
      [Core.formatMinutes(stats.totalFocusSec), 'Focused all time'],
      [`${stats.current} day${stats.current === 1 ? '' : 's'}`, `Current streak (best ${stats.longest})`],
      [`${stats.completedFocus} / ${stats.focusCount}`, `Completed focus sessions (${stats.completionRate}%)`],
      [Core.formatMinutes(stats.avgFocusSec), 'Average focus session'],
      [Core.formatMinutes(stats.breakSec), 'Break time recorded'],
      [String(stats.activeDays), 'Active focus days'],
    ];
    const grid = $('statGrid');
    grid.replaceChildren();
    for (const [value, label] of cards) {
      const card = el('div', 'stat');
      card.appendChild(el('b', '', value));
      card.appendChild(el('span', '', label));
      grid.appendChild(card);
    }
    const days = Number($('chartRange').value) || 14;
    const series = Core.dailySeries(state.sessions, days);
    drawChart(series);
    const totalMin = Math.round(series.reduce((a, d) => a + d.focusSec, 0) / 60);
    $('chartSummary').textContent = `${totalMin} focus minutes across the last ${days} days. The dashed gold line is the daily goal of the active profile.`;
    renderHistory();
  }
  function renderHistory() {
    const filter = $('historyFilter').value;
    const rows = [...state.sessions]
      .filter(s => filter === 'all' || s.kind === filter)
      .sort((a, b) => b.startedAt - a.startedAt);
    const body = $('historyBody');
    body.replaceChildren();
    const taskName = new Map(state.tasks.map(t => [t.id, t.title]));
    for (const s of rows.slice(0, 100)) {
      const tr = el('tr');
      const cells = [
        new Date(s.startedAt).toLocaleString(),
        phaseName(s.kind),
        Core.formatMinutes(s.plannedSec),
        Core.formatMinutes(s.actualSec),
        s.completed ? 'Completed' : 'Stopped early',
        s.taskId ? (taskName.get(s.taskId) || '(deleted task)') : '-',
      ];
      for (const c of cells) tr.appendChild(el('td', '', c));
      const td = el('td');
      td.appendChild(button('Delete', 'btn small danger', async () => {
        const ok = await confirmDialog('Delete this session?',
          'The recorded session will be removed from history and statistics.', 'Delete session');
        if (!ok) return;
        const before = snapshot();
        state.sessions = state.sessions.filter(x => x.id !== s.id);
        commit(before, 'Session deleted.');
        renderStats(); renderTopStats(); renderTasks();
      }));
      tr.appendChild(td);
      body.appendChild(tr);
    }
    $('historyEmpty').hidden = rows.length > 0;
    $('historyCount').textContent = rows.length > 100
      ? `Showing the newest 100 of ${rows.length} sessions. Export CSV for the full list.`
      : `${rows.length} session${rows.length === 1 ? '' : 's'} recorded.`;
  }
  $('chartRange').addEventListener('change', renderStats);
  $('historyFilter').addEventListener('change', renderHistory);
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (currentView === 'stats') renderStats(); }, 160);
  });

  /* ---------- profiles ---------- */
  let editingProfileId = null;
  function renderProfiles() {
    const list = $('profileList');
    list.replaceChildren();
    for (const p of state.profiles) {
      const item = el('li', 'item');
      const main = el('div', 'item-main');
      main.appendChild(el('div', 'item-title', p.name));
      main.appendChild(el('div', 'item-sub',
        `Focus ${p.focusMin} - short ${p.shortMin} - long ${p.longMin} every ${p.longEvery}`
        + (p.dailyGoalMin ? ` - goal ${p.dailyGoalMin} min/day` : ' - no daily goal')
        + ` - sound ${p.sound}`));
      const actions = el('div', 'item-actions');
      if (p.id === state.activeProfileId) item.appendChild(el('span', 'badge active', 'Active'));
      else {
        const use = button('Use', 'btn small primary', () => {
          if (timerInProgress()) { toast('Finish, skip or reset the current phase before switching profiles.'); return; }
          const before = snapshot();
          state.activeProfileId = p.id;
          timer.cycleFocusDone = 0;
          commit(before, `Profile "${p.name}" is now active.`);
          renderProfileSelect(); renderProfiles(); setPhase('focus', null);
        });
        use.disabled = timerInProgress();
        actions.appendChild(use);
      }
      actions.appendChild(button('Edit', 'btn small', () => openProfileForm(p)));
      actions.appendChild(button('Duplicate', 'btn small', () => {
        if (state.profiles.length >= Core.CAPS.profiles) { toast(`Profile limit reached (${Core.CAPS.profiles}).`); return; }
        const before = snapshot();
        const copy = { ...p, id: Core.makeId('profile'), name: Core.cleanText(p.name + ' copy', Core.CAPS.profileName) };
        state.profiles.push(copy);
        commit(before, `Profile "${copy.name}" created.`);
        renderProfiles(); renderProfileSelect();
      }));
      const del = button('Delete', 'btn small danger', async () => {
        if (state.profiles.length <= 1) { toast('At least one profile must remain.'); return; }
        if (p.id === state.activeProfileId && timerInProgress()) {
          toast('The active profile cannot be deleted while a phase is in progress. Finish, skip or reset it first.');
          return;
        }
        const ok = await confirmDialog('Delete profile?',
          `"${p.name}" will be deleted. Recorded sessions keep their time.`, 'Delete profile');
        if (!ok) return;
        const wasActive = state.activeProfileId === p.id;
        const before = snapshot();
        state.profiles = state.profiles.filter(x => x.id !== p.id);
        if (wasActive) state.activeProfileId = state.profiles[0].id;
        commit(before, 'Profile deleted.');
        renderProfiles(); renderProfileSelect();
        // Deleting another profile must never reset a live/paused phase.
        if (wasActive && !timerInProgress()) setPhase('focus', null);
        else renderTimer();
      });
      del.disabled = state.profiles.length <= 1;
      actions.appendChild(del);
      item.append(main, actions);
      list.appendChild(item);
    }
  }
  function openProfileForm(profile) {
    editingProfileId = profile ? profile.id : null;
    const p = profile || Core.defaultProfile('new');
    $('profileFormTitle').textContent = profile ? `Edit profile: ${p.name}` : 'New profile';
    $('pfName').value = profile ? p.name : '';
    $('pfFocus').value = String(p.focusMin);
    $('pfShort').value = String(p.shortMin);
    $('pfLong').value = String(p.longMin);
    $('pfEvery').value = String(p.longEvery);
    $('pfGoal').value = String(p.dailyGoalMin);
    $('pfSound').value = p.sound;
    $('pfVolume').value = String(p.volume);
    $('pfAmbient').value = p.ambient;
    $('pfAutoBreak').checked = p.autoBreak;
    $('pfAutoFocus').checked = p.autoFocus;
    $('profileForm').hidden = false;
    $('pfName').focus();
  }
  $('newProfileBtn').addEventListener('click', () => {
    if (state.profiles.length >= Core.CAPS.profiles) { toast(`Profile limit reached (${Core.CAPS.profiles}).`); return; }
    openProfileForm(null);
  });
  $('profileCancel').addEventListener('click', () => { $('profileForm').hidden = true; editingProfileId = null; });
  $('profileForm').addEventListener('submit', e => {
    e.preventDefault();
    const candidate = Core.normalizeProfile({
      id: editingProfileId || Core.makeId('profile'),
      name: $('pfName').value,
      focusMin: Number($('pfFocus').value), shortMin: Number($('pfShort').value),
      longMin: Number($('pfLong').value), longEvery: Number($('pfEvery').value),
      dailyGoalMin: Number($('pfGoal').value), sound: $('pfSound').value,
      volume: Number($('pfVolume').value), ambient: $('pfAmbient').value,
      autoBreak: $('pfAutoBreak').checked, autoFocus: $('pfAutoFocus').checked,
    });
    if (!candidate || !Core.cleanText($('pfName').value, Core.CAPS.profileName)) {
      toast('Give the profile a name and check the numbers.');
      return;
    }
    const before = snapshot();
    if (editingProfileId) {
      const idx = state.profiles.findIndex(p => p.id === editingProfileId);
      if (idx < 0) { toast('That profile no longer exists.'); return; }
      state.profiles[idx] = candidate;
    } else {
      if (state.profiles.length >= Core.CAPS.profiles) { toast(`Profile limit reached (${Core.CAPS.profiles}).`); return; }
      state.profiles.push(candidate);
    }
    if (!commit(before, `Profile "${candidate.name}" saved.`)) return;
    $('profileForm').hidden = true;
    editingProfileId = null;
    renderProfiles(); renderProfileSelect();
    // Never discard a running/paused phase to apply new lengths.
    if (!timerInProgress() && candidate.id === state.activeProfileId) setPhase(timer.kind, null);
  });

  /* ---------- keyboard ---------- */
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!$('modalScrim').hidden) { closeModal(false); return; }
      closeDrawer();
      return;
    }
    // Shortcuts never act behind an open dialog or the open menu.
    if (!$('modalScrim').hidden || $('drawer').classList.contains('open')) return;
    const target = e.target;
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' || e.key.toLowerCase() === 's') {
      if (target && target.tagName === 'BUTTON' && e.key === ' ') return; // native button activation
      e.preventDefault();
      timer.running ? pauseTimer() : startTimer();
    } else if (e.key.toLowerCase() === 'k') {
      if (timer.startedAt && !timer.recorded) finishPhase(false);
    } else if (e.key.toLowerCase() === 'r') {
      $('resetBtn').click();
    } else if (/^[1-6]$/.test(e.key)) {
      showView(VIEWS[Number(e.key) - 1]);
    }
  });

  window.addEventListener('beforeunload', () => {
    stopAmbient();
    cancelAnimationFrame(timer.raf);
    clearInterval(timer.interval);
    clearTimeout(toastTimer);
    if (audioCtx) audioCtx.close().catch(() => {});
  });
  /* Another window/tab changed the stored data: adopt it when idle
     instead of silently overwriting it on the next save. */
  window.addEventListener('storage', e => {
    if (e.key !== STORE_KEY || !e.newValue || e.newValue === snapshot()) return;
    if (timerInProgress()) {
      toast('Your data changed in another window. Finish the current phase, then reopen ARJO Focus to load it.');
      return;
    }
    try {
      state = Core.normalizeState(JSON.parse(e.newValue)).state;
      renderAll();
      setPhase('focus', null);
      toast('Data updated from another window.');
    } catch { /* keep current data */ }
  });

  /* ---------- boot ---------- */
  function renderAll() {
    renderProfileSelect();
    renderTaskSelect(false);
    renderTasks();
    renderBlocklist();
    renderBlockedChips();
    renderProfiles();
    renderTopStats();
    $('tickCheck').checked = state.settings.tickSound;
    $('notifyCheck').checked = state.settings.notifications;
    renderTimer();
  }
  if (loadNotice) {
    const notice = $('notice');
    notice.textContent = loadNotice;
    notice.hidden = false;
    save(false); // persist the recovered state (backup keeps the old copy)
  }
  renderAll();
  setPhase('focus', null);
  // Small read-only hook used by the Electron smoke test.
  window.__arjoFocus = {
    view: () => currentView,
    counts: () => ({
      profiles: state.profiles.length, tasks: state.tasks.length,
      sessions: state.sessions.length, blocklist: state.blocklist.length,
    }),
    timer: () => ({ kind: timer.kind, running: timer.running, plannedSec: timer.plannedSec }),
  };
})();
