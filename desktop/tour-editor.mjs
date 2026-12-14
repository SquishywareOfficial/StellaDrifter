import { cropFor, makeGeometry } from './camera.mjs';
import { createTourTimeline, newTour, parseTour } from './tour.mjs';

const api = window.stellaTourEditor;
const element = id => document.getElementById(id);
const map = element('map');
const previewCanvas = element('tour-preview');
const previewCaption = element('preview-caption');
const workspace = element('workspace');
const stopList = element('stops');
const stopFields = element('stop-fields');
const titleInput = element('tour-title');
const versionInput = element('tour-version');
const poseInputs = ['stop-x', 'stop-y', 'stop-width'].map(element);
const travelInput = element('stop-travel');
const holdInput = element('stop-hold');
const captionInput = element('stop-caption');
const movePin = element('move-pin');
const earlier = element('earlier');
const later = element('later');
const previewButton = element('preview-tour');
const openButton = element('open-json');
const exportButton = element('export-json');
const saveButton = element('save-tour');
const deleteSavedButton = element('delete-saved-tour');
const status = element('editor-status');

let image;
let overview;
let geometry;
let displayAspect;
let tour;
let selected = -1;
let mapRect;
let moving = false;
let dirty = false;
let hasSavedTour = false;
let busy = false;
let preview;

element('add-stop').addEventListener('click', () => addStop(.5, .5));
movePin.addEventListener('click', () => {
  moving = !moving;
  updateControls();
});
earlier.addEventListener('click', () => reorder(-1));
later.addEventListener('click', () => reorder(1));
element('remove-stop').addEventListener('click', () => {
  tour.stops.splice(selected, 1);
  selected = Math.min(selected, tour.stops.length - 1);
  moving = false;
  changed();
  refreshEditor();
});

map.addEventListener('click', event => {
  if (!mapRect || blocked()) return;
  const bounds = map.getBoundingClientRect();
  const x = (event.clientX - bounds.left - mapRect.x) / mapRect.width;
  const y = (event.clientY - bounds.top - mapRect.y) / mapRect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  if (moving) {
    const stop = tour.stops[selected];
    stop.pose[0] = x;
    stop.pose[1] = y;
    moving = false;
    changed();
    refreshEditor();
    return;
  }
  const clicked = tour.stops.findLastIndex(({ pose }) =>
    Math.hypot((x - pose[0]) * mapRect.width, (y - pose[1]) * mapRect.height) <= 13);
  if (clicked < 0) addStop(x, y);
  else chooseStop(clicked);
});

for (const [input, key] of [[titleInput, 'title'], [versionInput, 'version']]) {
  input.addEventListener('input', () => {
    tour[key] = input.value;
    changed();
  });
}
poseInputs.forEach((input, index) => {
  input.addEventListener('input', () => {
    tour.stops[selected].pose[index] = input.valueAsNumber / 100;
    changed();
  });
});
for (const [input, key] of [[travelInput, 'travelSeconds'], [holdInput, 'holdSeconds'], [captionInput, 'caption']]) {
  input.addEventListener('input', () => {
    tour.stops[selected][key] = input === captionInput ? input.value : input.valueAsNumber;
    changed();
  });
}

openButton.addEventListener('click', () => run(async () => {
  const imported = await api.openJson(dirty);
  if (!imported) return;
  loadDraft(imported);
  showStatus('Tour opened. Save it to this image to use it in playback.');
}));
saveButton.addEventListener('click', () => run(async () => {
  tour = await api.save(parseTour(tour, image));
  hasSavedTour = true;
  dirty = false;
  refreshEditor();
  showStatus('Tour saved. Launch this image to play it.');
}));
deleteSavedButton.addEventListener('click', () => run(async () => {
  const result = await api.deleteSavedTour(dirty);
  if (!result) return;
  hasSavedTour = false;
  loadDraft(result.tour ?? newTour(image));
  showStatus(result.tour ? 'Saved tour deleted. The bundled tour is active.' : 'Saved tour deleted. This image will open in Roam.');
}));
exportButton.addEventListener('click', () => run(async () => {
  const name = await api.exportJson(parseTour(tour, image));
  if (!name) return;
  dirty = false;
  showStatus('Exported ' + name + '.');
}));
previewButton.addEventListener('click', () => {
  if (preview) {
    stopPreview();
    return;
  }
  try {
    const timeline = createTourTimeline(parseTour(tour, image));
    moving = false;
    preview = { timeline };
    updateControls();
    preview.frame = requestAnimationFrame(previewStep);
  } catch (error) {
    showStatus(error.message, true);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && preview) stopPreview();
});
window.addEventListener('beforeunload', event => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = false;
});

try {
  const options = await api.getOptions();
  image = options.image;
  hasSavedTour = options.hasSavedTour;
  const { width, height, scaleFactor } = options.display;
  geometry = makeGeometry(image.width, image.height, width, height, scaleFactor);
  // The preview shows the authored crop even when the overview comes from a smaller download.
  geometry.minWidth = 0;
  displayAspect = width / height;
  element('image-label').textContent = image.title;
  element('display-label').textContent =
    Math.round(width * scaleFactor) + ' × ' + Math.round(height * scaleFactor) + ' display';
  overview = new Image();
  overview.src = new URL(image.overview, 'orion://viewer/').href;
  await overview.decode().catch(() => { throw new Error('The image overview could not be loaded.'); });
  workspace.hidden = false;
  loadDraft(options.tour ?? newTour(image));
  showStatus(options.warning ?? '', Boolean(options.warning));
  const resize = new ResizeObserver(draw);
  resize.observe(map);
  resize.observe(previewCanvas);
} catch (error) {
  showStatus(error.message, true);
}

function loadDraft(value) {
  tour = value;
  selected = tour.stops.length ? 0 : -1;
  moving = false;
  dirty = false;
  refreshEditor();
}

function addStop(x, y) {
  const previousWidth = tour.stops[selected]?.pose[2];
  const width = previousWidth > 0 && previousWidth <= 1 ? previousWidth : .24;
  tour.stops.splice(selected + 1, 0, { pose: [x, y, width], travelSeconds: 30, holdSeconds: 4 });
  selected++;
  moving = false;
  changed();
  refreshEditor();
  stopList.children[selected].scrollIntoView({ block: 'nearest' });
}

function chooseStop(index, focus = false) {
  selected = index;
  moving = false;
  refreshEditor();
  if (focus) stopList.children[selected].firstElementChild.focus();
}

function reorder(offset) {
  const from = selected;
  selected += offset;
  [tour.stops[from], tour.stops[selected]] = [tour.stops[selected], tour.stops[from]];
  changed();
  refreshEditor();
}

function refreshEditor() {
  titleInput.value = tour.title;
  versionInput.value = tour.version;
  const stop = tour.stops[selected];
  stopFields.hidden = !stop;
  element('empty-stops').hidden = Boolean(tour.stops.length);
  if (stop) {
    element('stop-title').textContent = 'Stop ' + (selected + 1);
    poseInputs.forEach((input, index) => {
      const value = stop.pose[index] * 100;
      input.value = Number.isFinite(value) ? Number(value.toPrecision(4)) : '';
    });
    travelInput.value = Number.isFinite(stop.travelSeconds) ? stop.travelSeconds : '';
    holdInput.value = Number.isFinite(stop.holdSeconds) ? stop.holdSeconds : '';
    captionInput.value = stop.caption ?? '';
  }
  stopList.replaceChildren(...tour.stops.map((stop, index) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(index === selected));
    button.addEventListener('click', () => chooseStop(index, true));
    const number = document.createElement('span');
    number.className = 'pin-number';
    number.textContent = String(index + 1);
    const name = document.createElement('span');
    name.className = 'stop-name';
    name.textContent = stopName(stop);
    button.append(number, name);
    row.append(button);
    return row;
  }));
  updateControls();
  draw();
}

function stopName(stop) {
  const caption = stop.caption?.trim();
  return caption ? caption.split('\n', 1)[0] : 'Untitled stop';
}

function changed() {
  dirty = true;
  const button = stopList.children[selected]?.firstElementChild;
  if (button) button.querySelector('.stop-name').textContent = stopName(tour.stops[selected]);
  showStatus('Unsaved changes.');
  updateControls();
  draw();
}

function blocked() {
  return busy || Boolean(preview);
}

function updateControls() {
  const blockedNow = blocked();
  titleInput.disabled = versionInput.disabled = openButton.disabled = blockedNow;
  element('add-stop').disabled = blockedNow;
  stopFields.disabled = selected < 0 || blockedNow;
  earlier.disabled = selected <= 0;
  later.disabled = selected >= tour.stops.length - 1;
  movePin.setAttribute('aria-pressed', String(moving));
  map.setAttribute('aria-disabled', String(blockedNow));
  for (const button of stopList.querySelectorAll('button')) button.disabled = blockedNow;
  const enough = tour.stops.length >= 2;
  saveButton.disabled = exportButton.disabled = blockedNow || !enough;
  deleteSavedButton.disabled = blockedNow;
  deleteSavedButton.hidden = !hasSavedTour;
  previewButton.disabled = busy || !enough;
  previewButton.textContent = preview ? 'Stop preview' : 'Preview tour';
  element('map-instructions').textContent = moving ? 'Click the map to move the selected stop.' :
    'Click the map to add a stop. Click a pin to select it.';
  const seconds = tour.stops.reduce((sum, stop) => sum + stop.travelSeconds + stop.holdSeconds, 0);
  element('tour-length').textContent = enough && Number.isFinite(seconds) && seconds > 0
    ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(seconds) + ' s per loop' : '';
}

async function run(operation) {
  if (blocked()) return;
  busy = true;
  updateControls();
  try {
    await operation();
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    busy = false;
    updateControls();
  }
}

function previewStep(now) {
  preview.started ??= now;
  preview.sample = preview.timeline.at((now - preview.started) / 1000, geometry);
  draw();
  preview.frame = requestAnimationFrame(previewStep);
}

function stopPreview() {
  cancelAnimationFrame(preview.frame);
  preview = undefined;
  updateControls();
  draw();
}

function draw() {
  const stop = tour.stops[selected];
  const validPose = stop?.pose.every(value => Number.isFinite(value) && value >= 0 && value <= 1) && stop.pose[2] > 0;
  const sample = preview?.sample ?? (validPose ? { pose: stop.pose, caption: stop.holdSeconds > 0 ? stop.caption : '' } : undefined);
  const crop = sample ? cropFor(sample.pose, geometry) : undefined;
  drawMap(crop);
  drawPreview(crop, sample?.caption);
}

function drawMap(crop) {
  const { context, width, height } = resizeCanvas(map);
  mapRect = fittedRect(width, height, image.width / image.height);
  const { x, y, width: w, height: h } = mapRect;
  context.drawImage(overview, x, y, w, h);
  if (crop) {
    context.strokeStyle = '#f5daff';
    context.lineWidth = 2;
    context.strokeRect(x + crop.x * w, y + crop.y * h, crop.width * w, crop.height * h);
  }
  const points = tour.stops.map(({ pose }) => {
    const [px, py] = pose;
    if (px >= 0 && px <= 1 && py >= 0 && py <= 1) return [x + px * w, y + py * h];
  });
  context.lineWidth = 1.5;
  context.strokeStyle = '#d6bfff';
  for (let i = 0; i < points.length; i++) {
    const from = points[i];
    const to = points[(i + 1) % points.length];
    if (!from || !to || points.length < 2) continue;
    context.setLineDash(i === points.length - 1 ? [4, 4] : []);
    context.beginPath();
    context.moveTo(...from);
    context.lineTo(...to);
    context.stroke();
  }
  context.setLineDash([]);
  context.font = '600 11px "Segoe UI", sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  points.forEach((point, index) => {
    if (!point) return;
    const [px, py] = point;
    context.beginPath();
    context.arc(px, py, 10, 0, 2 * Math.PI);
    context.fillStyle = index === selected ? '#eacfff' : '#25203b';
    context.fill();
    context.strokeStyle = index === selected ? '#201831' : '#eacfff';
    context.stroke();
    context.fillStyle = index === selected ? '#201831' : '#fff';
    context.fillText(String(index + 1), px, py + .5);
  });
}

function drawPreview(crop, caption) {
  const { context, width, height } = resizeCanvas(previewCanvas);
  if (crop) {
    const rect = fittedRect(width, height, displayAspect);
    const w = overview.naturalWidth;
    const h = overview.naturalHeight;
    context.drawImage(overview, crop.x * w, crop.y * h, crop.width * w, crop.height * h,
      rect.x, rect.y, rect.width, rect.height);
  }
  if (previewCaption.textContent !== (caption ?? '')) previewCaption.textContent = caption ?? '';
  previewCaption.hidden = !caption;
}

function resizeCanvas(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = Math.min(devicePixelRatio, 2);
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height };
}

function fittedRect(width, height, aspect) {
  const w = Math.min(width, height * aspect);
  const h = w / aspect;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

function showStatus(message, error = false) {
  status.textContent = message;
  status.toggleAttribute('data-error', error);
}
