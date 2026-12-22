// Whether the server runs the nginx file of the release (the review of the eighth audit's follow-up). The new
// file answers 404 for a page it does not name, where the one before sent the app, and the release is
// deployed on the server by hand: the verifier now asks for such a page and says which file answers.
//
//   node --test scripts/release/tests/not_found.test.mjs

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { verifyLive } from '../check.js';
import { fakeWorld, fixtureManifest, newKey, signRelease } from './fixture.mjs';

const owner = newKey();

const run = async (tamper = () => {}, { version, through = (fetcher) => fetcher } = {}) => {
  const manifest = fixtureManifest(version ? { version } : {});
  const signed = signRelease(manifest, [owner]);
  const { world, fetcher } = fakeWorld(manifest, signed);
  tamper(world);
  const { report } = await verifyLive({ release: signed, keys: [owner.publicKey], latest: async () => signed, fetcher: through(fetcher) });
  return report;
};
const says = (report, kind) => report.findings.filter((f) => f.code === 'not-found' && f.kind === kind).map((f) => f.text).join('\n');

describe('a page that is no file of the release', () => {
  it('is answered with 404 on both sites, and the verifier says so', async () => {
    const report = await run();
    assert.equal(says(report, 'different'), '');
    assert.match(says(report, 'ok'), /devnet: .* is answered with 404/);
    assert.match(says(report, 'ok'), /mainnet: .* is answered with 404/);
  });

  it('answered with the app says the server does not run the nginx file of the release', async () => {
    const report = await run((world) => (world.oldNginx = true));
    assert.equal(report.status, 1);
    for (const network of ['devnet', 'mainnet']) {
      assert.match(says(report, 'different'), new RegExp(`${network} /[\\w-]+\\.html.*answers 200, not 404`));
    }
  });

  // The review of these repairs: the nginx file that answers it with 404 ships from 0.2.4 on. An older release is
  // checked against the server it was made for, also while the daily checks run main's verifier.
  it('is not asked of a release made before that nginx file', async () => {
    const report = await run((world) => (world.oldNginx = true), { version: '0.2.3' });
    assert.equal(says(report, 'different'), '');
    assert.equal(report.status, 0, report.findings.filter((f) => f.kind !== 'ok').map((f) => f.text).join('\n'));
  });

  it('answered with 404 is a 404, also when its body breaks off', async () => {
    const broken = (fetcher) => async (url) =>
      url.endsWith('.html') && !url.endsWith('/index.html')
        ? new Response(new ReadableStream({ start: (controller) => controller.error(new Error('connection reset (the fixture)')) }), { status: 404 })
        : fetcher(url);
    const report = await run(() => {}, { through: broken });
    assert.equal(says(report, 'different'), '');
    assert.match(says(report, 'ok'), /mainnet: .* is answered with 404/);
  });
});
