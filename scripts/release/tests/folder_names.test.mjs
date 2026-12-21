// "Holds exactly the files of the release" must hold for every name. A file
// named __proto__ vanished from the list of a folder, one named constructor
// passed as listed, since every plain object has something by that name, and a
// folder with no file in it was not seen at all, while rsync uploads all three
// (audit of 21 Dec 2026, nr 10). An empty create/ alone breaks the route
// /create on a server that answers folders.
//
//   node --test scripts/release/tests/*.test.mjs

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Report, checkFolder, verifyLive } from '../check.js';
import { hashTree, manifestBytes, parseManifest } from '../manifest.js';
import { describeSite } from '../release.mjs';
import { NGINX, fakeWorld, fixtureManifest, newKey, removeFolder, signRelease, siteFiles, tempFolder, writeTree } from './fixture.mjs';

const owner = newKey();
const INHERITED = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];

/** What `use` makes of a folder with the fixture's mainnet site, changed first by `tamper`. */
const inSite = (tamper, use) => {
  const dir = tempFolder();
  try {
    writeTree(dir, siteFiles('mainnet'));
    tamper(dir);
    return use(dir);
  } finally {
    removeFolder(dir);
  }
};
const check = (tamper) =>
  inSite(tamper, (dir) => {
    const report = new Report();
    checkFolder(report, parseManifest(manifestBytes(fixtureManifest())), 'mainnet', dir);
    return report;
  });

describe('a release folder', () => {
  it('passes when it holds exactly the files (the control)', () => {
    assert.equal(check(() => {}).status, 0);
  });

  for (const name of INHERITED) {
    it(`fails with a file named ${name}, at the root or deeper`, () => {
      for (const path of [name, `assets/${name}`]) {
        const report = check((dir) => writeFileSync(join(dir, path), 'not of the release\n'));
        assert.equal(report.status, 1, path);
        assert.ok(report.findings.some((f) => f.kind === 'different' && f.text.includes(name)), path);
      }
    });

    it(`is refused at the build with a file named ${name}`, () => {
      const put = (dir) => writeFileSync(join(dir, name), 'x\n');
      assert.throws(() => inSite(put, (dir) => describeSite('mainnet', dir, NGINX)), new RegExp(name));
    });
  }

  for (const [what, path] of [['a folder with no file', 'create'], ['a folder with only empty folders', 'v/5/6'], ['an empty folder among files', 'assets/x']]) {
    it(`fails with ${what}`, () => {
      const report = check((dir) => mkdirSync(join(dir, path), { recursive: true }));
      assert.equal(report.status, 1);
      assert.ok(report.findings.some((f) => f.kind === 'different' && f.text.includes(path)), JSON.stringify(report.findings));
      assert.throws(() => inSite((dir) => mkdirSync(join(dir, path), { recursive: true }), hashTree), /holds no file/);
    });
  }
});

describe('a page that names what every object has', () => {
  for (const name of INHERITED) {
    it(`fails /${name}: it is no file of the release`, async () => {
      const manifest = fixtureManifest();
      const release = signRelease(manifest, [owner]);
      const { world, fetcher } = fakeWorld(manifest, release);
      world.files.mainnet['index.html'] = Buffer.from(String(world.files.mainnet['index.html']).replace('</body>', `<a href="/${name}"></a></body>`));
      const { report } = await verifyLive({ release, keys: [owner.publicKey], latest: async () => release, fetcher });
      assert.ok(report.has('different', 'page-name'), 'not reported');
    });

    it(`fails a manifest whose page names /${name}, though signed by the right key`, () => {
      const manifest = fixtureManifest();
      manifest.sites.mainnet.page.names.push(`/${name}`);
      assert.throws(() => parseManifest(manifestBytes(manifest)), /which sites\.mainnet does not list/);
    });
  }
});
