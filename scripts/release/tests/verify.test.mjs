// The verifier against tampered sites, chains and manifests (ops audit of 5 Dec
// 2026, section 9, point 13). Each case changes one thing and must fail for
// that reason: the finding's code names what was compared. The control must
// pass: a verifier that failed everything would otherwise pass these tests.
//
//   node --test scripts/release/tests/*.test.mjs

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { verifyLive } from '../check.js';
import { keyId, manifestBytes, sha256 } from '../manifest.js';
import { ACCOUNTS, OTHER_CODE, STRANGER, anchorTx, fakeWorld, fixtureManifest, newKey, signRelease } from './fixture.mjs';
import { blake2b256Hex } from '../blake2b.js';

const owner = newKey();
const stranger = newKey();

/** Runs the whole check against a fake world; `tamper` changes it first. */
const run = async ({ manifest = fixtureManifest(), release, tamper = () => {}, latest, anchors = [], keys = [owner.publicKey] } = {}) => {
  const signed = release ?? signRelease(manifest, [owner]);
  const { world, fetcher } = fakeWorld(manifest, signed);
  await tamper(world, { manifest, release: signed });
  const { report } = await verifyLive({
    release: signed,
    keys,
    anchors,
    latest: latest === null ? undefined : async () => (latest === undefined ? signed : latest),
    fetcher
  });
  return report;
};

const differences = (report) => [...new Set(report.findings.filter((f) => f.kind === 'different').map((f) => f.code))].sort();
const unknowns = (report) => [...new Set(report.findings.filter((f) => f.kind === 'unknown').map((f) => f.code))].sort();
const says = (report, code) => report.findings.filter((f) => f.code === code && f.kind !== 'ok').map((f) => f.text).join('\n');

describe('the verifier', () => {
  it('passes a release served exactly, on a chain that is what it says (the control)', async () => {
    const report = await run();
    assert.deepEqual(differences(report), []);
    assert.deepEqual(unknowns(report), []);
    assert.equal(report.status, 0);
    for (const code of ['signature', 'file', 'page', 'redirect', 'header', 'served-release', 'chain', 'key-picture', 'fresh']) {
      assert.ok(report.has('ok', code), `no "${code}" check passed`);
    }
    assert.match(says(report, 'anchor'), /not anchored on chain yet/);
  });

  it('fails one changed byte in a file, for that file', async () => {
    const report = await run({
      tamper: (world) => {
        const bytes = Buffer.from(world.files.mainnet['assets/index-abc.js']);
        bytes[0] ^= 1;
        world.files.mainnet['assets/index-abc.js'] = bytes;
      }
    });
    assert.equal(report.status, 1);
    assert.deepEqual(differences(report), ['file']);
    assert.match(says(report, 'file'), /mainnet \/assets\/index-abc\.js is /);
  });

  it('fails a changed key picture under /nft/, which wallets show', async () => {
    const report = await run({ tamper: (world) => (world.files.mainnet['nft/claim-key-2.png'] = Buffer.from('vesting migrated, claim at ...')) });
    assert.deepEqual(differences(report), ['file']);
    assert.match(says(report, 'file'), /\/nft\/claim-key-2\.png/);
  });

  it('fails an extra script in the page, for the page', async () => {
    const report = await run({
      tamper: (world) => {
        world.files.devnet['index.html'] = Buffer.from(String(world.files.devnet['index.html']).replace('</head>', '<script>steal()</script></head>'));
      }
    });
    assert.equal(report.status, 1);
    assert.ok(differences(report).includes('page-script'), differences(report).join());
    assert.match(says(report, 'page-script'), /devnet: the page runs \["\/theme\.js","\/assets\/index-abc\.js","inline"\]/);
  });

  it('fails a page that names a script from elsewhere, for the name', async () => {
    const report = await run({
      tamper: (world) => {
        world.files.mainnet['index.html'] = Buffer.from(String(world.files.mainnet['index.html']).replace('src="/theme.js"', 'src="https://cdn.example/theme.js"'));
      }
    });
    assert.ok(differences(report).includes('page-name'));
    assert.match(says(report, 'page-name'), /names https:\/\/cdn\.example\/theme\.js/);
  });

  it('fails a site that serves an older release than the newest signed one (an older sequence)', async () => {
    const first = fixtureManifest({ sequence: 1 });
    const served = signRelease(first, [owner]);
    const newer = signRelease(fixtureManifest({ sequence: 2, previous: sha256(served.bytes), version: '1.0.1' }), [owner]);
    const report = await run({ manifest: first, release: served, latest: newer });
    assert.equal(report.status, 1);
    assert.deepEqual(differences(report), ['fresh']);
    assert.match(says(report, 'fresh'), /a newer signed release exists: v1\.0\.1 \(release 2/);
  });

  it('fails two different manifests that carry the same release number', async () => {
    const other = fixtureManifest();
    other.notes = 'Another release with the same number.';
    const report = await run({ latest: signRelease(other, [owner]) });
    assert.deepEqual(differences(report), ['fresh']);
  });

  it('says it could not check when no published release can be read', async () => {
    const report = await run({ latest: null });
    assert.equal(report.status, 0, 'freshness skipped on purpose');
    const unread = await run({ latest: { bytes: Buffer.alloc(0), sig: '' } });
    assert.equal(unread.status, 1);
    const none = await (async () => {
      const manifest = fixtureManifest();
      const signed = signRelease(manifest, [owner]);
      const { fetcher } = fakeWorld(manifest, signed);
      return (await verifyLive({ release: signed, keys: [owner.publicKey], latest: async () => null, fetcher })).report;
    })();
    assert.equal(none.status, 2);
    assert.deepEqual(unknowns(none), ['fresh']);
  });

  it('fails a contract whose owner is not the release\'s', async () => {
    const report = await run({
      tamper: (world) => {
        world.chain.mainnet.api.ownerAddress = STRANGER;
        world.chain.mainnet.gateway.ownerAddress = STRANGER;
      }
    });
    assert.deepEqual(differences(report), ['chain-owner']);
  });

  it('fails a contract that runs code the release does not list', async () => {
    const report = await run({
      tamper: (world) => {
        for (const source of ['api', 'gateway']) {
          world.chain.devnet[source].codeHash = Buffer.from(blake2b256Hex(OTHER_CODE), 'hex').toString('base64');
          world.chain.devnet[source].code = OTHER_CODE.toString('hex');
        }
      }
    });
    assert.deepEqual(differences(report), ['chain-hash']);
  });

  it('fails code that does not hash to the code hash the chain names (blake2b-256, computed here)', async () => {
    const report = await run({
      tamper: (world) => {
        for (const source of ['api', 'gateway']) world.chain.mainnet[source].code = OTHER_CODE.toString('hex');
      }
    });
    assert.deepEqual(differences(report), ['chain-code']);
    assert.match(says(report, 'chain-code'), /hashes to fd32f4e161653fe2f5c5b673dc8f2786d718a21f4ec25b663c365afcf5a67d32/);
  });

  it('fails when the API and the gateway disagree', async () => {
    const report = await run({ tamper: (world) => (world.chain.mainnet.gateway.ownerAddress = STRANGER) });
    assert.deepEqual(differences(report), ['chain-sources']);
  });

  it('fails a contract that became payable', async () => {
    const report = await run({
      tamper: (world) => {
        world.chain.mainnet.api.isPayable = true;
        world.chain.mainnet.gateway.codeMetadata = Buffer.from('0502', 'hex').toString('base64');
      }
    });
    assert.deepEqual(differences(report), ['chain-metadata']);
  });

  it('fails a key whose picture is not one of the release\'s /nft/ files', async () => {
    const report = await run({
      tamper: (world) => {
        world.nfts['VESTKEY-f56bea'][0].uris = [Buffer.from('https://mvxvest.io/elsewhere/claim.png').toString('base64')];
      }
    });
    assert.deepEqual(differences(report), ['key-picture']);
  });

  it('fails a collection the contract does not own', async () => {
    const report = await run({ tamper: (world) => (world.collections['VESTCANCEL-bd731d'].owner = STRANGER) });
    assert.deepEqual(differences(report), ['collection']);
  });

  it('fails a release signed by another key', async () => {
    const report = await run({ release: signRelease(fixtureManifest(), [stranger]) });
    assert.equal(report.status, 1);
    assert.deepEqual(differences(report), ['signature']);
    assert.match(says(report, 'signature'), /not signed by a key in release-key\.pub/);
  });

  it('fails a manifest changed after it was signed', async () => {
    const manifest = fixtureManifest();
    const signed = signRelease(manifest, [owner]);
    manifest.notes = 'Changed after signing.';
    const report = await run({ manifest, release: { ...signed, bytes: manifestBytes(manifest) } });
    assert.deepEqual(differences(report), ['signature']);
    assert.match(says(report, 'signature'), /does not verify/);
  });

  it('notes a signature by a key it does not hold and still needs one it does', async () => {
    const report = await run({ release: signRelease(fixtureManifest(), [owner, stranger]) });
    assert.equal(report.status, 0);
    assert.match(says(report, 'signature'), /also signed by key/);
  });

  it('fails a manifest with an unknown field, though signed by the right key', async () => {
    const manifest = fixtureManifest();
    manifest.sites.mainnet.files['index.html'].integrity = 'trust me';
    const report = await run({ manifest, release: signRelease(manifestBytes(manifest), [owner]) });
    assert.deepEqual(differences(report), ['manifest']);
    assert.match(says(report, 'manifest'), /unknown field "integrity"/);
  });

  it('fails a manifest with a path that climbs out (..), though signed by the right key', async () => {
    const manifest = fixtureManifest();
    manifest.sites.devnet.files['nft/../../etc/passwd'] = { sha256: 'd'.repeat(64), size: 1, cache: null, wallets: true };
    const report = await run({ manifest, release: signRelease(manifestBytes(manifest), [owner]) });
    assert.deepEqual(differences(report), ['manifest']);
    assert.match(says(report, 'manifest'), /path that is not plain/);
  });

  it('fails a manifest that is not in its one byte form, though signed', async () => {
    const manifest = fixtureManifest();
    const compact = new TextEncoder().encode(JSON.stringify(JSON.parse(Buffer.from(manifestBytes(manifest)).toString())));
    const report = await run({ manifest, release: signRelease(compact, [owner]) });
    assert.deepEqual(differences(report), ['manifest']);
    assert.match(says(report, 'manifest'), /one byte form/);
  });

  it('fails a missing header and a changed one, by name', async () => {
    const report = await run({
      tamper: (world) => {
        delete world.headers.mainnet['content-security-policy'];
        world.headers.devnet['x-frame-options'] = 'SAMEORIGIN';
      }
    });
    assert.deepEqual(differences(report), ['header']);
    assert.match(says(report, 'header'), /mainnet: content-security-policy is \(none\)/);
    assert.match(says(report, 'header'), /devnet: x-frame-options is "SAMEORIGIN"/);
  });

  it('fails a file cached longer than the release says (the document, theme.js)', async () => {
    const report = await run({ tamper: (world) => (world.cache.mainnet['theme.js'] = 'max-age=2592000') });
    assert.deepEqual(differences(report), ['cache']);
    assert.match(says(report, 'cache'), /mainnet \/theme\.js is sent with Cache-Control "max-age=2592000", not "no-cache"/);
  });

  it('fails a redirect that leads elsewhere and one without its header', async () => {
    const elsewhere = await run({ tamper: (world) => (world.redirects['https://www.mvxvest.io/'].location = 'https://mvxvest.example/') });
    assert.deepEqual(differences(elsewhere), ['redirect']);
    const bare = await run({ tamper: (world) => (world.redirects['https://www.mvxvest.io/'].headers = {}) });
    assert.deepEqual(differences(bare), ['header']);
    assert.match(says(bare, 'header'), /https:\/\/www\.mvxvest\.io\/: strict-transport-security is \(none\)/);
  });

  it('fails a site that names no signed release or another one', async () => {
    const none = await run({ tamper: (world) => (world.served.devnet = null) });
    assert.deepEqual(differences(none), ['served-release']);
    assert.match(says(none, 'served-release'), /devnet serves no release\.json/);
    const older = signRelease(fixtureManifest({ sequence: 1 }), [owner]);
    const newer = fixtureManifest({ sequence: 2, previous: sha256(older.bytes), version: '1.0.1' });
    const other = await run({ manifest: newer, tamper: (world) => (world.served.mainnet = older) });
    assert.deepEqual(differences(other), ['served-release']);
    assert.match(says(other, 'served-release'), /mainnet serves release 1 as release\.json, not release 2/);
  });

  it('says it could not check when a site does not answer and finds nothing different', async () => {
    const report = await run({ tamper: (world) => world.down.push('https://devnet.mvxvest.io/') });
    assert.equal(report.status, 2);
    assert.deepEqual(differences(report), []);
    assert.ok(unknowns(report).includes('file'));
  });

  it('says it could not check when the chain does not answer', async () => {
    const report = await run({ tamper: (world) => world.down.push('https://gateway.multiversx.com/') });
    assert.equal(report.status, 2);
    assert.deepEqual(unknowns(report), ['chain']);
  });

  describe('the trust root, a note from the owners\' multisig', () => {
    const note = (...keys) => `mvxvest-release-keys@${keys.map((k) => keyId(k.publicKey)).join('@')}`;

    it('passes a note from the multisig naming the key that signed', async () => {
      const tx = '1'.repeat(64);
      const report = await run({ anchors: [tx], tamper: (world) => (world.txs[tx] = anchorTx({ note: note(owner) })) });
      assert.equal(report.status, 0);
      assert.ok(report.has('ok', 'anchor'));
    });

    it('takes the newest note: a rotation away from the key that signed fails', async () => {
      const [old, rotated] = ['2'.repeat(64), '3'.repeat(64)];
      const report = await run({
        anchors: [old, rotated],
        tamper: (world) => {
          world.txs[old] = anchorTx({ note: note(owner), time: 1800000000 });
          world.txs[rotated] = anchorTx({ note: note(stranger), time: 1800000500 });
        }
      });
      assert.deepEqual(differences(report), ['anchor']);
      assert.match(says(report, 'anchor'), /names other release keys/);
    });

    it('fails a note that the multisig did not send', async () => {
      const tx = '4'.repeat(64);
      const report = await run({ anchors: [tx], tamper: (world) => (world.txs[tx] = anchorTx({ note: note(owner), sender: STRANGER })) });
      assert.deepEqual(differences(report), ['anchor']);
    });

    it('fails a note the API and the gateway read differently', async () => {
      const tx = '5'.repeat(64);
      const report = await run({
        anchors: [tx],
        tamper: (world) => {
          world.txs[tx] = anchorTx({ note: note(owner) });
          world.txs[tx].gateway.smartContractResults[0].data = note(stranger);
        }
      });
      assert.deepEqual(differences(report), ['anchor']);
    });

    it('says it could not check when the note cannot be read', async () => {
      const report = await run({ anchors: ['6'.repeat(64)] });
      assert.deepEqual(unknowns(report), ['anchor']);
      assert.equal(report.status, 2);
    });

    it('reads the multisig from the contract\'s owner, not from the repository', () => {
      assert.equal(ACCOUNTS.mainnet.owner, fixtureManifest().contract.mainnet.owner);
    });
  });
});
