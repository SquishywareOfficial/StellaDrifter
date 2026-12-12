import { createWriteStream } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { imageIdPattern } from '../importer.mjs';
import { bytesLabel } from './library-storage.mjs';

const catalogUrl = 'https://raw.githubusercontent.com/SquishywareOfficial/StellaDrifter/main/StellaDrifterDownloads.json';
const catalogHosts = new Set(['raw.githubusercontent.com']);
const imageHosts = new Set(['assets.science.nasa.gov', 'science.nasa.gov', 'stsci-opo.org', 'www.versa.stsci.edu']);

export function parseCatalog(data) {
  if (data?.version !== 1 || !Array.isArray(data.images) || !data.images.length) {
    throw new Error('Invalid download catalog.');
  }
  const ids = new Set();
  return data.images.map((image) => {
    if (!validId(image?.id) || ids.has(image.id) || !shortText(image.title, 96) ||
        !shortText(image.credit, 512) || !Array.isArray(image.variants) || !image.variants.length) {
      throw new Error('Invalid catalog image.');
    }
    ids.add(image.id);
    approvedUrl(image.thumbnail, imageHosts);
    const variants = new Set();
    for (const item of image.variants) {
      if (!validId(item?.id) || variants.has(item.id) || !['tiff', 'jpeg'].includes(item.format) ||
          ![item.width, item.height, item.width * item.height, item.bytes].every(positiveInteger) ||
          (item.label !== undefined && !shortText(item.label, 64))) {
        throw new Error('Invalid catalog image resolution.');
      }
      variants.add(item.id);
      approvedUrl(item.url, imageHosts);
    }
    return { ...image, variants: image.variants.toSorted((a, b) =>
      (b.width * b.height - a.width * a.height) || Number(b.format === 'tiff') - Number(a.format === 'tiff')) };
  });
}

export async function loadCatalog(bundled, request = fetch) {
  try {
    const response = await fetchApproved(catalogUrl, catalogHosts, AbortSignal.timeout(3000), request);
    return parseCatalog(JSON.parse((await readSmall(response, 256 * 1024)).toString('utf8')));
  } catch {
    return bundled;
  }
}

export async function fetchThumbnail(url) {
  const response = await fetchApproved(url, imageHosts, AbortSignal.timeout(5000), fetch);
  const type = response.headers.get('content-type')?.split(';')[0];
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
    await response.body?.cancel();
    throw new Error('Invalid image thumbnail.');
  }
  return { type, bytes: await readSmall(response, 1024 * 1024) };
}

export async function downloadVariant(variant, path, { signal, onProgress, request = fetch } = {}) {
  signal?.throwIfAborted();
  await checkSpace(dirname(path), variant.bytes);
  const response = await fetchApproved(variant.url, imageHosts, signal, request);
  const length = Number(response.headers.get('content-length'));
  const total = positiveInteger(length) ? length : variant.bytes;
  const type = response.headers.get('content-type') ?? '';
  if (!response.body || /^(text\/|application\/(json|xml))/i.test(type)) {
    await response.body?.cancel();
    throw new Error('The image server did not return an image file.');
  }
  try {
    await checkSpace(dirname(path), total);
  } catch (error) {
    await response.body.cancel();
    throw error;
  }

  let downloaded = 0;
  let lastUpdate = 0;
  onProgress?.({ phase: 'download', downloaded, total });
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      downloaded += chunk.length;
      if (Date.now() - lastUpdate >= 200) {
        lastUpdate = Date.now();
        onProgress?.({ phase: 'download', downloaded, total });
      }
      callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), counter, createWriteStream(path, { flags: 'wx' }), { signal });
  if (!downloaded || (positiveInteger(length) && downloaded !== length)) {
    throw new Error('The download ended before the complete image arrived.');
  }
  onProgress?.({ phase: 'download', downloaded, total: downloaded });
}

async function checkSpace(directory, bytes) {
  const info = await statfs(directory).catch((error) => {
    if (error.code !== 'ENOSYS' && error.code !== 'ENOTSUP') throw error;
  });
  const available = info && info.bavail * info.bsize;
  if (Number.isFinite(available) && bytes > available) {
    throw new Error('This download needs ' + bytesLabel(bytes) + ' before processing. The library drive has ' +
      bytesLabel(available) + ' free. Free up space or choose a library folder on another drive.');
  }
}

async function fetchApproved(value, hosts, signal, request) {
  let url = approvedUrl(value, hosts);
  for (let count = 0; count <= 4; count++) {
    const response = await request(url.href, { signal, redirect: 'manual', headers: { 'Accept-Encoding': 'identity' } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error('The image server provided an invalid redirect.');
      url = approvedUrl(new URL(location, url).href, hosts);
      continue;
    }
    if (response.status === 200) return response;
    await response.body?.cancel();
    throw new Error('The server returned HTTP ' + response.status + '.');
  }
  throw new Error('The image server redirected too many times.');
}

function approvedUrl(value, hosts) {
  if (!shortText(value, 2048)) throw new Error('Invalid catalog URL.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.has(url.hostname)) {
    throw new Error('The download host is outside the approved catalog sources.');
  }
  return url;
}

async function readSmall(response, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('The catalog response was too large.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function validId(value) {
  return typeof value === 'string' && imageIdPattern.test(value);
}

function shortText(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}
