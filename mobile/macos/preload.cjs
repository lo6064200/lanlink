'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// macOS 版本只开放连接/切换服务器能力；Windows 专属的远程桌面输入与 AI 工作主机不暴露。
contextBridge.exposeInMainWorld('lanlinkDesktop', {
  isDesktop: true,
  platform: process.platform,
  appVersion: require('./package.json').version,
  getConnectState: () => ipcRenderer.invoke('lanlink:get-connect-state'),
  probeServer: (url) => ipcRenderer.invoke('lanlink:probe-server', url),
  connect: (url) => ipcRenderer.invoke('lanlink:connect', url),
  openConnect: () => ipcRenderer.invoke('lanlink:open-connect'),
  openExternal: (url) => ipcRenderer.invoke('lanlink:open-external', url),
});
