const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ukra', {
  listProjects: () => ipcRenderer.invoke('projects:list'),
  saveProject: project => ipcRenderer.invoke('projects:save', project),
  deleteProject: id => ipcRenderer.invoke('projects:delete', id),
  exportProject: project => ipcRenderer.invoke('projects:export', project),
  importProject: () => ipcRenderer.invoke('projects:import'),
  exportSheetCsv: payload => ipcRenderer.invoke('sheet:exportCsv', payload),
  importSheetCsv: () => ipcRenderer.invoke('sheet:importCsv'),
  exportDocument: payload => ipcRenderer.invoke('document:export', payload),
  exportCanvasPng: payload => ipcRenderer.invoke('canvas:exportPng', payload),
  importDesignImage: () => ipcRenderer.invoke('design:importImage'),
  focusWindow: () => ipcRenderer.invoke('app:focus'),
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  getUpdateStatus: () => ipcRenderer.invoke('updates:status'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  onUpdateStatus: callback => ipcRenderer.on('updates:status', (_event, status) => callback(status))
});
