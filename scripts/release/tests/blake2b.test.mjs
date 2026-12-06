// blake2b-256, built in because Node's crypto has none: the RFC's vector, vectors
// from Python's hashlib.blake2b(digest_size=32), the two earlier versions of
// this contract kept in the repository (their mainnet code hashes, docs/MAINNET.md)
// and, with MVXVEST_LIVE=1, the code of the live contract against its code hash.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { blake2b, blake2b256Hex } from '../blake2b.js';
import { REPO } from './fixture.mjs';

const hex = (bytes) => Buffer.from(bytes).toString('hex');

describe('blake2b', () => {
  it('gives the RFC 7693 vector for blake2b-512("abc")', () => {
    assert.equal(
      hex(blake2b(Buffer.from('abc'))),
      'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923'
    );
  });

  it('gives hashlib.blake2b(digest_size=32), around the 128-byte block edges too', () => {
    const counted = Buffer.alloc(768);
    for (let i = 0; i < counted.length; i++) counted[i] = i % 256;
    const vectors = [
      [Buffer.alloc(0), '0e5751c026e543b2e8ab2eb06099daa1d1e5df47778f7787faab45cdf12fe3a8'],
      [Buffer.from('abc'), 'bddd813c634239723171ef3fee98579b94964e3bb1cb3e427262c8c068d52319'],
      [Buffer.from('The quick brown fox jumps over the lazy dog'), '01718cec35cd3d796dd00020e0bfecb473ad23457d063b75eff29c0ffa2e58a9'],
      [counted, 'b8007121274217790e2923e0ad7027986e5a99d5531ef6ae7d294140fc81615d'],
      [Buffer.alloc(127, 'a'), '59e2f1aba240f20aa591016f5ef429990bc9c2131dcd0d30f0ffd75ed18f317d'],
      [Buffer.alloc(128, 'a'), 'ae2aa48507885c4c950fb809b2076f959cde9f8ea6da260d9a3587df33dac450'],
      [Buffer.alloc(129, 'a'), '2f64744a6de0d2c0b56e64cf6e29a5aaa255010d415d51c75ccc82f73dccd865']
    ];
    for (const [input, expected] of vectors) assert.equal(blake2b256Hex(input), expected, `${input.length} bytes`);
  });

  it('gives the mainnet code hashes of versions 1 and 3 of this contract from their wasm', () => {
    const wasm = (path) => readFileSync(join(REPO, 'contracts', 'vesting', 'scenarios', path));
    assert.equal(blake2b256Hex(wasm('v1/mvxvest-v1.wasm')), 'fd32f4e161653fe2f5c5b673dc8f2786d718a21f4ec25b663c365afcf5a67d32');
    assert.equal(blake2b256Hex(wasm('v3/mvxvest-v3.wasm')), '65c689b9d0cefdc5e39e2d1f4e7110e0c3da787a8a56dbf163a3d59ce6e6101d');
  });

  it('refuses a digest length outside 1 to 64', () => {
    assert.throws(() => blake2b(Buffer.from('x'), 0));
    assert.throws(() => blake2b(Buffer.from('x'), 65));
  });

  it('gives the live contract its code hash (MVXVEST_LIVE=1: one read of the public API)', { skip: process.env.MVXVEST_LIVE !== '1' }, async () => {
    const answer = await (await fetch('https://api.multiversx.com/accounts/erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu')).json();
    const code = Buffer.from(answer.code, 'hex');
    assert.equal(blake2b256Hex(code), Buffer.from(answer.codeHash, 'base64').toString('hex'));
    assert.equal(blake2b256Hex(code), '0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246');
  });
});
