// The maintainers' tool: what `build` refuses before anything is built, `sign`
// with the passphrase typed on a terminal (a pseudo-terminal from `script`),
// a second owner's signature and `list`, CI's file list. Every key is a
// throwaway made in a folder of the test; the folders are removed after.
//
// MVXVEST_RELEASE_E2E=1 also runs a whole build (unsigned) of this commit in a
// throwaway clone: it reads the chain and fetches packages into the store.

import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createCipheriv, createPublicKey, generateKeyPairSync, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { checkSignatures, fileList, hashTree, keyId, manifestBytes, parseManifest, sha256 } from '../manifest.js';
import { parseAnchorNote } from '../check.js';
import { anchorProposal, builderImageOf, configFacts } from '../release.mjs';
import { REPO, fixtureManifest, newKey, removeFolder, siteFiles, tempFolder, writeTree } from './fixture.mjs';

// The version dapp/package.json holds at the repository's HEAD, which the
// clones below take: the tests tag and build that version, so raising it for a
// release keeps them true. Until v0.2.0 they named 0.1.0 and the first raise
// broke four of them.
const VERSION = JSON.parse(execFileSync('git', ['-C', REPO, 'show', 'HEAD:dapp/package.json'], { encoding: 'utf8' })).version;
const TAG = `v${VERSION}`;
const [MAJOR, MINOR, PATCH] = VERSION.split('.').map(Number);
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const TOOL = join(REPO, 'scripts', 'release', 'release.mjs');
const PASSPHRASE = 'five random words for a test';
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Runs the tool with no terminal: stdin is a pipe. */
const runPiped = (args, input = '') => {
  const run = spawnSync(process.execPath, [TOOL, ...args], { input, encoding: 'utf8', env: { ...process.env } });
  return { code: run.status, out: run.stdout + run.stderr };
};

/**
 * Runs the tool on a pseudo-terminal and types `answers`, one at each passphrase prompt. `pasted` reaches the
 * terminal as the tool starts, before any prompt: what a block pasted with the command leaves there.
 */
const runOnTerminal = (args, answers, pasted = '') =>
  new Promise((done) => {
    const quoted = [process.execPath, TOOL, ...args].map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(' ');
    const child = spawn('script', ['-q', '-e', '-c', quoted, '/dev/null'], { stdio: ['pipe', 'pipe', 'pipe'] });
    if (pasted) child.stdin.write(pasted);
    let out = '';
    let asked = 0;
    const onData = (chunk) => {
      out += chunk.toString();
      const prompts = out.split('The release key passphrase: ').length - 1;
      while (asked < prompts) {
        child.stdin.write(`${answers[asked] ?? ''}\n`);
        asked++;
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => done({ code, out, asked }));
  });

const sealed = (privateKey, passphrase) => {
  const label = 'MVXSAFE RELEASE KEY';
  const N = 2 ** 14;
  const publicDer = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const [salt, iv] = [randomBytes(16), randomBytes(12)];
  const cipher = createCipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32, { N, r: 8, p: 1, maxmem: 2 * 128 * N * 8 + (1 << 20) }), iv);
  cipher.setAAD(Buffer.concat([Buffer.from(label), publicDer]));
  const data = Buffer.concat([cipher.update(privateKey.export({ type: 'pkcs8', format: 'der' })), cipher.final()]);
  const body = { format: 1, kdf: 'scrypt', N, r: 8, p: 1, salt: salt.toString('base64'), cipher: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'), public: publicDer.toString('base64') };
  return `-----BEGIN ${label}-----\n${Buffer.from(JSON.stringify(body)).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
};

describe('release.mjs', () => {
  let dir;
  let repo;
  let commit;
  const keys = {};
  before(() => {
    dir = tempFolder();
    // A source clone with its own origin, the tag of its version on main and a
    // release-key.pub that holds the two throwaway keys.
    // Without the repository's own tags: since v0.1.0 was published (6 Dec
    // 2026) a clone of a checkout that has fetched them already held the tags
    // this test makes, and it stopped before its first case. CI's checkout has
    // none, so only a maintainer's run failed.
    execFileSync('git', ['clone', '-q', '--bare', '--no-hardlinks', '--no-tags', REPO, join(dir, 'origin.git')]);
    repo = join(dir, 'src');
    execFileSync('git', ['clone', '-q', join(dir, 'origin.git'), repo]);
    git(repo, 'config', 'user.email', 'test@example.invalid');
    git(repo, 'config', 'user.name', 'test');
    for (const name of ['pkcs8', 'sealed', 'stranger']) keys[name] = generateKeyPairSync('ed25519');
    writeFileSync(join(repo, 'release-key.pub'), ['pkcs8', 'sealed'].map((n) => keys[n].publicKey.export({ type: 'spki', format: 'pem' })).join(''));
    git(repo, 'commit', '-q', '-am', 'the test keys');
    // The branch by its full name: CI checks out a detached commit and its clone
    // has no main to guess from.
    git(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    git(repo, 'tag', TAG);
    commit = git(repo, 'rev-parse', 'HEAD');
    mkdirSync(join(dir, 'keys'), { mode: 0o700 });
    writeFileSync(join(dir, 'keys', 'pkcs8.pem'), keys.pkcs8.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: PASSPHRASE }), { mode: 0o600 });
    writeFileSync(join(dir, 'keys', 'sealed.pem'), sealed(keys.sealed.privateKey, PASSPHRASE), { mode: 0o600 });
    writeFileSync(join(dir, 'keys', 'stranger.pem'), sealed(keys.stranger.privateKey, PASSPHRASE), { mode: 0o600 });
    writeFileSync(join(dir, 'keys', 'clear.pem'), keys.pkcs8.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    writeFileSync(join(dir, 'notes.txt'), 'A test release.\n');
  });
  after(() => removeFolder(dir));

  const build = (...extra) => runPiped(['build', VERSION, '--notes', join(dir, 'notes.txt'), '--repo', repo, '--out', join(dir, 'out'), '--first', ...extra]);

  describe('build refuses before it builds', () => {
    it('to sign without the sha256 CI printed for the same commit (two builders)', () => {
      const r = build('--key', join(dir, 'keys', 'pkcs8.pem'));
      assert.equal(r.code, 1);
      assert.match(r.out, /REFUSING: --ci <sha256>/);
    });

    it('to skip a gate for a release it signs', () => {
      for (const flag of ['--skip-tests', '--skip-audit']) {
        const r = build(flag, '--ci', '0'.repeat(64), '--key', join(dir, 'keys', 'pkcs8.pem'));
        assert.match(r.out, /REFUSING: --skip-tests and --skip-audit only with --unsigned/, flag);
      }
    });

    it('a key in the clear, before anything else', () => {
      const r = build('--ci', '0'.repeat(64), '--key', join(dir, 'keys', 'clear.pem'));
      assert.equal(r.code, 1);
      assert.match(r.out, /REFUSING: the key file is not encrypted/);
    });

    it('a sealed key that the tag\'s release-key.pub does not hold, from its public half, before the build', () => {
      const r = build('--ci', '0'.repeat(64), '--key', join(dir, 'keys', 'stranger.pem'));
      assert.match(r.out, new RegExp(`REFUSING: this key is not the one ${literal(TAG)} holds in release-key\\.pub`));
    });

    it('a version without its tag and a tag whose dapp/package.json says another version', () => {
      const untagged = `${MAJOR}.${MINOR + 1}.0`;
      const none = runPiped(['build', untagged, '--notes', join(dir, 'notes.txt'), '--repo', repo, '--first', '--unsigned']);
      assert.match(none.out, new RegExp(`REFUSING: there is no tag ${literal(`v${untagged}`)}`));
      const another = `${MAJOR}.${MINOR + 2}.0`;
      git(repo, 'tag', `v${another}`, commit);
      const other = runPiped(['build', another, '--notes', join(dir, 'notes.txt'), '--repo', repo, '--first', '--unsigned']);
      git(repo, 'tag', '-d', `v${another}`);
      assert.match(other.out, new RegExp(`REFUSING: ${literal(`v${another}`)} holds version ${literal(VERSION)} in dapp/package\\.json, not ${literal(another)}`));
    });

    it('a tag that is not on origin/main', () => {
      git(repo, 'checkout', '-q', '--detach');
      git(repo, 'commit', '-q', '--allow-empty', '-m', 'not on main');
      const offMain = `${MAJOR}.${MINOR}.${PATCH + 1}`;
      git(repo, 'tag', `v${offMain}`);
      const r = runPiped(['build', offMain, '--notes', join(dir, 'notes.txt'), '--repo', repo, '--first', '--unsigned']);
      git(repo, 'tag', '-d', `v${offMain}`);
      git(repo, 'checkout', '-q', commit);
      assert.match(r.out, /is not on origin\/main/);
    });

    it('output inside the repository and a folder that is not empty', () => {
      const inside = runPiped(['build', VERSION, '--notes', join(dir, 'notes.txt'), '--repo', repo, '--first', '--unsigned', '--out', join(repo, 'release')]);
      assert.match(inside.out, /REFUSING: write the release outside the repository/);
      mkdirSync(join(dir, 'full'), { recursive: true });
      writeFileSync(join(dir, 'full', 'old.txt'), 'old\n');
      const full = runPiped(['build', VERSION, '--notes', join(dir, 'notes.txt'), '--repo', repo, '--first', '--unsigned', '--out', join(dir, 'full')]);
      assert.match(full.out, /is not empty: a release is written once/);
    });

    it('a previous release that does not verify', () => {
      const previous = join(dir, 'previous');
      mkdirSync(previous, { recursive: true });
      writeFileSync(join(previous, 'release.json'), manifestBytes(fixtureManifest()));
      writeFileSync(join(previous, 'release.json.sig'), `ed25519 ${'0'.repeat(64)} ${'A'.repeat(86)}==\n`);
      const r = runPiped(['build', VERSION, '--notes', join(dir, 'notes.txt'), '--repo', repo, '--previous', previous, '--unsigned']);
      assert.match(r.out, /REFUSING: the previous release is not valid/);
    });
  });

  describe('sign', () => {
    let folder;
    const ciHash = () => {
      const manifest = parseManifest(readFileSync(join(folder, 'release.json')));
      return sha256(fileList({ devnet: manifest.sites.devnet.files, mainnet: manifest.sites.mainnet.files }));
    };
    before(() => {
      folder = join(dir, 'release');
      mkdirSync(folder);
      writeFileSync(join(folder, 'release.json'), manifestBytes(fixtureManifest({ version: VERSION, commit })));
      for (const network of ['devnet', 'mainnet']) writeTree(join(folder, 'site', network), siteFiles(network, commit));
    });

    it('refuses a passphrase that is not typed on a terminal', () => {
      const r = runPiped(['sign', folder, '--ci', ciHash(), '--key', join(dir, 'keys', 'pkcs8.pem'), '--repo', repo], `${PASSPHRASE}\n`);
      assert.equal(r.code, 1);
      assert.match(r.out, /REFUSING: the passphrase is typed in a terminal, never piped in/);
      assert.equal(existsSync(join(folder, 'release.json.sig')), false);
    });

    it('refuses a key in the clear without asking anything', async () => {
      const r = await runOnTerminal(['sign', folder, '--ci', ciHash(), '--key', join(dir, 'keys', 'clear.pem'), '--repo', repo], []);
      assert.equal(r.asked, 0);
      assert.match(r.out, /REFUSING: the key file is not encrypted/);
    });

    it('stops after three wrong passphrases and signs nothing', async () => {
      const r = await runOnTerminal(['sign', folder, '--ci', ciHash(), '--key', join(dir, 'keys', 'pkcs8.pem'), '--repo', repo], ['no', 'nope', 'still not']);
      assert.equal(r.asked, 3);
      assert.match(r.out, /REFUSING: the passphrase does not open the release key/);
      assert.equal(existsSync(join(folder, 'release.json.sig')), false);
    });

    it('throws away lines pasted before the prompt: only what is typed at the prompt is tried', async () => {
      // On 7 Dec 2026 (v0.2.1) the steps after signing were pasted with it and their lines reached the prompt
      // as passphrases; the first time the release was not signed and the steps after it ran anyway.
      const pasted = join(dir, 'pasted');
      mkdirSync(pasted);
      writeFileSync(join(pasted, 'release.json'), readFileSync(join(folder, 'release.json')));
      for (const network of ['devnet', 'mainnet']) writeTree(join(pasted, 'site', network), siteFiles(network, commit));
      const block = '\n# 5. Deploy both sites\ncd dapp && ./deploy.sh devnet --release <the release>\nhalf a line';
      const r = await runOnTerminal(['sign', pasted, '--ci', ciHash(), '--key', join(dir, 'keys', 'pkcs8.pem'), '--repo', repo], [PASSPHRASE], block);
      assert.equal(r.code, 0, r.out);
      assert.equal(r.asked, 1, r.out);
      assert.doesNotMatch(r.out, /does not open it/);
      assert.match(r.out, /Threw away what was typed or pasted before this prompt/);
      const result = checkSignatures(readFileSync(join(pasted, 'release.json')), readFileSync(join(pasted, 'release.json.sig'), 'utf8'), [keys.pkcs8.publicKey]);
      assert.deepEqual(result.trusted, [keyId(keys.pkcs8.publicKey)]);
    });

    it('refuses a first signature without CI\'s list or with another one', async () => {
      const none = await runOnTerminal(['sign', folder, '--key', join(dir, 'keys', 'pkcs8.pem'), '--repo', repo], [PASSPHRASE]);
      assert.equal(none.asked, 0);
      assert.match(none.out, /REFUSING: --ci <sha256>: the first signature needs/);
      const other = await runOnTerminal(['sign', folder, '--ci', '0'.repeat(64), '--key', join(dir, 'keys', 'pkcs8.pem'), '--repo', repo], [PASSPHRASE]);
      assert.equal(other.asked, 0);
      assert.match(other.out, /the two builders disagree/);
      assert.equal(existsSync(join(folder, 'release.json.sig')), false);
    });

    it('signs with the encrypted PKCS#8 key, the passphrase typed on the terminal', async () => {
      const r = await runOnTerminal(['sign', folder, '--ci', ciHash(), '--key', join(dir, 'keys', 'pkcs8.pem'), '--repo', repo], [PASSPHRASE]);
      assert.equal(r.code, 0, r.out);
      assert.ok(!r.out.includes(PASSPHRASE), 'the passphrase is not echoed');
      const result = checkSignatures(readFileSync(join(folder, 'release.json')), readFileSync(join(folder, 'release.json.sig'), 'utf8'), [keys.pkcs8.publicKey]);
      assert.deepEqual(result.trusted, [keyId(keys.pkcs8.publicKey)]);
    });

    it('takes a second owner\'s signature, sealed with scrypt, as a second line', async () => {
      const r = await runOnTerminal(['sign', folder, '--key', join(dir, 'keys', 'sealed.pem'), '--repo', repo], [PASSPHRASE]);
      assert.equal(r.code, 0, r.out);
      const sig = readFileSync(join(folder, 'release.json.sig'), 'utf8');
      assert.equal(sig.split('\n').length, 3);
      assert.deepEqual(checkSignatures(readFileSync(join(folder, 'release.json')), sig, [keys.pkcs8.publicKey, keys.sealed.publicKey]).trusted.length, 2);
    });

    it('refuses a key that signed already and one the commit does not trust', async () => {
      const again = await runOnTerminal(['sign', folder, '--key', join(dir, 'keys', 'sealed.pem'), '--repo', repo], [PASSPHRASE]);
      assert.equal(again.asked, 0);
      assert.match(again.out, /REFUSING: this key has signed this release already/);
      const pkcs8 = await runOnTerminal(['sign', folder, '--key', join(dir, 'keys', 'pkcs8.pem'), '--repo', repo], [PASSPHRASE]);
      assert.match(pkcs8.out, /REFUSING: this key has signed this release already/);
      const stranger = await runOnTerminal(['sign', folder, '--key', join(dir, 'keys', 'stranger.pem'), '--repo', repo], [PASSPHRASE]);
      assert.match(stranger.out, /is not in the commit's release-key\.pub/);
      assert.equal(readFileSync(join(folder, 'release.json.sig'), 'utf8').split('\n').length, 3);
    });

    it('refuses to sign a folder whose files are not the manifest\'s', async () => {
      const tampered = join(dir, 'tampered');
      mkdirSync(tampered);
      writeFileSync(join(tampered, 'release.json'), readFileSync(join(folder, 'release.json')));
      for (const network of ['devnet', 'mainnet']) writeTree(join(tampered, 'site', network), siteFiles(network, commit));
      writeFileSync(join(tampered, 'site', 'mainnet', 'theme.js'), 'changed();\n');
      const r = await runOnTerminal(['sign', tampered, '--ci', ciHash(), '--key', join(dir, 'keys', 'sealed.pem'), '--repo', repo], [PASSPHRASE]);
      assert.equal(r.asked, 0);
      assert.match(r.out, /REFUSING: the folder's sites are not the manifest's: mainnet\/theme\.js/);
    });

    it('never writes a key file: the folder holds the release and nothing else', () => {
      assert.deepEqual(readdirSync(folder).sort(), ['release.json', 'release.json.sig', 'site']);
      for (const file of Object.keys(hashTree(folder))) {
        assert.ok(!/PRIV(ATE KEY)|RELEASE KEY/.test(readFileSync(join(folder, file), 'utf8')), file);
      }
      assert.deepEqual(readdirSync(join(dir, 'keys')).sort(), ['clear.pem', 'pkcs8.pem', 'sealed.pem', 'stranger.pem']);
    });
  });

  it('list prints what CI prints: every file of both builds and the sha256 of the list', () => {
    const folder = join(dir, 'built');
    for (const network of ['devnet', 'mainnet']) writeTree(join(folder, network), siteFiles(network, commit));
    const r = runPiped(['list', folder]);
    const text = fileList({ devnet: hashTree(join(folder, 'devnet')), mainnet: hashTree(join(folder, 'mainnet')) });
    assert.equal(r.out, `${text}site files sha256: ${sha256(text)}  (18 files, both sites)\n`);
  });
});

describe('what release.mjs reads from the commit', () => {
  it('reads each network\'s contract facts from its config, as deploy.sh and CI read the hashes', () => {
    const main = configFacts(readFileSync(join(REPO, 'dapp', 'src', 'config', 'config.mainnet.ts'), 'utf8'), 'mainnet');
    assert.equal(main.address, 'erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu');
    assert.equal(main.owner, 'erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3');
    assert.deepEqual(main.collections, { claim: 'VESTKEY-f56bea', cancel: 'VESTCANCEL-ae94f5' });
    // The newest contract version, first in CHANGELOG.md: it is listed before the owners' vote and after it.
    const newest = readFileSync(join(REPO, 'CHANGELOG.md'), 'utf8').match(/code hash `([0-9a-f]{64})`/)?.[1];
    assert.ok(newest && main.codeHashes.includes(newest), `config.mainnet.ts does not list ${newest}`);
    const dev = configFacts(readFileSync(join(REPO, 'dapp', 'src', 'config', 'config.devnet.ts'), 'utf8'), 'devnet');
    assert.deepEqual(dev.collections, { claim: 'VESTKEY-8f217c', cancel: 'VESTCANCEL-bd731d' });
    const commented = "contractAddress = 'erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu';\ncontractCodeHashes = [\n  // '" + '1'.repeat(64) + "'\n  '" + '2'.repeat(64) + "'\n];\nkeyCollections = { claim: 'VESTKEY-f56bea', cancel: 'VESTCANCEL-ae94f5' };\nownerMultisig: string = 'erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3';";
    assert.deepEqual(configFacts(commented, 'mainnet').codeHashes, ['2'.repeat(64)]);
  });

  it('takes the builder image by its digest from ci.yml', () => {
    assert.equal(builderImageOf(readFileSync(join(REPO, '.github', 'workflows', 'ci.yml'), 'utf8')), 'multiversx/sdk-rust-contract-builder@sha256:879be3d1a7f7f51ac5ff807b15f1d75498d86ed25f54c61650fd616e80bae963');
    assert.throws(() => builderImageOf('multiversx/sdk-rust-contract-builder:v12.0.0'), /not exactly one/);
  });
});

describe('the owners\' note, proposed (the trust root)', () => {
  const WALLET = 'erd1qyu5wthldzr8wx5c9ucg8kjagg0jfs53s8nr3zpz3hypefsdd8ssycr6th';
  const MULTISIG = 'erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3';

  it('is the data @multiversx/sdk-core makes from the legacy multisig\'s ABI and its result is the note the verifier reads', () => {
    const keys = [createPublicKey('-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEADc22mViWO+hEqnA7Tt7Ct6JwBPBtWVjVGeRBl7RcmRA=\n-----END PUBLIC KEY-----\n')];
    const { ids, note, data } = anchorProposal({ keys, owner: MULTISIG, to: WALLET });
    // proposeTransferExecute(to, 0, ["mvxvest-release-keys", <key id bytes>]), as the SDK encoded it on 5 Dec 2026
    // with mvxsafe's multisig-legacy.abi.json (the ABI of the mainnet owner's code, f5658529...).
    assert.equal(
      data,
      'proposeTransferExecute@0139472eff6886771a982f3083da5d421f24c29181e63888228dc81ca60d69e1@@6d7678766573742d72656c656173652d6b657973@749586b553e120e4b277c639fb860c62688ae559d5fb9141d68a48161707d05e'
    );
    assert.equal(note, 'mvxvest-release-keys@749586b553e120e4b277c639fb860c62688ae559d5fb9141d68a48161707d05e');
    assert.deepEqual(parseAnchorNote(note), ids);
  });

  it('names up to four keys, sends to a wallet only and refuses a mistyped address', () => {
    const keys = [newKey(), newKey()].map((k) => k.publicKey);
    assert.deepEqual(parseAnchorNote(anchorProposal({ keys, owner: MULTISIG, to: WALLET }).note), keys.map(keyId));
    assert.throws(() => anchorProposal({ keys: [], owner: MULTISIG, to: WALLET }), /1 to 4/);
    assert.throws(() => anchorProposal({ keys, owner: MULTISIG, to: MULTISIG }), /is a contract/);
    assert.throws(() => anchorProposal({ keys, owner: MULTISIG, to: WALLET.slice(0, -1) + 'q' }), /wrong checksum/);
  });

  it('prints the proposal for the owners of the network named and sends nothing', () => {
    const main = runPiped(['anchor', WALLET]);
    assert.equal(main.code, 0, main.out);
    assert.match(main.out, new RegExp(`to: +${MULTISIG}`));
    assert.match(main.out, /SHA256:7495 86b5 53e1 20e4 b277 c639 fb86 0c62 688a e559 d5fb 9141 d68a 4816 1707 d05e/);
    assert.match(main.out, /anchors\.json/);
    const devnet = runPiped(['anchor', WALLET, '--network', 'devnet']);
    assert.equal(devnet.code, 0, devnet.out);
    const owner = configFacts(readFileSync(join(REPO, 'dapp', 'src', 'config', 'config.devnet.ts'), 'utf8'), 'devnet').owner;
    assert.match(devnet.out, new RegExp(`to: +${owner}`));
  });
});

describe('a whole build (MVXVEST_RELEASE_E2E=1)', { skip: process.env.MVXVEST_RELEASE_E2E !== '1' }, () => {
  it('builds both sites of a tag in a fresh clone with no network and describes them', () => {
    const work = tempFolder();
    try {
      execFileSync('git', ['clone', '-q', '--bare', '--no-hardlinks', REPO, join(work, 'origin.git')]);
      // origin's main is this commit, whichever branch holds it here.
      git(join(work, 'origin.git'), 'update-ref', 'refs/heads/main', git(REPO, 'rev-parse', 'HEAD'));
      const src = join(work, 'src');
      execFileSync('git', ['clone', '-q', join(work, 'origin.git'), src]);
      git(src, 'tag', TAG);
      writeFileSync(join(work, 'notes.txt'), 'A trial.\n');
      const r = runPiped(['build', VERSION, '--notes', join(work, 'notes.txt'), '--repo', src, '--out', join(work, 'out'), '--first', '--unsigned', '--skip-tests', '--skip-audit']);
      assert.equal(r.code, 0, r.out.slice(-3000));
      const manifest = parseManifest(readFileSync(join(work, 'out', 'release.json')));
      assert.equal(manifest.commit, git(src, 'rev-parse', 'HEAD'));
      for (const network of ['devnet', 'mainnet']) {
        assert.deepEqual(hashTree(join(work, 'out', 'site', network)), Object.fromEntries(Object.entries(manifest.sites[network].files).map(([p, f]) => [p, { sha256: f.sha256, size: f.size }])));
        for (const needed of ['index.html', 'version.txt', '.well-known/security.txt', 'mvxvest-for-beneficiaries.pdf', 'nft/claim-key-2.png', 'nft/cancel-key.png']) {
          assert.ok(manifest.sites[network].files[needed], `${network} ${needed}`);
        }
      }
      const listed = runPiped(['list', join(work, 'out', 'site')]).out;
      assert.ok(listed.endsWith(`site files sha256: ${sha256(readFileSync(join(work, 'out', 'files.txt')))}  (${Object.keys(manifest.sites.devnet.files).length * 2} files, both sites)\n`));
    } finally {
      removeFolder(work);
    }
  });
});
