import { lstat, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { ignoreMissing } from '../importer.mjs';

const buildExe = /^(?:Stella Drifter\.exe|Stella-Drifter(?:-Portable|-Setup)?(?:-v\d+\.\d+\.\d+(?:[-+][0-9a-z.-]+)?)?-Windows-x64\.exe)$/i;
const releaseFiles = new Set(['stella-drifter-third-party-source.tar.gz', 'sha256sums.txt']);

export async function pruneWindowsBuilds(directory, currentNames) {
  if (!(await lstat(directory)).isDirectory()) throw new Error('The build output must be a regular directory.');
  const entries = await readdir(directory, { withFileTypes: true });
  const current = new Set(currentNames.map(name => name.toLowerCase()));
  if (!currentNames.every(name => entries.some(entry => entry.isFile() && entry.name === name))) {
    throw new Error('The current Windows build files are missing.');
  }
  await removeFiles(directory, entries, name => buildExe.test(name) && !current.has(name.toLowerCase()));

  const staging = join(directory, 'release');
  if (!(await lstat(staging).catch(ignoreMissing))?.isDirectory()) return;
  const stagedEntries = await readdir(staging, { withFileTypes: true });
  await removeFiles(staging, stagedEntries, name => buildExe.test(name) || releaseFiles.has(name.toLowerCase()));
}

async function removeFiles(directory, entries, matches) {
  for (const entry of entries) {
    if (entry.isFile() && matches(entry.name)) await unlink(join(directory, entry.name)).catch(ignoreMissing);
  }
}
