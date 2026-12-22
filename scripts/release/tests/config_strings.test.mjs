// Eighth audit, open point 9, once more: configFacts leaves comments out, but a
// decoy in a string was still read. With the real address written in a form the
// tool does not match (`contractAddress: string = ...`), the decoy was the one
// match, so it was signed and checked against the chain while the bundle used
// the other. deploy.sh and ci.yml read the file on their own, comments included:
// all three now read the same facts.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { configFacts } from '../release.mjs';
import { REPO } from './fixture.mjs';

const REAL = readFileSync(join(REPO, 'dapp', 'src', 'config', 'config.mainnet.ts'), 'utf8');
const FACTS = configFacts(REAL, 'mainnet');
const ELSEWHERE = 'erd1qqqqqqqqqqqqqpgqqurswpc8qurswpc8qurswpc8qurswpc8qurs49w2y5';

/** The real config sending to ELSEWHERE in a form the tool does not match, with `decoy` before it. */
const withDecoy = (decoy) => {
  const text = REAL.replace(/export const contractAddress\s*=\s*'erd1[a-z0-9]+'/, `${decoy}\nexport const contractAddress: string = '${ELSEWHERE}'`);
  assert.notEqual(text, REAL);
  return text;
};

describe('a decoy in a string is no fact', () => {
  for (const [what, decoy] of [
    ['double quotes', `export const note = "contractAddress = '${FACTS.address}'";`],
    ['a template', `export const note = \`\ncontractAddress = '${FACTS.address}'\n\`;`],
  ]) {
    it(`in ${what}`, () => {
      let read;
      try {
        read = configFacts(withDecoy(decoy), 'mainnet').address;
      } catch {
        return; // refused
      }
      assert.equal(read, ELSEWHERE);
    });
  }

  // The review of this repair: patterns over the text are not how the bundle reads it.
  const LINE = `contractAddress = '${FACTS.address}'`;
  for (const [what, decoy] of [
    ['a function of the file', `const unused = () => { const ${LINE}; return contractAddress; };`],
    ['a default of a parameter', `const unused = (${LINE}) => contractAddress;`],
    ['a regular expression', `const unused = /${LINE}/;`],
    ['a block', `{ const ${LINE}; }`],
    ['a field of an object', `const unused = { of: { ${LINE.replace(' =', ':')} } };`],
  ]) {
    it(`nor one in ${what}`, () => {
      let read;
      try {
        read = configFacts(withDecoy(decoy), 'mainnet').address;
      } catch {
        return; // refused
      }
      assert.equal(read, ELSEWHERE);
    });
  }
  it('a comment that is none hides nothing: the regular expressions around it are refused', () => {
    const text = REAL.replace(/export const contractAddress\s*=\s*'erd1[a-z0-9]+';/, (real) => `const a = /[/*]/;\nexport const contractAddress = '${ELSEWHERE}';\nconst b = /[*/]/;\n// ${real.replace(/\s+/g, ' ')}\n`);
    assert.notEqual(text, REAL);
    assert.throws(() => configFacts(text, 'mainnet'), /not support/);
  });
  for (const [what, decoy] of [
    // Each ends where TypeScript ends it, not where a simpler reader would: what follows is code again, or still text.
    ['a string with an escaped quote', `const note = 'it\\'s; export const contractAddress = "${FACTS.address}"; //';`],
    ['a comment ended by a line separator', `// a note\u2028export const contractAddress = '${ELSEWHERE}';`],
    ['a comment ended by a carriage return', `// a note\rexport const contractAddress = '${ELSEWHERE}';`],
  ]) {
    it(`refuses ${what}`, () => {
      const text = REAL.replace('export const contractAddress', () => `${decoy}\nexport const contractAddress`);
      assert.notEqual(text, REAL);
      assert.throws(() => configFacts(text, 'mainnet'), /twice|not plain/);
    });
  }
  for (const [what, change] of [
    ['a name written with an escape', (text) => text.replace('export const contractAddress', 'export const contract\\u0041ddress')],
    ['an address put together', (text) => text.replace(/(contractAddress =\s*'erd1)/, "$1' + '")],
    ['an address that is another name', (text) => text.replace(/contractAddress =\s*'erd1[a-z0-9]+'/, 'contractAddress = siteHost')],
    ['a hash list with another list spread in', (text) => text.replace('contractCodeHashes = [', 'contractCodeHashes = [...ownerSigners, ')],
    ['a fact kept from the exports', (text) => text.replace('export const contractAddress', 'const contractAddress')],
    ['a collection given twice', (text) => text.replace("claim: 'VESTKEY-f56bea',", "claim: 'VESTKEY-f56bea', claim: 'FAKEKEY-111111',")],
    ['an export hidden behind an import with no semicolon', (text) => text.replace("sdkDapp.types';", "sdkDapp.types'\nexport { contractAddress } from './other';")],
    ['the same with every fact kept from the exports', (text) => text.replaceAll('export const', 'const').replace("sdkDapp.types';", "sdkDapp.types'\nexport { contractAddress } from './other';")],
    ['facts kept from the exports beside exports of another file', (text) => text.replaceAll('export const', 'const')],
    ['a value that runs into the next line', (text) => text.replace("export const siteHost: string = 'mvxvest.io';", "export const siteHost: string = 'mvxvest.io'")],
    ['a fact that can be changed later', (text) => text.replace('export const contractAddress', 'export let contractAddress')],
  ]) {
    it(`refuses ${what}`, () => {
      const text = change(REAL);
      assert.notEqual(text, REAL);
      assert.throws(() => configFacts(text, 'mainnet'));
    });
  }

  it('nor is a name the file exports from another one', () => {
    const text = `${REAL.replace('export const contractAddress', 'const contractAddress')}\nconst other = '${ELSEWHERE}';\nexport { other as contractAddress };\n`;
    assert.throws(() => configFacts(text, 'mainnet'), /export/);
  });
});

describe('deploy.sh and ci.yml read the facts the release signs', () => {
  it('release.mjs facts prints them', () => {
    const said = execFileSync('node', [join(REPO, 'scripts', 'release', 'release.mjs'), 'facts', 'mainnet'], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(said), FACTS);
  });

  for (const file of ['dapp/deploy.sh', '.github/workflows/ci.yml']) {
    it(`${file} asks it, and searches the config for no hash of its own`, () => {
      const text = readFileSync(join(REPO, file), 'utf8');
      assert.match(text, /scripts\/release\/release\.mjs"?'?,? ?'?facts/);
      assert.doesNotMatch(text, /contractCodeHashes = \\\[/);
    });
  }
});
