import { clampPose, interpolate } from './camera.mjs';

export const tourFileLimit = 512 * 1024;
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const imageIdPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const mediaFilePattern = /^[a-z0-9][a-z0-9._-]{0,110}\.(?:avif|jpe?g|png|webp)$/i;

export function newTour(image) {
  return {
    schemaVersion: 1,
    version: '1.0.0',
    title: image.title.trim().slice(0, 120) || 'Image tour',
    imageId: image.catalog?.imageId ?? image.id,
    frame: { width: image.width, height: image.height },
    stops: [],
  };
}

export function parseTour(data, image, { allowOtherImage = false } = {}) {
  const target = newTour(image);
  const legacy = data?.schemaVersion === undefined && Array.isArray(data?.poses);
  if (legacy) {
    data = {
      ...target,
      stops: data.poses.map(pose => ({ pose, travelSeconds: data.legSeconds, holdSeconds: 0 })),
    };
  }
  if (data?.schemaVersion !== 1) throw new Error('This tour uses an unsupported file format.');
  const { version, title, imageId, frame } = data;
  if (typeof version !== 'string' || version.length > 32 || !versionPattern.test(version)) {
    throw new Error('Use a tour version such as 1.0.0.');
  }
  if (!textFits(title, 120) || typeof imageId !== 'string' || !imageIdPattern.test(imageId)) {
    throw new Error('The tour needs a valid title and image ID.');
  }
  if ((!allowOtherImage && imageId !== target.imageId) || !sameFraming(frame, target.frame)) {
    throw new Error('This tour belongs to a different image or crop.');
  }
  if (!Array.isArray(data.stops) || data.stops.length < 2) {
    throw new Error('Add at least two stops to make a tour.');
  }
  const stops = Array.from(data.stops, parseStop);
  if (!Number.isFinite(stops.reduce((seconds, stop) => seconds + stop.travelSeconds + stop.holdSeconds, 0))) {
    throw new Error('The total tour length is too large.');
  }
  return {
    schemaVersion: 1, version, title: title.trim(), imageId,
    frame: { width: frame.width, height: frame.height }, stops,
  };
}

function sameFraming(frame, target) {
  return [frame?.width, frame?.height].every(value => Number.isSafeInteger(value) && value > 0) &&
    Math.abs((frame.width / frame.height) / (target.width / target.height) - 1) <= 0.003;
}

function parseStop(stop, index) {
  const label = 'Stop ' + (index + 1);
  const { pose, travelSeconds, holdSeconds = 0, caption, media } = stop ?? {};
  if (!Array.isArray(pose) || pose.length !== 3 ||
      !Array.from(pose).every(value => Number.isFinite(value) && value >= 0 && value <= 1) || pose[2] === 0) {
    throw new Error(label + ' needs a position and a positive crop width.');
  }
  if (!Number.isFinite(travelSeconds) || travelSeconds <= 0 || !Number.isFinite(holdSeconds) || holdSeconds < 0) {
    throw new Error(label + ' needs a positive travel time and a hold time of zero or more.');
  }
  if (caption !== undefined && (typeof caption !== 'string' || caption.length > 500)) {
    throw new Error(label + ' needs a caption of 500 characters or fewer.');
  }
  const captionText = caption?.trim();
  if (captionText && !holdSeconds) throw new Error('Give the caption at ' + label.toLowerCase() + ' a hold time.');
  const result = { pose: [...pose], travelSeconds, holdSeconds };
  if (captionText) result.caption = captionText;
  if (media !== undefined) {
    if (!Array.isArray(media)) throw new Error(label + ' contains invalid media references.');
    result.media = media.map(item => {
      if (item?.type !== 'image' || typeof item.asset !== 'string' || !mediaFilePattern.test(item.asset) ||
          !textFits(item.alt, 250)) throw new Error(label + ' contains an invalid image reference.');
      return { type: item.type, asset: item.asset, alt: item.alt.trim() };
    });
  }
  return result;
}

function textFits(value, max) {
  return typeof value === 'string' && value.length <= max && value.trim().length > 0;
}

export function createTourTimeline(tour) {
  let duration = 0;
  const legs = tour.stops.map(stop => {
    const start = duration;
    duration += stop.holdSeconds + stop.travelSeconds;
    return { start, end: duration, stop };
  });
  return {
    duration,
    at(seconds, geometry) {
      const time = Math.max(0, seconds) % duration;
      const index = legs.findIndex(leg => time < leg.end);
      const { start, stop } = legs[index];
      const from = clampPose(stop.pose, geometry);
      const timeInLeg = time - start;
      if (timeInLeg < stop.holdSeconds) return { pose: from, caption: stop.caption ?? '' };
      const to = clampPose(legs[(index + 1) % legs.length].stop.pose, geometry);
      return { pose: interpolate(from, to, (timeInLeg - stop.holdSeconds) / stop.travelSeconds), caption: '' };
    },
  };
}
