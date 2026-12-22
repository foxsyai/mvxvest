// Eighth audit, open point 8: nginx.js read the directives it knew and skipped
// every other one. A release describes the headers and cache rules each host
// gives, from this file; an `if` block, an `include` or a `rewrite` in a server
// changes what nginx answers without the release saying so (to some visitors
// only, so the live check of one machine may never see it). What the tool does
// not read is now refused, block by block.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hostRules } from '../nginx.js';
import { NGINX } from './fixture.mjs';

/** The real file with `lines` added at the top of the mainnet site's server block. */
const withServerLines = (lines) => NGINX.replace('    server_name mvxvest.io;\n    root /srv/mvxvest/mvxvest.io;\n', `    server_name mvxvest.io;\n    root /srv/mvxvest/mvxvest.io;\n${lines}\n`);
/** The real file with `lines` added inside the mainnet site's `location /`. */
const withLocationLines = (lines) => NGINX.replace('    location / { try_files $uri /index.html; }', `    location / { ${lines} try_files $uri /index.html; }`);

describe('the nginx file holds nothing the release tool does not read', () => {
  it('reads the real file', () => {
    for (const host of ['mvxvest.io', 'devnet.mvxvest.io']) assert.ok(hostRules(NGINX, host).headers['content-security-policy']);
    // Both places the cases below write to are in the file, and a comment there changes nothing.
    assert.notEqual(withServerLines('    # a comment'), NGINX);
    assert.notEqual(withLocationLines('#\n'), NGINX);
    assert.ok(hostRules(withServerLines('    # a comment'), 'mvxvest.io').headers['content-security-policy']);
  });

  for (const [what, lines] of [
    ['an if block that sends some visitors elsewhere', '    if ($http_user_agent ~* wallet) { return 302 https://example.invalid$request_uri; }'],
    ['an include of another file', '    include /etc/nginx/snippets/more.conf;'],
    ['a rewrite', '    rewrite ^/create$ /other.html last;'],
    ['an error page', '    error_page 404 /other.html;'],
    ['a directive it has never seen', '    sub_filter </head> <script>;'],
  ]) {
    it(`refuses ${what} in a server block`, () => {
      const text = withServerLines(lines);
      assert.notEqual(text, NGINX);
      assert.throws(() => hostRules(text, 'mvxvest.io'), /does not read/);
    });
  }

  for (const [what, lines] of [
    ['an if block', 'if ($arg_x) { return 302 https://example.invalid; }'],
    ['an alias', 'alias /etc/;'],
    ['a proxy', 'proxy_pass https://example.invalid;'],
  ]) {
    it(`refuses ${what} in a location`, () => {
      const text = withLocationLines(lines);
      assert.notEqual(text, NGINX);
      assert.throws(() => hostRules(text, 'mvxvest.io'), /does not read/);
    });
  }

  it('refuses an include other than the certificate tool\'s TLS settings', () => {
    const text = NGINX.replace('include /etc/letsencrypt/options-ssl-nginx.conf;', 'include /etc/letsencrypt/../nginx/other.conf;');
    assert.notEqual(text, NGINX);
    assert.throws(() => hostRules(text, 'mvxvest.io'), /does not read/);
  });

  it('refuses anything but server blocks at the top of the file', () => {
    assert.throws(() => hostRules(`map $uri $x { default 1; }\n${NGINX}`, 'mvxvest.io'), /does not read/);
  });
});
