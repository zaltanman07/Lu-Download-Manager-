'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
// Köprüden fırlatılan hata yalnızca iletisini taşır, kodu yolda silinir. Bu yüzden sonuç olduğu gibi verilir; renderer/lu.js hataya çevirir.
contextBridge.exposeInMainWorld('luBridge', {
  invoke: (method, args) => ipcRenderer.invoke('lu', method, args),
  on: (fn) => { ipcRenderer.on('lu', (_e, type, data) => fn(type, data)); },
  pathOf: (file) => webUtils.getPathForFile(file),
  platform: process.platform,
});
