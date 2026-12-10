const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('scriptSketchAPI', {
  isElectron: true,
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  isFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  openProject: () => ipcRenderer.invoke('file:open-project'),
  openProjectByPath: (filePath) => ipcRenderer.invoke('file:open-project-by-path', filePath),
  cloudDetectFolders: () => ipcRenderer.invoke('cloud:detect-folders'),
  cloudPickFolder: (provider) => ipcRenderer.invoke('cloud:pick-folder', provider),
  cloudOpenAuth: (url) => ipcRenderer.invoke('cloud:open-auth', url),
  onOAuthToken: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('cloud:oauth-token', listener);
    return () => ipcRenderer.removeListener('cloud:oauth-token', listener);
  },
  saveProject: (payload) => ipcRenderer.invoke('file:save-project', payload),
  saveProjectAs: (payload) => ipcRenderer.invoke('file:save-project-as', payload),
  versionUp: (payload) => ipcRenderer.invoke('file:version-up', payload),
  openScript: () => ipcRenderer.invoke('file:open-script'),
  savePdf: (payload) => ipcRenderer.invoke('file:save-pdf', payload),
  exportBlender: (payload) => ipcRenderer.invoke('file:export-blender', payload),
  exportImageSequence: (payload) => ipcRenderer.invoke('file:export-image-sequence', payload),
  exportEditTimeline: (payload) => ipcRenderer.invoke('file:export-edit-timeline', payload),
  getScrapCount: () => ipcRenderer.invoke('scrap:count'),
  loadScrapBin: () => ipcRenderer.invoke('scrap:load'),
  appendScrapBin: (items) => ipcRenderer.invoke('scrap:append', items),
  saveScrapBin: (items) => ipcRenderer.invoke('scrap:save', items),
  startOfflineSpeech: (phrases) => ipcRenderer.invoke('speech:start', phrases),
  stopOfflineSpeech: () => ipcRenderer.invoke('speech:stop'),
  onSpeechEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('speech:event', listener);
    return () => ipcRenderer.removeListener('speech:event', listener);
  },
});
