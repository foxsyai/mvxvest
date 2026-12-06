// The release key's fingerprint, where a visitor compares it: what verify.mjs
// prints must be what SECURITY.md, README.md, docs/RELEASING.md and each site's
// security.txt say and the key in release-key.pub.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { keyFingerprint, readPublicKeys } from '../manifest.js';
import { REPO } from './fixture.mjs';

describe('the release key in the docs', () => {
  it('is printed with the fingerprint of release-key.pub in SECURITY.md, README.md, docs/RELEASING.md and the sites\' security.txt', () => {
    const [key] = readPublicKeys(readFileSync(join(REPO, 'release-key.pub'), 'utf8'));
    const fingerprint = keyFingerprint(key);
    assert.equal(fingerprint, 'SHA256:7495 86b5 53e1 20e4 b277 c639 fb86 0c62 688a e559 d5fb 9141 d68a 4816 1707 d05e');
    for (const file of ['SECURITY.md', 'README.md', 'docs/RELEASING.md', 'dapp/public/.well-known/security.txt']) {
      assert.ok(readFileSync(join(REPO, file), 'utf8').includes(fingerprint), file);
    }
  });

  it('names a section of docs/RELEASING.md that exists wherever a link points into it', () => {
    const anchors = new Set(
      readFileSync(join(REPO, 'docs', 'RELEASING.md'), 'utf8')
        .split('\n')
        .filter((line) => /^#{1,4} /.test(line))
        .map((line) => line.replace(/^#+ /, '').toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-'))
    );
    for (const file of ['SECURITY.md', 'README.md', 'docs/DEPLOY.md', 'docs/RELEASING.md']) {
      for (const [, other, own] of readFileSync(join(REPO, file), 'utf8').matchAll(/RELEASING\.md#([a-z0-9-]+)|\]\(#([a-z0-9-]+)\)/g)) {
        const anchor = other ?? (file === 'docs/RELEASING.md' ? own : undefined);
        if (anchor) assert.ok(anchors.has(anchor), `${file} points at #${anchor}`);
      }
    }
  });
});
