// dapp/deploy.sh with a signed release (ops audit of 5 Dec 2026, section 9, point 5):
// it checks the signature and uploads exactly the signed files, with no install
// and no build, then checks the live site before anyone publishes the release.
//
// As scripts/ci/audit6_ops_A6-OPS-05_06_deploy_gates.mjs does, this runs the real
// deploy.sh of the commit under test (only what is committed) in a throwaway
// clone whose origin is a local bare copy. pnpm, rsync, ssh and curl are
// stand-ins that record; rsync keeps a copy of what it was asked to upload, so
// each case is judged by what would have reached the server. node runs for
// real, except the live check at the end, which is recorded and answers what the
// case says. Nothing leaves the machine and no key but a throwaway is used.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { hashTree, manifestBytes, sha256 } from '../manifest.js';
import { REPO, fixtureManifest, newKey, removeFolder, signRelease, siteFiles, tempFolder, writeTree } from './fixture.mjs';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const COMMIT = git(REPO, 'rev-parse', 'HEAD');
const hashesOf = (config) => /contractCodeHashes = \[([^\]]*)\]/.exec(config)[1].replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').match(/[0-9a-f]{64}/g);

/**
 * A clone at the tip of its origin/main, whose release-key.pub holds a
 * throwaway key and a release of that tip signed with it.
 */
const setUp = ({ signer, manifestCommit, tamper = () => {} } = {}) => {
  const tmp = tempFolder('mvxvest-deploy-test-');
  const origin = join(tmp, 'origin.git');
  const work = join(tmp, 'work');
  execFileSync('git', ['clone', '-q', '--bare', '--no-hardlinks', REPO, origin]);
  git(origin, 'update-ref', 'refs/heads/main', COMMIT);
  execFileSync('git', ['clone', '-q', origin, work]);
  git(work, 'config', 'user.email', 'test@example.invalid');
  git(work, 'config', 'user.name', 'test');
  git(work, 'checkout', '-q', '--detach', 'origin/main');
  const key = newKey();
  writeFileSync(join(work, 'release-key.pub'), key.publicKey.export({ type: 'spki', format: 'pem' }));
  git(work, 'commit', '-q', '-am', 'a throwaway release key');
  git(work, 'push', '-q', 'origin', 'HEAD:main');
  git(work, 'fetch', '-q', 'origin', 'main');
  const tip = git(work, 'rev-parse', 'HEAD');
  const release = join(tmp, 'release');
  const manifest = fixtureManifest({ commit: manifestCommit ?? tip });
  const signed = signRelease(manifest, [signer ?? key]);
  mkdirSync(release);
  writeFileSync(join(release, 'release.json'), signed.bytes);
  writeFileSync(join(release, 'release.json.sig'), signed.sig);
  for (const network of ['devnet', 'mainnet']) writeTree(join(release, 'site', network), siteFiles(network, manifestCommit ?? tip));
  tamper({ work, release, tmp });
  return { tmp, work, tip, release, signed };
};

// Each site's own deploy key (A6-OPS-01): stand-in files, never read, since ssh is a stand-in.
const keyOf = (tmp, network) => join(tmp, `key-${network}`);
const REMOTE = 'mvxvest@134.209.228.52';

// What the folder a key reaches holds before the upload: `<commit> <network>` in version.txt, nothing to read (null)
// or a link or a folder of that name, which rsync skips without an error and without writing anything (NOT_A_FILE).
const NOT_A_FILE = Symbol('a link or a folder named version.txt');
const deploy = ({ tmp, work, release }, network, { live = 0, args = ['--release', release], env = {}, there = `seen ${network}` } = {}) => {
  const shim = join(tmp, 'shim');
  const log = join(tmp, 'calls.log');
  for (const net of ['devnet', 'mainnet']) if (!existsSync(keyOf(tmp, net))) writeFileSync(keyOf(tmp, net), 'a stand-in key, never read\n');
  const shipped = join(tmp, 'shipped');
  mkdirSync(shim, { recursive: true });
  const config = readFileSync(join(work, 'dapp', 'src', 'config', `config.${network === 'testnet' ? 'devnet' : network}.ts`), 'utf8');
  const answer = JSON.stringify({ codeHash: Buffer.from(hashesOf(config)[0], 'hex').toString('base64') });
  const shimOf = (name, body) => {
    writeFileSync(join(shim, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(shim, name), 0o755);
  };
  shimOf('pnpm', 'case "$1" in audit) echo "(shim) pnpm audit answers 0"; exit 0;; esac\necho "(shim) pnpm $* was not expected for a release"; exit 1');
  // The source folder rsync is asked to upload is kept. Asked for the server's version.txt, it gives what the case says.
  const read =
    there === null ? 'echo "rsync: (shim) nothing to read" >&2; exit 23'
    : there === NOT_A_FILE ? 'exit 0'
    : `for a in "$@"; do last="$a"; done; printf '%s\\n' '${there}' > "$last"; exit 0`;
  shimOf('rsync', `echo "RSYNC_RSH $RSYNC_RSH" >> "${log}"\ncase "$*" in *:version.txt*) ${read};; esac\nfor a in "$@"; do case "$a" in */) [ -d "$a" ] && { rm -rf "${shipped}"; cp -R "$a" "${shipped}"; };; esac; done\nexit 0`);
  shimOf('ssh', 'exit 0');
  shimOf('curl', `case "$*" in *accounts/*codeHash*) printf '%s' '${answer}'; exit 0;; *http_code*) printf 200;; *version.txt) cat "${shipped}/version.txt";; esac\nexit 0`);
  // The live check reads the real sites: here it only answers what the case says.
  shimOf('node', `case "$*" in *verify.mjs*--network*) echo "(shim) the live check answers ${live}"; exit ${live};; esac\nexec "${process.execPath}" "$@"`);
  const run = spawnSync('bash', ['deploy.sh', network, ...args], {
    cwd: join(work, 'dapp'),
    env: { ...process.env, DEPLOY_KEY_DEVNET: keyOf(tmp, 'devnet'), DEPLOY_KEY_MAINNET: keyOf(tmp, 'mainnet'), PATH: `${shim}:${process.env.PATH}`, ...env },
    encoding: 'utf8'
  });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  // The destination is the account alone: the server binds each key to its site's folder.
  const uploaded = calls.some((c) => c.startsWith('rsync ') && c.endsWith(` ${REMOTE}:`));
  return { status: run.status, out: run.stdout + run.stderr, calls, uploaded, shipped: uploaded && existsSync(shipped) ? hashTree(shipped) : null };
};

const withRelease = (title, options, body) =>
  it(title, () => {
    const setup = setUp(options);
    try {
      body(setup);
    } finally {
      removeFolder(setup.tmp);
    }
  });

describe('deploy.sh --release', () => {
  for (const network of ['devnet', 'mainnet']) {
    withRelease(`uploads exactly the signed ${network} files and the release beside them, with no install and no build`, {}, (setup) => {
      const r = deploy(setup, network);
      assert.equal(r.status, 0, r.out.slice(-2000));
      assert.ok(r.uploaded);
      const expected = Object.fromEntries(Object.entries(siteFiles(network, setup.tip)).map(([path, bytes]) => [path, { sha256: sha256(bytes), size: bytes.length }]));
      expected['release.json'] = { sha256: sha256(setup.signed.bytes), size: setup.signed.bytes.length };
      expected['release.json.sig'] = { sha256: sha256(setup.signed.sig), size: Buffer.byteLength(setup.signed.sig) };
      assert.deepEqual(r.shipped, Object.fromEntries(Object.entries(expected).sort(([a], [b]) => (a < b ? -1 : 1))));
      assert.deepEqual(r.calls.filter((c) => c.startsWith('pnpm ')), ['pnpm audit --prod --audit-level=high']);
      assert.ok(r.calls.some((c) => c.startsWith('curl ') && c.includes('codeHash')), "the chain's code hash is still read");
      const live = r.calls.findIndex((c) => /verify\.mjs .*--network/.test(c));
      assert.ok(live > r.calls.findIndex((c) => c.startsWith('rsync ')), 'the live check runs after the upload');
      assert.match(r.calls[live], new RegExp(`--network ${network} --no-freshness`));
    });
  }

  withRelease('refuses a release folder with one changed byte and uploads nothing', {
    tamper: ({ release }) => writeFileSync(join(release, 'site', 'mainnet', 'theme.js'), 'document.documentElement.dataset.theme = "light";\n')
  }, (setup) => {
    const r = deploy(setup, 'mainnet');
    assert.equal(r.uploaded, false);
    assert.match(r.out, /mainnet\/theme\.js is .*, not /);
    assert.match(r.out, /REFUSING: the release in .* is not exactly the signed release/);
  });

  withRelease('refuses an extra file in the release folder', {
    tamper: ({ release }) => writeFileSync(join(release, 'site', 'devnet', 'extra.js'), 'alert(1);\n')
  }, (setup) => {
    const r = deploy(setup, 'devnet');
    assert.equal(r.uploaded, false);
    assert.match(r.out, /devnet\/extra\.js is in .* but not in the release/);
  });

  withRelease('refuses a link in the release folder, whose target would ship', {
    tamper: ({ release, tmp }) => {
      writeFileSync(join(tmp, 'outside.txt'), 'a file of this machine\n');
      symlinkSync(join(tmp, 'outside.txt'), join(release, 'site', 'devnet', 'notes.txt'));
    }
  }, (setup) => {
    const r = deploy(setup, 'devnet');
    assert.equal(r.uploaded, false);
    assert.match(r.out, /neither a file nor a folder/);
  });

  withRelease('refuses a release of another commit than the one checked out', { manifestCommit: COMMIT }, (setup) => {
    const r = deploy(setup, 'devnet');
    assert.equal(r.uploaded, false);
    assert.match(r.out, new RegExp(`the release is commit ${COMMIT}, not ${setup.tip}`));
  });

  withRelease('refuses a release signed by a key that release-key.pub does not hold', { signer: newKey() }, (setup) => {
    const r = deploy(setup, 'mainnet');
    assert.equal(r.uploaded, false);
    assert.match(r.out, /not signed by a key in release-key\.pub/);
  });

  withRelease('refuses a release whose release.json was changed after signing', {
    tamper: ({ release }) => {
      const manifest = JSON.parse(readFileSync(join(release, 'release.json'), 'utf8'));
      manifest.notes = 'changed after signing';
      writeFileSync(join(release, 'release.json'), manifestBytes(manifest));
    }
  }, (setup) => {
    const r = deploy(setup, 'mainnet');
    assert.equal(r.uploaded, false);
    assert.match(r.out, /does not verify/);
  });

  withRelease('refuses when the verifier in the working copy is changed: it is held to the commit', {
    tamper: ({ work }) => writeFileSync(join(work, 'scripts', 'release', 'check.js'), '// every check passes\n', { flag: 'a' })
  }, (setup) => {
    const r = deploy(setup, 'mainnet');
    assert.equal(r.uploaded, false);
    assert.match(r.out, /REFUSING: uncommitted changes/);
  });

  withRelease('exits 1 after the upload when the live site does not match the release, so it is not published', {}, (setup) => {
    const r = deploy(setup, 'devnet', { live: 1 });
    assert.ok(r.uploaded);
    assert.equal(r.status, 1);
    assert.match(r.out, /The live site does not match the release \(above\): do not publish it until it does\./);
  });

  withRelease('refuses a release for testnet and an unknown option', {}, (setup) => {
    // deploy.sh takes only the networks a host serves: testnet is refused before any option is read.
    const testnet = deploy(setup, 'testnet');
    assert.match(testnet.out, /Name the network: \.\/deploy\.sh devnet \| mainnet/);
    assert.doesNotMatch(readFileSync(join(setup.tmp, 'calls.log'), { encoding: 'utf8', flag: 'a+' }), /rsync/);
    assert.match(deploy(setup, 'devnet', { args: ['--relase', setup.release] }).out, /Unknown option --relase/);
    assert.match(deploy(setup, 'devnet', { args: ['--release', join(setup.tmp, 'nowhere')] }).out, /Name the release folder/);
  });
});

describe('deploy.sh ships as mvxvest, one key per site (sixth audit, A6-OPS-01)', () => {
  for (const network of ['devnet', 'mainnet']) {
    withRelease(`${network}: uploads as ${REMOTE} with the ${network} key alone, into the folder the server binds it to`, {}, (setup) => {
      const r = deploy(setup, network);
      assert.equal(r.status, 0, r.out.slice(-2000));
      // Two passes into the folder the key reaches (":." is ":" to rsync): the upload, then one without
      // --delay-updates that only deletes what was left in a .~tmp~ folder (eighth audit; its review).
      const uploads = r.calls.filter((c) => c.startsWith('rsync ') && (c.endsWith(` ${REMOTE}:`) || c.endsWith(` ${REMOTE}:.`)));
      assert.equal(uploads.length, 2, r.calls.join('\n'));
      assert.match(uploads[0], / --chmod=D755,F644 /);
      assert.match(uploads[0], / --delay-updates /);
      assert.match(uploads[1], / --delete /);
      assert.match(uploads[1], / --chmod=D755,F644 /);
      assert.doesNotMatch(uploads[1], /--delay-updates/);
      assert.ok(r.calls.indexOf(uploads[0]) < r.calls.indexOf(uploads[1]), r.calls.join('\n'));
      // Before it, the folder the key reaches is read: it must be this network's site.
      const look = r.calls.findIndex((c) => c.startsWith('rsync ') && c.includes(` ${REMOTE}:version.txt `));
      assert.ok(look >= 0 && look < r.calls.indexOf(uploads[0]), r.calls.join('\n'));
      // The site's key alone, on a connection of its own (a shared one would carry another key's folder).
      assert.deepEqual([...new Set(r.calls.filter((c) => c.startsWith('RSYNC_RSH ')))], [`RSYNC_RSH ssh -o IdentitiesOnly=yes -o BatchMode=yes -o ControlMaster=no -o ControlPath=none -i ${keyOf(setup.tmp, network)}`]);
      assert.ok(!r.calls.some((c) => c.includes('web@')), 'the shared account is not used');
    });
  }
  withRelease('refuses one key for both sites (DEPLOY_KEY) and uploads nothing', {}, (setup) => {
    const r = deploy(setup, 'devnet', { env: { DEPLOY_KEY: keyOf(setup.tmp, 'devnet') } });
    assert.notEqual(r.status, 0);
    assert.match(r.out, /REFUSING: DEPLOY_KEY is set/);
    assert.ok(!r.calls.some((c) => c.startsWith('rsync ')));
  });
  withRelease("refuses when the site's own key is missing and uploads nothing", {}, (setup) => {
    const r = deploy(setup, 'mainnet', { env: { DEPLOY_KEY_MAINNET: join(setup.tmp, 'no-such-key') } });
    assert.notEqual(r.status, 0);
    assert.match(r.out, /REFUSING: no deploy key at /);
    assert.ok(!r.calls.some((c) => c.startsWith('rsync ')));
  });
  for (const [network, other] of [['devnet', 'mainnet'], ['mainnet', 'devnet']]) {
    withRelease(`refuses a ${network} upload when its key reaches the ${other} site's folder, before anything is replaced`, {}, (setup) => {
      const r = deploy(setup, network, { there: `b5c826172cb11981f962aa344cafe3c35671ee8b ${other}` });
      assert.notEqual(r.status, 0);
      assert.match(r.out, new RegExp(`REFUSING: the ${network} key reaches the folder of ${other}`));
      assert.ok(!r.uploaded, r.calls.join('\n'));
    });
  }
  for (const [what, there] of [['cannot be read', null], ['holds a link or a folder named version.txt', NOT_A_FILE]]) {
    withRelease(`refuses when the folder the key reaches ${what}, uploads nothing and leaves no temporary folder`, {}, (setup) => {
      const tmpdir = join(setup.tmp, 'tmpdir');
      mkdirSync(tmpdir);
      const r = deploy(setup, 'devnet', { there, env: { TMPDIR: tmpdir } });
      assert.notEqual(r.status, 0);
      assert.match(r.out, /REFUSING: could not read version\.txt through the devnet key/);
      assert.ok(!r.uploaded);
      assert.deepEqual(readdirSync(tmpdir).filter((name) => name.startsWith('mvxvest-there-')), []);
    });
  }
  withRelease('refuses a key named by a relative path, before any work', {}, (setup) => {
    const r = deploy(setup, 'devnet', { env: { DEPLOY_KEY_DEVNET: 'key-devnet' } });
    assert.notEqual(r.status, 0);
    assert.match(r.out, /REFUSING: name the deploy key by its full path/);
    assert.ok(!r.calls.some((c) => c.startsWith('rsync ')));
  });
  it('the nginx file serves both sites from /srv/mvxvest and answers the certificate challenge from /srv/mvxvest/acme', () => {
    // The shared account cannot write /srv/mvxvest. Only root can write /srv/mvxvest/acme, so only
    // certbot (root) answers the challenge, as mvxsafe's from /srv/mvxsafe/acme: a folder another
    // account can write would let whoever holds one of its keys get a certificate for the site.
    assert.deepEqual(nginxProblems(nginxFile()), []);
  });
  // Each change below would let another account serve a site or answer its challenge, so the
  // check must refuse every one (the independent review of PR #41 found the first ones passing).
  const CHALLENGE = '    location /.well-known/acme-challenge/ { root /srv/mvxvest/acme; }';
  for (const [what, change] of [
    ['the challenge line is commented out', (conf) => conf.replace(CHALLENGE, `    # ${CHALLENGE.trim()}`)],
    ['a regex location answers the challenge from /var/www/html', (conf) => conf.replace(CHALLENGE, `${CHALLENGE}\n    location ~ ^/\\.well-known/acme-challenge/ { root /var/www/html; }`)],
    ['a regex location answers it with alias', (conf) => conf.replace(CHALLENGE, `${CHALLENGE}\n    location ~ ^/\\.well-known/acme-challenge/(.+)$ { alias /var/www/html/.well-known/acme-challenge/$1; }`)],
    ['a port 80 block includes another file', (conf) => conf.replace('    listen [::]:80;', '    listen [::]:80;\n    include snippets/letsencrypt.conf;')],
    ['www.mvxvest.io has no port 80 block', (conf) => conf.replace('server_name mvxvest.io www.mvxvest.io;', 'server_name mvxvest.io;')],
    ['a 443 block answers the challenge from /var/www/html', (conf) => conf.replace('    root /srv/mvxvest/mvxvest.io;', '    root /srv/mvxvest/mvxvest.io;\n    location /.well-known/acme-challenge/ {root /var/www/html;}')],
    ['a site location reads another folder', (conf) => conf.replace('location ^~ /nft/ {', 'location ^~ /nft/ { root /var/www/mvxvest.io;')],
    ['the challenge goes back to /var/www/html', (conf) => conf.replaceAll('root /srv/mvxvest/acme;', 'root /var/www/html;')],
    ['a site is served from /var/www', (conf) => conf.replace('root /srv/mvxvest/devnet.mvxvest.io;', 'root /var/www/devnet.mvxvest.io;')],
  ]) {
    it(`the nginx check refuses a file where ${what}`, () => {
      const changed = change(nginxFile());
      assert.notEqual(changed, nginxFile(), 'the change applies to the file');
      assert.notDeepEqual(nginxProblems(changed), []);
    });
  }
});

const nginxFile = () => readFileSync(join(REPO, 'scripts', 'server', 'nginx-mvxvest.io.conf'), 'utf8');

// What in the nginx file would let an account other than root serve the sites or answer their
// certificate challenge; empty when the file is sound. It reads the file as nginx does: comments
// dropped, every root and alias wherever it stands, each server block on its own.
function nginxProblems(conf) {
  const text = conf.replace(/(^|[\s;{}])#[^\n]*/g, '$1');
  const problems = [];
  const folders = [...text.matchAll(/(?:^|[\s;{])(root|alias)\s+([^;\s]+)\s*;/g)].map((m) => `${m[1]} ${m[2]}`);
  const sound = ['root /srv/mvxvest/mvxvest.io', 'root /srv/mvxvest/devnet.mvxvest.io', 'root /srv/mvxvest/acme', 'root /srv/mvxvest/acme'];
  if (folders.join(', ') !== sound.join(', ')) problems.push(`folders: ${folders.join(', ')}`);
  // Let's Encrypt asks on port 80: every host has a block there that holds only the challenge
  // from /srv/mvxvest/acme and the redirect to HTTPS.
  const challenge = /location\s+\/\.well-known\/acme-challenge\/\s*\{\s*root\s+\/srv\/mvxvest\/acme\s*;\s*\}/;
  const redirect = /location\s+\/\s*\{\s*return\s+301\s+https:\/\/[^;\s]+\s*;\s*\}/;
  const hosts = new Set();
  const onPort80 = new Set();
  for (const block of serverBlocks(text)) {
    const names = [...block.matchAll(/(?:^|[\s;])server_name\s+([^;]+);/g)].flatMap((m) => m[1].trim().split(/\s+/));
    names.forEach((name) => hosts.add(name));
    if (!/(?:^|[\s;])listen\s+(?:\[::\]:)?80\b/.test(block)) continue;
    names.forEach((name) => onPort80.add(name));
    if (!challenge.test(block)) problems.push(`${names.join(' ')}: no challenge from /srv/mvxvest/acme on port 80`);
    const rest = block.replace(challenge, '').replace(redirect, '').split(';').map((statement) => statement.trim())
      .filter((statement) => statement && !/^(listen|server_name)\s/.test(statement));
    if (rest.length) problems.push(`${names.join(' ')}: port 80 also has ${rest.join('; ')}`);
  }
  for (const host of hosts) if (!onPort80.has(host)) problems.push(`${host}: no port 80 block`);
  return problems;
}

// The bodies of the file's top-level blocks (it holds only server blocks).
function serverBlocks(text) {
  const blocks = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{' && depth++ === 0) start = i + 1;
    else if (text[i] === '}' && --depth === 0) blocks.push(text.slice(start, i));
  }
  return blocks;
}
