const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('swingDeskDesktop', {
  isElectron: true,
  platform: process.platform,
});
