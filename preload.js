const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mixlab', {
  desktop: true,
  platform: process.platform,
  pickXml: () => ipcRenderer.invoke('pick-xml'),
  readText: p => ipcRenderer.invoke('read-text', p),
  readAudio: p => ipcRenderer.invoke('read-audio', p),
  fileTime: p => ipcRenderer.invoke('file-time', p),
  mixSave: (id, json, audio) => ipcRenderer.invoke('mix-save', id, json, audio),
  mixLoad: id => ipcRenderer.invoke('mix-load', id),
  mixDelete: id => ipcRenderer.invoke('mix-delete', id),
  mixExport: (id, name) => ipcRenderer.invoke('mix-export', id, name)
});
