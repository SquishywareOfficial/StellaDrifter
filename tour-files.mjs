import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ignoreMissing, imageIdPattern } from './importer.mjs';
import { newTour, parseTour, tourFileLimit } from './public/tour.mjs';

export async function readTourJson(path) {
  const info = await lstat(path);
  if (!info.isFile()) throw new Error('Choose a regular tour JSON file.');
  if (info.size > tourFileLimit) throw new Error('The tour file is too large.');
  const chunks = [];
  let length = 0;
  for await (const chunk of createReadStream(path)) {
    length += chunk.length;
    if (length > tourFileLimit) throw new Error('The tour file is too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks, length).toString('utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error('The tour file is not valid JSON.');
  }
}

export async function readImageTour(appRoot, library, image) {
  const { imageId } = newTour(image);
  if (!imageIdPattern.test(image.id) || !imageIdPattern.test(imageId)) throw new Error('Invalid processed image.');
  const sources = [
    ['library', join(library, image.id, 'tour.json')],
    ['bundled', join(appRoot, 'tours', imageId + '.json')],
  ];
  let warning;
  for (const [source, path] of sources) {
    try {
      return { tour: parseTour(await readTourJson(path), image), source, warning };
    } catch (error) {
      if (error.code !== 'ENOENT') warning ??= 'Could not load the ' + source + ' tour. ' + error.message;
    }
  }
  return { tour: null, warning };
}

export async function writeTourJson(path, tour, draft = path + '.' + randomUUID() + '.tmp') {
  const data = JSON.stringify(withLegacyPlayback(tour), null, 2) + '\n';
  if (Buffer.byteLength(data) > tourFileLimit) throw new Error('The tour file is too large.');
  const existing = await lstat(path).catch(ignoreMissing);
  if (existing && !existing.isFile()) throw new Error('The tour destination must be a regular file.');
  const handle = await open(draft, 'wx');
  try {
    try {
      await handle.writeFile(data);
    } finally {
      await handle.close();
    }
    await rename(draft, path);
  } finally {
    await rm(draft, { force: true });
  }
}

function withLegacyPlayback(tour) {
  if (tour.schemaVersion !== 1 || !Array.isArray(tour.stops) || tour.stops.length < 2) return tour;
  // The earlier viewer needs camera poses even when playing an image in Roam.
  const duration = tour.stops.reduce((seconds, stop) => seconds + (stop.holdSeconds ?? 0) + stop.travelSeconds, 0);
  return { ...tour, legSeconds: duration / tour.stops.length, poses: tour.stops.map(stop => stop.pose) };
}
