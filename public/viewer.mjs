import {
  chooseRoamStart, chooseRoamTarget, clampPose, createCoverage, cropFor, interpolate, makeGeometry, safeStart,
  seededRandom,
} from './camera.mjs';
import { createTourTimeline, parseTour } from './tour.mjs';

const params = new URLSearchParams(location.search);
const screensaver = params.get('screensaver') === '1';
if (screensaver) document.documentElement.classList.add('screensaver');
const player = document.querySelector('#player');
const image = document.querySelector('#image');
const status = document.querySelector('#status');
const caption = document.querySelector('#caption');
const stopCaption = document.querySelector('#stop-caption');
const title = document.querySelector('#title');
const credit = document.querySelector('#credit');
const images = document.querySelector('#images');
const play = document.querySelector('#play');
const tourButton = document.querySelector('#tour');
const roamButton = document.querySelector('#roam');
const roamSpeedControl = document.querySelector('#roam-speed-control');
const roamSpeedSelect = document.querySelector('#roam-speed');
const fpsSelect = document.querySelector('#fps');
const fullscreen = document.querySelector('#fullscreen');
const exitViewer = document.querySelector('#exit-viewer');
const desktopWindow = globalThis.orionViewerWindow;
let desktopFullscreen = false;

let fps = params.get('fps') === '25' ? 25 : 50;
fpsSelect.value = String(fps);
const roamSpeedKey = 'orion.roamSpeed';
try {
  const saved = screensaver ? params.get('roamSpeed') : localStorage.getItem(roamSpeedKey);
  if (Array.from(roamSpeedSelect.options).some((option) => option.value === saved)) {
    roamSpeedSelect.value = saved;
  }
} catch {
  // The speed control also works in browser profiles that disable storage.
}
let roamRate = Number(roamSpeedSelect.value);
const rendererPacer = makeRendererPacer();
// OpenSeadragon can redraw on its own as tiles load and blend, independent of camera updates.
OpenSeadragon.requestAnimationFrame = rendererPacer.request;
OpenSeadragon.cancelAnimationFrame = rendererPacer.cancel;
const providedSeed = params.get('seed');
const random = seededRandom(providedSeed === null
  ? crypto.getRandomValues(new Uint32Array(1))[0]
  : Number(providedSeed));

const viewer = OpenSeadragon({
  element: image,
  drawer: ['webgl', 'canvas'],
  showNavigationControl: false,
  mouseNavEnabled: false,
  keyboardNavEnabled: false,
  maxImageCacheCount: 128,
  imageLoaderLimit: 4,
  maxTilesPerFrame: 2,
  minPixelRatio: 0.995,
  blendTime: 0.25,
  preload: false,
  tileRetryMax: 1,
});
viewer.canvas.removeAttribute('tabindex');

let library = [];
let currentImage;
let tiledImage;
let geometry;
let coverage;
let tour;
let mode;
let pose;
let lastDrawnPose;
let path;
let roamStarted = false;
let ready = false;
let generation = 0;
let userPaused = false;
let idleTimer;
let frameId = 0;
let previousTime;
let nextFrame;
let elapsed = 0;

const roamSeconds = 30;
const tourEntrySeconds = 8;

images.addEventListener('change', () => loadImage(library.find((entry) => entry.id === images.value)));
play.addEventListener('click', togglePause);
tourButton.addEventListener('click', () => changeMode('tour'));
roamButton.addEventListener('click', () => changeMode('roam'));
roamSpeedSelect.addEventListener('change', () => {
  roamRate = Number(roamSpeedSelect.value);
  try {
    localStorage.setItem(roamSpeedKey, roamSpeedSelect.value);
  } catch {
    // Keep the selection for this session.
  }
});
fpsSelect.addEventListener('change', () => {
  fps = Number(fpsSelect.value);
  nextFrame = undefined;
  rendererPacer.reset();
});
fullscreen.addEventListener('click', toggleFullscreen);
if (desktopWindow) {
  exitViewer.hidden = false;
  exitViewer.addEventListener('click', () => desktopWindow.exit());
  desktopWindow.onFullscreenChanged(setDesktopFullscreen);
  desktopWindow.getFullscreen().then(setDesktopFullscreen).catch(() => {});
}
document.addEventListener('fullscreenchange', () => {
  updateFullscreenControl();
  wakeInterface();
});
document.addEventListener('visibilitychange', syncPlayback);
document.addEventListener('pointermove', wakeInterface, { capture: true, passive: true });
document.addEventListener('pointerdown', wakeInterface, { capture: true, passive: true });
document.addEventListener('keydown', (event) => {
  if (screensaver) return;
  wakeInterface();
  if (desktopWindow && !event.repeat) {
    if (event.key === 'Escape') {
      event.preventDefault();
      void desktopWindow.exit();
      return;
    }
    if (event.key === 'F11') {
      event.preventDefault();
      toggleFullscreen();
      return;
    }
  }
  if (!ready || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest('button, select, input')) return;
  if (event.code === 'Space') {
    event.preventDefault();
    togglePause();
  }
  if (event.code === 'KeyF') {
    event.preventDefault();
    toggleFullscreen();
  }
}, { capture: true });
viewer.addHandler('after-resize', updateGeometry);
window.addEventListener('resize', () => {
  updateFullscreenControl();
  wakeInterface();
});

await init();

async function init() {
  try {
    const response = await fetch('/api/library');
    if (!response.ok) throw new Error('The image library could not be opened.');
    library = await response.json();
    const requested = library.find((entry) => entry.id === params.get('image'));
    if (!library.length || (screensaver && !requested)) {
      showImageError(screensaver ? 'The selected image is unavailable.' : 'No images yet. Import a TIFF, then reopen the viewer.');
      return;
    }
    for (const entry of library) images.add(new Option(entry.title, entry.id));
    images.disabled = false;
    const first = requested || library.find((entry) => entry.id === 'orion') || library[0];
    await loadImage(first);
  } catch (error) {
    showImageError(error.message);
  }
}

async function loadImage(entry) {
  if (!entry) return;
  const activeGeneration = ++generation;
  ready = false;
  images.disabled = true;
  syncPlayback();
  viewer.close();
  currentImage = entry;
  tiledImage = undefined;
  pose = undefined;
  lastDrawnPose = undefined;
  tour = undefined;
  coverage = undefined;
  path = undefined;
  roamStarted = false;
  elapsed = 0;
  images.value = entry.id;
  title.textContent = entry.title;
  credit.hidden = entry.id !== 'orion' && entry.catalog?.imageId !== 'orion';
  caption.hidden = true;
  showStopCaption('');
  document.title = entry.title + ' · Stella Drifter';
  showStatus('Loading ' + entry.title + '…');
  try {
    const requestedMode = params.get('mode');
    const tourRequest = screensaver && requestedMode === 'roam' ? null : loadTour(entry);
    const [newTour, newCoverage] = await Promise.all([tourRequest, loadCoverage(entry.overview)]);
    if (generation !== activeGeneration) return;
    tour = newTour;
    coverage = newCoverage;
    mode = tour && requestedMode !== 'roam' ? 'tour' : 'roam';
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        viewer.removeHandler('open-failed', onError);
        resolve();
      };
      const onError = () => {
        viewer.removeHandler('open', onOpen);
        reject(new Error('The image pyramid could not be opened.'));
      };
      viewer.addOnceHandler('open', onOpen);
      viewer.addOnceHandler('open-failed', onError);
      const source = new OpenSeadragon.DziTileSource({
        width: entry.width, height: entry.height,
        tileSize: 512, tileOverlap: 1, fileFormat: 'png',
        tilesUrl: entry.dzi.replace(/\.dzi$/, '_files/'),
      });
      // The importer writes RGB PNGs. PNG alone is not a reason to blend tile edges as alpha.
      source.hasTransparency = () => false;
      viewer.open(source);
    });
    if (generation !== activeGeneration) return;
    tiledImage = viewer.world.getItemAt(0);
    // Exposing the initial crop before OSD requests the first visible tiles avoids fetching a whole-image view.
    updateGeometry();
    if (mode === 'roam') {
      startRoam();
      applyPose(pose);
    } else {
      applyTourFrame(0);
    }
    ready = true;
    caption.hidden = false;
    showStatus('');
    syncPlayback();
    updateControls();
    updateFullscreenControl();
    wakeInterface();
  } catch (error) {
    if (generation !== activeGeneration) return;
    showImageError(error.message);
    updateControls();
  } finally {
    if (generation === activeGeneration) images.disabled = false;
  }
}

async function loadTour(entry) {
  const result = await fetch('/api/tour/' + entry.id);
  if (result.status === 404) return null;
  if (!result.ok) throw new Error('The tour could not be opened.');
  return createTourTimeline(parseTour(await result.json(), entry));
}

async function loadCoverage(url) {
  const result = await fetch(url);
  if (!result.ok) throw new Error('The image overview could not be loaded.');
  const bitmap = await createImageBitmap(await result.blob());
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return createCoverage(canvas.width, canvas.height, pixels.data);
}

function updateGeometry() {
  if (!tiledImage || !image.clientWidth || !image.clientHeight) return;
  geometry = makeGeometry(currentImage.width, currentImage.height, image.clientWidth, image.clientHeight, devicePixelRatio);
  if (!pose) return;
  pose = clampPose(pose, geometry);
  if (mode === 'roam') {
    if (coverage(cropFor(pose, geometry)) < 0.98) pose = safeStart(geometry, coverage);
    setPath(pose);
  }
  applyPose(pose, true);
}

function changeMode(next) {
  if (!ready || next === mode || (next === 'tour' && !tour)) return;
  mode = next;
  elapsed = 0;
  previousTime = undefined;
  showStopCaption('');
  if (mode === 'roam') {
    startRoam();
  } else {
    path = { from: pose, to: tour.at(0, geometry).pose, start: 0, end: tourEntrySeconds };
  }
  applyPose(pose);
  updateControls();
}

function startRoam() {
  if (!roamStarted) {
    pose = chooseRoamStart(geometry, coverage, random);
    roamStarted = true;
  } else if (coverage(cropFor(pose, geometry)) < 0.98) {
    pose = safeStart(geometry, coverage);
  }
  setPath(pose);
}

function setPath(from) {
  path = {
    from, to: chooseRoamTarget(from, geometry, coverage, random),
    start: elapsed, end: elapsed + roamSeconds,
  };
}

function playing() {
  return ready && !userPaused && !document.hidden;
}

function syncPlayback() {
  rendererPacer.sync();
  if (!playing()) {
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    previousTime = undefined;
  } else if (!frameId) {
    frameId = requestAnimationFrame(frame);
  }
  updateControls();
}

function frame(now) {
  frameId = 0;
  if (!playing()) return;
  if (previousTime !== undefined) {
    const seconds = Math.min(0.25, (now - previousTime) / 1000);
    elapsed += seconds * (mode === 'roam' ? roamRate : 1);
  }
  previousTime = now;
  const interval = 1000 / fps;
  nextFrame ??= now;
  if (now + 0.75 >= nextFrame) {
    if (nextFrame < now - interval) nextFrame = now;
    nextFrame += interval;
    if (mode === 'roam' && elapsed >= path.end) setPath(path.to);
    if (path && (mode === 'roam' || elapsed < path.end)) {
      applyPose(interpolate(path.from, path.to, (elapsed - path.start) / (path.end - path.start)));
    } else {
      applyTourFrame(elapsed - (path?.end ?? 0));
    }
  }
  frameId = requestAnimationFrame(frame);
}

function applyTourFrame(seconds) {
  const sample = tour.at(seconds, geometry);
  applyPose(sample.pose);
  showStopCaption(sample.caption);
}

function showStopCaption(text) {
  if (stopCaption.textContent === text) return;
  stopCaption.textContent = text;
  stopCaption.hidden = !text;
}

function applyPose(next, force = false) {
  pose = clampPose(next, geometry);
  if (!force && lastDrawnPose && pose.every((value, index) => value === lastDrawnPose[index])) return;
  lastDrawnPose = pose;
  const crop = cropFor(pose, geometry);
  const width = currentImage.width;
  const height = currentImage.height;
  const bounds = tiledImage.imageToViewportRectangle(crop.x * width, crop.y * height, crop.width * width, crop.height * height);
  viewer.viewport.fitBounds(bounds, true);
  viewer.forceRedraw();
}

function makeRendererPacer() {
  const queued = new Map();
  let sequence = 0;
  let pending = 0;
  let due;

  function sync() {
    if (document.hidden) {
      if (pending) cancelAnimationFrame(pending);
      pending = 0;
    } else if (!pending && queued.size) {
      pending = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    pending = 0;
    const interval = 1000 / fps;
    due ??= now;
    if (now + 0.75 >= due) {
      if (due < now - interval) due = now;
      due += interval;
      for (const id of [...queued.keys()]) {
        const callback = queued.get(id);
        queued.delete(id);
        callback?.(now);
      }
    }
    sync();
  }

  return {
    request(callback) {
      const id = ++sequence;
      queued.set(id, callback);
      sync();
      return id;
    },
    cancel(id) { queued.delete(id); },
    reset() { due = undefined; },
    sync,
  };
}

function togglePause() {
  if (!ready) return;
  userPaused = !userPaused;
  syncPlayback();
  wakeInterface();
}

function toggleFullscreen() {
  if (desktopWindow) {
    desktopWindow.toggleFullscreen().then(setDesktopFullscreen)
      .catch(() => fullscreenHint('Fullscreen is unavailable.'));
    return;
  }
  if (!document.fullscreenElement && fillsScreen()) {
    fullscreenHint('Press F11 to exit Edge fullscreen.');
    return;
  }
  const change = document.fullscreenElement ? document.exitFullscreen() : player.requestFullscreen();
  change.catch(() => fullscreenHint('Press F11 to switch Edge to fullscreen.'));
}

function setDesktopFullscreen(active) {
  desktopFullscreen = active;
  updateFullscreenControl();
  wakeInterface();
}

function fullscreenHint(message) {
  showStatus(message);
  setTimeout(() => {
    if (status.textContent === message) showStatus('');
  }, 4500);
}

function fillsScreen() {
  return Math.abs(innerWidth - screen.width) <= 1 && Math.abs(innerHeight - screen.height) <= 1;
}

function updateFullscreenControl() {
  const label = isViewerFullscreen() ? 'Exit fullscreen' : 'Enter fullscreen';
  fullscreen.setAttribute('aria-label', label);
  fullscreen.title = label + (desktopWindow ? ' (F11)' : ' (F)');
}

function isViewerFullscreen() {
  return desktopWindow ? desktopFullscreen : Boolean(document.fullscreenElement) || fillsScreen();
}

function wakeInterface() {
  delete player.dataset.idle;
  delete player.dataset.pointerIdle;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    player.dataset.pointerIdle = '';
    if (isViewerFullscreen() && playing()) player.dataset.idle = '';
  }, 3500);
}

function updateControls() {
  play.disabled = !ready;
  tourButton.disabled = !ready || !tour;
  roamButton.disabled = !ready;
  roamSpeedControl.hidden = !ready || mode !== 'roam';
  tourButton.setAttribute('aria-pressed', String(mode === 'tour'));
  roamButton.setAttribute('aria-pressed', String(mode === 'roam'));
  play.dataset.paused = String(userPaused);
  play.setAttribute('aria-label', userPaused ? 'Play' : 'Pause');
  play.title = userPaused ? 'Play (Space)' : 'Pause (Space)';
}

function showStatus(message) {
  status.textContent = message;
  status.hidden = !message;
}

function showImageError(message) {
  if (screensaver && desktopWindow) void desktopWindow.exit().catch(() => {});
  else showStatus(message);
}
