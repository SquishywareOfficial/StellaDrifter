import assert from 'node:assert/strict';
import test from 'node:test';
import { checkForUpdate } from '../desktop/update-check.mjs';

test('update checks compare version components numerically', async () => {
  const cases = [
    ['1.2.0', 'v1.2.0', null],
    ['1.2.0', '1.2.1', '1.2.1'],
    ['1.9.0', 'v1.10.0', '1.10.0'],
    ['1.10.0', 'v1.9.0', null],
    ['1.99.9', 'v2.0.0', '2.0.0'],
  ];

  for (const [installed, tag, expected] of cases) {
    const latest = await checkForUpdate(installed, async () => Response.json({ tag_name: tag }));
    assert.equal(latest, expected, `Installed ${installed}, release ${tag}`);
  }
});

test('update checks report invalid versions and broken responses', async () => {
  for (const body of [{}, { tag_name: 'latest' }, { tag_name: 'v2.0.0-beta.1' }]) {
    await assert.rejects(checkForUpdate('1.2.0', async () => Response.json(body)), /invalid release version/);
  }
  await assert.rejects(checkForUpdate('1.2.0', async () => new Response('{')), /invalid release version/);
  await assert.rejects(checkForUpdate('preview'), /invalid version number/);
});

test('update checks report network failures and GitHub rate limits', async () => {
  await assert.rejects(checkForUpdate('1.2.0', async () => {
    throw new TypeError('fetch failed');
  }), /Could not reach GitHub/);

  for (const status of [403, 429]) {
    await assert.rejects(checkForUpdate('1.2.0', async () => new Response(null, { status })), /limiting update checks/);
  }
  await assert.rejects(checkForUpdate('1.2.0', async () => new Response(null, { status: 404 })), /no published release/);
});
