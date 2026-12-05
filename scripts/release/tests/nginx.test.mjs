// What each host must send, read from scripts/server/nginx-mvxvest.io.conf: the
// expected headers and cache rules of a release come from here, so the reader
// must agree with nginx on this file and refuse what it does not understand.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cacheOfExpires, hostRules, parseNginx } from '../nginx.js';
import { NGINX } from './fixture.mjs';

const headerOf = (host, name) => {
  const block = NGINX.split(/^server \{$/m).find((text) => text.includes(`server_name ${host};`) && /^\s*root \//m.test(text));
  return new RegExp(`add_header ${name} "([^"]+)" always;`).exec(block)[1];
};

describe('the nginx file, read for a release', () => {
  it('gives every header each host adds, with the exact value', () => {
    for (const host of ['mvxvest.io', 'devnet.mvxvest.io']) {
      const { headers } = hostRules(NGINX, host);
      for (const name of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy', 'Content-Security-Policy']) {
        assert.equal(headers[name.toLowerCase()], headerOf(host, name), `${host} ${name}`);
      }
    }
    assert.equal(hostRules(NGINX, 'devnet.mvxvest.io').headers['x-robots-tag'], 'noindex, nofollow');
    assert.equal(hostRules(NGINX, 'mvxvest.io').headers['x-robots-tag'], undefined);
    assert.match(hostRules(NGINX, 'mvxvest.io').headers['content-security-policy'], /frame-ancestors 'none'/);
  });

  it('asks for the document, version.txt and theme.js every time and keeps the rest as nginx says', () => {
    const main = hostRules(NGINX, 'mvxvest.io');
    const dev = hostRules(NGINX, 'devnet.mvxvest.io');
    for (const rules of [main, dev]) {
      for (const path of ['index.html', 'version.txt', 'theme.js']) assert.equal(rules.cacheOf(path), 'no-cache', path);
      assert.equal(rules.documentCache, 'no-cache');
      for (const path of ['robots.txt', 'site.webmanifest', '.well-known/security.txt', 'mvxvest-for-beneficiaries.pdf']) assert.equal(rules.cacheOf(path), null, path);
    }
    assert.equal(main.cacheOf('nft/claim-key-2.png'), 'max-age=86400', 'the key pictures: a day (^~ /nft/ wins over the image regex)');
    assert.equal(main.cacheOf('assets/index-abc.js'), 'max-age=2592000');
    assert.equal(main.cacheOf('FAVICON.ICO'), 'max-age=2592000', '~* is case-insensitive');
    assert.equal(dev.cacheOf('nft/claim-key-2.png'), 'max-age=604800', 'devnet has no /nft/ location');
    assert.equal(dev.cacheOf('assets/x.woff2'), 'max-age=604800');
  });

  it('gives the redirects to each host: www and port 80', () => {
    const main = hostRules(NGINX, 'mvxvest.io').redirects;
    assert.deepEqual(main.map((r) => [r.from, r.status, r.location]), [
      ['http://mvxvest.io/', 301, 'https://mvxvest.io/'],
      ['http://www.mvxvest.io/', 301, 'https://mvxvest.io/'],
      ['https://www.mvxvest.io/', 301, 'https://mvxvest.io/']
    ]);
    assert.deepEqual(main[2].headers, { 'strict-transport-security': 'max-age=31536000; includeSubDomains' });
    assert.deepEqual(main[0].headers, {});
    assert.deepEqual(hostRules(NGINX, 'devnet.mvxvest.io').redirects.map((r) => r.from), ['http://devnet.mvxvest.io/']);
  });

  it('turns expires into the Cache-Control nginx sends', () => {
    assert.equal(cacheOfExpires('-1'), 'no-cache');
    assert.equal(cacheOfExpires('epoch'), 'no-cache');
    assert.equal(cacheOfExpires('1d'), 'max-age=86400');
    assert.equal(cacheOfExpires('30d'), 'max-age=2592000');
    assert.equal(cacheOfExpires('90'), 'max-age=90');
    assert.equal(cacheOfExpires(undefined), null);
    assert.throws(() => cacheOfExpires('modified +1h'), /does not read/);
  });

  it('refuses what would change headers in a way it does not read', () => {
    const own = NGINX.replace('location = /theme.js { expires -1; }', 'location = /theme.js { expires -1; add_header X-Debug "1"; }');
    assert.throws(() => hostRules(own, 'mvxvest.io'), /its own add_header/);
    assert.throws(() => hostRules(NGINX, 'other.example'), /not exactly one/);
    assert.throws(() => parseNginx('server { listen 443;'), /leaves a block open/);
    assert.throws(() => parseNginx('add_header X "y;'), /never closed/);
    const noFallback = NGINX.replace('location / { try_files $uri $uri/ /index.html; }', 'location / { try_files $uri =404; }');
    assert.throws(() => hostRules(noFallback, 'mvxvest.io'), /does not answer routes/);
  });
});
