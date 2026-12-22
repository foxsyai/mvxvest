// What the server sends each file of a build as (the review of the eighth audit's follow-up). The nginx file
// names its types and answers 404 for a page or an SVG it does not name, so a file of a new kind in a build (a
// module as .mjs, a .wasm, a picture as SVG under /assets) was a download or missing on the live site, and
// nothing said so: not the release, not the plain deploy, not CI. Each refuses it now, by name.
//
//   node --test scripts/release/tests/file_types.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { describeSite } from '../release.mjs';
import { NGINX, REPO, removeFolder, siteFiles, tempFolder, writeTree } from './fixture.mjs';

/** A build of `network` holding the fixture's files and `extra`. */
const withBuild = (extra, body) => {
  const dir = tempFolder();
  try {
    for (const network of ['devnet', 'mainnet']) writeTree(join(dir, network), { ...siteFiles(network), ...extra });
    return body(dir);
  } finally {
    removeFolder(dir);
  }
};

const BOTH = ['devnet', 'mainnet'];
const ODD = [
  ['assets/worker-abc.mjs', /assets\/worker-abc\.mjs.*as a download/, BOTH],
  ['assets/engine-abc.wasm', /assets\/engine-abc\.wasm.*as a download/, BOTH],
  // Mainnet's /nft/ sends PNG pictures only; devnet has no such location.
  ['nft/photo.jpg', /nft\/photo\.jpg.*as a download/, ['mainnet']],
  ['assets/logo-abc.svg', /assets\/logo-abc\.svg.*answered with 404/, BOTH],
  ['help/index.html', /help\/index\.html.*answered with 404/, BOTH]
];

describe('a build is described only with files the server sends as what they are', () => {
  it('the fixture build is (control)', () => {
    withBuild({}, (dir) => {
      for (const network of ['devnet', 'mainnet']) assert.ok(describeSite(network, join(dir, network), NGINX).files['assets/index-abc.js']);
    });
  });

  for (const [path, said, networks] of ODD) {
    it(`refuses ${path}, by name`, () => {
      withBuild({ [path]: Buffer.from('x') }, (dir) => {
        for (const network of networks) assert.throws(() => describeSite(network, join(dir, network), NGINX), said, network);
      });
    });
  }
});

describe("CI's list of a build", () => {
  const list = (dir) => spawnSync('node', [join(REPO, 'scripts', 'release', 'release.mjs'), 'list', dir], { encoding: 'utf8' });

  it('is printed for the fixture build (control)', () => {
    withBuild({}, (dir) => {
      const run = list(dir);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /site files sha256: [0-9a-f]{64}/);
    });
  });

  it('refuses a build with a file the server would not send as what it is', () => {
    withBuild({ 'assets/worker-abc.mjs': Buffer.from('x') }, (dir) => {
      const run = list(dir);
      assert.notEqual(run.status, 0, run.stdout);
      assert.match(run.stdout + run.stderr, /assets\/worker-abc\.mjs.*as a download/);
    });
  });
});
