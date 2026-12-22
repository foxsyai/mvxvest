// Eighth audit, open point 8, once more: nginx.js refuses the directives it does
// not know, but `return` and `root` are known, for the hosts that only redirect.
// In a location of a site they answer some addresses with a redirect or with
// files of another folder, and the release said nothing of it.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hostRules } from '../nginx.js';
import { NGINX } from './fixture.mjs';

const ROUTES = '    location / { try_files $uri /index.html; }';
const withLine = (line) => {
  const text = NGINX.replace(ROUTES, `${line}\n${ROUTES}`);
  assert.notEqual(text, NGINX);
  return text;
};

describe('a location of a site answers with the files of its root', () => {
  it('as the real file does (control)', () => {
    for (const host of ['mvxvest.io', 'devnet.mvxvest.io']) assert.equal(hostRules(NGINX, host).documentCache, 'no-cache');
  });

  for (const [what, line] of [
    ['a redirect of one address', '    location = /v/7 { return 302 https://example.invalid; }'],
    ['another folder for some addresses', '    location ^~ /claim/ { root /srv/other; }'],
    ['another document for some addresses', '    location ^~ /claim/ { try_files $uri /other.html; }'],
    ['a redirect of the whole site', '    return 302 https://example.invalid$request_uri;'],
  ]) {
    it(`refuses ${what}`, () => {
      assert.throws(() => hostRules(withLine(line), 'mvxvest.io'), /not supported/);
    });
  }
});
