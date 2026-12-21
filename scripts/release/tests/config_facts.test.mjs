// Eighth audit, open point 9: configFacts read the TypeScript config with
// regular expressions and took the first match. An address left in a comment
// above the real one was the address a release signed and checked against the
// chain, while the bundle used the other. Comments are now taken out first
// (strings are left whole: the config holds https:// addresses), and a fact
// given twice is refused.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { configFacts } from '../release.mjs';
import { REPO } from './fixture.mjs';

const REAL = readFileSync(join(REPO, 'dapp', 'src', 'config', 'config.mainnet.ts'), 'utf8');
const FACTS = configFacts(REAL, 'mainnet');
const ELSEWHERE = 'erd1qqqqqqqqqqqqqpgqqurswpc8qurswpc8qurswpc8qurswpc8qurs49w2y5';

/** The real config with `line` put on the line before `export const <name>`. */
const before = (name, line) => {
  const at = `export const ${name}`;
  assert.ok(REAL.includes(at), at);
  return REAL.replace(at, `${line}\n${at}`);
};

describe('configFacts reads the facts the code holds, not a comment', () => {
  it('reads the real configs, and strings that hold // or /* stay strings', () => {
    assert.equal(FACTS.address, 'erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu');
    const strings = before('contractAddress', "export const explorer = 'https://example.invalid/a';\nexport const note = \"a /* that is no comment\";\nexport const shown = `// nor this`;");
    assert.deepEqual(configFacts(strings, 'mainnet'), FACTS);
    assert.deepEqual(configFacts(readFileSync(join(REPO, 'dapp', 'src', 'config', 'config.devnet.ts'), 'utf8'), 'devnet').collections, { claim: 'VESTKEY-8f217c', cancel: 'VESTCANCEL-bd731d' });
  });

  for (const [style, wrap] of [
    ['a line comment', (text) => `// ${text}`],
    ['a block comment', (text) => `/* ${text} */`],
    ['a block comment over lines', (text) => `/*\n * ${text}\n */`],
  ]) {
    it(`the contract address in ${style} above the real one`, () => {
      assert.equal(configFacts(before('contractAddress', wrap(`contractAddress = '${ELSEWHERE}';`)), 'mainnet').address, FACTS.address);
    });
    it(`the owner in ${style} above the real one`, () => {
      assert.equal(configFacts(before('ownerMultisig', wrap(`ownerMultisig = '${ELSEWHERE}';`)), 'mainnet').owner, FACTS.owner);
    });
    it(`the key collections in ${style} above the real ones`, () => {
      const text = before('keyCollections', wrap("keyCollections = { claim: 'FAKEKEY-111111', cancel: 'FAKECAN-222222' };"));
      assert.deepEqual(configFacts(text, 'mainnet').collections, FACTS.collections);
    });
    it(`the code hashes in ${style} above the real ones`, () => {
      const text = before('contractCodeHashes', wrap(`contractCodeHashes = ['${'1'.repeat(64)}'];`));
      assert.deepEqual(configFacts(text, 'mainnet').codeHashes, FACTS.codeHashes);
    });
  }

  it('refuses a fact the code gives twice', () => {
    const text = `${REAL}\nexport const contractAddressAgain = 1;\nconst contractAddress = '${ELSEWHERE}';\n`;
    assert.throws(() => configFacts(text, 'mainnet'), /twice/);
  });
});
