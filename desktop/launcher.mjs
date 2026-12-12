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
const format = new Intl.NumberFormat();

let activity;
let images = [];
let draft;
let canceling = false;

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
    showStatus('');
    canceling = false;
    progressBar.removeAttribute('value');
    progressText.textContent = 'Reading TIFF…';
    progressPercent.textContent = '';
    const result = await api.importTiff(imageName.value);
    draft = undefined;
    showCatalog(result, result.id);
    showStatus('Image ready to open.');
  }).then(() => {
    if (!draft) openViewer.focus();
  });
});
cancelImport.addEventListener('click', async () => {
  canceling = true;
  progressText.textContent = 'Canceling import…';
  updateControls();
  try {
    await api.cancelImport();
  } catch (error) {
    showStatus(error.message, true);
  }
});
openViewer.addEventListener('click', () => act('open', () => api.openViewer(imageSelect.value)));
api.onProgress((value) => {
  if (activity !== 'import' || canceling) return;
  progressText.textContent = value === 100 ? 'Finishing import…' : 'Building image tiles…';
  progressBar.value = value;
  progressPercent.textContent = value + '%';
});

await act('load', async () => showCatalog(await api.catalog()));

async function act(kind, operation) {
  if (activity) return;
  activity = kind;
  updateControls();
  try {
    await operation();
  } catch (error) {
    showStatus(error.message, error.message !== 'Import canceled.');
  } finally {
    activity = undefined;
    updateControls();
  }
}

function showCatalog(data, selected = imageSelect.value) {
  images = data.images;
  directory.textContent = data.directory;
  directory.title = data.directory;
  imageSelect.replaceChildren(...images.map((item) => new Option(item.title, item.id)));
  if (images.some((item) => item.id === selected)) imageSelect.value = selected;
  updateSelection();
  updateControls();
}

function updateSelection() {
  const image = images.find((item) => item.id === imageSelect.value);
  thumbnail.hidden = !image;
  if (image) {
    thumbnail.src = 'orion://viewer' + image.overview;
    dimensions.textContent = format.format(image.width) + ' × ' + format.format(image.height);
  } else {
    thumbnail.removeAttribute('src');
    dimensions.textContent = 'Import a TIFF to add your first image.';
  }
}

function updateControls() {
  const busy = Boolean(activity);
  selection.hidden = Boolean(draft);
  libraryActions.hidden = Boolean(draft);
  imageSelect.disabled = busy || !images.length;
  openViewer.disabled = busy || !imageSelect.value;
  pickTiff.disabled = busy;
  chooseFolder.disabled = busy;
  form.hidden = !draft || activity === 'import';
  progress.hidden = activity !== 'import';
  cancelImport.disabled = canceling;
}

function showStatus(message, isError = false) {
  status.hidden = !message;
  status.textContent = message;
  status.toggleAttribute('data-error', isError);
}
