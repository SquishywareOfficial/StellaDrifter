import { app, BrowserWindow, dialog, ipcMain, net, protocol, screen } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ignoreMissing, importImage } from '../importer.mjs';
import { defaultVips } from '../libvips.mjs';
import { listLibrary, startServer } from '../server.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const desktopDirectory = join(root, 'desktop');
const productName = 'Stella Drifter';
const localAppData = process.env.LOCALAPPDATA || app.getPath('appData');
const defaultProfile = join(localAppData, productName);
const previousProfile = join(localAppData, 'Orion Viewer');
// Use the existing profile on upgrade to keep the library location and playback preferences.
const usePreviousProfile = !existsSync(join(defaultProfile, 'desktop-settings.json')) &&
  (existsSync(join(previousProfile, 'desktop-settings.json')) || existsSync(join(previousProfile, 'library')));
const profile = resolve(app.commandLine.getSwitchValue('user-data-dir') ||
  (usePreviousProfile ? previousProfile : defaultProfile));
const settingsPath = join(profile, 'desktop-settings.json');
const libraryOrigin = 'orion://library/';
const viewerOrigin = 'orion://viewer/';
let libraryWindow;
let viewerWindow;
let server;
let library;
let vips;
let pickedFile;
let currentImport;
let closePromptOpen = false;
let quitting = false;

app.setName(productName);
app.setAppUserModelId('org.stelladrifter.desktop');
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
protocol.registerSchemesAsPrivileged([
  { scheme: 'orion', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const window = viewerWindow || libraryWindow;
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => {
    server?.close();
    server?.closeAllConnections();
    app.quit();
  });
  app.whenReady().then(initialize).catch((error) => {
    dialog.showErrorBox(productName + ' could not start', error.message);
    app.quit();
  });
}

async function initialize() {
  const config = await readConfig(join(root, 'viewer.config.json'));
  const settings = await readConfig(settingsPath);
  if (isAbsolute(settings.library ?? '')) {
    library = settings.library;
  } else {
    library = await startingLibrary(config);
    await saveLibrary(library);
  }
  if (app.isPackaged) {
    vips = join(process.resourcesPath, 'vips', 'bin', 'vips.exe');
  } else {
    vips = config.vips ? resolve(root, config.vips) : defaultVips(root);
  }
  server = await startServer({ appRoot: root, library: () => library, port: 0, quiet: true });
  const localServer = 'http://127.0.0.1:' + server.address().port;

  const launcherFiles = new Map([
    ['/', ['launcher.html', 'text/html; charset=utf-8']],
    ['/launcher.css', ['launcher.css', 'text/css; charset=utf-8']],
    ['/launcher.mjs', ['launcher.mjs', 'text/javascript; charset=utf-8']],
  ]);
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
    const file = url.hostname === 'library' && launcherFiles.get(url.pathname);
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
    catalog,
    'pick-tiff': pickTiff,
    'choose-folder': chooseFolder,
    'import-tiff': startImport,
    'cancel-import': () => {
      currentImport?.controller.abort(new Error('Import canceled.'));
    },
    'open-viewer': openViewer,
  });
  secureHandlers('viewer', () => viewerWindow, {
    fullscreen: () => viewerWindow.isFullScreen(),
    'toggle-fullscreen': toggleFullscreen,
    exit: () => { viewerWindow.close(); },
  });

  const window = createWindow('library', {
    width: 610, height: 460, minWidth: 500, minHeight: 390, title: productName,
  });
  libraryWindow = window;
  window.on('close', guardCloseDuringImport);
  window.on('closed', () => { libraryWindow = undefined; });
  await window.loadURL(libraryOrigin);
  window.show();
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
    ...options, show: false, backgroundColor: '#0a0e17', autoHideMenuBar: true,
    webPreferences: {
      preload: join(desktopDirectory, name + '-preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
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
  if (currentImport) return null;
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
  if (currentImport) throw new Error('Wait for the current import to finish.');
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
  if (currentImport) throw new Error('An import is already running.');
  if (!pickedFile) throw new Error('Choose a TIFF to import.');
  const title = typeof name === 'string' ? name.trim() : '';
  if (!title || title.length > 96) throw new Error('Enter an image name up to 96 characters.');
  const controller = new AbortController();
  const source = pickedFile;
  const destination = library;
  const job = { controller };
  currentImport = job;
  job.done = convertFile();
  try {
    return await job.done;
  } finally {
    currentImport = undefined;
  }

  async function convertFile() {
    const id = await availableId(title, destination);
    const imported = await importImage({
      source, id, title, library: destination, vips, signal: controller.signal,
      onProgress(value) {
        if (libraryWindow && !libraryWindow.isDestroyed()) {
          libraryWindow.webContents.send('library:progress', value);
        }
      },
    }).catch((error) => {
      if (controller.signal.aborted) controller.signal.throwIfAborted();
      throw error;
    });
    pickedFile = undefined;
    return { id: imported.id, ...await catalog() };
  }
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
  const job = currentImport;
  if (!job) return;
  event.preventDefault();
  if (closePromptOpen) return;
  closePromptOpen = true;
  dialog.showMessageBox(libraryWindow, {
    type: 'question', title: 'TIFF import in progress',
    message: 'An image is being processed.',
    buttons: ['Keep importing', 'Cancel import and close'], defaultId: 0, cancelId: 0,
  }).then(async ({ response }) => {
    if (response !== 1) return;
    job.controller.abort(new Error('Import canceled.'));
    await job.done.catch(() => {});
    if (libraryWindow && !libraryWindow.isDestroyed()) libraryWindow.close();
  }).catch(console.error).finally(() => { closePromptOpen = false; });
}

async function openViewer(id) {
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
