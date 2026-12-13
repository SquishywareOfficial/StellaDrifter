const requiredCoverage = 0.98;
const pathSamples = 16;
const roamAttempts = 32;

export function makeGeometry(imageWidth, imageHeight, viewWidth, viewHeight, pixelRatio) {
  const aspect = viewWidth / viewHeight;
  const heightPerWidth = imageWidth / (imageHeight * aspect);
  const maxWidth = Math.min(1, 1 / heightPerWidth);
  return { heightPerWidth, minWidth: Math.min(maxWidth, viewWidth * pixelRatio / imageWidth), maxWidth };
}

export function clampPose([x, y, width], geometry) {
  const w = clamp(width, geometry.minWidth, geometry.maxWidth);
  const h = Math.min(1, w * geometry.heightPerWidth);
  return [clamp(x, w / 2, 1 - w / 2), clamp(y, h / 2, 1 - h / 2), w];
}

export function cropFor(pose, geometry) {
  const [x, y, width] = clampPose(pose, geometry);
  const height = Math.min(1, width * geometry.heightPerWidth);
  return { x: x - width / 2, y: y - height / 2, width, height };
}

export function interpolate(from, to, t) {
  const s = clamp(t, 0, 1);
  const eased = s * s * (3 - 2 * s);
  return [
    from[0] + (to[0] - from[0]) * eased,
    from[1] + (to[1] - from[1]) * eased,
    from[2] * Math.pow(to[2] / from[2], eased),
  ];
}

export function tourPose(tour, seconds, geometry) {
  const leg = seconds / tour.legSeconds;
  const index = Math.floor(leg);
  const start = tour.poses[index % tour.poses.length];
  const end = tour.poses[(index + 1) % tour.poses.length];
  return interpolate(clampPose(start, geometry), clampPose(end, geometry), leg - index);
}

export function validTour(tour) {
  return Number.isFinite(tour?.legSeconds) && tour.legSeconds > 0 &&
    Array.isArray(tour.poses) && tour.poses.length >= 2 &&
    tour.poses.every((pose) => Array.isArray(pose) && pose.length === 3 &&
      pose.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) && pose[2] > 0);
}

export function createCoverage(width, height, rgba) {
  const blank = new Uint8Array(width * height);
  for (let i = 0; i < blank.length; i++) {
    const channel = i * 4;
    blank[i] = !(rgba[channel] || rgba[channel + 1] || rgba[channel + 2]);
  }
  const exterior = findExterior(blank, width, height);
  const stride = width + 1;
  const counts = new Uint32Array(stride * (height + 1));
  const outside = new Uint32Array(counts.length);
  for (let y = 0; y < height; y++) {
    let row = 0;
    let exteriorRow = 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const above = y * stride + x + 1;
      row += 1 - blank[i];
      exteriorRow += exterior[i];
      counts[above + stride] = counts[above] + row;
      outside[above + stride] = outside[above] + exteriorRow;
    }
  }
  return ({ x, y, width: w, height: h }) => {
    const x0 = clamp(Math.floor(x * width), 0, width - 1);
    const y0 = clamp(Math.floor(y * height), 0, height - 1);
    const x1 = clamp(Math.ceil((x + w) * width), x0 + 1, width);
    const y1 = clamp(Math.ceil((y + h) * height), y0 + 1, height);
    // Even a small edge notch is noticeable in motion. Allow one mask pixel for filtering.
    const exteriorPixels = countInRect(outside, stride, Math.max(0, x0 - 1), Math.max(0, y0 - 1),
      Math.min(width, x1 + 1), Math.min(height, y1 + 1));
    if (exteriorPixels > 0) return 0;
    const covered = countInRect(counts, stride, x0, y0, x1, y1);
    return covered / ((x1 - x0) * (y1 - y0));
  };
}

function findExterior(blank, width, height) {
  const exterior = new Uint8Array(blank.length);
  const queue = new Uint32Array(blank.length);
  let next = 0;
  let count = 0;

  function visit(index) {
    if (!blank[index] || exterior[index]) return;
    exterior[index] = 1;
    queue[count++] = index;
  }
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  while (next < count) {
    const index = queue[next++];
    const x = index % width;
    if (x > 0) visit(index - 1);
    if (x + 1 < width) visit(index + 1);
    if (index >= width) visit(index - width);
    if (index + width < blank.length) visit(index + width);
  }
  return exterior;
}

function countInRect(prefix, stride, x0, y0, x1, y1) {
  return prefix[y1 * stride + x1] - prefix[y1 * stride + x0] -
    prefix[y0 * stride + x1] + prefix[y0 * stride + x0];
}

export function safeStart(geometry, coverage) {
  let best = clampPose([0.5, 0.5, 0.86], geometry);
  let bestCoverage = -1;
  for (const width of [0.86, 0.64, 0.42, 0.24, 0.12, geometry.minWidth]) {
    for (const y of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      for (const x of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        const pose = clampPose([x, y, width], geometry);
        const fraction = coverage(cropFor(pose, geometry));
        if (fraction >= requiredCoverage) return pose;
        if (fraction > bestCoverage) {
          best = pose;
          bestCoverage = fraction;
        }
      }
    }
  }
  return best;
}

export function chooseRoamStart(geometry, coverage, random) {
  const widest = clamp(0.42, geometry.minWidth, geometry.maxWidth);
  const narrowest = clamp(0.12, geometry.minWidth, widest);
  for (let attempt = 0; attempt < roamAttempts; attempt++) {
    const width = narrowest * Math.pow(widest / narrowest, random());
    const height = Math.min(1, width * geometry.heightPerWidth);
    const pose = [width / 2 + random() * (1 - width), height / 2 + random() * (1 - height), width];
    if (coverage(cropFor(pose, geometry)) >= requiredCoverage) return pose;
  }
  return chooseRoamTarget(safeStart(geometry, coverage), geometry, coverage, random);
}

export function chooseRoamTarget(from, geometry, coverage, random) {
  if (coverage(cropFor(from, geometry)) < requiredCoverage) return from;
  for (let attempt = 0; attempt < roamAttempts; attempt++) {
    const widthFactor = Math.pow(2, (random() - 0.5) * 1.5);
    const x = from[0] + (random() - 0.5) * from[2];
    const y = from[1] + (random() - 0.5) * from[2] * geometry.heightPerWidth;
    const target = clampPose([x, y, from[2] * widthFactor], geometry);
    if (target.every((v, i) => Math.abs(v - from[i]) < 0.001)) continue;
    if (isCoveredPath(from, target, geometry, coverage)) return target;
  }
  return from;
}

export function isCoveredPath(from, to, geometry, coverage) {
  for (let i = 0; i <= pathSamples; i++) {
    const crop = cropFor(interpolate(from, to, i / pathSamples), geometry);
    if (coverage(crop) < requiredCoverage) return false;
  }
  return true;
}

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(x, low, high) {
  return Math.max(low, Math.min(high, x));
}
