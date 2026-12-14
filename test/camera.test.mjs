import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  chooseRoamStart, chooseRoamTarget, clampPose, createCoverage, cropFor, isCoveredPath,
  makeGeometry, seededRandom,
} from '../public/camera.mjs';
import { createTourTimeline, parseTour } from '../public/tour.mjs';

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
  const image = { id: 'orion', title: 'Orion Nebula', width: 55320, height: 57844 };
  const data = JSON.parse(await readFile(new URL('../tours/orion.json', import.meta.url), 'utf8'));
  const timeline = createTourTimeline(parseTour(data, image));
  const at = seconds => timeline.at(seconds, geometry).pose;
  assert.equal(timeline.duration, 150);
  assert.deepEqual(at(0), at(150));
  assert.equal(at(60)[2], geometry.minWidth);
  assert.ok(at(150 - 1e-6).every((value, index) => Math.abs(value - at(0)[index]) < 1e-10));
});

test('tour playback holds a stop, displays its caption, and eases into the next stop', () => {
  const image = { id: 'nebula', title: 'Nebula', width: 40000, height: 20000 };
  const timeline = createTourTimeline(parseTour({
    schemaVersion: 1, version: '1.1.0', title: 'Nebula tour', imageId: image.id, frame: image,
    stops: [
      { pose: [.25, .4, .18], travelSeconds: 5, holdSeconds: 3, caption: 'First stop' },
      { pose: [.75, .6, .3], travelSeconds: 7, holdSeconds: 2, caption: 'Second stop' },
    ],
  }, image));
  const at = seconds => timeline.at(seconds, geometry);
  assert.equal(timeline.duration, 17);
  assert.deepEqual(at(0), { pose: [.25, .4, .18], caption: 'First stop' });
  assert.deepEqual(at(2.99), at(0));
  assert.deepEqual(at(3), { pose: at(0).pose, caption: '' });
  assert.equal(at(5.5).pose[0], .5);
  assert.equal(at(5.5).caption, '');
  assert.deepEqual(at(8), { pose: [.75, .6, .3], caption: 'Second stop' });
  assert.deepEqual(at(9.99), at(8));
  assert.equal(at(10).caption, '');
  assert.deepEqual(at(17), at(0));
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
