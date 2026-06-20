const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  isElectron: true,
  minimize: () => require('electron').ipcRenderer.send('minimize'),
  close: () => require('electron').ipcRenderer.send('close'),
});
