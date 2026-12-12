const { contextBridge, ipcRenderer } = require('electron');

async function invoke(operation, ...args) {
  const result = await ipcRenderer.invoke('library:' + operation, ...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('orionLibrary', {
  catalog: () => invoke('catalog'),
  pickTiff: () => invoke('pick-tiff'),
  chooseFolder: () => invoke('choose-folder'),
  importTiff: (name) => invoke('import-tiff', name),
  cancelImport: () => invoke('cancel-import'),
  openViewer: (id) => invoke('open-viewer', id),
  onProgress: (listener) => {
    ipcRenderer.on('library:progress', (_event, value) => listener(value));
  },
});
