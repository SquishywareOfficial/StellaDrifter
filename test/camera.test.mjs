import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  chooseRoamStart, chooseRoamTarget, clampPose, createCoverage, cropFor, isCoveredPath,
  makeGeometry, seededRandom, tourPose, validTour,
} from '../public/camera.mjs';

const geometry = makeGeometry(55320, 57844, 2752, 1152, 1.25);

test('ultrawide crops stay in bounds and stop at the physical pixel limit', () => {
  const pose = clampPose([1, 0, 0.001], geometry);
  assert.equal(pose[2], 3440 / 55320);
  const crop = cropFor(pose, geometry);
  assert.ok(crop.x >= 0 && crop.x + crop.width <= 1);
  assert.equal(crop.y, 0);
  assert.equal(crop.width * 55320, 3440);
  assert.ok(Math.abs(crop.height * 57844 - 1440) < 1e-9);
});

test('Orion tour returns to its first pose at 150 seconds', async () => {
  const tour = JSON.parse(await readFile(new URL('../tour.json',import.meta.url),'utf8'));
  assert.ok(validTour(tour));
  assert.deepEqual(tourPose(tour,0,geometry), tourPose(tour,150,geometry));
  assert.equal(tourPose(tour,60,geometry)[2], geometry.minWidth);
  assert.ok(tourPose(tour,150 - 1e-6,geometry).every((v,i) =>
    Math.abs(v - tourPose(tour,0,geometry)[i]) < 1e-10));
});

test('Roam starts in different covered regions and repeats a start with the same seed', () => {
  const side = 100;
  const rgba = new Uint8ClampedArray(side ** 2 * 4);
  for (let y = 15; y < 85; y++) {
    for (let x = 10; x < 90; x++) rgba[(y * side + x) * 4] = 90;
  }
  const coverage = createCoverage(side, side, rgba);
  const start = (seed) => chooseRoamStart(geometry, coverage, seededRandom(seed));
  const poses = Array.from({ length: 12 }, (_, seed) => start(seed));
  assert.deepEqual(poses[0], start(0));
  assert.ok(new Set(poses.map(([x, y]) => [Math.floor(x * 10), Math.floor(y * 10)].join(','))).size >= 6);
  for (const pose of poses) {
    assert.deepEqual(pose, clampPose(pose, geometry));
    assert.ok(coverage(cropFor(pose, geometry)) >= 0.98);
  }
});

test('Roam finds a covered fallback when none of its random starts fit', () => {
  const covered = [0.5, 0.5, 0.42];
  const crop = cropFor(covered, geometry);
  const coverage = (candidate) => candidate.x === crop.x && candidate.y === crop.y &&
    candidate.width === crop.width ? 1 : 0;
  assert.deepEqual(chooseRoamStart(geometry, coverage, () => 0), covered);
});

test('roaming rejects an interior blank band even when both endpoint crops are covered', () => {
  const side = 200;
  const rgba = new Uint8ClampedArray(side ** 2 * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      rgba[(y * side + x) * 4] = x > 91 && x < 108 ? 0 : 15;
    }
  }
  const coverage = createCoverage(side,side,rgba);
  const from = [0.3, 0.55, 0.17];
  const to = [0.7, 0.55, 0.17];
  assert.equal(coverage(cropFor(from,geometry)),1);
  assert.equal(coverage(cropFor(to,geometry)),1);
  assert.equal(isCoveredPath(from,to,geometry,coverage), false);
  const a = chooseRoamTarget(from,geometry,coverage,seededRandom(1337));
  const b = chooseRoamTarget(from,geometry,coverage,seededRandom(1337));
  assert.deepEqual(a,b);
  assert.ok(isCoveredPath(from,a,geometry,coverage));
});

test('roaming holds its pose when all candidate moves enter blank space', () => {
  const from = [0.3, 0.55, 0.17];
  const original = cropFor(from,geometry);
  let evaluations = 0;
  const coverage = (crop) => {
    evaluations++;
    return Math.abs(crop.x - original.x) < 1e-9 && Math.abs(crop.y - original.y) < 1e-9 &&
      Math.abs(crop.width - original.width) < 1e-9 ? 1 : 0;
  };
  assert.deepEqual(chooseRoamTarget(from,geometry,coverage,seededRandom(15)),from);
  assert.equal(evaluations, 65);
});

test('roaming rejects thin exterior notches while preserving small dark details inside the mosaic', () => {
  const side = 100;
  const rgba = new Uint8ClampedArray(side ** 2 * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const notch = x < 12 && y >= 43 && y < 45;
      const darkDetail = x >= 30 && x < 35 && y === 44;
      rgba[(y * side + x) * 4] = notch || darkDetail ? 0 : 90;
    }
  }
  const coverage = createCoverage(side,side,rgba);
  assert.equal(coverage({x:0,y:0.33,width:0.9,height:0.3}),0);
  assert.equal(coverage({x:0.12,y:0.33,width:0.78,height:0.3}),0);
  const clear = coverage({x:0.18,y:0.33,width:0.65,height:0.3});
  assert(clear >= 0.98 && clear < 1);
});
