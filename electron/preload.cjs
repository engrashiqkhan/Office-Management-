const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', {
  isDesktop: true,
  getPaths: () => ipcRenderer.invoke('desktop:get-paths'),
  detectDrive: () => ipcRenderer.invoke('desktop:detect-drive'),
  pickManagementFolder: () => ipcRenderer.invoke('desktop:pick-management-folder'),
  saveWorkspaceDir: (nextDir) => ipcRenderer.invoke('desktop:save-workspace-dir', nextDir),
  openFolder: (targetPath) => ipcRenderer.invoke('desktop:open-folder', targetPath),
});
