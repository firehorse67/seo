'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('seoApi', {
  getInfo: () => ipcRenderer.invoke('app:get-info'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  runAudit: (options) => ipcRenderer.invoke('audit:run', options),
  cancelAudit: () => ipcRenderer.invoke('audit:cancel'),
  exportReport: (payload) => ipcRenderer.invoke('report:export', payload),
  requestAiRecommendations: (payload) => ipcRenderer.invoke('ai:recommend', payload),
  copyText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  onProgress: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('audit:progress', listener);
    return () => ipcRenderer.removeListener('audit:progress', listener);
  }
});
