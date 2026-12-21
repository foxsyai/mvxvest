// A changed page is different, whatever it names: exit 1. A name with a broken
// percent sign ended the whole check instead, as "could not be checked", before
// the chain and the newest release were looked at (audit of 21 Dec 2026, nr 11).
//
//   node --test scripts/release/tests/*.test.mjs

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { verifyLive } from '../check.js';
import { fakeWorld, fixtureManifest, newKey, signRelease } from './fixture.mjs';

const owner = newKey();

/** The whole check of a site whose page also names `name`. */
const run = async (name) => {
  const manifest = fixtureManifest();
  const release = signRelease(manifest, [owner]);
  const { world, fetcher } = fakeWorld(manifest, release);
  world.files.mainnet['index.html'] = Buffer.from(String(world.files.mainnet['index.html']).replace('</body>', `<a href="${name}"></a></body>`));
  return (await verifyLive({ release, keys: [owner.publicKey], latest: async () => release, fetcher })).report;
};

describe('a changed page', () => {
  for (const name of ['/%zz', '/%', '/%E0%A4%A', 'http://[', '/nothing.js']) {
    it(`that names ${name} is different, and the rest is still checked`, async () => {
      const report = await run(name);
      assert.equal(report.status, 1);
      assert.deepEqual(
        report.findings.filter((f) => f.code === 'page-name').map((f) => [f.kind, f.text]),
        [['different', `mainnet: the page names ${name}, which is not a file of the release`]]
      );
      for (const code of ['chain', 'fresh']) assert.ok(report.has('ok', code), `${code} was not checked`);
    });
  }
});
