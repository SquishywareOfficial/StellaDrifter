import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { ignoreMissing, imageIdPattern } from './importer.mjs';

const address = '127.0.0.1';
const product = 'stella-drifter';
const types = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  dzi: 'application/xml; charset=utf-8',
  png: 'image/png',
};
const contentPolicy = "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; " +
  "script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const publicFiles = new Map([
  ['/', 'index.html'], ['/viewer.css', 'viewer.css'], ['/viewer.mjs', 'viewer.mjs'],
  ['/camera.mjs', 'camera.mjs'],
]);

export async function startServer({ appRoot, library, port, open, fullscreen, quiet = false }) {
  const osd = fileURLToPath(import.meta.resolve('openseadragon'));
  const getLibrary = typeof library === 'function' ? library : () => library;
  const libraryKey = typeof library === 'string' ? createHash('sha256').update(library).digest('hex') : null;
  const server = createServer((request, response) => {
    serve(request, response, { appRoot, library: getLibrary(), libraryKey, host: address + ':' + server.address().port, osd })
      .catch((error) => {
        if (response.destroyed) return;
        if (response.headersSent) {
          response.destroy();
          return;
        }
        if (error.code === 'ENOENT') {
          response.writeHead(404).end();
        } else {
          console.error(error.message);
          response.writeHead(500).end();
        }
      });
  });

  try {
    server.listen({ host: address, port });
    await once(server, 'listening');
  } catch (error) {
    if (error.code !== 'EADDRINUSE' || !open) throw error;
    const url = 'http://' + address + ':' + port;
    const health = await fetch(url + '/api/health', { signal: AbortSignal.timeout(2000) })
      .then((response) => response.ok ? response.json() : null).catch(() => null);
    if (health?.product !== product || health.libraryKey !== libraryKey) throw error;
    await openViewer(url, fullscreen);
    return;
  }

  const url = 'http://' + address + ':' + server.address().port;
  if (!quiet) console.log('Stella Drifter is running at ' + url + '. Close this window or press Ctrl+C to stop it.');
  if (open) await openViewer(url, fullscreen);
  return server;
}

async function serve(request, response, { appRoot, library, libraryKey, host, osd }) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', contentPolicy);
  response.setHeader('Referrer-Policy', 'no-referrer');
  if (request.headers.host !== host) {
    response.writeHead(403).end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const path = request.url.split('?', 1)[0];
  if (path === '/api/health') return sendJson(request, response, { product, libraryKey });
  if (path === '/api/library') return sendJson(request, response, await listLibrary(library));

  const publicFile = publicFiles.get(path);
  if (publicFile) return streamFile(request, response, join(appRoot, 'public', publicFile));
  if (path === '/openseadragon.js') return streamFile(request, response, osd);

  const tour = path.match(/^\/api\/tour\/([a-z0-9][a-z0-9-]{0,63})$/);
  if (tour) {
    const file = await imageTourPath(appRoot, library, tour[1]);
    if (file) return streamFile(request, response, file);
    return response.writeHead(404).end();
  }

  const asset = path.match(/^\/assets\/([a-z0-9][a-z0-9-]{0,63})\/(image\.dzi|image_files\/\d{1,3}\/\d{1,7}_\d{1,7}\.png)$/);
  if (asset) {
    return streamFile(request, response, join(library, asset[1], asset[2]), 'private, max-age=86400');
  }
  response.writeHead(404).end();
}

export async function listLibrary(library) {
  const entries = await readdir(library, { withFileTypes: true }).catch(ignoreMissing) ?? [];
  const images = await Promise.all(entries
    .filter((entry) => entry.isDirectory() && imageIdPattern.test(entry.name))
    .map((entry) => readLibraryImage(library, entry.name)));
  return images.filter(Boolean).sort((a, b) => a.title.localeCompare(b.title));
}

export async function imageTourPath(appRoot, library, id) {
  const file = join(library, id, 'tour.json');
  if ((await stat(file).catch(ignoreMissing))?.isFile()) return file;
  if (id === 'orion' || (await readLibraryImage(library, id))?.catalog?.imageId === 'orion') {
    const bundled = join(appRoot, 'tour.json');
    if ((await stat(bundled).catch(ignoreMissing))?.isFile()) return bundled;
  }
  return null;
}

async function readLibraryImage(library, id) {
  try {
    const json = JSON.parse(await readFile(join(library, id, 'manifest.json'), 'utf8'));
    if (!json || json.id !== id || typeof json.title !== 'string' ||
        !Number.isSafeInteger(json.width) || json.width < 1 ||
        !Number.isSafeInteger(json.height) || json.height < 1 ||
        !Number.isInteger(json.overviewLevel) || json.overviewLevel < 0 || json.overviewLevel > 9) {
      return null;
    }
    const base = '/assets/' + id + '/';
    const image = {
      id, title: json.title, width: json.width, height: json.height,
      dzi: base + 'image.dzi',
      overview: base + 'image_files/' + json.overviewLevel + '/0_0.png',
    };
    if (imageIdPattern.test(json.catalog?.imageId ?? '') && imageIdPattern.test(json.catalog?.variantId ?? '')) {
      image.catalog = { imageId: json.catalog.imageId, variantId: json.catalog.variantId };
    }
    return image;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    return null;
  }
}

function sendJson(request, response, data) {
  const body = JSON.stringify(data);
  response.writeHead(200, {
    'Content-Type': types.json, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-cache',
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

async function streamFile(request, response, path, cache = 'no-cache', type) {
  const info = await stat(path);
  if (!info.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'Content-Type': type || types[path.split('.').at(-1)],
    'Content-Length': info.size,
    'Cache-Control': cache,
  });
  if (request.method === 'HEAD') {
    response.end();
  } else {
    await pipeline(createReadStream(path), response);
  }
}

async function openViewer(url, fullscreen) {
  try {
    const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA];
    for (const root of roots.filter(Boolean)) {
      const edge = join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
      if (!await access(edge).then(() => true, () => false)) continue;
      const args = ['--app=' + url];
      if (fullscreen) args.push('--start-fullscreen');
      const browser = spawn(edge, args, { detached: true, stdio: 'ignore' });
      await once(browser, 'spawn');
      browser.unref();
      return;
    }
    console.log('Open ' + url + ' in your browser.');
  } catch {
    console.log('Could not open Edge automatically. Open ' + url + ' in your browser.');
  }
}
