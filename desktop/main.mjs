import { app, BrowserWindow, dialog, ipcMain, net, protocol, screen, shell } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { lstat, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ignoreMissing, importImage } from '../importer.mjs';
import { defaultVips } from '../libvips.mjs';
import { listLibrary, startServer } from '../server.mjs';
import { newTour, parseTour } from '../public/tour.mjs';
import { readImageTour, readTourJson, writeTourJson } from '../tour-files.mjs';
import { downloadVariant, fetchThumbnail, loadCatalog, parseCatalog } from './download-catalog.mjs';
import {
  bytesLabel, createLibraryStage, inspectLibrary, libraryUsage, removeLibraryStage,
  removeImageTour, removeProcessedImages, retryLibraryCleanup, saveImageTour,
} from './library-storage.mjs';
import { checkForUpdate, latestReleaseUrl, repositoryUrl } from './update-check.mjs';
import { saveScreenSaver, screenSaverOptions, screenSaverPlayback } from './screen-saver.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const desktopDirectory = join(root, 'desktop');
const windowIcon = process.platform === 'win32' ? join(
  app.isPackaged ? process.resourcesPath : join(root, 'assets', 'icons'), 'StellaDrifter.ico',
) : undefined;
const productName = 'Stella Drifter';
const installedAppId = 'org.stelladrifter.desktop';
const portablePath = process.env.PORTABLE_EXECUTABLE_FILE ?? '';
const portableExecutable = app.isPackaged && isAbsolute(portablePath) ? portablePath : undefined;
const taskbarAppId = portableExecutable ? installedAppId + '.portable' : installedAppId;
const websiteUrl = 'https://squishyware.net/';
const localAppData = process.env.LOCALAPPDATA || app.getPath('appData');
const defaultProfile = join(localAppData, productName);
const previousProfile = join(localAppData, 'Orion Viewer');
// Use the existing profile on upgrade to keep the library location and playback preferences.
const usePreviousProfile = !existsSync(join(defaultProfile, 'desktop-settings.json')) &&
  (existsSync(join(previousProfile, 'desktop-settings.json')) || existsSync(join(previousProfile, 'library')));
const profile = resolve(app.commandLine.getSwitchValue('user-data-dir') ||
  (usePreviousProfile ? previousProfile : defaultProfile));
const saverMode = app.commandLine.hasSwitch('screensaver');
const runtimeProfile = saverMode ? join(profile, 'screensaver-runtime') : profile;
const saverExecutable = app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR
  ? join(dirname(process.execPath), 'Stella Drifter.scr') : undefined;
const settingsPath = join(profile, 'desktop-settings.json');
const libraryOrigin = 'orion://library/';
const viewerOrigin = 'orion://viewer/';
const saverOptionsOrigin = 'orion://screen-saver/';
const tourEditorOrigin = 'orion://tour-editor/';
const configureSaver = app.commandLine.hasSwitch('configure-screensaver');
let libraryWindow;
let viewerWindow;
let saverOptionsWindow;
let tourEditor;
let server;
let library;
let vips;
let pickedFile;
let currentImport;
let libraryChanging = false;
let closePromptOpen = false;
let quitting = false;

app.setName(productName);
if (process.platform === 'win32') app.setAppUserModelId(taskbarAppId);
mkdirSync(runtimeProfile, { recursive: true });
app.setPath('userData', runtimeProfile);
protocol.registerSchemesAsPrivileged([
  { scheme: 'orion', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const initialized = app.whenReady().then(initialize);
  app.on('second-instance', (_event, args) => {
    void initialized.then(() => {
      if (quitting) return;
      if (!saverMode && args.includes('--configure-screensaver')) return showScreenSaverOptions();
      const window = viewerWindow || libraryWindow;
      if (window) focusWindow(window);
      else if (!saverMode) return showLibrary();
    }).catch(showStartupError);
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => {
    server?.close();
    server?.closeAllConnections();
    app.quit();
  });
  void initialized.catch(showStartupError);
}

function showStartupError(error) {
  if (quitting) return;
  if (!saverMode) dialog.showErrorBox(productName + ' could not start', error.message);
  app.quit();
}

async function initialize() {
  const config = await readConfig(join(root, 'viewer.config.json'));
  const settings = await readConfig(settingsPath);
  if (isAbsolute(settings.library ?? '')) {
    library = settings.library;
  } else {
    library = await startingLibrary(config);
    if (!saverMode) await saveLibrary(library);
  }
  const playback = saverMode ? await screenSaverPlayback(root, profile, library) : null;
  if (saverMode && !playback) {
    app.quit();
    return;
  }
  if (app.isPackaged) {
    vips = join(process.resourcesPath, 'vips', 'bin', 'vips.exe');
  } else {
    vips = config.vips ? resolve(root, config.vips) : defaultVips(root);
  }
  server = await startServer({ appRoot: root, library: () => library, port: 0, quiet: true });
  const localServer = 'http://127.0.0.1:' + server.address().port;
  const bundled = saverMode ? [] : parseCatalog(JSON.parse(await readFile(join(root, 'StellaDrifterDownloads.json'), 'utf8')));
  let downloads = bundled;

  const windowFiles = {
    library: new Map([
      ['/', ['launcher.html', 'text/html; charset=utf-8']],
      ['/launcher.css', ['launcher.css', 'text/css; charset=utf-8']],
      ['/launcher.mjs', ['launcher.mjs', 'text/javascript; charset=utf-8']],
    ]),
    'screen-saver': new Map([
      ['/', ['screen-saver-options.html', 'text/html; charset=utf-8']],
      ['/launcher.css', ['launcher.css', 'text/css; charset=utf-8']],
      ['/screen-saver-options.mjs', ['screen-saver-options.mjs', 'text/javascript; charset=utf-8']],
    ]),
    'tour-editor': new Map([
      ['/', ['tour-editor.html', 'text/html; charset=utf-8']],
      ['/launcher.css', ['launcher.css', 'text/css; charset=utf-8']],
      ['/tour-editor.css', ['tour-editor.css', 'text/css; charset=utf-8']],
      ['/tour-editor.mjs', ['tour-editor.mjs', 'text/javascript; charset=utf-8']],
      ['/camera.mjs', ['../public/camera.mjs', 'text/javascript; charset=utf-8']],
      ['/tour.mjs', ['../public/tour.mjs', 'text/javascript; charset=utf-8']],
    ]),
  };
  protocol.handle('orion', async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    const url = new URL(request.url);
    if (url.hostname === 'viewer') {
      const response = await net.fetch(localServer + url.pathname + url.search, {
        method: request.method, cache: 'no-store',
      });
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      return new Response(response.body, { status: response.status, headers });
    }
    if (saverMode) return new Response(null, { status: 404 });
    if (url.hostname === 'library' && url.pathname.startsWith('/catalog-thumbnail/')) {
      const id = url.pathname.slice('/catalog-thumbnail/'.length);
      return catalogThumbnail(bundled, downloads.find((image) => image.id === id), request.method);
    }
    const file = Object.hasOwn(windowFiles, url.hostname) && windowFiles[url.hostname].get(url.pathname);
    if (!file) return new Response(null, { status: 404 });
    const [name, mime] = file;
    const body = request.method === 'HEAD' ? null : await readFile(join(desktopDirectory, name));
    return new Response(body, {
      headers: {
        'Content-Type': mime,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' orion://viewer; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      },
    });
  });

  secureHandlers('library', () => libraryWindow, {
    about: () => ({ version: app.getVersion(), website: websiteUrl, repository: repositoryUrl }),
    'open-website': () => shell.openExternal(websiteUrl),
    'open-repository': () => shell.openExternal(repositoryUrl),
    'check-for-updates': () => checkForUpdate(app.getVersion()),
    'open-release': () => shell.openExternal(latestReleaseUrl),
    'open-windows-screen-saver': openWindowsScreenSaver,
    catalog: async () => ({
      ...await catalog(),
      screenSaverInstalled: Boolean(saverExecutable && existsSync(saverExecutable)),
    }),
    'download-catalog': async () => {
      downloads = await loadCatalog(bundled);
      return downloads;
    },
    'download-image': (id, variantId) => startDownload(downloads, id, variantId),
    storage: () => libraryUsage(profile, library),
    'delete-image': (id) => changeLibrary(() => deleteImages(id, false)),
    'delete-all-images': () => changeLibrary(() => deleteImages(null, true)),
    'retry-cleanup': () => changeLibrary(() => retryLibraryCleanup(library)),
    'pick-tiff': pickTiff,
    'choose-folder': () => changeLibrary(chooseFolder),
    'import-tiff': startImport,
    'cancel-import': () => {
      if (currentImport) currentImport.controller.abort(new Error(currentImport.cancelMessage));
    },
    'open-viewer': openViewer,
    'open-tour-editor': openTourEditor,
  });
  secureHandlers('screen-saver', () => saverOptionsWindow, {
    options: async () => {
      const directory = library;
      return { ...await screenSaverOptions(root, profile, directory), directory };
    },
    save: (directory, imageId, motion) => {
      if (directory !== library) throw new Error('The library folder changed. Reopen the settings to choose an image.');
      return saveScreenSaver(root, profile, library, imageId, motion);
    },
  });
  secureHandlers('viewer', () => viewerWindow, {
    fullscreen: () => viewerWindow.isFullScreen(),
    'toggle-fullscreen': () => saverMode ? true : toggleFullscreen(),
    exit: () => { viewerWindow.close(); },
  });
  secureHandlers('tour-editor', () => tourEditor?.window, {
    options: tourEditorOptions,
    'open-json': openTourJson,
    'save-tour': (tour) => changeLibrary(async () => {
      const context = tourEditor;
      if (context.directory !== library) throw new Error('The library folder changed. Reopen Tour Editor.');
      const saved = parseTour(tour, context.image);
      await saveImageTour(context.directory, context.image, saved);
      return saved;
    }),
    'delete-tour': (dirty) => changeLibrary(async () => {
      const { window, directory, image } = tourEditor;
      if (directory !== library) throw new Error('The library folder changed. Reopen Tour Editor.');
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning', title: 'Delete saved tour?', message: 'Delete the saved tour for “' + image.title + '”?',
        detail: 'This permanently removes the saved tour.' +
          (dirty ? ' The unsaved edits in this editor will also be discarded.' : ''),
        buttons: ['Cancel', 'Delete tour'], defaultId: 0, cancelId: 0,
      });
      if (response !== 1) return null;
      await removeImageTour(directory, image);
      const { tour } = await readImageTour(root, directory, image);
      return { tour };
    }),
    'export-json': exportTourJson,
  });
  if (saverMode) return showScreenSaver(playback);
  if (configureSaver) return showScreenSaverOptions();
  return showLibrary();
}

async function showLibrary() {
  const window = createWindow('library', {
    width: 690, height: 550, minWidth: 520, minHeight: 420, title: 'Stella Drifter Options',
  });
  libraryWindow = window;
  window.on('close', guardCloseDuringImport);
  window.on('closed', () => { libraryWindow = undefined; });
  await window.loadURL(libraryOrigin);
  if (!window.isDestroyed()) window.show();
}

function focusWindow(window) {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function showScreenSaverOptions() {
  if (saverOptionsWindow) {
    focusWindow(saverOptionsWindow);
    return;
  }
  const window = createWindow('screen-saver', {
    width: 480, height: 350, minWidth: 410, minHeight: 330, title: 'Stella Drifter Screen Saver',
  });
  saverOptionsWindow = window;
  window.on('closed', () => { saverOptionsWindow = undefined; });
  await window.loadURL(saverOptionsOrigin);
  if (!window.isDestroyed()) focusWindow(window);
}

async function openWindowsScreenSaver() {
  if (!saverExecutable || !existsSync(saverExecutable)) throw new Error('Install Stella Drifter to set up the Windows screen saver.');
  checkLibraryIdle();
  if (!(await listLibrary(library)).length) {
    throw new Error('Download or import an image before setting up the screen saver.');
  }
  return new Promise((resolveSetup, reject) => {
    execFile(saverExecutable, ['/register'], { timeout: 10000 }, (error) => {
      if (error) reject(new Error('Windows could not register Stella Drifter as a screen saver.'));
      else resolveSetup();
    });
  });
}

async function openTourEditor(id) {
  if (tourEditor) {
    focusWindow(tourEditor.window);
    return;
  }
  await changeLibrary(async () => {
    const directory = library;
    const image = (await listLibrary(directory)).find(entry => entry.id === id);
    if (!image) throw new Error('Select a processed image to edit its tour.');
    const parent = libraryWindow;
    const { workArea } = screen.getDisplayMatching(parent.getBounds());
    const window = createWindow('tour-editor', {
      parent, modal: true, title: 'Stella Drifter Tour Editor',
      width: Math.min(1140, workArea.width), height: Math.min(790, workArea.height), minWidth: 540, minHeight: 450,
    });
    tourEditor = { window, directory, image };
    window.on('closed', () => { tourEditor = undefined; });
    window.webContents.on('will-prevent-unload', event => {
      if (confirmDiscardTour(window)) event.preventDefault();
    });
    try {
      await window.loadURL(tourEditorOrigin);
      if (!window.isDestroyed()) focusWindow(window);
    } catch (error) {
      if (!window.isDestroyed()) window.close();
      throw error;
    }
  });
}

async function tourEditorOptions() {
  const { window, directory, image } = tourEditor;
  const { bounds, scaleFactor } = screen.getDisplayMatching(window.getBounds());
  const [existing, local] = await Promise.all([
    readImageTour(root, directory, image),
    lstat(join(directory, image.id, 'tour.json')).catch(ignoreMissing),
  ]);
  return { image, display: { width: bounds.width, height: bounds.height, scaleFactor },
    hasSavedTour: Boolean(local?.isFile()), ...existing };
}

function confirmDiscardTour(window) {
  return dialog.showMessageBoxSync(window, {
    type: 'warning', title: 'Unsaved tour', message: 'Discard your unsaved tour changes?',
    buttons: ['Keep editing', 'Discard changes'], defaultId: 0, cancelId: 0,
  }) === 1;
}

async function openTourJson(dirty) {
  const { window, image } = tourEditor;
  if (dirty && !confirmDiscardTour(window)) return null;
  const result = await dialog.showOpenDialog(window, {
    title: 'Open a tour', properties: ['openFile', 'dontAddToRecent'],
    filters: [{ name: 'Tour JSON', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const imported = parseTour(await readTourJson(result.filePaths[0]), image, { allowOtherImage: true });
  const target = newTour(image);
  if (imported.imageId === target.imageId) return imported;
  const { response } = await dialog.showMessageBox(window, {
    type: 'question', title: 'Use tour with this image?',
    message: 'Use this tour with “' + image.title + '”?',
    detail: 'This tour was created for “' + imported.imageId + '”. Its stops will use the same relative positions.',
    buttons: ['Cancel', 'Use tour'], defaultId: 0, cancelId: 0,
  });
  return response === 1 ? { ...imported, imageId: target.imageId, frame: target.frame } : null;
}

async function exportTourJson(tour) {
  const { window, image } = tourEditor;
  const validated = parseTour(tour, image);
  const result = await dialog.showSaveDialog(window, {
    title: 'Export tour', defaultPath: validated.imageId + '.json',
    filters: [{ name: 'Tour JSON', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) return null;
  await writeTourJson(result.filePath, validated);
  return basename(result.filePath);
}

async function showScreenSaver(playback) {
  const primary = screen.getPrimaryDisplay();
  const covers = [];
  const window = createWindow('viewer', {
    ...primary.bounds, frame: false, fullscreen: true, skipTaskbar: true, backgroundColor: '#000000', title: productName,
  });
  viewerWindow = window;
  window.on('closed', () => {
    for (const cover of covers) if (!cover.isDestroyed()) cover.close();
    app.quit();
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown') {
      event.preventDefault();
      window.close();
    }
  });

  const url = new URL(viewerOrigin);
  url.search = new URLSearchParams(playback).toString();
  await window.loadURL(url.href);
  if (window.isDestroyed()) return;

  for (const display of screen.getAllDisplays()) {
    if (display.id === primary.id) continue;
    const cover = new BrowserWindow({
      ...display.bounds, frame: false, focusable: false, skipTaskbar: true, backgroundColor: '#000000',
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    cover.setMenu(null);
    cover.setFullScreen(true);
    covers.push(cover);
  }
  window.show();
  window.focus();
}

async function catalogThumbnail(bundled, image, method) {
  if (!image) return new Response(null, { status: 404 });
  try {
    const original = bundled.find((entry) => entry.id === image.id && entry.thumbnail === image.thumbnail);
    const localImage = original && await readFile(join(desktopDirectory, 'catalog-thumbnails', original.id + '.jpg'))
      .catch(ignoreMissing);
    const { bytes, type } = localImage ? { bytes: localImage, type: 'image/jpeg' } : await fetchThumbnail(image.thumbnail);
    return new Response(method === 'HEAD' ? null : bytes, {
      headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=300' },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function startingLibrary(config) {
  const localLibrary = join(profile, 'library');
  if ((await stat(localLibrary).catch(ignoreMissing))?.isDirectory()) return localLibrary;
  const installDirectory = process.env.PORTABLE_EXECUTABLE_DIR || dirname(process.execPath);
  const neighboringFolder = join(installDirectory, productName);
  const nearby = app.isPackaged ? await readConfig(join(neighboringFolder, 'viewer.config.json')) : config;
  if (typeof nearby.library === 'string') {
    const path = resolve(app.isPackaged ? neighboringFolder : root, nearby.library);
    if ((await stat(path).catch(ignoreMissing))?.isDirectory()) return path;
  }
  return localLibrary;
}

async function readConfig(path) {
  const data = await readFile(path, 'utf8').catch(ignoreMissing);
  if (!data) return {};
  try {
    const parsed = JSON.parse(data);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {};
  }
}

async function saveLibrary(path) {
  const draft = settingsPath + '.tmp';
  await writeFile(draft, JSON.stringify({ library: path }, null, 2) + '\n');
  await rename(draft, settingsPath);
}

function createWindow(name, options) {
  const window = new BrowserWindow({
    ...options, icon: windowIcon, show: false, backgroundColor: '#0a0e17', autoHideMenuBar: true,
    webPreferences: {
      preload: join(desktopDirectory, name + '-preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  if (process.platform === 'win32' && app.isPackaged && !options.skipTaskbar) {
    // The portable wrapper stays available when its extracted application files are removed.
    const executable = portableExecutable ?? process.execPath;
    window.setAppDetails({
      appId: taskbarAppId,
      appIconPath: executable,
      relaunchCommand: '"' + executable + '"',
      relaunchDisplayName: productName,
    });
  }
  window.setMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith('orion://' + name + '/')) event.preventDefault();
  });
  return window;
}

function secureHandlers(origin, getWindow, handlers) {
  for (const [operation, handler] of Object.entries(handlers)) {
    ipcMain.handle(origin + ':' + operation, async (event, ...args) => {
      if (event.sender !== getWindow()?.webContents || event.senderFrame?.parent ||
          !event.senderFrame?.url.startsWith('orion://' + origin + '/')) {
        throw new Error('This action is only available in its Stella Drifter window.');
      }
      try {
        return { value: await handler(...args) };
      } catch (error) {
        return { error: error.message };
      }
    });
  }
}

async function catalog() {
  return { images: await listLibrary(library), directory: library };
}

async function pickTiff() {
  checkLibraryIdle();
  const result = await dialog.showOpenDialog(libraryWindow, {
    title: 'Choose a TIFF to import',
    properties: ['openFile', 'dontAddToRecent'],
    filters: [{ name: 'TIFF images', extensions: ['tif', 'tiff', 'tf8', 'btf', 'bigtiff'] }],
  });
  if (result.canceled || !result.filePaths.length) return null;
  [pickedFile] = result.filePaths;
  return { name: basename(pickedFile), title: basename(pickedFile, extname(pickedFile)) };
}

async function chooseFolder() {
  const result = await dialog.showOpenDialog(libraryWindow, {
    defaultPath: library,
    title: 'Choose a folder containing prepared images',
    properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const [directory] = result.filePaths;
  const images = await listLibrary(directory);
  await saveLibrary(directory);
  library = directory;
  return { images, directory };
}

async function startImport(name) {
  checkLibraryIdle();
  if (!pickedFile) throw new Error('Choose a TIFF to import.');
  const title = typeof name === 'string' ? name.trim() : '';
  if (!title || title.length > 96) throw new Error('Enter an image name up to 96 characters.');
  const source = pickedFile;
  return runImport('Import canceled.', async ({ destination, signal, progress }) => {
    const id = await availableId(title, destination);
    const imported = await importImage({
      source, id, title, library: destination, vips, signal,
      onProgress: (percent) => progress({ phase: 'tiles', percent }),
    });
    pickedFile = undefined;
    return { id: imported.id, ...await catalog() };
  });
}

async function startDownload(downloads, id, variantId) {
  const image = downloads.find((entry) => entry.id === id);
  const variant = image?.variants.find((entry) => entry.id === variantId);
  if (!variant) throw new Error('Choose an image and a download size.');
  return runImport('Download canceled.', async ({ destination, signal, progress }) => {
    const existing = (await listLibrary(destination)).find((entry) =>
      entry.catalog?.imageId === id && entry.catalog?.variantId === variantId &&
      entry.width === variant.width && entry.height === variant.height);
    if (existing && (await stat(join(destination, existing.dzi.slice('/assets/'.length))).catch(ignoreMissing))?.isFile() &&
        (await stat(join(destination, existing.overview.slice('/assets/'.length))).catch(ignoreMissing))?.isFile()) {
      return { id: existing.id, existing: true, ...await catalog() };
    }
    signal.throwIfAborted();
    const stage = await createLibraryStage(destination);
    let imported;
    let failure;
    let warning;
    try {
      const source = join(stage.payload, variant.format === 'tiff' ? 'source.tif' : 'source.jpg');
      await downloadVariant(variant, source, { signal, onProgress: progress });
      const title = image.title + ' · ' + variant.width + ' × ' + variant.height + ' ' + variant.format.toUpperCase();
      imported = await importImage({
        source, id: await availableId(image.id, destination), title, library: destination, vips, signal,
        format: variant.format, expectedSize: variant, catalog: { imageId: id, variantId },
        onProgress: (percent) => progress({ phase: 'tiles', percent }),
      });
    } catch (error) {
      failure = signal.aborted ? signal.reason : error;
    } finally {
      try {
        await removeLibraryStage(stage);
      } catch (error) {
        warning = 'The temporary download could not be removed. Use Retry cleanup in Manage Library. ' + error.message;
      }
    }
    if (failure) {
      if (warning) failure.message += ' ' + warning;
      throw failure;
    }
    return { id: imported.id, warning, ...await catalog() };
  });
}

async function runImport(cancelMessage, operation) {
  checkLibraryIdle();
  const controller = new AbortController();
  const job = { controller, cancelMessage };
  currentImport = job;
  const destination = library;
  job.done = operation({
    destination, signal: controller.signal,
    progress(value) {
      if (libraryWindow && !libraryWindow.isDestroyed()) {
        libraryWindow.webContents.send('library:progress', value);
      }
    },
  });
  try {
    return await job.done;
  } catch (error) {
    if (error.code === 'ENOSPC' || /no space left|not enough (disk )?space|disk (is )?full/i.test(error.message)) {
      throw new Error('The library drive ran out of space. Free up space or choose a library folder on another drive. ' +
        error.message);
    }
    throw error;
  } finally {
    currentImport = undefined;
  }
}

function checkLibraryIdle() {
  if (currentImport || libraryChanging) throw new Error('Wait for the current library operation to finish.');
}

async function changeLibrary(operation) {
  checkLibraryIdle();
  libraryChanging = true;
  try {
    return await operation();
  } finally {
    libraryChanging = false;
  }
}

async function deleteImages(id, all) {
  const directory = library;
  const selected = (await inspectLibrary(directory)).filter((image) => all || image.id === id);
  if (!selected.length) throw new Error('Choose a processed image in the current library.');
  const images = selected.filter((image) => image.removable);
  if (!images.length || (!all && !selected[0].removable)) {
    throw new Error(selected[0].reason || 'There are no verified processed images to delete.');
  }
  const bytes = bytesLabel(images.reduce((total, image) => total + image.bytes, 0));
  const tours = images.filter((image) => image.hasTour).length;
  const count = images.length + (images.length === 1 ? ' processed image' : ' processed images');
  const skipped = selected.length - images.length;
  const { response } = await dialog.showMessageBox(libraryWindow, {
    type: 'warning',
    title: all ? 'Permanently delete all processed images?' : 'Delete processed image?',
    message: all ? 'Permanently delete ' + count + '?' : 'Delete “' + images[0].title + '”?',
    detail: directory + '\n\n' + count + ' using ' + bytes + ' will be permanently deleted.' +
      (tours ? ' This includes ' + tours + (tours === 1 ? ' custom tour.' : ' custom tours.') : '') +
      (skipped ? '\n\n' + skipped + ' folders could not be verified and will be kept.' : ''),
    buttons: ['Cancel', all ? 'Permanently delete all' : 'Delete image'],
    defaultId: 0, cancelId: 0,
  });
  if (response !== 1) return null;
  const result = await removeProcessedImages(directory, images);
  return { ...result, skipped, ...await catalog() };
}

async function availableId(title, directory) {
  const slug = title.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 52).replace(/-+$/, '') || 'image';
  const entries = new Set((await readdir(directory).catch(ignoreMissing) ?? [])
    .map((file) => file.toLowerCase()));
  let id = slug;
  for (let count = 2; entries.has(id); count++) id = slug + '-' + count;
  return id;
}

function guardCloseDuringImport(event) {
  if (libraryChanging) {
    event.preventDefault();
    return;
  }
  const job = currentImport;
  if (!job) return;
  event.preventDefault();
  if (closePromptOpen) return;
  closePromptOpen = true;
  dialog.showMessageBox(libraryWindow, {
    type: 'question', title: 'Image operation in progress',
    message: 'An image is being downloaded or processed.',
    buttons: ['Keep working', 'Cancel and close'], defaultId: 0, cancelId: 0,
  }).then(async ({ response }) => {
    if (response !== 1) return;
    job.controller.abort(new Error(job.cancelMessage));
    await job.done.catch(() => {});
    if (libraryWindow && !libraryWindow.isDestroyed()) libraryWindow.close();
  }).catch(console.error).finally(() => { closePromptOpen = false; });
}

async function openViewer(id) {
  checkLibraryIdle();
  if (viewerWindow) {
    viewerWindow.focus();
    return;
  }
  if (!(await listLibrary(library)).some((image) => image.id === id)) {
    throw new Error('Pick an image from the library.');
  }

  const { workArea } = screen.getDisplayMatching(libraryWindow.getBounds());
  const width = Math.min(1440, workArea.width);
  const height = Math.min(760, workArea.height);
  const window = createWindow('viewer', {
    width, height, x: workArea.x + Math.floor((workArea.width - width) / 2),
    y: workArea.y + Math.floor((workArea.height - height) / 2),
    fullscreen: true, title: productName,
  });
  viewerWindow = window;
  const sendFullscreen = () => window.webContents.send('viewer:fullscreen-changed', window.isFullScreen());
  window.on('enter-full-screen', sendFullscreen);
  window.on('leave-full-screen', sendFullscreen);
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    if (input.key === 'Escape') {
      event.preventDefault();
      window.close();
    } else if (input.key === 'F11') {
      event.preventDefault();
      toggleFullscreen();
    }
  });
  window.on('closed', () => {
    viewerWindow = undefined;
    if (!quitting && libraryWindow && !libraryWindow.isDestroyed()) {
      libraryWindow.show();
      libraryWindow.focus();
    }
  });

  const url = new URL(viewerOrigin);
  url.searchParams.set('image', id);
  try {
    await window.loadURL(url.href);
    if (window.isDestroyed()) return;
    libraryWindow.hide();
    window.show();
    window.focus();
  } catch (error) {
    if (window.isDestroyed()) return;
    window.close();
    throw error;
  }
}

function toggleFullscreen() {
  const fullscreen = !viewerWindow.isFullScreen();
  viewerWindow.setFullScreen(fullscreen);
  return fullscreen;
}
