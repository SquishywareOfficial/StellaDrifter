import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { ignoreMissing, imageIdPattern } from '../importer.mjs';
import { listLibrary } from '../server.mjs';
import { writeTourJson } from '../tour-files.mjs';

const stagePrefix = '.stella-work-';
const stageName = /^\.stella-work-[a-z0-9]{6}$/i;
const ownerName = '.owner';
const ownerContents = 'stella-drifter\n';
const processedPath = /^(manifest\.json|image\.dzi|tour\.json|image_files(?:\/(?:vips-properties\.xml|\d{1,3}(?:\/\d+_\d+\.png)?))?)$/;

export function bytesLabel(bytes) {
  if (bytes < 1024) return bytes + ' B';
  const unit = Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024)));
  return (bytes / 1024 ** unit).toFixed(1) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit];
}

export async function libraryUsage(profile, library) {
  const [appData, images, pending] = await Promise.all([
    measure(await realpath(profile).catch(ignoreMissing)),
    inspectLibrary(library),
    pendingUsage(library),
  ]);
  return {
    directory: library,
    appDataBytes: appData.bytes,
    processedBytes: images.reduce((total, image) => total + image.bytes, 0),
    pendingBytes: pending.bytes,
    pendingCount: pending.count,
    incomplete: appData.incomplete || pending.incomplete || images.some((image) => image.incomplete),
    images: images.map(({ path, identity, ...image }) => image),
  };
}

export async function inspectLibrary(library) {
  const root = await realpath(library).catch(ignoreMissing);
  if (!root) return [];
  const images = [];
  for (const image of await listLibrary(root)) images.push(await inspectImage(root, image));
  return images;
}

async function checkPreparedImage(root, image) {
  if (!imageIdPattern.test(image.id)) throw new Error('Invalid processed image.');
  const path = join(root, image.id);
  const identity = await checkedChild(root, path, 'directory');
  const manifest = join(path, 'manifest.json');
  const dzi = join(path, 'image.dzi');
  const tileFolder = join(path, 'image_files');
  await checkedChild(path, manifest, 'file');
  await checkedChild(path, dzi, 'file');
  await checkedChild(path, tileFolder, 'directory');
  const data = JSON.parse(await readFile(manifest, 'utf8'));
  const descriptor = await readFile(dzi, 'utf8');
  if (data.id !== image.id || data.width !== image.width || data.height !== image.height ||
      Number(descriptor.match(/\bWidth\s*=\s*"(\d+)"/)?.[1]) !== image.width ||
      Number(descriptor.match(/\bHeight\s*=\s*"(\d+)"/)?.[1]) !== image.height ||
      !Number.isInteger(data.overviewLevel) || data.overviewLevel < 0 || data.overviewLevel > 9) {
    throw new Error('The image manifest and tiles do not match.');
  }
  const overview = join(tileFolder, String(data.overviewLevel));
  await checkedChild(tileFolder, overview, 'directory');
  await checkedChild(overview, join(overview, '0_0.png'), 'file');
  return { path, identity };
}

async function inspectImage(root, image) {
  if (typeof image.id !== 'string' || !imageIdPattern.test(image.id)) {
    return { ...image, bytes: 0, removable: false, reason: 'Invalid processed image.' };
  }
  const path = join(root, image.id);
  const usage = await measure(path, processedPath);
  try {
    if (usage.incomplete || usage.unsafe) throw new Error('This folder contains files outside the processed image.');
    const verified = await checkPreparedImage(root, image);
    const tour = await lstat(join(path, 'tour.json')).catch(ignoreMissing);
    return { ...image, ...verified, bytes: usage.bytes, removable: true, hasTour: Boolean(tour?.isFile()) };
  } catch (error) {
    return { ...image, bytes: usage.bytes, incomplete: usage.incomplete, removable: false, reason: error.message };
  }
}

export async function removeProcessedImages(library, images) {
  const stage = await createLibraryStage(library);
  let removed = 0;
  const failures = [];
  for (const image of images) {
    try {
      const current = await inspectImage(stage.root, image);
      if (!current.removable) throw new Error(current.reason);
      if (current.identity.ino !== image.identity.ino || current.identity.dev !== image.identity.dev ||
          current.identity.mtimeMs !== image.identity.mtimeMs) {
        throw new Error('The image folder changed. Review it and confirm again.');
      }
      await checkedChild(stage.path, stage.payload, 'directory');
      await rename(current.path, join(stage.payload, image.id));
      removed++;
    } catch (error) {
      failures.push(image.title + ' — ' + error.message);
    }
  }
  try {
    await removeLibraryStage(stage);
  } catch (error) {
    const remaining = await measure(stage.payload);
    failures.push('Cleanup could not free ' + bytesLabel(remaining.bytes) + '. ' + error.message);
  }
  return { removed, failures };
}

export async function saveImageTour(library, image, tour) {
  const stage = await createLibraryStage(library);
  try {
    const { path } = await checkPreparedImage(stage.root, image);
    await writeTourJson(join(path, 'tour.json'), tour, join(stage.payload, 'tour.json'));
  } finally {
    await removeLibraryStage(stage);
  }
}

export async function removeImageTour(library, image) {
  const { path } = await checkPreparedImage(await realpath(library), image);
  const tour = join(path, 'tour.json');
  await checkedChild(path, tour, 'file');
  await unlink(tour);
}

export async function createLibraryStage(library) {
  await mkdir(library, { recursive: true });
  const root = await realpath(library);
  const path = await mkdtemp(join(root, stagePrefix));
  await checkedChild(root, path, 'directory');
  await writeFile(join(path, ownerName), ownerContents, { flag: 'wx' });
  const payload = join(path, 'files');
  await mkdir(payload);
  return { root, path, payload };
}

export async function removeLibraryStage({ root, path, payload }) {
  await verifyStage(root, path);
  if (payload !== join(path, 'files')) throw new Error('Invalid cleanup folder.');
  if (await lstat(payload).catch(ignoreMissing)) {
    await checkedChild(path, payload, 'directory');
    await rm(payload, { recursive: true, maxRetries: 2, retryDelay: 100 });
  }
  await unlink(join(path, ownerName));
  await rmdir(path);
}

export async function retryLibraryCleanup(library) {
  const failures = [];
  for (const stage of await pendingStages(library)) {
    try {
      await removeLibraryStage(stage);
    } catch (error) {
      failures.push('Could not finish cleanup in ' + stage.path + '. ' + error.message);
    }
  }
  return failures;
}

async function pendingUsage(library) {
  const stages = await pendingStages(library);
  const sizes = await Promise.all(stages.map((stage) => measure(stage.payload)));
  return {
    count: stages.length,
    bytes: sizes.reduce((total, size) => total + size.bytes, 0),
    incomplete: sizes.some((size) => size.incomplete),
  };
}

async function pendingStages(library) {
  const root = await realpath(library).catch(ignoreMissing);
  if (!root) return [];
  const stages = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !stageName.test(entry.name)) continue;
    const path = join(root, entry.name);
    if (await verifyStage(root, path).then(() => true, () => false)) {
      stages.push({ root, path, payload: join(path, 'files') });
    }
  }
  return stages;
}

async function verifyStage(root, path) {
  if (!stageName.test(basename(path))) throw new Error('Invalid cleanup folder.');
  await checkedChild(root, path, 'directory');
  const owner = join(path, ownerName);
  await checkedChild(path, owner, 'file');
  if (await readFile(owner, 'utf8') !== ownerContents) throw new Error('Unrecognized cleanup folder.');
  if ((await readdir(path)).some((name) => name !== ownerName && name !== 'files')) {
    throw new Error('The cleanup folder contains unexpected files.');
  }
}

async function checkedChild(parent, path, type) {
  const entry = await lstat(path);
  if (relative(parent, dirname(path)) !== '' || entry.isSymbolicLink() ||
      !(type === 'directory' ? entry.isDirectory() : entry.isFile()) ||
      relative(path, await realpath(path)) !== '') {
    throw new Error('The file or folder is outside the expected library location.');
  }
  return entry;
}

async function measure(root, allowed) {
  const result = { bytes: 0, incomplete: false, unsafe: false };
  if (root) await visit(root, '');
  return result;

  async function visit(path, name) {
    try {
      const entry = await lstat(path);
      if (entry.isSymbolicLink()) {
        result.unsafe = true;
        return;
      }
      if (name && allowed && !allowed.test(name)) result.unsafe = true;
      if (entry.isFile()) {
        result.bytes += entry.size;
      } else if (entry.isDirectory()) {
        for (const child of await readdir(path)) {
          await visit(join(path, child), name ? name + '/' + child : child);
        }
      } else {
        result.unsafe = true;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') result.incomplete = true;
    }
  }
}
