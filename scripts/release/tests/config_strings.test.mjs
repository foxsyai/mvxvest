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
