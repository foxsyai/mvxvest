// The manifest's one byte form and strict reader, the signature list and the
// two forms FOXSY's release key may have on disk. Every key here is made in a
// folder of the test and removed with it.

import assert from 'node:assert/strict';
import { createCipheriv, createPublicKey, generateKeyPairSync, randomBytes, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  addressBytes,
  checkSignatures,
  fileList,
  hashTree,
  isSafePath,
  keyFingerprint,
  keyId,
  manifestBytes,
  openPrivateKey,
  pageNames,
  parseManifest,
  parseSignatures,
  privateKeyForm,
  publicKeyInTheClear,
  readPublicKeys,
  sha256,
  signatureLine
} from '../manifest.js';
import { REPO, fixtureManifest, newKey, removeFolder, signRelease, tempFolder, writeTree } from './fixture.mjs';

const refuses = (mutate, why) => {
  const manifest = fixtureManifest();
  mutate(manifest);
  assert.throws(() => parseManifest(manifestBytes(manifest)), why);
};

describe('the manifest', () => {
  it('reads back exactly what it wrote, in one byte form: sorted keys, two spaces, a final newline', () => {
    const manifest = fixtureManifest();
    const bytes = manifestBytes(manifest);
    assert.deepEqual(parseManifest(bytes), JSON.parse(Buffer.from(bytes).toString()));
    const text = Buffer.from(bytes).toString();
    assert.ok(text.endsWith('}\n'));
    assert.ok(text.indexOf('"beside"') < text.indexOf('"commit"') && text.indexOf('"commit"') < text.indexOf('"version"'));
    assert.throws(() => parseManifest(Buffer.from(text.replace('\n}\n', '\n}\n\n'))), /one byte form/);
  });

  it('holds format, version, sequence, the previous manifest\'s sha256, commit and tag', () => {
    refuses((m) => (m.format = 2), /format 2/);
    refuses((m) => (m.version = '1.0'), /plain major\.minor\.patch/);
    refuses((m) => (m.sequence = 0), /sequence/);
    refuses((m) => (m.previous = 'e'.repeat(64)), /only the first release has none/);
    refuses((m) => Object.assign(m, { sequence: 2, previous: null }), /must name the sha256 of the release before it/);
    refuses((m) => (m.commit = 'abc'), /full commit/);
    refuses((m) => (m.tag = 'v9.9.9'), /names the tag v9\.9\.9, not v1\.0\.0/);
    const second = fixtureManifest({ sequence: 2, previous: 'e'.repeat(64) });
    assert.equal(parseManifest(manifestBytes(second)).sequence, 2);
  });

  it('refuses an unknown field anywhere and a missing one', () => {
    refuses((m) => (m.mirror = 'https://elsewhere'), /unknown field "mirror"/);
    refuses((m) => (m.sites.devnet.extra = []), /unknown field "extra" in sites\.devnet/);
    refuses((m) => (m.contract.mainnet.code.note = 'x'), /unknown field "note"/);
    refuses((m) => (m.sites.mainnet.redirects[0].why = 'x'), /unknown field "why"/);
    refuses((m) => delete m.sites.mainnet.headers, /no headers/);
    refuses((m) => delete m.contract.source, /no source/);
  });

  it('refuses a path that climbs out or that a URL reads otherwise', () => {
    for (const path of ['../index.html', 'nft/../../x', './a', 'a//b', '/abs', 'a b', 'a%2e%2e', 'a\\b', '']) {
      assert.equal(isSafePath(path), false, path);
    }
    assert.equal(isSafePath('.well-known/security.txt'), true);
    refuses((m) => (m.sites.mainnet.files['assets/../../../etc/passwd'] = { sha256: 'd'.repeat(64), size: 1, cache: null }), /path that is not plain/);
    refuses((m) => (m.sites.mainnet.files['release.json'] = { sha256: 'd'.repeat(64), size: 1, cache: null }), /the release itself/);
  });

  it('flags every picture under /nft/ as what wallets show and nothing else', () => {
    const manifest = fixtureManifest();
    for (const [path, file] of Object.entries(manifest.sites.mainnet.files)) assert.equal(file.wallets === true, path.startsWith('nft/'), path);
    refuses((m) => delete m.sites.mainnet.files['nft/claim-key-2.png'].wallets, /unknown field|no wallets/);
    refuses((m) => (m.sites.mainnet.files['theme.js'].wallets = true), /unknown field "wallets"/);
  });

  it('keeps both sites at their own addresses and redirects only from their own names to them', () => {
    refuses((m) => (m.sites.mainnet.url = 'https://mvxvest.example'), /not https:\/\/mvxvest\.io/);
    refuses((m) => (m.sites.mainnet.redirects[0].from = 'https://mvxvest.example/'), /not one of this site's names/);
    refuses((m) => (m.sites.devnet.redirects[0].location = 'https://mvxvest.example/'), /does not lead to/);
  });

  it('explains release.json and release.json.sig, which it cannot list', () => {
    refuses((m) => (m.beside['release.json'] = 'whatever'), /explains release\.json otherwise/);
  });

  it('describes the contract: one code hash or two, metadata 0500, owner, both collections, the code', () => {
    refuses((m) => (m.contract.mainnet.codeHashes = []), /one code hash \(two during an upgrade\)/);
    refuses((m) => m.contract.mainnet.codeHashes.push('1'.repeat(64), '2'.repeat(64)), /one code hash \(two during an upgrade\)/);
    refuses((m) => (m.contract.mainnet.codeMetadata = '0502'), /code metadata other than 0500/);
    refuses((m) => (m.contract.devnet.owner = 'erd1nope'), /no owner/);
    refuses((m) => (m.contract.devnet.collections.claim = 'nope'), /no claim key collection/);
    refuses((m) => (m.contract.devnet.code.codeHash = '9'.repeat(64)), /whose hash it does not list/);
    refuses((m) => (m.contract.devnet.code.from = 'a friend'), /where the code's sha256 comes from/);
    refuses((m) => (m.contract.source.builderImage = 'multiversx/sdk-rust-contract-builder:v12.0.0'), /builder image by its digest/);
    const upgrade = fixtureManifest();
    upgrade.contract.mainnet.codeHashes.push('1'.repeat(64));
    assert.doesNotThrow(() => parseManifest(manifestBytes(upgrade)));
  });

  it('says the page names only listed files', () => {
    refuses((m) => m.sites.mainnet.page.names.push('/evil.js'), /names \/evil\.js/);
    refuses((m) => m.sites.mainnet.page.scripts.push('/version.txt'), /runs \/version\.txt, which it does not name/);
  });
});

describe('what a page names', () => {
  it('finds every src and href, every script in order and skips comments', () => {
    const page = '<html><head><script src="/a.js"></script><!-- <script src="/c.js"></script> --><link rel=icon href=/i.png><script>x()</script><img src=\'/p.png\'></head></html>';
    assert.deepEqual(pageNames(page), { names: ['/a.js', '/i.png', '/p.png'], scripts: ['/a.js', 'inline'] });
  });
});

describe('the files of a build', () => {
  it('lists every file with sha256 and size and refuses a link', async () => {
    const dir = tempFolder();
    try {
      writeTree(dir, { 'a.txt': 'a\n', 'nft/b.png': 'b' });
      assert.deepEqual(hashTree(dir), { 'a.txt': { sha256: sha256('a\n'), size: 2 }, 'nft/b.png': { sha256: sha256('b'), size: 1 } });
      const { symlinkSync } = await import('node:fs');
      symlinkSync('/etc/hostname', join(dir, 'host.txt'));
      assert.throws(() => hashTree(dir), /neither a file nor a folder/);
    } finally {
      removeFolder(dir);
    }
  });

  it('prints one line a file, sha256sum\'s form, sorted by network and path', () => {
    const text = fileList({ mainnet: { 'b.js': { sha256: '2'.repeat(64) } }, devnet: { 'a.js': { sha256: '1'.repeat(64) }, 'nft/c.png': { sha256: '3'.repeat(64) } } });
    assert.equal(text, `${'1'.repeat(64)}  devnet/a.js\n${'3'.repeat(64)}  devnet/nft/c.png\n${'2'.repeat(64)}  mainnet/b.js\n`);
  });
});

describe('the trusted key', () => {
  it('is FOXSY\'s release key, foxleague-agent\'s, in release-key.pub', () => {
    const keys = readPublicKeys(readFileSync(join(REPO, 'release-key.pub'), 'utf8'));
    assert.equal(keys.length, 1);
    assert.equal(keys[0].export({ type: 'spki', format: 'der' }).toString('base64'), 'MCowBQYDK2VwAyEADc22mViWO+hEqnA7Tt7Ct6JwBPBtWVjVGeRBl7RcmRA=');
    assert.equal(keyFingerprint(keys[0]), 'SHA256:7495 86b5 53e1 20e4 b277 c639 fb86 0c62 688a e559 d5fb 9141 d68a 4816 1707 d05e');
  });

  it('refuses a key that is not Ed25519', () => {
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    assert.throws(() => readPublicKeys(publicKey.export({ type: 'spki', format: 'pem' })), /must be Ed25519/);
  });
});

describe('the signature list', () => {
  it('holds one line a key; a second owner adds a line', () => {
    const [a, b] = [newKey(), newKey()];
    const manifest = fixtureManifest();
    const release = signRelease(manifest, [a, b]);
    assert.equal(release.sig.split('\n').length, 3);
    assert.deepEqual(checkSignatures(release.bytes, release.sig, [a.publicKey, b.publicKey]), { trusted: [keyId(a.publicKey), keyId(b.publicKey)], bad: [], unknown: [] });
    assert.deepEqual(checkSignatures(release.bytes, release.sig, [a.publicKey]).unknown, [keyId(b.publicKey)]);
  });

  it('refuses a line that is not a signature line, a key named twice and no final newline', () => {
    const key = newKey();
    const line = signatureLine(Buffer.from('x'), key.privateKey);
    assert.throws(() => parseSignatures(`${line}`), /not a list/);
    assert.throws(() => parseSignatures(`${line}\n${line}\n`), /one key twice/);
    assert.throws(() => parseSignatures(`${line} \n`), /not a signature line/);
    assert.throws(() => parseSignatures('\n'), /not a signature line/);
  });

  it('finds a signature that does not verify for a trusted key', () => {
    const key = newKey();
    const sig = `${signatureLine(Buffer.from('one'), key.privateKey)}\n`;
    assert.deepEqual(checkSignatures(Buffer.from('two'), sig, [key.publicKey]).bad, [keyId(key.publicKey)]);
  });
});

// mvxsafe's scrypt-sealed form (97da1ce, scripts/release/manifest.js sealKey), with
// the smallest N the reader accepts, so the test is quick.
const seal = (privateKey, passphrase, N = 2 ** 14) => {
  const label = 'MVXSAFE RELEASE KEY';
  const publicDer = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase.normalize('NFC'), salt, 32, { N, r: 8, p: 1, maxmem: 2 * 128 * N * 8 + (1 << 20) });
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.concat([Buffer.from(label), publicDer]));
  const data = Buffer.concat([cipher.update(privateKey.export({ type: 'pkcs8', format: 'der' })), cipher.final()]);
  const body = { format: 1, kdf: 'scrypt', N, r: 8, p: 1, salt: salt.toString('base64'), cipher: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'), public: publicDer.toString('base64') };
  const lines = Buffer.from(JSON.stringify(body)).toString('base64').match(/.{1,64}/g);
  return { text: `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`, body };
};

describe('the release key on disk', () => {
  const passphrase = 'four plain words and more';

  it('opens an encrypted PKCS#8 PEM, as foxleague-agent\'s keygen writes it, with its passphrase only', () => {
    const dir = tempFolder();
    try {
      const { publicKey, privateKey } = generateKeyPairSync('ed25519');
      const file = join(dir, 'release-key.pem');
      writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase }), { mode: 0o600 });
      const text = readFileSync(file, 'utf8');
      assert.equal(privateKeyForm(text), 'pkcs8');
      assert.equal(publicKeyInTheClear(text), null, 'its public half is inside the encryption');
      assert.equal(keyId(openPrivateKey(text, passphrase)), keyId(publicKey));
      assert.throws(() => openPrivateKey(text, 'not it'), /passphrase does not open/);
      assert.throws(() => openPrivateKey(text, ''), /passphrase does not open/);
    } finally {
      removeFolder(dir);
    }
  });

  it('opens mvxsafe\'s scrypt-sealed form, reads its public half without the passphrase and finds a changed file', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const { text, body } = seal(privateKey, passphrase);
    assert.equal(privateKeyForm(text), 'sealed');
    assert.equal(keyId(publicKeyInTheClear(text)), keyId(publicKey));
    assert.equal(keyId(openPrivateKey(text, passphrase)), keyId(publicKey));
    assert.throws(() => openPrivateKey(text, 'not it'), /passphrase does not open/);
    const other = createPublicKey(generateKeyPairSync('ed25519').privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
    const swapped = Buffer.from(JSON.stringify({ ...body, public: other })).toString('base64').match(/.{1,64}/g).join('\n');
    assert.throws(() => openPrivateKey(`-----BEGIN MVXSAFE RELEASE KEY-----\n${swapped}\n-----END MVXSAFE RELEASE KEY-----\n`, passphrase), /passphrase does not open|changed/);
    const weak = Buffer.from(JSON.stringify({ ...body, N: 1024 })).toString('base64');
    assert.throws(() => privateKeyForm(text) && openPrivateKey(`-----BEGIN MVXSAFE RELEASE KEY-----\n${weak}\n-----END MVXSAFE RELEASE KEY-----\n`, passphrase), /does not read/);
  });

  it('refuses a key in the clear and anything else', () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    assert.throws(() => privateKeyForm(privateKey.export({ type: 'pkcs8', format: 'pem' })), /not encrypted/);
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey;
    assert.throws(() => privateKeyForm(rsa.export({ type: 'pkcs1', format: 'pem' })), /not encrypted/);
    assert.throws(() => privateKeyForm('ssh-ed25519 AAAA...'), /neither/);
  });

  it('refuses an encrypted key that is not Ed25519', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const text = privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase });
    assert.throws(() => openPrivateKey(text, passphrase), /must be Ed25519/);
  });
});

describe('an erd1 address', () => {
  it('gives the 32 bytes @multiversx/sdk-core gives', () => {
    for (const [address, hex] of [
      ['erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu', '00000000000000000500f882d8136db7846cdb650b16134bb5424da58ddfe614'],
      ['erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3', '00000000000000000500cfa5b23936bfab8eecfc04d7ed2b14a8b8040743d03f'],
      ['erd1qyu5wthldzr8wx5c9ucg8kjagg0jfs53s8nr3zpz3hypefsdd8ssycr6th', '0139472eff6886771a982f3083da5d421f24c29181e63888228dc81ca60d69e1']
    ]) {
      assert.equal(addressBytes(address).toString('hex'), hex, address);
    }
  });

  it('refuses a mistyped letter, another prefix and another length', () => {
    assert.throws(() => addressBytes('erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsv'), /wrong checksum/);
    assert.throws(() => addressBytes('xrd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu'), /not an erd1 address/);
    assert.throws(() => addressBytes('erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmlls'), /not an erd1 address/);
    assert.throws(() => addressBytes('erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsb'), /not an erd1 address/);
  });
});
