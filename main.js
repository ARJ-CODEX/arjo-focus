'use strict';
/* ARJO Focus main process. Owner: A.R.J.
   Sandboxed renderer, context isolation, narrow validated IPC.
   External links: exact allowlist only. Exports: user-chosen save dialog
   with atomic write + size verification. Nothing here writes /etc/hosts
   or touches other applications. */
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');
const crypto = require('crypto');

const INDEX_URL = pathToFileURL(path.join(__dirname, 'index.html')).href;
const ALLOWED_EXTERNAL = new Set([
  'https://github.com/ARJ-CODEX',
  'https://github.com/ARJ-CODEX/',
  'https://arj-apps.pages.dev',
  'https://arj-apps.pages.dev/',
  'https://arj-donate.pages.dev',
  'https://arj-donate.pages.dev/',
]);
const MAX_EXPORT_BYTES = 5 * 1024 * 1024;
const EXPORT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(csv|json|txt)$/;

if (process.env.ARJO_FOCUS_USER_DATA) app.setPath('userData', process.env.ARJO_FOCUS_USER_DATA);

let win = null;
let timerRunning = false;
let exitConfirmed = false;
let closeDialogOpen = false;
let exportBusy = false;

/* One instance only: two instances sharing one userData directory would
   each hold their own copy of the data and silently overwrite the other. */
const gotInstanceLock = app.requestSingleInstanceLock();
if (!gotInstanceLock) app.quit();
app.on('second-instance', () => {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
  }
});
/* SIGTERM/SIGINT must quit promptly, never hang on the Stay/Exit guard.
   Chromium handles those signals itself and starts a quit sequence
   (before-quit, then window close) without calling the Node handlers
   below, so before-quit must confirm the exit: otherwise the guard
   holds the process behind an unseen Stay/Exit dialog forever
   (verified guard-armed in practical launch testing). before-quit
   only fires on a real quit request, never on a plain window close,
   so ordinary closing still asks while a timer runs. The hard stop
   covers a quit stalled behind an already-open dialog. */
app.on('before-quit', () => {
  exitConfirmed = true;
  setTimeout(() => app.exit(0), 1500).unref();
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    exitConfirmed = true;
    app.quit();
    setTimeout(() => process.exit(0), 1500).unref();
  });
}

function isTrustedSender(event) {
  return Boolean(win && !win.isDestroyed() && event &&
    event.sender === win.webContents &&
    event.senderFrame && event.senderFrame.url === INDEX_URL);
}

function createWindow() {
  const width = Number(process.env.ARJO_FOCUS_SMOKE_WIDTH) || 1180;
  const height = Number(process.env.ARJO_FOCUS_SMOKE_HEIGHT) || 820;
  win = new BrowserWindow({
    width, height, minWidth: 380, minHeight: 560,
    title: 'ARJO Focus', backgroundColor: '#0d0605',
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, allowRunningInsecureContent: false,
      // A running timer must finish on time even while minimized.
      backgroundThrottling: false,
    },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ALLOWED_EXTERNAL.has(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  const guardNavigation = (event, url) => { if (url !== INDEX_URL) event.preventDefault(); };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  // Only desktop notifications may be granted; everything else is denied.
  win.webContents.session.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'notifications'));

  /* Back law: closing while a timer runs asks first. */
  win.on('close', event => {
    if (exitConfirmed || !timerRunning) return;
    event.preventDefault();
    if (closeDialogOpen) return;
    closeDialogOpen = true;
    dialog.showMessageBox(win, {
      type: 'question',
      title: 'ARJO Focus',
      message: 'A timer is running.',
      detail: 'Exit anyway? The running phase will not be recorded.',
      buttons: ['Stay', 'Exit'],
      defaultId: 0, cancelId: 0,
    }).then(({ response }) => {
      closeDialogOpen = false;
      if (response === 1) { exitConfirmed = true; win.close(); }
    }).catch(() => { closeDialogOpen = false; /* stay open on dialog failure */ });
  });

  win.loadFile(path.join(__dirname, 'index.html'));

  const shot = process.env.ARJO_FOCUS_SMOKE_SCREENSHOT;
  if (shot) runSmoke(shot);
}

async function runSmoke(shot) {
  const fail = async error => {
    try { await fsp.writeFile(shot + '.json', JSON.stringify({ error: String(error) }, null, 2)); } catch { /* noop */ }
    exitConfirmed = true;
    app.quit();
  };
  try {
    await new Promise((resolve, reject) => {
      win.webContents.once('did-finish-load', resolve);
      win.webContents.once('did-fail-load', (_e, code, desc) => reject(new Error(`${code} ${desc}`)));
      setTimeout(() => reject(new Error('load timeout')), 20000);
    });
    await new Promise(r => setTimeout(r, 600));
    const metrics = await win.webContents.executeJavaScript(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const out = { steps: [] };
      const de = document.documentElement;
      out.title = document.title;
      out.overflowX = de.scrollWidth > de.clientWidth + 1;
      out.scrollWidth = de.scrollWidth; out.clientWidth = de.clientWidth;
      out.footer = (() => { const r = document.querySelector('.arj-footer').getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height, innerH: window.innerHeight }; })();
      out.footerLinks = document.querySelectorAll('.arj-footer .arj-links a').length;
      out.drawerLinks = document.querySelectorAll('#drawer .arj-links a').length;
      out.copyright = document.querySelector('.arj-footer .arj-copy').textContent.trim();
      out.clock = document.getElementById('clock').textContent;
      out.hook = window.__arjoFocus ? window.__arjoFocus.counts() : null;
      // Overflow scan: no element may extend past the viewport width.
      out.wideElements = [];
      document.querySelectorAll('body *').forEach(elm => {
        const r = elm.getBoundingClientRect();
        if (r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1)) {
          if (elm.id !== 'drawer' && !elm.closest('#drawer')) {
            out.wideElements.push(elm.tagName + '.' + (elm.className || '') + ':' + Math.round(r.right));
          }
        }
      });
      out.wideElements = out.wideElements.slice(0, 12);
      // Drawer opens and closes.
      document.getElementById('menuBtn').click(); await sleep(320);
      out.drawerOpen = document.getElementById('drawer').classList.contains('open');
      document.getElementById('drawerClose').click(); await sleep(320);
      out.drawerClosed = !document.getElementById('drawer').classList.contains('open');
      // Add a task through the real form.
      document.querySelector('[data-view="tasks"]').click(); await sleep(120);
      document.getElementById('taskTitle').value = 'Smoke task';
      document.getElementById('taskEstimate').value = '2';
      document.getElementById('taskForm').requestSubmit(); await sleep(120);
      out.taskAdded = document.getElementById('taskList').textContent.includes('Smoke task');
      // Add a blocklist site and check the preview.
      document.querySelector('[data-view="blocklist"]').click(); await sleep(120);
      document.getElementById('blockValue').value = 'https://www.Example.com/path?q=1';
      document.getElementById('blockForm').requestSubmit(); await sleep(120);
      out.hostsPreview = document.getElementById('hostsPreview').textContent;
      out.blockAdded = out.hostsPreview.includes('0.0.0.0 www.example.com');
      // Start then skip a 1-minute custom timer; a session must record.
      document.querySelector('[data-view="focus"]').click(); await sleep(120);
      document.getElementById('customMin').value = '1';
      document.getElementById('customForm').requestSubmit(); await sleep(80);
      out.customClock = document.getElementById('clock').textContent;
      document.getElementById('startPauseBtn').click(); await sleep(6500);
      out.runningClock = document.getElementById('clock').textContent;
      document.getElementById('skipBtn').click(); await sleep(200);
      out.afterSkip = window.__arjoFocus.counts();
      out.phaseAfterSkip = window.__arjoFocus.timer().kind;
      // Stats view renders chart + history.
      document.querySelector('[data-view="stats"]').click(); await sleep(350);
      out.statCards = document.querySelectorAll('.stat').length;
      out.historyRows = document.querySelectorAll('#historyBody tr').length;
      out.chartWidth = document.getElementById('chart').width;
      document.getElementById('exportCsvBtn').click(); await sleep(400);
      document.getElementById('exportJsonBtn').click(); await sleep(400);
      out.exportToast = document.getElementById('toast').textContent;
      document.querySelector('[data-view="profiles"]').click(); await sleep(120);
      out.profileRows = document.querySelectorAll('#profileList .item').length;
      document.querySelector('[data-view="guide"]').click(); await sleep(120);
      out.guideVisible = !document.getElementById('view-guide').hidden;
      document.querySelector('[data-view="focus"]').click(); await sleep(150);
      out.finalOverflowX = de.scrollWidth > de.clientWidth + 1;
      out.bodyHasByArj = /By A\\.R\\.J/.test(document.body.innerText);
      return out;
    })()`);
    win.show(); win.focus();
    await new Promise(r => setTimeout(r, 500));
    const png = (await win.webContents.capturePage()).toPNG();
    await fsp.writeFile(shot, png);
    await fsp.writeFile(shot + '.json', JSON.stringify(metrics, null, 2));
    exitConfirmed = true;
    app.quit();
  } catch (e) {
    await fail(e && e.stack || e);
  }
}

function registerIpc() {
  ipcMain.handle('af:set-running', (event, running) => {
    if (!isTrustedSender(event)) return { ok: false };
    timerRunning = running === true;
    return { ok: true };
  });
  ipcMain.handle('af:export-file', async (event, payload) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Untrusted sender refused.' };
    if (exportBusy) return { ok: false, error: 'Another export is already in progress. Wait for it to finish, then try again.' };
    exportBusy = true;
    let tmp = null;
    try {
      if (!payload || typeof payload !== 'object') throw new Error('Malformed export request.');
      const { filename, content } = payload;
      if (typeof filename !== 'string' || !EXPORT_NAME_RE.test(filename)) {
        throw new Error('Export filename was refused.');
      }
      if (typeof content !== 'string') throw new Error('Export content was refused.');
      if (Buffer.byteLength(content, 'utf8') > MAX_EXPORT_BYTES) {
        throw new Error('Export is larger than 5 MB and was refused.');
      }
      const smokeDir = process.env.ARJO_FOCUS_SMOKE_EXPORT_DIR;
      let target;
      if (smokeDir) {
        target = path.join(smokeDir, filename);
      } else {
        const result = await dialog.showSaveDialog(win, {
          title: 'Save export',
          defaultPath: path.join(app.getPath('documents'), filename),
        });
        if (result.canceled || !result.filePath) return { ok: false, canceled: true };
        target = result.filePath;
      }
      /* Never write through a symlink or over a hard-linked file, and
         never follow a pre-planted temp symlink: the temp name is
         unpredictable and created exclusively. */
      const existing = await fsp.lstat(target).catch(() => null);
      if (existing) {
        if (existing.isSymbolicLink()) throw new Error('The chosen path is a symbolic link. Choose a regular file instead; nothing was written.');
        if (!existing.isFile()) throw new Error('The chosen path is not a regular file; nothing was written.');
        if (existing.nlink > 1) throw new Error('The chosen file is hard-linked to another name. Choose a different file; nothing was written.');
      }
      tmp = `${target}.tmp-${process.pid}-${crypto.randomBytes(8).toString('hex')}`;
      const handle = await fsp.open(tmp, 'wx', 0o600);
      try {
        await handle.writeFile(content, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      /* Read-back verification by hash, not size alone. */
      const written = await fsp.readFile(tmp);
      const want = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
      const got = crypto.createHash('sha256').update(written).digest('hex');
      if (got !== want) throw new Error('Written file did not verify; export discarded.');
      await fsp.rename(tmp, target);
      tmp = null;
      return { ok: true, path: target };
    } catch (e) {
      if (tmp) await fsp.unlink(tmp).catch(() => {});
      return { ok: false, error: String(e && e.message || e).slice(0, 500) };
    } finally {
      exportBusy = false;
    }
  });
}

app.whenReady().then(() => {
  if (!gotInstanceLock) return;
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => { app.quit(); });
