'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lanlinkDesktop', {
  isDesktop: true,
  platform: process.platform,
  arch: process.arch,
  getConnectState: () => ipcRenderer.invoke('lanlink:get-connect-state'),
  probeServer: (url) => ipcRenderer.invoke('lanlink:probe-server', url),
  connect: (url) => ipcRenderer.invoke('lanlink:connect', url),
  openConnect: () => ipcRenderer.invoke('lanlink:open-connect'),
  openExternal: (url) => ipcRenderer.invoke('lanlink:open-external', url),
  update: {
    status: () => ipcRenderer.invoke('lanlink:update-status'),
    check: (manual) => ipcRenderer.invoke('lanlink:update-check', !!manual),
    install: () => ipcRenderer.invoke('lanlink:update-install'),
    cancel: () => ipcRenderer.invoke('lanlink:update-cancel'),
    onStatus: (callback) => { const listener = (_event, status) => { try { callback(status); } catch {} }; ipcRenderer.on('lanlink:update-status', listener); return () => ipcRenderer.removeListener('lanlink:update-status', listener); },
  },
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
  remoteDesktop: {
    supported: true,
    inputSupported: process.platform === 'win32',
    listSources: () => ipcRenderer.invoke('lanlink:remote-list-sources'),
    selectSource: (id) => ipcRenderer.invoke('lanlink:remote-select-source', id),
    setInputAllowed: (sessionId, allowed) => ipcRenderer.invoke('lanlink:remote-set-input-allowed', sessionId, !!allowed),
    sendInput: (sessionId, event) => ipcRenderer.invoke('lanlink:remote-send-input', sessionId, event),
    onSourcesChanged: (callback) => {
      const listener = () => { try { callback(); } catch {} };
      ipcRenderer.on('lanlink:remote-sources-changed', listener);
      return () => ipcRenderer.removeListener('lanlink:remote-sources-changed', listener);
    },
  },
});
