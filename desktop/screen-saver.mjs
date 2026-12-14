import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ignoreMissing } from '../importer.mjs';
import { listLibrary } from '../server.mjs';
import { readImageTour } from '../tour-files.mjs';

const settingsName = 'screensaver-settings.json';
const roamSpeeds = new Map([['very-slow', '0.125'], ['slow', '0.25'], ['roam', '1']]);
const defaultMotion = 'very-slow';

async function readSelection(profile, library) {
  const data = await readFile(join(profile, settingsName), 'utf8').catch(ignoreMissing);
  if (data) {
    try {
      const settings = JSON.parse(data);
      if (settings?.library === library && typeof settings.imageId === 'string') return settings;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return {};
}

function motionFor(motion, hasTour) {
  return roamSpeeds.has(motion) || (motion === 'tour' && hasTour) ? motion : defaultMotion;
}

export async function screenSaverOptions(appRoot, profile, library) {
  const [images, selection] = await Promise.all([listLibrary(library), readSelection(profile, library)]);
  const choices = await Promise.all(images.map(async image => ({
    id: image.id, title: image.title, hasTour: Boolean((await readImageTour(appRoot, library, image)).tour),
  })));
  const image = choices.find(({ id }) => id === selection.imageId) ?? choices[0];
  return { images: choices, imageId: image?.id, motion: motionFor(selection.motion, image?.hasTour) };
}

export async function saveScreenSaver(appRoot, profile, library, imageId, motion) {
  const image = (await listLibrary(library)).find(({ id }) => id === imageId);
  if (!image) throw new Error('Choose an image from your library.');
  const hasTour = motion === 'tour' && Boolean((await readImageTour(appRoot, library, image)).tour);
  if (motionFor(motion, hasTour) !== motion) throw new Error('Choose a playback mode available for this image.');

  const settings = { library, imageId, motion, preview: join(library, image.overview.slice('/assets/'.length)) };
  const draft = join(profile, settingsName + '.' + randomUUID() + '.tmp');
  try {
    await writeFile(draft, JSON.stringify(settings, null, 2) + '\n');
    await rename(draft, join(profile, settingsName));
  } finally {
    await rm(draft, { force: true });
  }
}

export async function screenSaverPlayback(appRoot, profile, library) {
  const [images, settings] = await Promise.all([listLibrary(library), readSelection(profile, library)]);
  const image = settings.imageId ? images.find(({ id }) => id === settings.imageId) : images[0];
  if (!image) return null;

  const hasTour = settings.motion === 'tour' && Boolean((await readImageTour(appRoot, library, image)).tour);
  const motion = motionFor(settings.motion, hasTour);
  return {
    image: image.id, fps: '25', mode: motion === 'tour' ? 'tour' : 'roam',
    roamSpeed: roamSpeeds.get(motion) ?? roamSpeeds.get(defaultMotion), screensaver: '1',
  };
}
