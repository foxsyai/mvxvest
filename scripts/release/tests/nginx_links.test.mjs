// The nginx file must not follow a symbolic link out of a web root, which the
// upload key can write (audit of 21 Dec 2026, nr 30). The reader of the file
// knows the one form of the directive that says so; any other, or one that
// turns it off for a location, is refused rather than guessed.
// scripts/ci/nginx_symlinks_test.py asks real nginx for such links.
//
//   node --test scripts/release/tests/*.test.mjs

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hostRules, parseNginx } from '../nginx.js';
import { NGINX } from './fixture.mjs';

const LINE = '    disable_symlinks on from=$document_root;\n';
const HOSTS = ['mvxvest.io', 'devnet.mvxvest.io'];

describe('links in a web root', () => {
  it('are off for both sites, in every location', () => {
    const sites = parseNginx(NGINX).filter((server) => server.block.some((d) => d.name === 'root'));
    assert.deepEqual(sites.map((server) => server.block.find((d) => d.name === 'server_name').args), HOSTS.map((host) => [host]));
    for (const site of sites) {
      assert.deepEqual(site.block.filter((d) => d.name === 'disable_symlinks').map((d) => d.args), [['on', 'from=$document_root']]);
    }
    assert.equal(NGINX.split(LINE).length, 3);
  });

  it('change nothing a release says of a host', () => {
    const without = NGINX.replaceAll(LINE, '');
    for (const host of HOSTS) {
      const [now, before] = [hostRules(NGINX, host), hostRules(without, host)];
      assert.deepEqual([now.headers, now.redirects, now.documentCache], [before.headers, before.redirects, before.documentCache]);
      for (const path of ['nft/claim-key-2.png', 'assets/a.js', '.well-known/security.txt', 'theme.js']) assert.equal(now.cacheOf(path), before.cacheOf(path), path);
    }
  });

  it('are not allowed again by a form this tool does not read', () => {
    for (const other of ['off', 'if_not_owner', 'on from=/srv', '$links']) {
      assert.throws(() => hostRules(NGINX.replaceAll(LINE, `    disable_symlinks ${other};\n`), 'mvxvest.io'), /disable_symlinks/, other);
    }
    const inside = NGINX.replace('location ^~ /nft/ {', 'location ^~ /nft/ { disable_symlinks off;');
    assert.throws(() => hostRules(inside, 'mvxvest.io'), /disable_symlinks/);
  });
});
