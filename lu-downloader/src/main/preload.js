'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('lu', {
  call: async (method, ...args) => {
    const r = await ipcRenderer.invoke('lu', method, args);
    if (r.error) throw Object.assign(new Error(r.error.message || r.error.code), { code: r.error.code });
    return r.value;
  },
  on: (fn) => { ipcRenderer.on('lu', (_e, type, data) => fn(type, data)); },
  pathOf: (file) => webUtils.getPathForFile(file),
  platform: process.platform,
});
