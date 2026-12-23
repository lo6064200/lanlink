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
});
