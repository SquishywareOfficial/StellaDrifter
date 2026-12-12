import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const release = join(project, 'dist', 'release');
const unpacked = join(project, 'dist', 'win-unpacked');
const tar = process.platform === 'win32' ? 'tar.exe' : 'tar';
const manifestFile = new URL('./release-sources.json', import.meta.url);
const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
const vipsVersions = JSON.parse(await readFile(join(unpacked, 'resources', 'vips', 'versions.json'), 'utf8'));

for (const [name, version] of Object.entries(manifest.buildDependencies)) {
  if (pkg.devDependencies[name] !== version) throw new Error('Update the release source manifest for ' + name + '.');
}
for (const [name, version] of Object.entries(manifest.vipsLibraries)) {
  if (vipsVersions[name] !== version) throw new Error('Update the release source manifest for ' + name + '.');
}

await mkdir(release, { recursive: true });
const scratch = await mkdtemp(join(release, 'source-'));
try {
  const sources = join(scratch, 'sources');
  const notices = join(scratch, 'notices');
  const workspace = join(scratch, 'working');
  await Promise.all([sources, notices, workspace].map((path) => mkdir(path)));
  await downloadAll(manifest.archives, sources);
  await archiveFfmpeg(sources, workspace);
  await downloadRustSources(sources);

  await Promise.all([
    'LICENSE', 'COPYING.WTFPL', 'THIRD-PARTY-NOTICES.md', 'LICENSE.electron.txt',
    'LICENSE.OpenSeadragon.txt', 'LICENSES.chromium.html',
  ].map((name) => copyFile(join(unpacked, name), join(notices, name))));
  for (const name of ['LICENSE', 'README.md', 'versions.json']) {
    await copyFile(join(unpacked, 'resources', 'vips', name), join(notices, 'vips-' + name));
  }
  await copyFile(manifestFile, join(scratch, 'release-sources.json'));
  await copyFile(new URL('./release-sources.md', import.meta.url), join(scratch, 'README.md'));
  const archive = join(release, 'Stella-Drifter-Third-Party-Source.tar.gz');
  await exec(tar, ['-czf', archive, '-C', scratch, 'README.md', 'release-sources.json', 'notices', 'sources']);
  console.log('Created ' + archive);
} finally {
  if (dirname(await realpath(scratch)) === await realpath(release)) {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function downloadAll(entries, destination) {
  for (let offset = 0; offset < entries.length; offset += 8) {
    await Promise.all(entries.slice(offset, offset + 8).map(async ([name, url, sha256]) => {
      const options = { signal: AbortSignal.timeout(90_000) };
      let response = await fetch(url, options);
      if (response.status === 429 || response.status >= 500) response = await fetch(url, options);
      if (!response.ok) throw new Error(name + ' download failed with HTTP ' + response.status + '.');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
        throw new Error(name + ' failed SHA-256 verification.');
      }
      await writeFile(join(destination, name), bytes);
    }));
  }
}

async function archiveFfmpeg(sources, workspace) {
  const { repository, revision } = manifest.ffmpeg;
  const ffmpeg = join(workspace, 'ffmpeg');
  const electronSource = 'electron-' + manifest.buildDependencies.electron;
  const patchPath = electronSource + '/patches/ffmpeg';
  await exec(tar, ['-xf', join(sources, electronSource + '.tar.gz'), '-C', workspace, patchPath]);
  const patches = join(workspace, patchPath);
  const order = (await readFile(join(patches, '.patches'), 'utf8')).trim().split(/\r?\n/);
  await exec('git', ['init', '--quiet', ffmpeg]);
  await exec('git', ['-C', ffmpeg, 'config', 'core.autocrlf', 'false']);
  await exec('git', ['-C', ffmpeg, 'fetch', '--depth=1', '--no-tags', repository, revision]);
  await exec('git', ['-C', ffmpeg, 'checkout', '--quiet', '--detach', 'FETCH_HEAD']);
  await exec('git', ['-C', ffmpeg, 'apply', '--index', ...order.map((name) => join(patches, name))]);
  const { stdout } = await exec('git', ['-C', ffmpeg, 'write-tree']);
  await exec('git', ['-C', ffmpeg, 'archive', '--format=tar.gz', '--prefix=ffmpeg/',
    '--output=' + join(sources, 'ffmpeg-' + revision.slice(0, 8) + '-electron.tar.gz'), stdout.trim()]);
}

async function downloadRustSources(sources) {
  const librsvg = 'librsvg-' + manifest.vipsLibraries.rsvg;
  const { stdout: lock } = await exec(tar, ['-xOf', join(sources, librsvg + '.tar.xz'), librsvg + '/Cargo.lock']);
  const crates = [];
  for (const entry of lock.split('[[package]]').slice(1)) {
    const registry = entry.match(/^source = "([^"]+)"$/m)?.[1];
    if (!registry) continue;
    if (registry !== 'registry+https://github.com/rust-lang/crates.io-index') {
      throw new Error('Unknown librsvg Cargo source ' + registry + '.');
    }
    const name = entry.match(/^name = "([^"]+)"$/m)[1];
    const version = entry.match(/^version = "([^"]+)"$/m)[1];
    const checksum = entry.match(/^checksum = "([a-f0-9]{64})"$/m)[1];
    const file = name + '-' + version + '.crate';
    crates.push([file, 'https://static.crates.io/crates/' + name + '/' + file, checksum]);
  }
  if (!crates.length) throw new Error('The librsvg Cargo lockfile yielded no dependency source archives.');
  const folder = join(sources, librsvg + '-crates');
  await mkdir(folder);
  await downloadAll(crates, folder);
  console.log('Collected ' + crates.length + ' librsvg dependency source archives.');
}
