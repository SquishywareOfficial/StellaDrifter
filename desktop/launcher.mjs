const api = window.orionLibrary;
const selection = document.querySelector('#selection');
const libraryActions = document.querySelector('#library-actions');
const imageSelect = document.querySelector('#image');
const thumbnail = document.querySelector('#thumbnail');
const dimensions = document.querySelector('#dimensions');
const directory = document.querySelector('#directory');
const chooseFolder = document.querySelector('#choose-folder');
const pickTiff = document.querySelector('#pick-tiff');
const openViewer = document.querySelector('#open-viewer');
const openTourEditor = document.querySelector('#open-tour-editor');
const form = document.querySelector('#import-form');
const filename = document.querySelector('#file-name');
const imageName = document.querySelector('#image-name');
const discardDraft = document.querySelector('#discard-draft');
const progress = document.querySelector('#import-progress');
const progressText = document.querySelector('#progress-text');
const progressPercent = document.querySelector('#progress-percent');
const progressBar = document.querySelector('#progress-bar');
const cancelImport = document.querySelector('#cancel-import');
const status = document.querySelector('#status');
const downloadImage = document.querySelector('#download-image');
const downloadDialog = document.querySelector('#download-dialog');
const downloadStatus = document.querySelector('#download-status');
const downloadScenes = document.querySelector('#download-scenes');
const downloadOptions = document.querySelector('#download-options');
const downloadSize = document.querySelector('#download-size');
const downloadCredit = document.querySelector('#download-credit');
const downloadImport = document.querySelector('#download-import');
const appDataUsed = document.querySelector('#app-data-used');
const processedUsed = document.querySelector('#processed-images-used');
const manageLibrary = document.querySelector('#manage-library');
const manageDialog = document.querySelector('#manage-dialog');
const manageDirectory = document.querySelector('#manage-directory');
const manageStatus = document.querySelector('#manage-status');
const manageImages = document.querySelector('#manage-images');
const deleteAll = document.querySelector('#delete-all');
const closeManage = document.querySelector('#close-manage');
const pendingCleanup = document.querySelector('#pending-cleanup');
const pendingSize = document.querySelector('#pending-size');
const retryCleanup = document.querySelector('#retry-cleanup');
const screenSaverButton = document.querySelector('#screen-saver');
const aboutDialog = document.querySelector('#about-dialog');
const aboutVersion = document.querySelector('#about-version');
const websiteLink = document.querySelector('#website-link');
const projectLink = document.querySelector('#project-link');
const checkUpdates = document.querySelector('#check-for-updates');
const updateStatus = document.querySelector('#update-status');
const openRelease = document.querySelector('#open-release');
const format = new Intl.NumberFormat();

let activity;
let images = [];
let draft;
let canceling = false;
let selectedDownload;
let storage;
let storageRequest = 0;

imageSelect.addEventListener('change', updateSelection);
chooseFolder.addEventListener('click', () => act('dialog', async () => {
  const result = await api.chooseFolder();
  if (result) showCatalog(result);
}));
pickTiff.addEventListener('click', () => act('dialog', async () => {
  const result = await api.pickTiff();
  if (!result) return;
  draft = result;
  filename.textContent = draft.name;
  imageName.value = draft.title.slice(0, 96);
  showStatus('');
}).then(() => {
  if (draft) imageName.select();
}));
discardDraft.addEventListener('click', () => {
  draft = undefined;
  updateControls();
  pickTiff.focus();
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!draft || activity) return;
  void act('import', async () => {
    startProgress('Reading TIFF…', 'Cancel import');
    const result = await api.importTiff(imageName.value);
    draft = undefined;
    showCatalog(result, result.id);
    showStatus('Image ready to launch. You can delete the original TIFF to free up space.');
  }).then(() => {
    if (!draft) openViewer.focus();
  });
});
downloadImage.addEventListener('click', () => act('download-catalog', async () => {
  downloadScenes.replaceChildren();
  downloadOptions.hidden = true;
  selectedDownload = undefined;
  announce(downloadStatus, 'Loading images…');
  downloadDialog.showModal();
  const items = await api.downloadCatalog();
  renderDownloads(items);
  announce(downloadStatus, '');
}, (message) => announce(downloadStatus, message, true)));
document.querySelector('#close-download').addEventListener('click', () => downloadDialog.close());
downloadImport.addEventListener('click', () => {
  const imageId = selectedDownload?.id;
  const variantId = downloadSize.value;
  if (!imageId || !variantId || activity) return;
  downloadDialog.close();
  void act('download', async () => {
    startProgress('Starting download…', 'Cancel download');
    const result = await api.downloadImage(imageId, variantId);
    showCatalog(result, result.id);
    const message = result.existing ? 'This resolution is already in your library.' : 'Image downloaded and ready to launch.';
    showStatus(result.warning ? message + ' ' + result.warning : message, Boolean(result.warning));
  }).then(() => {
    if (!openViewer.disabled) openViewer.focus();
  });
});
cancelImport.addEventListener('click', async () => {
  canceling = true;
  progressText.textContent = 'Canceling…';
  updateControls();
  try {
    await api.cancelImport();
  } catch (error) {
    showStatus(error.message, true);
  }
});
openViewer.addEventListener('click', () => act('open', () => api.openViewer(imageSelect.value)));
openTourEditor.addEventListener('click', () => act('open', () => api.openTourEditor(imageSelect.value)));
document.addEventListener('keydown', event => {
  if (event.code !== 'KeyT' || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.repeat) return;
  if (openTourEditor.disabled || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  openTourEditor.click();
});
api.onProgress((value) => {
  if (!processing() || canceling) return;
  if (value.phase === 'download') {
    const percent = value.total ? Math.min(100, Math.floor(100 * value.downloaded / value.total)) : undefined;
    progressText.textContent = 'Downloading image…';
    progressPercent.textContent = bytes(value.downloaded) + (value.total ? ' of ' + bytes(value.total) : '');
    if (percent === undefined) progressBar.removeAttribute('value');
    else progressBar.value = percent;
  } else {
    progressText.textContent = value.percent === 100 ? 'Finishing import…' : 'Building image tiles…';
    progressBar.value = value.percent;
    progressPercent.textContent = value.percent + '%';
  }
});
manageLibrary.addEventListener('click', () => {
  manageDirectory.textContent = directory.textContent;
  announce(manageStatus, storage ? '' : 'Calculating library usage…');
  renderManagement();
  manageDialog.showModal();
  void refreshStorage();
});
closeManage.addEventListener('click', () => manageDialog.close());
manageDialog.addEventListener('cancel', (event) => {
  if (activity === 'manage') event.preventDefault();
});
deleteAll.addEventListener('click', () => removeImages(() => api.deleteAllImages()));
retryCleanup.addEventListener('click', () => act('manage', async () => {
  const failures = await api.retryCleanup();
  announce(manageStatus, failures.length ? failures.join('\n') : 'Temporary files removed.', Boolean(failures.length));
  await refreshStorage();
}, (message) => announce(manageStatus, message, true)));

screenSaverButton.addEventListener('click', () => act('screen-saver', () => api.openWindowsScreenSaver()));

document.querySelector('#about').addEventListener('click', async () => {
  aboutDialog.showModal();
  try {
    const info = await api.about();
    announce(aboutVersion, 'Version ' + info.version);
    websiteLink.href = info.website;
    projectLink.href = info.repository;
    projectLink.hidden = false;
  } catch (error) {
    announce(aboutVersion, error.message, true);
  }
});
document.querySelector('#close-about').addEventListener('click', () => aboutDialog.close());
websiteLink.addEventListener('click', (event) => {
  event.preventDefault();
  void api.openWebsite().catch(showUpdateError);
});
projectLink.addEventListener('click', (event) => {
  event.preventDefault();
  void api.openRepository().catch(showUpdateError);
});
checkUpdates.addEventListener('click', async () => {
  checkUpdates.disabled = true;
  openRelease.hidden = true;
  announce(updateStatus, 'Checking for updates…');
  try {
    const latest = await api.checkForUpdates();
    announce(updateStatus, latest ? 'Version ' + latest + ' is available.' : 'You’re up to date.');
    openRelease.hidden = !latest;
  } catch (error) {
    showUpdateError(error);
  } finally {
    checkUpdates.disabled = false;
  }
});
openRelease.addEventListener('click', () => api.openRelease().catch(showUpdateError));

await act('load', async () => {
  const data = await api.catalog();
  screenSaverButton.hidden = !data.screenSaverInstalled;
  showCatalog(data);
});

async function act(kind, operation, onError = (message) => showStatus(message, !message.endsWith(' canceled.'))) {
  if (activity) return;
  activity = kind;
  updateControls();
  try {
    await operation();
  } catch (error) {
    onError(error.message);
    if (kind === 'import' || kind === 'download') void refreshStorage();
  } finally {
    activity = undefined;
    updateControls();
  }
}

function showCatalog(data, selected = imageSelect.value) {
  images = data.images;
  if (storage?.directory !== data.directory) {
    storage = undefined;
    appDataUsed.textContent = processedUsed.textContent = 'Calculating…';
  }
  directory.textContent = data.directory;
  directory.title = data.directory;
  imageSelect.replaceChildren(...images.map((item) => new Option(item.title, item.id)));
  if (images.some((item) => item.id === selected)) imageSelect.value = selected;
  updateSelection();
  updateControls();
  void refreshStorage();
}

function updateSelection() {
  const image = images.find((item) => item.id === imageSelect.value);
  thumbnail.hidden = !image;
  if (image) {
    thumbnail.src = 'orion://viewer' + image.overview;
    dimensions.textContent = resolution(image);
  } else {
    thumbnail.removeAttribute('src');
    dimensions.textContent = 'Download an image or import a TIFF to get started.';
  }
}

function updateControls() {
  const busy = Boolean(activity);
  selection.hidden = Boolean(draft);
  libraryActions.hidden = Boolean(draft);
  imageSelect.disabled = busy || !images.length;
  downloadImage.disabled = busy;
  openViewer.disabled = busy || !imageSelect.value;
  openTourEditor.disabled = busy || Boolean(draft) || !imageSelect.value;
  pickTiff.disabled = busy;
  chooseFolder.disabled = busy;
  manageLibrary.disabled = busy;
  screenSaverButton.disabled = busy;
  form.hidden = !draft || activity === 'import';
  progress.hidden = !processing();
  cancelImport.disabled = canceling;
  downloadImport.disabled = busy || !selectedDownload || !downloadSize.value;
  deleteAll.disabled = busy || !storage?.images.some((image) => image.removable);
  retryCleanup.disabled = busy;
  closeManage.disabled = activity === 'manage';
  for (const button of manageImages.querySelectorAll('button')) {
    button.disabled = busy || button.dataset.removable !== 'true';
  }
}

function showStatus(message, isError = false) {
  announce(status, message, isError);
}

function showUpdateError(error) {
  announce(updateStatus, error.message, true);
}

function announce(element, message, isError = false) {
  element.hidden = !message;
  element.textContent = message;
  element.toggleAttribute('data-error', isError);
}

function processing() {
  return activity === 'import' || activity === 'download';
}

function startProgress(message, cancelLabel) {
  showStatus('');
  canceling = false;
  progressBar.removeAttribute('value');
  progressText.textContent = message;
  progressPercent.textContent = '';
  cancelImport.textContent = cancelLabel;
  updateControls();
}

function renderDownloads(items) {
  for (const item of items) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'download-card';
    button.dataset.id = item.id;
    const preview = document.createElement('span');
    preview.className = 'scene-preview';
    const image = document.createElement('img');
    image.alt = '';
    image.src = '/catalog-thumbnail/' + item.id;
    image.addEventListener('error', () => { image.hidden = true; });
    preview.append(image);
    const name = document.createElement('span');
    name.className = 'scene-name';
    name.textContent = item.title;
    button.append(preview, name);
    button.addEventListener('click', () => selectDownload(item));
    downloadScenes.append(button);
  }
  if (items.length) selectDownload(items[0]);
}

function selectDownload(item) {
  selectedDownload = item;
  for (const button of downloadScenes.children) {
    button.setAttribute('aria-pressed', String(button.dataset.id === item.id));
  }
  downloadSize.replaceChildren(...item.variants.map((variant) => {
    const name = [variant.label, resolution(variant), variant.format.toUpperCase(), 'about ' + bytes(variant.bytes)]
      .filter(Boolean).join(' · ');
    return new Option(name, variant.id);
  }));
  downloadSize.selectedIndex = 0;
  downloadCredit.textContent = item.credit;
  downloadOptions.hidden = false;
  updateControls();
}

async function refreshStorage() {
  const request = ++storageRequest;
  try {
    const result = await api.storage();
    if (request !== storageRequest) return;
    storage = result;
    const prefix = result.incomplete ? 'At least ' : '';
    appDataUsed.textContent = prefix + bytes(result.appDataBytes);
    processedUsed.textContent = prefix + bytes(result.processedBytes);
    if (manageDialog.open) {
      renderManagement();
      if (manageStatus.textContent === 'Calculating library usage…') {
        announce(manageStatus, result.images.length ? '' : 'No processed images in this library.');
      }
    }
  } catch (error) {
    if (request !== storageRequest) return;
    storage = undefined;
    appDataUsed.textContent = processedUsed.textContent = 'Unavailable';
    if (manageDialog.open) announce(manageStatus, error.message, true);
    renderManagement();
  }
}

function renderManagement() {
  manageImages.replaceChildren();
  for (const image of storage?.images ?? []) {
    const row = document.createElement('li');
    const details = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = image.title;
    const size = document.createElement('small');
    size.textContent = resolution(image) + ' · ' + bytes(image.bytes);
    details.append(name, size);
    if (!image.removable) {
      const reason = document.createElement('small');
      reason.textContent = image.reason;
      details.append(reason);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Delete';
    button.setAttribute('aria-label', 'Delete ' + image.title);
    button.dataset.removable = String(image.removable);
    button.addEventListener('click', () => removeImages(() => api.deleteImage(image.id)));
    row.append(details, button);
    manageImages.append(row);
  }
  pendingCleanup.hidden = !storage?.pendingCount;
  if (storage?.pendingCount) pendingSize.textContent = bytes(storage.pendingBytes) + ' awaiting cleanup';
  updateControls();
}

function removeImages(operation) {
  return act('manage', async () => {
    const result = await operation();
    if (!result) return;
    storage = undefined;
    renderManagement();
    showCatalog(result);
    const summary = result.removed + (result.removed === 1 ? ' image removed.' : ' images removed.');
    const extra = result.skipped ? [result.skipped + ' unverified folders were kept.'] : [];
    announce(manageStatus, [summary, ...result.failures, ...extra].join('\n'), Boolean(result.failures.length));
  }, (message) => announce(manageStatus, message, true));
}

function resolution({ width, height }) {
  return format.format(width) + ' × ' + format.format(height);
}

function bytes(value) {
  if (value < 1024) return value + ' B';
  const exponent = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
  return (value / 1024 ** exponent).toFixed(1) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][exponent];
}
