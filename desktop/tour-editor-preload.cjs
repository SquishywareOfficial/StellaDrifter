const { contextBridge, ipcRenderer } = require('electron');

async function invoke(operation, ...args) {
  const result = await ipcRenderer.invoke('tour-editor:' + operation, ...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('stellaTourEditor', {
  getOptions: () => invoke('options'),
  openJson: (dirty) => invoke('open-json', dirty),
  save: (tour) => invoke('save-tour', tour),
  deleteSavedTour: (dirty) => invoke('delete-tour', dirty),
  exportJson: (tour) => invoke('export-json', tour),
});
