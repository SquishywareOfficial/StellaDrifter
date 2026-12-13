const { contextBridge, ipcRenderer } = require('electron');

async function invoke(operation, ...args) {
  const result = await ipcRenderer.invoke('screen-saver:' + operation, ...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('orionScreenSaver', {
  options: () => invoke('options'),
  save: (directory, imageId, motion) => invoke('save', directory, imageId, motion),
});
