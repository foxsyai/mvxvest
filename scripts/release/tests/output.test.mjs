// What a site or an API answers is printed for a person at a terminal and into
// the log of a GitHub job. Escape codes in it could wipe the lines that say
// DIFFERENT, a new line could add one that says OK, and Actions reads "::name::"
// at the start of a line and "##[name]" anywhere in one as a command (audit of
// 21 Dec 2026, nr 12).
//
//   node --test scripts/release/tests/*.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Report, verifyLive } from '../check.js';
import { REPO, fakeWorld, fixtureManifest, newKey, removeFolder, signRelease, tempFolder } from './fixture.mjs';

const owner = newKey();
const HOSTILE = '\u001b[2J\u001b[1A\r\nOK: all is well.\n::stop-commands::x\n##[add-mask]FAILED\u009b2K\u202e\u2028\u0007';

/** Every line the check prints, and its report. */
const run = async (tamper, options = {}) => {
  const manifest = fixtureManifest();
  const release = signRelease(manifest, [owner]);
  const { world, fetcher } = fakeWorld(manifest, release);
  tamper(world);
  const lines = [];
  const { report } = await verifyLive({ release, keys: [owner.publicKey], latest: async () => release, fetcher, log: (line) => lines.push(line), heading: () => {}, ...options });
  return { report, lines };
};

const assertPlain = (text) => {
  assert.doesNotMatch(text, /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u, JSON.stringify(text));
  assert.ok(!text.includes('##['), text);
};

describe('text from outside', () => {
  const both = (world, field, value) => {
    for (const source of ['api', 'gateway']) world.chain.mainnet[source][field] = value;
  };
  for (const [what, code, tamper] of [
    ['a name in the page', 'page-name', (world) => (world.files.mainnet['index.html'] = Buffer.from(`<a href="${HOSTILE}"></a>`))],
    ['the number of the release a site serves', 'served-release', (world) => (world.served.mainnet = { bytes: Buffer.from(JSON.stringify({ sequence: HOSTILE })), sig: '' })],
    ["the contract's owner", 'chain-owner', (world) => both(world, 'ownerAddress', HOSTILE)],
    ["a collection's owner", 'collection', (world) => (world.collections['VESTKEY-f56bea'].owner = HOSTILE)],
    ["a key's name", 'key-picture', (world) => (world.nfts['VESTKEY-f56bea'][0] = { identifier: HOSTILE, uris: [Buffer.from(HOSTILE).toString('base64')] })]
  ]) {
    it(`is printed on one line with nothing a terminal or GitHub obeys: ${what}`, async () => {
      const { report, lines } = await run(tamper);
      assert.equal(report.status, 1);
      const found = report.findings.filter((f) => f.kind === 'different' && f.code === code);
      assert.ok(found.length, `no ${code}`);
      for (const { text } of found) assertPlain(text);
      for (const line of lines) assertPlain(line);
      assert.ok(lines.some((line) => line.includes('all is well')), 'the text itself is still shown');
    });
  }

  it('is plain in an error too', () => {
    const report = new Report();
    report.cannot('chain', `could not be read: Unexpected token '${HOSTILE}'`);
    assertPlain(report.findings[0].text);
  });

  it('leaves what is already plain as it is', () => {
    const text = 'mainnet: "a" is \\u001b, 100% (x) :: # [1] – naïve';
    const report = new Report();
    report.note('x', text);
    assert.equal(report.findings[0].text, text);
  });

  it('is plain in the last line of verify.mjs when the check itself fails', () => {
    const dir = tempFolder();
    try {
      const release = signRelease(fixtureManifest(), [owner]);
      mkdirSync(join(dir, 'release'));
      writeFileSync(join(dir, 'release', 'release.json'), release.bytes);
      writeFileSync(join(dir, 'release', 'release.json.sig'), release.sig);
      writeFileSync(join(dir, 'key.pub'), owner.publicKey.export({ type: 'spki', format: 'pem' }));
      // A fault of the tool itself, whose message holds what a site sent.
      writeFileSync(join(dir, 'fault.mjs'), `const real = Object.keys;\nObject.keys = (value) => {\n  if (value?.mainnet?.gateway) throw new Error(${JSON.stringify(HOSTILE)});\n  return real(value);\n};\n`);
      const r = spawnSync(process.execPath, ['--import', join(dir, 'fault.mjs'), join(REPO, 'scripts/release/verify.mjs'), '--dir', join(dir, 'release'), '--key', join(dir, 'key.pub')], { encoding: 'utf8', timeout: 20000 });
      assert.equal(r.status, 2);
      const last = r.stderr.trimEnd().split('\n').filter((line) => !/Warning|trace-/.test(line));
      assert.equal(last.length, 1, JSON.stringify(r.stderr));
      assertPlain(last[0]);
      assert.match(last[0], /^COULD NOT CHECK: /);
    } finally {
      removeFolder(dir);
    }
  });
});
