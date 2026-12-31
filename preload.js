'use strict';
/* ARJO Focus preload bridge. Owner: A.R.J. Narrow, validated surface. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('arjoFocus', Object.freeze({
  exportFile(filename, content) {
    if (typeof filename !== 'string' || typeof content !== 'string') {
      return Promise.resolve({ ok: false, error: 'Malformed export request.' });
    }
    return ipcRenderer.invoke('af:export-file', { filename, content });
  },
  setRunning(running) {
    return ipcRenderer.invoke('af:set-running', running === true);
  },
}));
