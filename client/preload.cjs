'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lanlinkDesktop', {
  isDesktop: true,
  platform: process.platform,
  getConnectState: () => ipcRenderer.invoke('lanlink:get-connect-state'),
  probeServer: (url) => ipcRenderer.invoke('lanlink:probe-server', url),
  connect: (url) => ipcRenderer.invoke('lanlink:connect', url),
  openConnect: () => ipcRenderer.invoke('lanlink:open-connect'),
  openExternal: (url) => ipcRenderer.invoke('lanlink:open-external', url),
  aiHostsList: () => ipcRenderer.invoke('lanlink:ai-hosts-list'),
  aiHostAdd: (input) => ipcRenderer.invoke('lanlink:ai-host-add', input),
  aiHostRemove: (id) => ipcRenderer.invoke('lanlink:ai-host-remove', id),
  aiHostSetEnabled: (id, enabled) => ipcRenderer.invoke('lanlink:ai-host-set-enabled', id, enabled),
  aiHostSetRuntime: (id, input) => ipcRenderer.invoke('lanlink:ai-host-set-runtime', id, input),
  aiHostResume: (hostId) => ipcRenderer.invoke('lanlink:ai-host-resume', hostId || ''),
  onAiHostStatus: (callback) => {
    const listener = (_event, list) => { try { callback(list); } catch {} };
    ipcRenderer.on('lanlink:ai-host-status', listener);
    return () => ipcRenderer.removeListener('lanlink:ai-host-status', listener);
  },
});
