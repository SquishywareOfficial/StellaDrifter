const { contextBridge, ipcRenderer } = require('electron');

async function invoke(operation, ...args) {
  const result = await ipcRenderer.invoke('library:' + operation, ...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('orionLibrary', {
  about: () => invoke('about'),
  openWebsite: () => invoke('open-website'),
  openRepository: () => invoke('open-repository'),
  checkForUpdates: () => invoke('check-for-updates'),
  openRelease: () => invoke('open-release'),
  openWindowsScreenSaver: () => invoke('open-windows-screen-saver'),
  catalog: () => invoke('catalog'),
  downloadCatalog: () => invoke('download-catalog'),
  downloadImage: (id, variantId) => invoke('download-image', id, variantId),
  storage: () => invoke('storage'),
  deleteImage: (id) => invoke('delete-image', id),
  deleteAllImages: () => invoke('delete-all-images'),
  retryCleanup: () => invoke('retry-cleanup'),
  pickTiff: () => invoke('pick-tiff'),
  chooseFolder: () => invoke('choose-folder'),
  importTiff: (name) => invoke('import-tiff', name),
  cancelImport: () => invoke('cancel-import'),
  openViewer: (id) => invoke('open-viewer', id),
  openTourEditor: (id) => invoke('open-tour-editor', id),
  onProgress: (listener) => {
    ipcRenderer.on('library:progress', (_event, value) => listener(value));
  },
});
