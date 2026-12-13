import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { downloadVariant, loadCatalog, parseCatalog } from '../desktop/download-catalog.mjs';
import {
  createLibraryStage, inspectLibrary, libraryUsage, removeLibraryStage, removeProcessedImages, retryLibraryCleanup,
} from '../desktop/library-storage.mjs';
import { saveScreenSaver, screenSaverOptions, screenSaverPlayback } from '../desktop/screen-saver.mjs';

const bundled = parseCatalog(JSON.parse(await readFile(new URL('../StellaDrifterDownloads.json', import.meta.url), 'utf8')));

test('the six Roman scenes preselect their largest published TIFF', () => {
  assert.equal(bundled.length, 6);
  for (const image of bundled) {
    const [largest, ...others] = image.variants;
    assert.equal(largest.format, 'tiff', image.title);
    assert.ok(others.every((variant) => variant.width * variant.height <= largest.width * largest.height), image.title);
  }
  const milkyWay = bundled.find((image) => image.id === 'milky-way-core');
  assert.equal(milkyWay.variants[0].label, '50% print TIFF');
});

test('catalog updates fall back on errors and reject redirects outside approved hosts', async () => {
  assert.equal(await loadCatalog(bundled, async () => new Response(null, { status: 404 })), bundled);
  assert.equal(await loadCatalog(bundled, async () => Response.json({ version: 1, images: [] })), bundled);
  const visited = [];
  assert.equal(await loadCatalog(bundled, async (url) => {
    visited.push(new URL(url).hostname);
    return Response.redirect('https://example.com/catalog.json');
  }), bundled);
  assert.deepEqual(visited, ['raw.githubusercontent.com']);
  const update = await loadCatalog(bundled, async () => Response.json({ version: 1, images: [bundled[0]] }));
  assert.deepEqual(update, [bundled[0]]);
});

test('downloads stream to staging and can be canceled', async (t) => {
  const root = await makeFixture(t);
  const stage = await createLibraryStage(root);
  const path = join(stage.payload, 'source.jpg');
  const variant = { ...bundled[0].variants.at(-1), bytes: 3 };
  const progress = [];
  await downloadVariant(variant, path, {
    request: async () => new Response('abc', { headers: { 'Content-Length': '3', 'Content-Type': 'image/jpeg' } }),
    onProgress: (value) => progress.push(value),
  });
  assert.equal(await readFile(path, 'utf8'), 'abc');
  assert.deepEqual(progress.at(-1), { phase: 'download', downloaded: 3, total: 3 });
  await removeLibraryStage(stage);
  await assert.rejects(lstat(path), { code: 'ENOENT' });

  const pending = await createLibraryStage(root);
  const controller = new AbortController();
  const transfer = downloadVariant(variant, join(pending.payload, 'source.jpg'), {
    request: async () => new Response(new ReadableStream({
      start(stream) { stream.enqueue(Uint8Array.of(1)); },
    }), { headers: { 'Content-Type': 'image/jpeg' } }),
    signal: controller.signal,
    onProgress(value) { if (value.downloaded) controller.abort(); },
  });
  await assert.rejects(transfer, { name: 'AbortError' });
  await removeLibraryStage(pending);
});

test('storage and deletion stay within verified processed image folders', async (t) => {
  const root = await makeFixture(t);
  const profile = join(root, 'profile');
  const library = join(root, 'library');
  await mkdir(profile);
  await writeFile(join(profile, 'settings.json'), '{}');
  await createPrepared(library, 'ready');
  await writeFile(join(library, 'ready', 'tour.json'), '{}');
  await createPrepared(library, 'contains-original');
  await writeFile(join(library, 'contains-original', 'original.tif'), 'keep this');
  await writeFile(join(library, 'unrelated.txt'), 'keep this too');

  const stored = await libraryUsage(profile, library);
  const rows = await inspectLibrary(library);
  const image = rows.find((row) => row.id === 'ready');
  assert.equal(stored.appDataBytes, 2);
  assert.ok(stored.processedBytes > stored.appDataBytes);
  assert.equal(image.hasTour, true);
  assert.deepEqual(rows.filter((row) => row.removable).map((row) => row.id), ['ready']);
  const result = await removeProcessedImages(library, rows);
  assert.equal(result.removed, 1);
  assert.equal(result.failures.length, 1);
  await assert.rejects(lstat(join(library, 'ready')), { code: 'ENOENT' });
  assert.equal(await readFile(join(library, 'contains-original', 'original.tif'), 'utf8'), 'keep this');
  assert.equal(await readFile(join(library, 'unrelated.txt'), 'utf8'), 'keep this too');
  assert.equal(await readFile(join(profile, 'settings.json'), 'utf8'), '{}');
});

test('library deletion rejects junctions inside a processed image', async (t) => {
  const root = await makeFixture(t);
  const library = join(root, 'library');
  const outside = join(root, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'keep.txt'), 'keep this');
  await createPrepared(library, 'contains-link');
  try {
    await symlink(outside, join(library, 'contains-link', 'image_files', '17'), 'junction');
    await symlink(join(library, 'contains-link'), join(library, 'junction'), 'junction');
  } catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    t.skip('Junction creation is restricted by this environment.');
    return;
  }
  const rows = await inspectLibrary(library);
  assert.deepEqual(rows.map((row) => [row.id, row.removable]), [['contains-link', false]]);
  assert.equal((await removeProcessedImages(library, rows)).removed, 0);
  assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'keep this');
  assert.ok((await lstat(join(library, 'junction'))).isSymbolicLink());
});

test('retry cleanup only removes folders created by the app', async (t) => {
  const root = await makeFixture(t);
  const stage = await createLibraryStage(root);
  await writeFile(join(stage.payload, 'partial.jpg'), 'abc');
  const unrelated = join(root, '.stella-work-000000');
  await mkdir(unrelated);
  await writeFile(join(unrelated, 'keep.txt'), 'keep this');
  assert.equal((await libraryUsage(root, root)).pendingBytes, 3);
  assert.deepEqual(await retryLibraryCleanup(root), []);
  await assert.rejects(lstat(stage.path), { code: 'ENOENT' });
  assert.equal(await readFile(join(unrelated, 'keep.txt'), 'utf8'), 'keep this');
});

test('the screen saver defaults to slow playback and reads its selection from the active library', async (t) => {
  const root = await makeFixture(t);
  const profile = join(root, 'profile');
  const library = join(root, 'library');
  await mkdir(profile);
  await createPrepared(library, 'orion');
  await createPrepared(library, 'second');
  await writeFile(join(root, 'tour.json'), '{}');
  const desktopSettings = JSON.stringify({ library });
  await writeFile(join(profile, 'desktop-settings.json'), desktopSettings);

  assert.deepEqual(await screenSaverPlayback(root, profile, library), {
    image: 'orion', fps: '25', mode: 'roam', roamSpeed: '0.125', screensaver: '1',
  });
  assert.deepEqual((await screenSaverOptions(root, profile, library)).images.map(image => image.hasTour), [true, false]);
  await assert.rejects(saveScreenSaver(root, profile, library, 'second', 'tour'), /playback mode/);
  await saveScreenSaver(root, profile, library, 'second', 'slow');
  assert.equal(await readFile(join(profile, 'desktop-settings.json'), 'utf8'), desktopSettings);
  assert.equal((await screenSaverPlayback(root, profile, library)).roamSpeed, '0.25');
  const settings = JSON.parse(await readFile(join(profile, 'screensaver-settings.json'), 'utf8'));
  assert.equal(settings.preview, join(library, 'second', 'image_files', '9', '0_0.png'));

  await removeProcessedImages(library, (await inspectLibrary(library)).filter(image => image.id === 'second'));
  assert.equal(await screenSaverPlayback(root, profile, library), null);
  assert.equal((await screenSaverOptions(root, profile, library)).imageId, 'orion');
  await saveScreenSaver(root, profile, library, 'orion', 'tour');
  assert.equal((await screenSaverPlayback(root, profile, library)).mode, 'tour');
});

async function makeFixture(t) {
  const parent = await realpath(tmpdir());
  const directory = await mkdtemp(join(parent, 'stella-library-test-'));
  t.after(async () => {
    if (relative(parent, dirname(directory)) === '' && relative(directory, await realpath(directory)) === '') {
      await rm(directory, { recursive: true, force: true });
    }
  });
  return directory;
}

async function createPrepared(library, id) {
  const directory = join(library, id);
  await mkdir(join(directory, 'image_files', '9'), { recursive: true });
  await writeFile(join(directory, 'image_files', '9', '0_0.png'), 'tile fixture');
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({
    id, title: id, width: 800, height: 600, overviewLevel: 9,
  }));
  await writeFile(join(directory, 'image.dzi'), '<Image><Size Width="800" Height="600"/></Image>');
}
