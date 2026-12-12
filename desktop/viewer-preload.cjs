const { contextBridge, ipcRenderer } = require('electron');

async function invoke(operation) {
  const result = await ipcRenderer.invoke('viewer:' + operation);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('orionViewerWindow', {
  getFullscreen: () => invoke('fullscreen'),
  toggleFullscreen: () => invoke('toggle-fullscreen'),
  exit: () => invoke('exit'),
  onFullscreenChanged: (listener) => {
    ipcRenderer.on('viewer:fullscreen-changed', (_event, value) => listener(value));
  },
});
