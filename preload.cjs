const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('kp', {
  envStatus: () => ipcRenderer.invoke('env:status'),
  list: () => ipcRenderer.invoke('lib:list'),
  add: (paths) => ipcRenderer.invoke('lib:add', paths),
  pick: () => ipcRenderer.invoke('lib:pick'),
  retry: (id) => ipcRenderer.invoke('lib:retry', id),
  remove: (id) => ipcRenderer.invoke('lib:remove', id),
  load: (id) => ipcRenderer.invoke('song:load', id),
  patch: (id, patch) => ipcRenderer.invoke('song:patch', id, patch),
  searchLyrics: (query) => ipcRenderer.invoke('lyrics:search', query),
  chooseLyrics: (id, lrclibId) => ipcRenderer.invoke('lyrics:choose', id, lrclibId),
  pasteLyrics: (id, text) => ipcRenderer.invoke('lyrics:paste', id, text),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onUpdate: (cb) => ipcRenderer.on('song:update', (_e, song) => cb(song)),
  onRemoved: (cb) => ipcRenderer.on('song:removed', (_e, id) => cb(id)),
});
