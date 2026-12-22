// The maintainers' side of a signed release (docs/RELEASING.md). Run on a
// maintainer's own computer, never in CI:
//
//   node scripts/release/release.mjs build <version> --notes <file> --ci <sha256> [--previous <dir> | --first]
//                                    [--key <file>] [--out <dir>] [--repo <clone>]
//       builds both sites of the tag v<version> in a fresh clone, in a sandbox with no
//       network and none of your files (sandbox.sh), runs the dApp's tests under each network's config, describes every file,
//       the headers of each host and the contract on chain in release.json. Only
//       then does it ask for the passphrase and sign. --ci is the sha256 CI printed for the
//       same commit's files: two builders must agree. The release lands in <dir>
//       (default ~/mvxvest-releases/v<version>), outside the repository.
//       --unsigned stops before the passphrase: a trial, which may also skip the
//       gates with --skip-tests and --skip-audit.
//
//   node scripts/release/release.mjs sign <dir> [--ci <sha256>] [--key <file>] [--repo <clone>]
//       adds one signature to release.json.sig: the first (which needs --ci, as a
//       build does) or a second owner's. The key must be in release-key.pub at the
//       release's commit. With build --unsigned this keeps the key off the machine
//       that builds: copy the folder to the one that holds the key and sign there.
//
//   node scripts/release/release.mjs list <folder>
//       every file of <folder>/devnet and <folder>/mainnet with its sha256, then the
//       sha256 of that list: what CI prints for every commit of main.
//
//   node scripts/release/release.mjs facts <network>
//       the contract, its code hashes, the key collections and the owner that the network's config
//       names: what deploy.sh and CI compare with the chain.
//
//   node scripts/release/release.mjs site <network> --commit <sha> --out <folder>
//       one site, tested and built in the same sandbox with the packages of this working copy, for a
//       deploy that is no release. deploy.sh runs it.
//
//   node scripts/release/release.mjs anchor <erd1 wallet> [--network devnet]
//       prints the proposal a board member sends so that the owners' multisig
//       names the keys of release-key.pub on chain (the trust root). It sends and
//       signs nothing.
//
// The key is FOXSY's release key, by default ~/.config/foxleague-agent/release-key.pem:
// an encrypted PKCS#8 PEM or mvxsafe's scrypt-sealed form. A key in the clear is
// refused. The passphrase is asked on the terminal only, after the build, never
// from an argument, a variable or a file. What was typed or pasted before the prompt
// is thrown away, never tried. This tool never makes or writes a key file.

import { execFileSync, spawnSync } from 'node:child_process';
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { blake2b256Hex } from './blake2b.js';
import { ANCHOR_NOTE, Report, checkFolder, checkRelease, readFolderRelease } from './check.js';
import {
  BESIDE,
  addressBytes,
  CODE_METADATA,
  FORMAT,
  MAX_NOTES_CHARS,
  NETWORKS,
  RELEASE_NAME,
  REPOSITORY,
  compareVersions,
  fileList,
  formatSignatures,
  hashTree,
  keyFingerprint,
  keyId,
  manifestBytes,
  openPrivateKey,
  pageNames,
  parseManifest,
  parseSignatures,
  parseVersion,
  privateKeyForm,
  publicKeyInTheClear,
  readPublicKeys,
  sha256,
  signatureLine
} from './manifest.js';
import { DEFAULT_TYPE, hostRules } from './nginx.js';
import { configFacts } from './config.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
export const DEFAULT_KEY_FILE = join(homedir(), '.config', 'foxleague-agent', 'release-key.pem');
const NETWORK_ORDER = ['devnet', 'mainnet'];

const say = (text = '') => console.log(text);

const git = (cwd, args) =>
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
const gitOk = (cwd, args) => spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args], { stdio: 'ignore' }).status === 0;

/**
 * Reads and drops what waits on the terminal before a prompt: keys typed ahead or a block pasted with the
 * command. On 7 Dec 2026 (v0.2.1) the steps after signing were pasted with it and the prompt took their
 * lines as passphrases. Raw mode hands over a last line with no newline too. It reads until the
 * terminal is quiet for `quiet` ms (at most `most` ms) and returns how many bytes it dropped.
 */
const dropTypedAhead = (input, quiet = 100, most = 2000) =>
  new Promise((done) => {
    let dropped = 0;
    let timer;
    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearTimeout(limit);
      input.off('data', drop);
      input.pause();
      input.setRawMode(false);
      done(dropped);
    };
    const drop = (chunk) => {
      dropped += chunk.length;
      clearTimeout(timer);
      timer = setTimeout(finish, quiet);
    };
    const limit = setTimeout(finish, most);
    input.setRawMode(true);
    input.on('data', drop);
    input.resume();
    timer = setTimeout(finish, quiet);
  });

/** A line typed with no echo, on the terminal only, after what waited there is thrown away. */
const askHidden = async (question) => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('the passphrase is typed in a terminal, never piped in');
  }
  if (await dropTypedAhead(process.stdin)) {
    say('Threw away what was typed or pasted before this prompt: it is not tried as the passphrase and the shell will not run it. Run any steps pasted with this one again after it.');
  }
  return new Promise((done, failed) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    prompt._writeToOutput = (text) => {
      if (text.startsWith(question)) process.stdout.write(question);
    };
    // ^C at the prompt stops the run; the clean-up still runs.
    prompt.on('SIGINT', () => {
      prompt.close();
      process.stdout.write('\n');
      failed(new Error('interrupted'));
    });
    prompt.question(question, (answer) => {
      prompt.close();
      process.stdout.write('\n');
      done(answer);
    });
  });
};

/** Reads the key file and checks its form; the passphrase is not asked here. */
const loadKeyFile = (file) => {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`there is no release key at ${file}: pass --key <file>`);
  }
  privateKeyForm(text);
  return text;
};

/** Asks for the passphrase (three tries) and returns the private key, which must be one of `keys`. */
const unlock = async (text, keys) => {
  for (let attempt = 1; ; attempt++) {
    const passphrase = await askHidden('The release key passphrase: ');
    try {
      const key = openPrivateKey(text, passphrase);
      if (!keys.some((k) => keyId(k) === keyId(key))) {
        throw new Error(`this key (${keyFingerprint(key)}) is not in the commit's release-key.pub: nobody could check its signature`);
      }
      return key;
    } catch (error) {
      if (attempt >= 3 || !/passphrase/.test(error.message)) throw error;
      say('That does not open it. Again.');
    }
  }
};

const keysAt = (repo, commit) => {
  let text;
  try {
    text = git(repo, ['show', `${commit}:release-key.pub`]) + '\n';
  } catch {
    throw new Error(`${commit.slice(0, 7)} holds no release-key.pub: nobody could check a release of it`);
  }
  return readPublicKeys(text);
};

// --- what the commit's own files say ---------------------------------------------------------

// The contract facts a network's config names (config.js); deploy.sh and ci.yml ask for the same ones with
// `release.mjs facts <network>`.
export { configFacts };

/** The builder image CI's reproducible build uses, by its digest. */
export const builderImageOf = (ciYml) => {
  const images = [...new Set(String(ciYml).match(/multiversx\/sdk-rust-contract-builder@sha256:[0-9a-f]{64}/g) ?? [])];
  if (images.length !== 1) throw new Error(`ci.yml names ${images.length} contract builder images by digest, not exactly one`);
  return images[0];
};

/** Every file of one built site, with the cache rule nginx gives it and the flag on the pictures wallets show. */
export const describeSite = (network, dir, nginxText) => {
  const host = new URL(NETWORKS[network].site).host;
  const rules = hostRules(nginxText, host);
  const files = {};
  for (const [path, file] of Object.entries(hashTree(dir))) {
    if (path in BESIDE) throw new Error(`the ${network} build holds ${path}, the name of the release itself`);
    let cache;
    try {
      cache = rules.cacheOf(path);
    } catch (error) {
      throw new Error(`the ${network} build holds ${path}, but ${error.message}`);
    }
    // A file of a kind the nginx file does not name would be a download on the live site, and nothing else says so.
    if (rules.typeOf(path) === DEFAULT_TYPE) {
      throw new Error(`the ${network} build holds ${path}, which the server would send as a download (${DEFAULT_TYPE}): name its kind in the nginx file or leave it out of the build`);
    }
    files[path] = { ...file, cache, ...(path.startsWith('nft/') ? { wallets: true } : {}) };
  }
  if (!files['index.html'] || !files['version.txt']) throw new Error(`the ${network} build has no index.html or version.txt`);
  const page = pageNames(readFileSync(join(dir, 'index.html'), 'utf8'));
  const origin = NETWORKS[network].site;
  for (const name of page.names) {
    const url = new URL(name, `${origin}/`);
    if (url.origin !== origin || !(decodeURIComponent(url.pathname.slice(1)) in files)) {
      throw new Error(`the ${network} page names ${name}, which is not a file of the build`);
    }
  }
  return { url: origin, headers: rules.headers, redirects: rules.redirects, page, files };
};

// --- the chain ---------------------------------------------------------------------------------

const getJson = async (url) => {
  for (let attempt = 1; ; attempt++) {
    // Spaced: the public API and gateway are shared by everyone.
    await new Promise((done) => setTimeout(done, 250));
    try {
      const response = await fetch(url, { redirect: 'manual', headers: { accept: 'application/json' } });
      if (response.status !== 200) throw new Error(`${url} answered ${response.status}`);
      return await response.json();
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((done) => setTimeout(done, 2000));
    }
  }
};

/**
 * The contract as the chain has it, from the API and the gateway, held to what
 * the commit's config says. The code's sha256 comes from the chain: its bytes
 * hash (blake2b-256, here) to the code hash the config lists.
 */
const readContract = async (network, facts, site) => {
  const { api, gateway } = NETWORKS[network];
  const fromApi = await getJson(`${api}/accounts/${facts.address}`);
  const fromGateway = (await getJson(`${gateway}/address/${facts.address}`))?.data?.account ?? {};
  const hash = Buffer.from(String(fromApi.codeHash ?? ''), 'base64').toString('hex');
  const metadata = Buffer.from(String(fromGateway.codeMetadata ?? ''), 'base64').toString('hex');
  if (hash !== Buffer.from(String(fromGateway.codeHash ?? ''), 'base64').toString('hex')) throw new Error(`${network}: the API and the gateway disagree on the code hash`);
  if (fromApi.code !== fromGateway.code || fromApi.ownerAddress !== fromGateway.ownerAddress) throw new Error(`${network}: the API and the gateway disagree on the code or the owner`);
  if (!facts.codeHashes.includes(hash)) throw new Error(`${network} runs ${hash}, which config.${network}.ts does not list: the site would show its red banner`);
  if (fromApi.ownerAddress !== facts.owner) throw new Error(`${network}: the contract's owner is ${fromApi.ownerAddress}, not the ownerMultisig of config.${network}.ts`);
  if (metadata !== CODE_METADATA) throw new Error(`${network}: the code metadata is ${metadata}, not ${CODE_METADATA}`);
  const code = Buffer.from(String(fromApi.code), 'hex');
  if (blake2b256Hex(code) !== hash) throw new Error(`${network}: the code the chain returns does not hash to its code hash`);
  for (const [kind, ticker] of Object.entries(facts.collections)) {
    const collection = await getJson(`${api}/collections/${ticker}`);
    if (collection.owner !== facts.address) throw new Error(`${network}: ${ticker} is not owned by the contract`);
    const [key] = await getJson(`${api}/collections/${ticker}/nfts?size=1&fields=identifier,uris`);
    for (const uri of (key?.uris ?? []).map((u) => Buffer.from(u, 'base64').toString('utf8'))) {
      const path = uri.startsWith(`${NETWORKS[network].site}/nft/`) ? uri.slice(NETWORKS[network].site.length + 1) : null;
      if (!path || !site.files[path]?.wallets) throw new Error(`${network}: ${key.identifier} (a ${kind} key) shows ${uri}, which is not a file of the build's /nft/`);
    }
  }
  return {
    address: facts.address,
    codeHashes: facts.codeHashes,
    codeMetadata: CODE_METADATA,
    owner: facts.owner,
    collections: facts.collections,
    code: { codeHash: hash, sha256: sha256(code), size: code.length, from: 'chain' }
  };
};

// --- build ---------------------------------------------------------------------------------------

const corepackHome = () =>
  process.env.COREPACK_HOME ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'node', 'corepack');

/** The build's environment: nothing of the maintainer's shell but PATH, its home and temp folders inside the work folder. */
const scrubbedEnv = (work) => ({
  PATH: process.env.PATH,
  HOME: join(work, 'home'),
  TMPDIR: join(work, 'tmp'),
  XDG_CACHE_HOME: join(work, 'cache'),
  XDG_CONFIG_HOME: join(work, 'config'),
  LANG: 'C.UTF-8',
  TZ: 'UTC',
  CI: 'true',
  COREPACK_HOME: corepackHome(),
  COREPACK_ENABLE_NETWORK: '0'
});

/**
 * A command in the build's sandbox (sandbox.sh): no network, no file but the system's programs and the paths
 * named, no process but its own. It reads nothing and writes to a pipe, so it never holds the terminal that is
 * asked for the passphrase after the build. Returns [file, arguments].
 */
export const sandboxed = (command, args, { root, ro, rw, empty = [] }) => [
  'bash',
  [
    '-o', 'pipefail', '-c', '"$@" </dev/null 2>&1 | cat', 'sandbox',
    'unshare', '-Urnmpif', '--kill-child', 'bash', join(HERE, 'sandbox.sh'), root,
    ...ro.flatMap((path) => ['--ro', path]),
    ...rw.flatMap((path) => ['--rw', path]),
    ...empty.flatMap((path) => ['--empty', path]),
    '--', command, ...args
  ]
];

/**
 * What the sandbox must show of this machine's node and pnpm, wherever they are installed: the program itself or
 * the package it belongs to, never a folder of the user around it. `bin` gets a link to each.
 */
/** The folder of the package a script belongs to; null when none is found below the home folder's parents. */
const packageOf = (script) => {
  let folder = dirname(script);
  while (folder !== '/' && !existsSync(join(folder, 'package.json'))) folder = dirname(folder);
  const homes = [homedir(), realpathSync(homedir())];
  return folder !== '/' && !homes.some((home) => `${home}/`.startsWith(`${folder}/`)) ? folder : null;
};

/**
 * The scripts a shell file that starts a tool runs: pnpm's own installer and pnpm/action-setup put pnpm on PATH as
 * one, naming pnpm.cjs by its full path or beside the shell file ($basedir).
 */
const scriptsOfShell = (file) => {
  const fd = openSync(file, 'r');
  const bytes = Buffer.alloc(64 << 10);
  let size;
  try {
    size = readSync(fd, bytes, 0, bytes.length, 0);
  } finally {
    closeSync(fd);
  }
  const head = bytes.subarray(0, size).toString('utf8');
  if (!/^#!\S*\/(?:env +)?(?:ba|da)?sh\b/.test(head)) return [];
  const named = head.match(/(?:\$basedir|\$\{basedir\}|\/)[^"'\s]*\.[cm]?js\b/g) ?? [];
  // As named: the sandbox must show them where the shell file looks for them.
  return [...new Set(named.map((name) => resolve(name.replace(/^\$\{?basedir\}?/, dirname(file)))))].filter((script) => existsSync(script));
};

/** The installed package a script belongs to: a folder in node_modules (or in one of its @scope folders); else null. */
const installedPackageOf = (script) => {
  const folder = packageOf(script);
  const parent = folder && dirname(folder);
  const installed = parent && (basename(parent) === 'node_modules' || (basename(parent).startsWith('@') && basename(dirname(parent)) === 'node_modules'));
  return installed ? folder : null;
};

/**
 * node and pnpm for the sandbox: a link to each in `bin`, and what of this machine they need shown read only (the
 * file itself, or the package of a script; for a shell file, also the packages of the scripts it runs).
 */
const toolPaths = (bin) => {
  mkdirSync(bin);
  const paths = [];
  for (const tool of ['node', 'pnpm']) {
    const file = realpathSync(execFileSync('sh', ['-c', 'command -v "$0"', tool], { encoding: 'utf8' }).trim());
    const scripts = /\.[cm]?js$/.test(file) ? [] : scriptsOfShell(file);
    if (scripts.length) {
      // Started by its own path, so that $basedir is its folder and not this one.
      writeFileSync(join(bin, tool), `#!/bin/sh\nexec '${file.replaceAll("'", `'\\''`)}' "$@"\n`, { mode: 0o755 });
    } else symlinkSync(file, join(bin, tool));
    if (file.startsWith('/usr/')) continue;
    const ofScript = /\.[cm]?js$/.test(file) ? packageOf(file) : null;
    paths.push(ofScript ?? file);
    for (const script of scripts) {
      // pnpm installs a package as a link into its own store: shown where it is named and where it is, both installed.
      const [named, real] = [installedPackageOf(script), installedPackageOf(realpathSync(script))];
      if (!named || !real) throw new Error(`${tool} runs ${script}, which is in no installed package: the sandbox is shown no other folder`);
      paths.push(named, real);
    }
  }
  return [bin, ...new Set(paths)];
};

/** Runs a step; with `sandbox` ({ root, ro, rw }) it runs in there. */
const step = (title, command, args, { cwd, env, sandbox }) => {
  say(`\n== ${title}${sandbox ? ' (no network, nothing of this machine but the build)' : ''}`);
  const [file, list] = sandbox ? sandboxed(command, args, sandbox) : [command, args];
  const run = spawnSync(file, list, { cwd, env, stdio: 'inherit' });
  if (run.status !== 0) throw new Error(`${title} failed (exit ${run.status ?? run.signal})`);
};

/** The checks deploy.sh makes on a build: the marker, the compiled network and a production React. */
const checkBuild = (dir, commit, network) => {
  const said = readFileSync(join(dir, 'version.txt'), 'utf8');
  if (said !== `${commit} ${network}\n`) throw new Error(`the ${network} build says it is "${said.trim()}", not ${commit} ${network}`);
  const bundles = readdirSync(join(dir, 'assets')).filter((f) => /^index-.*\.js$/.test(f));
  const code = bundles.map((f) => readFileSync(join(dir, 'assets', f), 'utf8')).join('\n');
  const compiled = /environment=[A-Za-z0-9_$]+\.(mainnet|devnet|testnet)/.exec(code)?.[1];
  if (compiled !== network) throw new Error(`the ${network} build was compiled for ${compiled ?? 'nothing recognisable'}`);
  if (!code.includes('Minified React error')) throw new Error(`the ${network} build is a development build`);
};

/** Removes a folder that a package's code wrote in: it may have taken away the rights to its own folders. */
const removeFolder = (folder) => {
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== 'EACCES') throw error;
    spawnSync('chmod', ['-R', 'u+rwX', folder], { stdio: 'ignore' });
    rmSync(folder, { recursive: true, force: true });
  }
};

/**
 * One site of `commit`, built and tested in the sandbox for a deploy that is no release (deploy.sh, the incident
 * path): it ran the packages' code in the maintainer's shell, where the deploy key is at hand (eighth audit,
 * backlog). The source is a fresh clone, so nothing that code writes reaches the working copy; the packages are
 * the working copy's own, which deploy.sh has just installed and checked, shown read only. The build is looked at
 * once every process of the sandbox has ended, and only then copied to `out`.
 */
const isEarlierBuild = (folder) => {
  const marker = join(folder, 'version.txt');
  if (!existsSync(marker) || !lstatSync(marker).isFile() || lstatSync(marker).size > 100) return false;
  return /^[0-9a-f]{40} (?:devnet|mainnet|testnet)\n$/.test(readFileSync(marker, 'utf8'));
};

const buildOne = (network, { commit, out }) => {
  // `out` is removed before the build is copied there: only an earlier build (its version.txt names a commit and
  // a network), or nothing, is.
  if (existsSync(out) && readdirSync(out).length && !isEarlierBuild(out)) {
    throw new Error(`${out} holds no version.txt of a build: it is left as it is (remove it first, or name another --out)`);
  }
  if (spawnSync('unshare', ['-Urnmpif', 'true'], { stdio: 'ignore' }).status !== 0) {
    throw new Error('unshare -Urnmpif does not work here: this machine cannot build apart from your files and keys');
  }
  const packages = realpathSync(join(REPO, 'dapp', 'node_modules'));
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'mvxvest-build-')));
  const cleanUp = () => removeFolder(work);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => {
    cleanUp();
    process.exit(130);
  });
  try {
    const own = ['home', 'tmp', 'cache', 'config', 'jest'].map((folder) => join(work, folder));
    for (const folder of [...own, join(work, 'root')]) mkdirSync(folder);
    const src = join(work, 'src');
    const dapp = join(src, 'dapp');
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'clone', '-q', '--no-hardlinks', '--no-checkout', REPO, src], { stdio: 'inherit' });
    git(src, ['checkout', '-q', '--detach', commit]);
    if (git(src, ['rev-parse', 'HEAD']) !== commit) throw new Error(`the fresh clone is not at ${commit}`);
    symlinkSync(packages, join(dapp, 'node_modules'));
    // Vite writes its bundled config in the first and reads it back, a test builds the site in the second: empty
    // folders in there, so the working copy's stay as they are.
    const empty = ['.vite-temp', '.cache'].map((folder) => join(packages, folder));
    for (const folder of empty) mkdirSync(folder, { recursive: true });
    const bin = join(work, 'bin');
    const tools = [...toolPaths(bin), ...[corepackHome()].filter((path) => existsSync(path))];
    const env = { ...scrubbedEnv(work), PATH: `${bin}:/usr/local/bin:/usr/bin:/bin` };
    const sandbox = { root: join(work, 'root'), ro: [...tools, packages, src], rw: [...own, dapp], empty };
    const run = (title, command, args) => step(title, command, args, { cwd: dapp, env, sandbox });
    // The steps of package.json's build-<network>, one by one (scripts/release/tests/build_one.test.mjs compares).
    run(`${network} config`, 'cp', [`./src/config/config.${network}.ts`, './src/config/index.ts']);
    run(`The tests under the ${network} config`, 'pnpm', ['-s', 'exec', 'jest', '--bail=0', '--silent', `--cacheDirectory=${join(work, 'jest')}`]);
    run('Types', 'node', ['node_modules/typescript/bin/tsc', '--noEmit']);
    run(`Build ${network}`, 'node', ['node_modules/vite/bin/vite.js', 'build']);
    const built = join(dapp, 'build');
    // A link there would name a file of this machine: hashTree refuses one inside, this one for the folder itself.
    if (!lstatSync(built).isDirectory()) throw new Error('the build is no folder');
    hashTree(built);
    checkBuild(built, commit, network);
    // What the release would refuse (a file the server would send as a download or answer with 404), by the
    // commit's own nginx file.
    describeSite(network, built, readFileSync(join(src, 'scripts', 'server', 'nginx-mvxvest.io.conf'), 'utf8'));
    removeFolder(out);
    cpSync(built, out, { recursive: true });
  } finally {
    cleanUp();
  }
};

/** The previous release, checked; null for the first. */
const previousRelease = async (options, repo, commit, keys) => {
  if (options.first) return null;
  let release;
  if (options.previous) release = readFolderRelease(options.previous);
  else {
    const base = `https://github.com/${REPOSITORY}/releases/latest/download`;
    const files = [];
    for (const name of ['release.json', 'release.json.sig']) {
      const response = await fetch(`${base}/${name}`, { redirect: 'follow' });
      if (response.status === 404) throw new Error('no release is published on GitHub: --first for the first release or --previous <dir>');
      if (!response.ok) throw new Error(`${base}/${name} answered ${response.status}`);
      files.push(Buffer.from(await response.arrayBuffer()));
    }
    release = { bytes: files[0], sig: files[1].toString('utf8') };
  }
  const report = new Report();
  let older = [];
  try {
    older = keysAt(repo, parseManifest(release.bytes).commit);
  } catch {
    // Checked with this commit's keys only.
  }
  const checked = checkRelease(report, release, [...keys, ...older]);
  if (!checked) throw new Error(`the previous release is not valid: ${report.findings.find((f) => f.kind === 'different')?.text}`);
  const previous = checked.manifest;
  if (!gitOk(repo, ['merge-base', '--is-ancestor', previous.commit, commit])) {
    throw new Error(`the previous release (${previous.tag}, ${previous.commit.slice(0, 7)}) is not an ancestor of this commit`);
  }
  return { manifest: previous, sha256: sha256(release.bytes) };
};

const build = async (version, options) => {
  if (!parseVersion(version)) throw new Error('the version must be plain: major.minor.patch');
  if (!options.notes) throw new Error('say what is new: --notes <file>');
  const notes = readFileSync(options.notes, 'utf8').trim();
  if (!notes) throw new Error('the release notes are empty');
  if (notes.length > MAX_NOTES_CHARS) throw new Error(`the release notes are longer than ${MAX_NOTES_CHARS} characters`);
  if ((options.skipTests || options.skipAudit) && !options.unsigned) {
    throw new Error('--skip-tests and --skip-audit only with --unsigned: nothing is signed that skipped a gate');
  }
  if (!options.unsigned && !/^[0-9a-f]{64}$/.test(options.ci ?? '')) {
    throw new Error("--ci <sha256>: the sha256 CI printed for this commit's files (docs/RELEASING.md). Two builders must agree before anything is signed");
  }
  const tag = `v${version}`;
  const repo = resolve(options.repo ?? REPO);
  const keyFile = resolve(options.key ?? DEFAULT_KEY_FILE);
  const keyText = options.unsigned ? null : loadKeyFile(keyFile);

  // The tag, on main, holding this version and the key that will sign.
  if (!gitOk(repo, ['fetch', '-q', 'origin', 'main'])) throw new Error(`git fetch origin main failed in ${repo}`);
  let commit;
  try {
    commit = git(repo, ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`]);
  } catch {
    throw new Error(`there is no tag ${tag}: tag the commit on main, then push the tag`);
  }
  if (!gitOk(repo, ['merge-base', '--is-ancestor', commit, 'origin/main'])) throw new Error(`${tag} (${commit.slice(0, 7)}) is not on origin/main`);
  const pkg = JSON.parse(git(repo, ['show', `${commit}:dapp/package.json`]));
  if (pkg.version !== version) throw new Error(`${tag} holds version ${pkg.version} in dapp/package.json, not ${version}`);
  let keys = [];
  try {
    keys = keysAt(repo, commit);
  } catch (error) {
    if (!options.unsigned) throw error;
  }
  if (keyText) {
    const clear = publicKeyInTheClear(keyText);
    if (clear && !keys.some((k) => keyId(k) === keyId(clear))) throw new Error(`this key is not the one ${tag} holds in release-key.pub`);
  }
  const previous = await previousRelease(options, repo, commit, keys);
  if (previous && compareVersions(version, previous.manifest.version) <= 0) {
    throw new Error(`${version} is not above the previous release's ${previous.manifest.version}`);
  }

  const out = resolve(options.out ?? join(homedir(), 'mvxvest-releases', tag));
  if (out === repo || out.startsWith(repo + '/') || out === REPO || out.startsWith(REPO + '/')) {
    throw new Error('write the release outside the repository: deploy.sh refuses a tree with stray files');
  }
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty: a release is written once`);
  if (spawnSync('unshare', ['-Urnmpif', 'true'], { stdio: 'ignore' }).status !== 0) {
    throw new Error('unshare -Urnmpif does not work here: this machine cannot build without network and apart from your files');
  }
  const store = execFileSync('pnpm', ['store', 'path'], { cwd: join(repo, 'dapp'), encoding: 'utf8' }).trim();

  const work = realpathSync(mkdtempSync(join(tmpdir(), 'mvxvest-release-')));
  const cleanUp = () => removeFolder(work);
  const interrupted = () => {
    cleanUp();
    process.exit(130);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, interrupted);
  try {
    const own = ['home', 'tmp', 'cache', 'config', 'jest'].map((folder) => join(work, folder));
    for (const folder of [...own, join(work, 'site'), join(work, 'root')]) mkdirSync(folder);
    const env = scrubbedEnv(work);
    const src = join(work, 'src');
    // A fresh clone of the commit, never a worktree of the working clone.
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'clone', '-q', '--no-hardlinks', '--no-checkout', repo, src], { stdio: 'inherit' });
    git(src, ['checkout', '-q', '--detach', commit]);
    if (git(src, ['rev-parse', 'HEAD']) !== commit || git(src, ['rev-parse', `refs/tags/${tag}^{commit}`]) !== commit) {
      throw new Error('the fresh clone is not at the tag');
    }
    const dapp = join(src, 'dapp');
    // Everything the release says about the commit is read here, before any package's code runs: that code can
    // write dapp/, and git obeys the settings of the clone it runs in.
    const nginxText = readFileSync(join(src, 'scripts', 'server', 'nginx-mvxvest.io.conf'), 'utf8');
    const ciText = readFileSync(join(src, '.github', 'workflows', 'ci.yml'), 'utf8');
    const configText = Object.fromEntries(NETWORK_ORDER.map((n) => [n, readFileSync(join(dapp, 'src', 'config', `config.${n}.ts`), 'utf8')]));
    let contractTag;
    try {
      contractTag = git(src, ['describe', '--tags', '--abbrev=0', '--match', 'contract-v*', 'HEAD']);
    } catch {
      throw new Error('no contract-v* tag is an ancestor of this commit');
    }
    const contractCommit = git(src, ['rev-parse', `refs/tags/${contractTag}^{commit}`]);
    const bin = join(work, 'bin');
    const tools = [...toolPaths(bin), ...[corepackHome()].filter((path) => existsSync(path))];
    const inside = { ...env, PATH: `${bin}:/usr/local/bin:/usr/bin:/bin` };
    const sandbox = { root: join(work, 'root'), ro: [...tools, src], rw: [...own, dapp] };
    step('node and pnpm start in the sandbox', 'sh', ['-c', 'node --version && pnpm --version'], { cwd: dapp, env: inside, sandbox });
    step('Every package from the registry by its name, version and integrity', 'bash', [join(REPO, 'scripts', 'ci', 'lockfile_sources.sh'), 'pnpm-lock.yaml'], { cwd: dapp, env });
    if (!options.skipAudit) {
      step('No high advisory in what ships (pnpm audit reads the lockfile only)', 'pnpm', ['audit', '--prod', '--audit-level=high'], { cwd: dapp, env });
    }
    // The only download: packages by the lockfile's integrity, into the store. No
    // package code runs while the network is open.
    step('Fetch what the lockfile names into the store', 'pnpm', ['fetch', '--frozen-lockfile', '--store-dir', store], { cwd: dapp, env });
    rmSync(join(dapp, 'node_modules'), { recursive: true, force: true });
    // No package's code runs in these two (allowBuilds); after them the store is out of reach.
    const withStore = { ...sandbox, rw: [...sandbox.rw, store] };
    step('Install exactly the locked packages from the store', 'pnpm', ['install', '--frozen-lockfile', '--offline', '--store-dir', store, '--package-import-method', 'copy'], { cwd: dapp, env: inside, sandbox: withStore });
    step('The store holds what was unpacked', 'pnpm', ['store', 'status', '--store-dir', store], { cwd: dapp, env: inside, sandbox: withStore });
    for (const network of NETWORK_ORDER) {
      step(`${network} config`, 'pnpm', ['-s', `copy-${network}-config`], { cwd: dapp, env: inside, sandbox });
      if (!options.skipTests) {
        step(`The tests under the ${network} config`, 'pnpm', ['-s', 'exec', 'jest', '--bail=0', '--silent', `--cacheDirectory=${join(work, 'jest')}`], { cwd: dapp, env: inside, sandbox });
      }
      step(`Build ${network}`, 'pnpm', [`build-${network}`], { cwd: dapp, env: inside, sandbox });
      checkBuild(join(dapp, 'build'), commit, network);
      renameSync(join(dapp, 'build'), join(work, 'site', network));
    }

    say('\n== What the commit says about the hosts and the contract');
    const sites = {};
    for (const network of NETWORK_ORDER) sites[network] = describeSite(network, join(work, 'site', network), nginxText);
    const contract = { source: { tag: contractTag, commit: contractCommit, builderImage: builderImageOf(ciText) } };
    say('\n== The contract on chain (API and gateway)');
    for (const network of NETWORK_ORDER) {
      const facts = configFacts(configText[network], network);
      contract[network] = await readContract(network, facts, sites[network]);
      say(`${network}: ${facts.address}, code ${contract[network].code.codeHash}, owner ${facts.owner}`);
    }

    const manifest = {
      format: FORMAT,
      name: RELEASE_NAME,
      version,
      sequence: previous ? previous.manifest.sequence + 1 : 1,
      previous: previous ? previous.sha256 : null,
      commit,
      tag,
      published: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
      notes,
      beside: { ...BESIDE },
      sites,
      contract
    };
    const bytes = manifestBytes(manifest);
    parseManifest(bytes);
    const list = fileList(Object.fromEntries(NETWORK_ORDER.map((n) => [n, sites[n].files])));
    const listHash = sha256(list);
    say(`\nsite files sha256: ${listHash}  (${list.split('\n').length - 1} files, both sites)`);
    if (options.ci && options.ci !== listHash) {
      throw new Error(`CI printed ${options.ci} for this commit's files, this build is ${listHash}: the two builders disagree. Compare the lists (files.txt here, CI's log) before anything is signed`);
    }

    mkdirSync(out, { recursive: true });
    cpSync(join(work, 'site'), join(out, 'site'), { recursive: true });
    writeFileSync(join(out, 'release.json'), bytes);
    writeFileSync(join(out, 'files.txt'), list);
    writeFileSync(join(out, 'notes.txt'), notes + '\n');
    say(`\n${tag} (${commit.slice(0, 7)}), release ${manifest.sequence}: ${list.split('\n').length - 1} files, in ${out}`);
    if (options.unsigned) {
      say('Not signed (--unsigned).');
      return;
    }
    let key;
    try {
      key = await unlock(keyText, keys);
    } catch (error) {
      throw new Error(`${error.message}. The release is built but not signed: node scripts/release/release.mjs sign ${out}`);
    }
    writeFileSync(join(out, 'release.json.sig'), signatureLine(bytes, key) + '\n');
    const check = new Report();
    if (!checkRelease(check, readFolderRelease(out), keys)) throw new Error('the signature does not verify with release-key.pub');
    say(`Signed by ${keyFingerprint(key)}.`);
    nextSteps(out, tag);
  } finally {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.removeListener(signal, interrupted);
    cleanUp();
  }
};

const nextSteps = (out, tag) => {
  say('\nNext (docs/RELEASING.md):');
  say(`  node scripts/release/verify.mjs --dir ${out} --files devnet`);
  say(`  (cd dapp && ./deploy.sh devnet --release ${out})`);
  say(`  (cd dapp && ./deploy.sh mainnet --release ${out})`);
  say(`  gh release create ${tag} --repo ${REPOSITORY} --title ${tag} --notes-file ${join(out, 'notes.txt')} --verify-tag \\`);
  say(`    ${join(out, 'release.json')} ${join(out, 'release.json.sig')}`);
  say('  node scripts/release/verify.mjs');
};

/** One more signature on a release folder: the first or a second owner's. */
const sign = async (dir, options) => {
  const folder = resolve(dir);
  const bytes = readFileSync(join(folder, 'release.json'));
  const manifest = parseManifest(bytes);
  const keys = keysAt(resolve(options.repo ?? REPO), manifest.commit);
  const sigFile = join(folder, 'release.json.sig');
  const lines = existsSync(sigFile) ? parseSignatures(readFileSync(sigFile, 'utf8')) : [];
  if (lines.length) {
    const report = new Report();
    if (!checkRelease(report, { bytes, sig: readFileSync(sigFile, 'utf8') }, keys)) {
      throw new Error(`the signatures already there do not hold: ${report.findings.find((f) => f.kind === 'different')?.text}`);
    }
  }
  // What is signed is what is in the folder.
  if (existsSync(join(folder, 'site'))) {
    const report = new Report();
    for (const network of NETWORK_ORDER) checkFolder(report, manifest, network, join(folder, 'site', network), { bytes, sig: '' });
    if (report.status) throw new Error(`the folder's sites are not the manifest's: ${report.findings.find((f) => f.kind === 'different')?.text}`);
  }
  // The first signature, like a build's, needs CI's list for the same commit to agree.
  const listHash = sha256(fileList(Object.fromEntries(NETWORK_ORDER.map((n) => [n, manifest.sites[n].files]))));
  if (options.ci && options.ci !== listHash) throw new Error(`CI printed ${options.ci} for this commit's files, the release lists ${listHash}: the two builders disagree`);
  if (!lines.length && !options.ci) throw new Error("--ci <sha256>: the first signature needs the sha256 CI printed for this commit's files");
  const keyText = loadKeyFile(resolve(options.key ?? DEFAULT_KEY_FILE));
  const clear = publicKeyInTheClear(keyText);
  if (clear && lines.some((line) => line.keyId === keyId(clear))) throw new Error('this key has signed this release already');
  say(`${manifest.tag} (${manifest.commit.slice(0, 7)}), release ${manifest.sequence}, ${lines.length} signature${lines.length === 1 ? '' : 's'} so far.`);
  const key = await unlock(keyText, keys);
  if (lines.some((line) => line.keyId === keyId(key))) throw new Error('this key has signed this release already');
  const line = signatureLine(bytes, key);
  const [, id, signature] = line.split(' ');
  const text = formatSignatures([...lines, { keyId: id, signature }]);
  const report = new Report();
  if (!checkRelease(report, { bytes, sig: text }, keys)) throw new Error('the new signature does not verify');
  writeFileSync(`${sigFile}.new`, text);
  renameSync(`${sigFile}.new`, sigFile);
  say(`Signed by ${keyFingerprint(key)}: ${lines.length + 1} signature${lines.length ? 's' : ''}.`);
  nextSteps(folder, manifest.tag);
};

/** What CI prints: every file of both builds and the sha256 of that list. */
const list = (folder) => {
  // What the release would refuse in a build (a file the server would not send as what it is, a page naming a
  // file the build lacks), CI refuses here first, by the nginx file of the same commit.
  const nginxText = readFileSync(join(REPO, 'scripts', 'server', 'nginx-mvxvest.io.conf'), 'utf8');
  for (const network of NETWORK_ORDER) describeSite(network, join(folder, network), nginxText);
  const sites = Object.fromEntries(NETWORK_ORDER.map((network) => [network, hashTree(join(folder, network))]));
  const text = fileList(sites);
  process.stdout.write(text);
  say(`site files sha256: ${sha256(text)}  (${text.split('\n').length - 1} files, both sites)`);
};

/**
 * The owners' note (the trust root, docs/RELEASING.md): an action of the
 * multisig that sends 0 EGLD to a wallet with the data mvxvest-release-keys@<key id>.
 * This prints the proposal; a board member sends it from their own wallet.
 */
export const anchorProposal = ({ keys, owner, to }) => {
  if (!keys.length || keys.length > 4) throw new Error('a note names 1 to 4 release keys');
  const recipient = addressBytes(to);
  if (recipient.subarray(0, 8).equals(Buffer.alloc(8))) throw new Error(`${to} is a contract: the note goes to a wallet, where nothing runs`);
  addressBytes(owner);
  const ids = keys.map(keyId);
  const note = [ANCHOR_NOTE, ...ids].join('@');
  const data = ['proposeTransferExecute', recipient.toString('hex'), '', Buffer.from(ANCHOR_NOTE).toString('hex'), ...ids].join('@');
  return { ids, note, data };
};

const anchor = (to, network) => {
  if (!(network in NETWORKS)) throw new Error(`--network is one of ${Object.keys(NETWORKS).join(', ')}`);
  const keys = readPublicKeys(readFileSync(join(REPO, 'release-key.pub'), 'utf8'));
  const { owner } = configFacts(readFileSync(join(REPO, 'dapp', 'src', 'config', `config.${network}.ts`), 'utf8'), network);
  const { note, data } = anchorProposal({ keys, owner, to });
  say(`The owners' note names the release key${keys.length > 1 ? 's' : ''} of release-key.pub:`);
  for (const key of keys) say(`  ${keyFingerprint(key)}`);
  say(`\nIt is an action of the ${network} owners' multisig ${owner}:`);
  say(`  send 0 EGLD to ${to} with the data ${note}`);
  say(`\nA board member proposes it from their own wallet:`);
  say(`  to:     ${owner}`);
  say('  amount: 0 EGLD');
  say(`  data:   ${data}`);
  say(`  gas:    ${network === 'devnet' ? 'what the wallet simulates, times 1.5 at most' : '1.5 times what the devnet rehearsal\'s proposal used, at most'}`);
  say('\nThen a second member signs it in mvxsafe.io, after checking on its card the recipient, 0 EGLD and the data');
  say('above. Then any member performs it. Check that the multisig is the contract\'s owner on the explorer.');
  if (network === 'mainnet') say('Last, add the perform\'s transaction hash to scripts/release/anchors.json in a pull request (docs/RELEASING.md).');
};

const main = async () => {
  const [command, ...rest] = process.argv.slice(2);
  const option = (name) => {
    const at = rest.indexOf(name);
    return at >= 0 ? rest[at + 1] : undefined;
  };
  const flag = (name) => rest.includes(name);
  if (command === 'build' && rest[0] && !rest[0].startsWith('--')) {
    await build(rest[0], {
      notes: option('--notes'),
      key: option('--key'),
      out: option('--out'),
      repo: option('--repo'),
      previous: option('--previous'),
      first: flag('--first'),
      ci: option('--ci'),
      unsigned: flag('--unsigned'),
      skipTests: flag('--skip-tests'),
      skipAudit: flag('--skip-audit')
    });
  } else if (command === 'sign' && rest[0] && !rest[0].startsWith('--')) {
    await sign(rest[0], { key: option('--key'), repo: option('--repo'), ci: option('--ci') });
  } else if (command === 'site' && NETWORK_ORDER.includes(rest[0]) && option('--commit') && option('--out')) {
    buildOne(rest[0], { commit: option('--commit'), out: resolve(option('--out')) });
  } else if (command === 'facts' && NETWORK_ORDER.includes(rest[0]) && rest.length === 1) {
    console.log(JSON.stringify(configFacts(readFileSync(join(REPO, 'dapp', 'src', 'config', `config.${rest[0]}.ts`), 'utf8'), rest[0])));
  } else if (command === 'list' && rest[0]) {
    list(rest[0]);
  } else if (command === 'describe' && NETWORK_ORDER.includes(rest[0]) && rest[1] && rest.length === 2) {
    // deploy.sh, for a build made in the shell (UNSANDBOXED): what the release would refuse, by this commit's nginx file.
    describeSite(rest[0], resolve(rest[1]), readFileSync(join(REPO, 'scripts', 'server', 'nginx-mvxvest.io.conf'), 'utf8'));
    say(`${rest[0]}: the server sends every file of ${rest[1]} as what it is; the page names only files of it`);
  } else if (command === 'anchor' && rest[0] && !rest[0].startsWith('--')) {
    anchor(rest[0], option('--network') ?? 'mainnet');
  } else {
    say('node scripts/release/release.mjs build <version> --notes <file> --ci <sha256> [--previous <dir> | --first] [--key <file>] [--out <dir>] [--repo <clone>] [--unsigned [--skip-tests] [--skip-audit]]');
    say('node scripts/release/release.mjs sign <dir> [--ci <sha256>] [--key <file>] [--repo <clone>]');
    say('node scripts/release/release.mjs site <devnet|mainnet> --commit <sha> --out <dir>   (deploy.sh, a deploy that is no release)');
    say('node scripts/release/release.mjs facts <devnet|mainnet>   (the contract facts of the config, as JSON)');
    say('node scripts/release/release.mjs describe <devnet|mainnet> <folder>   (deploy.sh, a build made in the shell)');
    say('node scripts/release/release.mjs list <folder>');
    say('node scripts/release/release.mjs anchor <erd1 wallet> [--network devnet]');
    process.exit(2);
  }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`REFUSING: ${error?.message ?? error}`);
    process.exit(1);
  });
}
