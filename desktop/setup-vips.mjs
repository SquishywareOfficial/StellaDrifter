import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { cachedVipsDirectory, vipsVersion } from '../libvips.mjs';

const execFileAsync = promisify(execFile);
const projectDir = fileURLToPath(new URL('../', import.meta.url));
const directory = cachedVipsDirectory(projectDir);
const executable = join(directory, 'bin', 'vips.exe');
const archiveName = 'vips-dev-x64-web-' + vipsVersion + '.zip';
const sha256 = 'daf0c7323d890263dddc20bbaa769bd42d01a7c499b146accb805ae2727f69f5';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('This setup script requires Windows and x64 Node.js.');
}
if (!existsSync(executable)) {
  await mkdir(dirname(directory), { recursive: true });
  const cache = await realpath(dirname(directory));
  const cachePath = relative(await realpath(projectDir), cache);
  if (!cachePath || cachePath.startsWith('..') || isAbsolute(cachePath)) {
    throw new Error('The libvips cache must be inside the project.');
  }
  const staging = await mkdtemp(join(cache, '.partial-'));
  try {
    console.log('Downloading libvips ' + vipsVersion + ' for Windows x64.');
    const response = await fetch(
      'https://github.com/libvips/build-win64-mxe/releases/download/v' + vipsVersion + '/' + archiveName,
      { signal: AbortSignal.timeout(120_000) },
    );
    if (!response.ok) throw new Error('The libvips download returned HTTP ' + response.status + '.');
    const archive = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(archive).digest('hex') !== sha256) {
      throw new Error('The libvips archive failed SHA-256 verification.');
    }
    const zipPath = join(staging, archiveName);
    await writeFile(zipPath, archive);
    await execFileAsync('tar.exe', ['-xf', zipPath, '-C', staging], { windowsHide: true });
    const extracted = join(staging, 'vips-dev-' + vipsVersion.split('.').slice(0, 2).join('.'));
    await access(join(extracted, 'bin', 'vips.exe'));
    await rename(extracted, join(cache, vipsVersion)).catch((error) => {
      if (!existsSync(executable)) throw error;
    });
  } finally {
    if (dirname(await realpath(staging)) === cache) {
      await rm(staging, { recursive: true, force: true });
    }
  }
}
console.log('libvips ready at ' + executable);
