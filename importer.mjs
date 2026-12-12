import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
export const imageIdPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const tileSize = 512;

export async function importImage({ source, id, title, library, vips, onProgress, signal, format = 'tiff', expectedSize, catalog }) {
  signal?.throwIfAborted();
  if (!imageIdPattern.test(id ?? '')) {
    throw new Error('Supply an --id of up to 64 lowercase letters, digits, or hyphens.');
  }

  source = resolve(source);
  library = resolve(library);
  const sourceInfo = await stat(source);
  if (!sourceInfo.isFile()) throw new Error('Select an image file.');
  const jpeg = format === 'jpeg';
  const destination = join(library, id);
  if (await stat(destination).catch(ignoreMissing)) {
    throw new Error('Image "' + id + '" already exists. Choose another --id.');
  }

  const sourceArg = source + '[access=sequential,fail-on=error,autorotate]';
  const vipsHeader = join(dirname(vips), process.platform === 'win32' ? 'vipsheader.exe' : 'vipsheader');
  const header = await execFileAsync(vipsHeader, ['-a', sourceArg], { windowsHide: true, signal });
  const fields = Object.fromEntries(
    Array.from(header.stdout.matchAll(/^([\w-]+): (.+)$/gm), ([, key, value]) => [key, value.trim()]),
  );
  if (!fields['vips-loader']?.startsWith(jpeg ? 'jpegload' : 'tiffload') || fields.bands !== '3' ||
      fields.format !== 'uchar' || Number(fields['n-pages'] ?? 1) !== 1) {
    throw new Error(jpeg ? 'The download must be an 8-bit RGB JPEG.' :
      'Choose a single-image, display-ready, 8-bit RGB TIFF or BigTIFF.');
  }
  if (expectedSize && (Number(fields.width) !== expectedSize.width || Number(fields.height) !== expectedSize.height)) {
    throw new Error('The downloaded image does not match the selected resolution.');
  }

  await mkdir(library, { recursive: true });
  const libraryRoot = await realpath(library);
  const staging = join(libraryRoot, '.partial-' + id + '-' + randomUUID());
  await mkdir(staging);
  let published = false;
  let failure;
  try {
    await convert(vips, sourceArg, join(staging, 'image'), onProgress, signal);
    const dzi = await readFile(join(staging, 'image.dzi'), 'utf8');
    const width = Number(dzi.match(/\bWidth\s*=\s*"(\d+)"/)?.[1]);
    const height = Number(dzi.match(/\bHeight\s*=\s*"(\d+)"/)?.[1]);
    if (!(width > 0 && height > 0)) throw new Error('The tile pyramid has invalid dimensions.');
    const lastLevel = Math.ceil(Math.log2(Math.max(width, height)));
    const overviewLevel = Math.min(Math.log2(tileSize), lastLevel);
    const lastTile = [Math.ceil(width / tileSize) - 1, Math.ceil(height / tileSize) - 1].join('_') + '.png';
    await stat(join(staging, 'image_files', String(lastLevel), lastTile));
    await stat(join(staging, 'image_files', String(overviewLevel), '0_0.png'));
    const manifest = { id, title: title?.trim() || basename(source), width, height, overviewLevel };
    if (catalog) manifest.catalog = catalog;
    await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    const currentSource = await stat(source);
    if (sourceInfo.size !== currentSource.size || sourceInfo.mtimeMs !== currentSource.mtimeMs) {
      throw new Error('The source image changed during conversion. Import it again when the file is stable.');
    }
    signal?.throwIfAborted();
    await rename(staging, destination);
    published = true;
    return { ...manifest, directory: destination };
  } catch (error) {
    failure = signal?.aborted ? signal.reason : error;
    throw failure;
  } finally {
    if (!published) {
      try {
        if (await realpath(staging) !== staging) throw new Error('The temporary folder moved.');
        await rm(staging, { recursive: true, force: true, maxRetries: 2 });
      } catch (error) {
        const message = 'Could not remove unfinished tiles in ' + staging + '. ' + error.message;
        if (!failure) throw new Error(message);
        failure.message += ' ' + message;
      }
    }
  }
}

async function convert(vips, source, output, onProgress, abortSignal) {
  abortSignal?.throwIfAborted();
  const child = spawn(vips, [
    'dzsave', source, output, '--layout=dz', '--tile-size=' + tileSize, '--overlap=1',
    '--depth=onepixel', '--skip-blanks=-1', '--region-shrink=mean', '--keep=icc',
    '--suffix=.png[compression=3,filter=sub]', '--vips-concurrency=2', '--vips-progress',
  ], { stdio: onProgress ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'inherit', 'inherit'], windowsHide: true });
  let lines;
  let stderr = '';
  if (onProgress) {
    lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      const progress = line.match(/\b(\d{1,3})% complete\b/);
      if (progress) onProgress(Math.min(100, Number(progress[1])));
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8192); });
    onProgress(0);
  } else if (child.pid) {
    console.log('Converting TIFF to tiles (libvips PID ' + child.pid + ').');
  }
  let interrupted = false;
  const stop = () => {
    interrupted = true;
    child.kill();
  };
  const signals = process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT', 'SIGTERM'];
  for (const signal of signals) process.on(signal, stop);
  abortSignal?.addEventListener('abort', stop, { once: true });
  try {
    const [code, signal] = await once(child, 'close');
    abortSignal?.throwIfAborted();
    if (interrupted) throw new Error('Import interrupted.');
    if (code !== 0) throw new Error(stderr.trim() || 'libvips conversion failed (' + (signal || code) + ').');
  } finally {
    for (const signal of signals) process.off(signal, stop);
    abortSignal?.removeEventListener('abort', stop);
    lines?.close();
  }
}

export function ignoreMissing(error) {
  if (error.code !== 'ENOENT') throw error;
}
