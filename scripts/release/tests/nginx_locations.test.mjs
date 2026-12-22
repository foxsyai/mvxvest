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
    ['a site whose routes are all not found', '    location ^~ /claim/ { try_files $uri /index.html; return 404; }'],
    // The review of the rule that only the release's documents open as pages: a type decides what opens as one.
    ['a text file that opens as a page', '    types { text/html html txt; }'],
    ['a type this tool does not know', '    types { application/xhtml+xml webp; }'],
    ['a default that is a page', '    location ^~ /t/ { default_type text/html; }'],
    ['a type of its own for some addresses', '    location ^~ /t/ { types { image/svg+xml png; } }'],
    ['a block inside the types', '    types { text/plain txt; html { x y; } }'],
  ]) {
    it(`refuses ${what}`, () => {
      assert.throws(() => hostRules(withLine(line), 'mvxvest.io'), /not supported|twice/);
    });
  }

  it('refuses a location / that returns before it looks for a file', () => {
    const text = NGINX.replace(ROUTES, ROUTES.replace(' }', ' return 404; }'));
    assert.notEqual(text, NGINX);
    assert.throws(() => hostRules(text, 'mvxvest.io'), /not supported/);
  });

  it('refuses a site that leaves the types to the server: an added file could open as a page', () => {
    const none = NGINX.replace(/ {4}types \{\n(?: {8}.*\n)+ {4}\}\n/, '');
    assert.notEqual(none, NGINX);
    assert.throws(() => hostRules(none, 'mvxvest.io'), /types/);
    const noDefault = NGINX.replace('    default_type application/octet-stream;\n', '');
    assert.notEqual(noDefault, NGINX);
    assert.throws(() => hostRules(noDefault, 'mvxvest.io'), /default_type/);
  });
});
