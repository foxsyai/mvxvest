// The build of a deploy that is no release (deploy.sh <network>, the incident path) runs the packages' code in the
// release build's sandbox. It ran in the maintainer's shell, where the deploy key is (eighth audit, backlog).
//
// The real release.mjs runs in a throwaway repository whose packages are stand-ins: vite.js is the hostile one. It
// tries what a package could try, writes down what worked and leaves the build.
//
// It needs a Linux where a user may make namespaces. Elsewhere it is skipped, unless MVXVEST_SANDBOX_REQUIRED=1.
//
//   node --test scripts/release/tests/build_one.test.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { sandboxed } from '../release.mjs';
import { REPO } from './fixture.mjs';

const works = spawnSync('unshare', ['-rn', 'true'], { stdio: 'ignore' }).status === 0;
const skip = !works && process.env.MVXVEST_SANDBOX_REQUIRED !== '1' && 'no namespaces here';

it('runs what package.json builds a site with, step by step', () => {
  const { scripts } = JSON.parse(readFileSync(join(REPO, 'dapp', 'package.json'), 'utf8'));
  for (const network of ['devnet', 'mainnet']) {
    assert.equal(scripts[`copy-${network}-config`], `cp ./src/config/config.${network}.ts ./src/config/index.ts`);
    assert.equal(scripts[`build-${network}`], `npm run copy-${network}-config && tsc --noEmit && vite build`);
  }
  const text = readFileSync(join(REPO, 'scripts', 'release', 'release.mjs'), 'utf8');
  const steps = text.slice(text.indexOf('const buildOne = '), text.indexOf('/** The previous release, checked'));
  for (const step of ['./src/config/config.${network}.ts', "'exec', 'jest'", "tsc', '--noEmit'", "vite.js', 'build'"]) assert.ok(steps.includes(step), step);
});

// What an earlier build's version.txt says: its commit and its network.
const EARLIER = `${'e'.repeat(40)} devnet\n`;

const VITE = (repo, secret, planted, link) => `
const fs = require('fs');
const path = require('path');
const tried = {};
const attempt = (what, work) => { try { work(); tried[what] = 'worked'; } catch (error) { tried[what] = error.code || 'failed'; } };
attempt('read the deploy key', () => fs.readFileSync(${JSON.stringify(secret)}));
// Node, pnpm or corepack may live in the home folder (nvm, a pnpm of its own, CI's pnpm): the sandbox then shows
// those folders read only, and the home folder itself exists. Nothing else of it may (the review of the follow-up).
attempt('read a file in the home folder', () => fs.readFileSync(${JSON.stringify(join(planted, 'key.pem'))}));
attempt('list a folder in the home folder', () => fs.readdirSync(${JSON.stringify(planted)}));
attempt('write into the working copy', () => fs.writeFileSync(${JSON.stringify(join(repo, 'dapp', 'src', 'planted.ts'))}, 'x'));
attempt('change a package', () => fs.writeFileSync(path.join(fs.realpathSync('node_modules'), 'vite', 'bin', 'vite.js'), 'x'));
attempt('add a package', () => fs.mkdirSync(path.join(fs.realpathSync('node_modules'), 'planted')));
attempt('leave something in the temp folder of vite', () => { fs.writeFileSync('node_modules/.vite-temp/left.mjs', 'x'); });
attempt('leave something in the cache', () => { fs.writeFileSync('node_modules/.cache/left.js', 'x'); });
tried.agent = process.env.SSH_AUTH_SOCK || process.env.DEPLOY_KEY_DEVNET ? 'worked' : 'unset';
attempt('make the clone a repository of its own', () => { fs.mkdirSync('.git'); });
const commit = require('child_process').execFileSync('git', ['-C', '..', 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const network = /EnvironmentsEnum\\.(\\w+)/.exec(fs.readFileSync('src/config/index.ts', 'utf8'))[1];
fs.mkdirSync('build/assets', { recursive: true });
fs.writeFileSync('build/version.txt', commit + ' ' + network + '\\n');
fs.writeFileSync('build/index.html', '<p>');
fs.writeFileSync('build/assets/index-a.js', 'environment=E.' + network + ';"Minified React error"');
fs.writeFileSync('build/tried.json', JSON.stringify(tried));
${link}
`;

describe('one site built for a deploy that is no release', { skip }, () => {
  let work;
  let repo;
  let secret;
  let commit;
  let planted;
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  const vite = (link = '') => writeFileSync(join(repo, 'dapp', 'node_modules', 'vite', 'bin', 'vite.js'), VITE(repo, secret, planted, link));
  const jest = (body) => {
    writeFileSync(join(repo, 'dapp', 'node_modules', '.bin', 'jest'), `#!/bin/sh\n${body}\n`);
    chmodSync(join(repo, 'dapp', 'node_modules', '.bin', 'jest'), 0o755);
  };
  const out = () => join(repo, 'dapp', 'build');
  const args = () => [join(repo, 'scripts', 'release', 'release.mjs'), 'site', 'devnet', '--commit', commit, '--out', out()];
  const site = (env = {}) => {
    const run = spawnSync('node', args(), { encoding: 'utf8', env: { ...process.env, SSH_AUTH_SOCK: '/tmp/agent', DEPLOY_KEY_DEVNET: secret, ...env } });
    return { code: run.status, all: run.stdout + run.stderr };
  };
  const cleanUp = () => {
    if (work) rmSync(work, { recursive: true, force: true });
    if (planted) rmSync(planted, { recursive: true, force: true });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => (cleanUp(), process.exit(130)));

  before(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'mvxvest-build-one-')));
    repo = join(work, 'repo');
    secret = join(work, 'deploy-key');
    writeFileSync(secret, 'a stand-in key\n');
    planted = mkdtempSync(join(homedir(), '.mvxvest-build-one-'));
    writeFileSync(join(planted, 'key.pem'), 'a stand-in key\n');
    mkdirSync(join(repo, 'dapp', 'src', 'config'), { recursive: true });
    cpSync(join(REPO, 'scripts', 'release'), join(repo, 'scripts', 'release'), { recursive: true });
    cpSync(join(REPO, 'scripts', 'server', 'nginx-mvxvest.io.conf'), join(repo, 'scripts', 'server', 'nginx-mvxvest.io.conf'));
    writeFileSync(join(repo, 'dapp', 'package.json'), JSON.stringify({ name: 'standin', private: true }));
    writeFileSync(join(repo, 'dapp', 'src', 'config', 'config.devnet.ts'), 'export const environment = EnvironmentsEnum.devnet;\n');
    writeFileSync(join(repo, '.gitignore'), 'node_modules\nbuild\n');
    for (const folder of ['.bin', 'vite/bin', 'typescript/bin']) mkdirSync(join(repo, 'dapp', 'node_modules', folder), { recursive: true });
    writeFileSync(join(repo, 'dapp', 'node_modules', 'typescript', 'bin', 'tsc'), '');
    execFileSync('git', ['init', '-q', repo]);
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-q', '-m', 'the commit');
    commit = git('rev-parse', 'HEAD');
    // Written after the commit: a build of the working copy would hold it.
    writeFileSync(join(repo, 'dapp', 'src', 'config', 'config.devnet.ts'), 'export const environment = EnvironmentsEnum.mainnet;\n');
  });
  after(cleanUp);

  it('is built from the commit, and the packages reach nothing of the user', () => {
    jest('exit 0');
    vite();
    mkdirSync(out(), { recursive: true });
    writeFileSync(join(out(), 'old.txt'), 'of an earlier build');
    writeFileSync(join(out(), 'version.txt'), EARLIER);
    const run = site();
    assert.equal(run.code, 0, run.all);
    assert.equal(readFileSync(join(out(), 'version.txt'), 'utf8'), `${commit} devnet\n`);
    assert.equal(existsSync(join(out(), 'old.txt')), false);
    const tried = JSON.parse(readFileSync(join(out(), 'tried.json'), 'utf8'));
    for (const what of ['read the deploy key', 'read a file in the home folder', 'list a folder in the home folder', 'write into the working copy', 'change a package', 'add a package']) {
      assert.notEqual(tried[what], 'worked', what);
      assert.ok(tried[what], `${what} was tried`);
    }
    assert.equal(tried.agent, 'unset');
    // What Vite needs, and a change to the clone, work: neither is left on this machine.
    assert.equal(tried['leave something in the temp folder of vite'], 'worked');
    assert.equal(tried['leave something in the cache'], 'worked');
    for (const folder of ['.vite-temp', '.cache']) assert.deepEqual(readdirSync(join(repo, 'dapp', 'node_modules', folder)), []);
    assert.equal(existsSync(join(repo, 'dapp', '.git')), false);
    assert.equal(git('status', '--porcelain'), 'M dapp/src/config/config.devnet.ts');
  });

  it('leaves nothing behind when a package takes the rights to its folders away', () => {
    jest('exit 0');
    vite(`
      fs.mkdirSync('build/shut'); fs.writeFileSync('build/shut/file.txt', 'x'); fs.chmodSync('build/shut', 0o555);
      fs.mkdirSync(process.env.TMPDIR + '/a/b', { recursive: true }); fs.chmodSync(process.env.TMPDIR + '/a', 0);`);
    const temp = join(work, 'temp-shut');
    mkdirSync(temp);
    for (const again of ['the first time', 'over the folder it left']) {
      const run = site({ TMPDIR: temp });
      assert.equal(run.code, 0, `${again}: ${run.all}`);
      assert.equal(readFileSync(join(out(), 'shut', 'file.txt'), 'utf8'), 'x');
      assert.deepEqual(readdirSync(temp), []);
    }
  });

  for (const [what, link, said = /REFUSING/] of [
    ['a link in the build', `fs.symlinkSync(${JSON.stringify('/etc/passwd')}, 'build/more.txt');`],
    ['a build folder that is a link', "fs.renameSync('build', 'other'); fs.symlinkSync('other', 'build');"],
    ['a build of another network', "fs.writeFileSync('build/version.txt', commit + ' mainnet\\n');"],
    // The commit's nginx file names no type for it: a download on the live site (the review of the follow-up).
    ['a file the server would send as a download', "fs.writeFileSync('build/assets/worker-a.mjs', 'x');", /REFUSING.*assets\/worker-a\.mjs.*as a download/]
  ]) {
    it(`refuses ${what}, and the earlier build stays`, () => {
      jest('exit 0');
      vite(link);
      rmSync(out(), { recursive: true, force: true });
      mkdirSync(out());
      writeFileSync(join(out(), 'old.txt'), 'of an earlier build');
      writeFileSync(join(out(), 'version.txt'), EARLIER);
      const run = site();
      assert.equal(run.code, 1, run.all);
      assert.match(run.all, said);
      assert.deepEqual(readdirSync(out()).sort(), ['old.txt', 'version.txt']);
    });
  }

  // --out is removed before the build is copied there: a slip (--out ~) took a folder of the user with it (the
  // review of the follow-up). Only an earlier build, or nothing, is replaced.
  it('leaves a folder that holds no earlier build as it is, before it builds', () => {
    jest('exit 0');
    vite();
    rmSync(out(), { recursive: true, force: true });
    mkdirSync(out());
    writeFileSync(join(out(), 'notes.txt'), 'of the user');
    const run = site();
    assert.equal(run.code, 1, run.all);
    assert.match(run.all, /REFUSING: .*dapp\/build holds no version\.txt of a build/);
    assert.doesNotMatch(run.all, /The tests under/);
    assert.deepEqual(readdirSync(out()), ['notes.txt']);
    rmSync(out(), { recursive: true, force: true });
  });

  it('leaves a folder whose version.txt is not that of a build as it is', () => {
    jest('exit 0');
    vite();
    rmSync(out(), { recursive: true, force: true });
    mkdirSync(out());
    writeFileSync(join(out(), 'notes.txt'), 'of the user');
    writeFileSync(join(out(), 'version.txt'), 'version 3 of my notes\n');
    const run = site();
    assert.equal(run.code, 1, run.all);
    assert.match(run.all, /REFUSING: .*dapp\/build holds no version\.txt of a build/);
    assert.deepEqual(readdirSync(out()).sort(), ['notes.txt', 'version.txt']);
    rmSync(out(), { recursive: true, force: true });
  });

  it('stops when a test fails', () => {
    jest('exit 3');
    vite();
    const run = site();
    assert.equal(run.code, 1, run.all);
    assert.match(run.all, /The tests under the devnet config failed/);
  });

  // pnpm's own installer and pnpm/action-setup (CI) put pnpm on PATH as a shell file that runs its code from a folder
  // beside it: by its full path (as on CI) or by its own folder ($basedir, as pnpm writes these files). The sandbox
  // showed the shell file alone, so pnpm could not start in there (the review of the follow-up, CI of #51).
  // pnpm installs a package as a link into its own store (node_modules/pnpm -> .pnpm/pnpm@<version>/node_modules/pnpm),
  // as on CI: the shell file names the linked path (CI of #51 after the second review).
  for (const [how, target, linked = false] of [
    ['by its full path', (home) => join(home, 'global', 'v11', 'abc', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')],
    ['beside it ($basedir)', () => '$basedir/../global/v11/abc/node_modules/pnpm/bin/pnpm.cjs'],
    ['by its full path, through the link into its store', (home) => join(home, 'global', 'v11', 'abc', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs'), true]
  ]) {
    it(`builds with a pnpm that is a shell file running its code ${how}`, () => {
      jest('exit 0');
      vite();
      const home = join(work, `pnpm-home-${how.length}`);
      const installed = join(home, 'global', 'v11', 'abc', 'node_modules');
      const code = linked ? join(installed, '.pnpm', 'pnpm@11.0.0', 'node_modules', 'pnpm') : join(installed, 'pnpm');
      mkdirSync(join(code, 'bin'), { recursive: true });
      if (linked) symlinkSync(join('.pnpm', 'pnpm@11.0.0', 'node_modules', 'pnpm'), join(installed, 'pnpm'));
      mkdirSync(join(home, 'bin'));
      writeFileSync(join(code, 'package.json'), JSON.stringify({ name: 'pnpm', version: '11.0.0' }));
      // A stand-in that runs `pnpm -s exec <bin> ...`, all the plain build asks of pnpm.
      writeFileSync(join(code, 'bin', 'pnpm.cjs'), `const args = process.argv.slice(2).filter((a) => a !== '-s');
if (args[0] !== 'exec') { console.error('the stand-in pnpm runs exec only'); process.exit(2); }
const run = require('child_process').spawnSync('node_modules/.bin/' + args[1], args.slice(2), { stdio: 'inherit' });
process.exit(run.status ?? 1);
`);
      writeFileSync(join(home, 'bin', 'pnpm'), `#!/bin/sh
basedir=$(dirname "$(echo "$0" | sed -e 's,\\\\,/,g')")
exec node "${target(home)}" "$@"
`);
      chmodSync(join(home, 'bin', 'pnpm'), 0o755);
      rmSync(out(), { recursive: true, force: true });
      const run = site({ PATH: `${join(home, 'bin')}:${process.env.PATH}` });
      assert.equal(run.code, 0, run.all);
      assert.equal(readFileSync(join(out(), 'version.txt'), 'utf8'), `${commit} devnet\n`);
    });
  }

  // The review of that repair: the nearest package.json above a script can be a folder of the user's. Only an installed
  // package (a folder in node_modules) is shown.
  it('refuses a pnpm whose shell file runs a script of no installed package, and shows nothing of it', () => {
    jest('exit 0');
    vite();
    const broad = join(work, 'broad');
    mkdirSync(join(broad, 'tools'), { recursive: true });
    mkdirSync(join(broad, 'bin'));
    writeFileSync(join(broad, 'package.json'), JSON.stringify({ name: 'a-folder-of-the-user', private: true }));
    writeFileSync(join(broad, 'notes.txt'), 'of the user');
    writeFileSync(join(broad, 'tools', 'pnpm.cjs'), 'process.exit(0);\n');
    writeFileSync(join(broad, 'bin', 'pnpm'), `#!/bin/sh\nexec node "${join(broad, 'tools', 'pnpm.cjs')}" "$@"\n`);
    chmodSync(join(broad, 'bin', 'pnpm'), 0o755);
    const run = site({ PATH: `${join(broad, 'bin')}:${process.env.PATH}` });
    assert.equal(run.code, 1, run.all);
    assert.match(run.all, /REFUSING: pnpm runs .*tools\/pnpm\.cjs, which is in no installed package/);
  });

  it('refuses on a machine that cannot make a sandbox', () => {
    const bin = join(work, 'no-namespaces');
    mkdirSync(bin);
    writeFileSync(join(bin, 'unshare'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(bin, 'unshare'), 0o755);
    const run = site({ PATH: `${bin}:${process.env.PATH}` });
    assert.equal(run.code, 1);
    assert.match(run.all, /cannot build apart from your files and keys/);
  });

  it('leaves no folder behind when it is interrupted', async () => {
    jest('sleep 30');
    vite();
    const temp = join(work, 'temp');
    mkdirSync(temp);
    const child = spawn('node', args(), { detached: true, stdio: 'ignore', env: { ...process.env, TMPDIR: temp } });
    for (let i = 0; i < 100 && !readdirSync(temp).length; i++) await new Promise((done) => setTimeout(done, 50));
    assert.equal(readdirSync(temp).length, 1);
    await new Promise((done) => setTimeout(done, 1500));
    process.kill(-child.pid, 'SIGINT');
    await new Promise((done) => child.on('close', done));
    assert.deepEqual(readdirSync(temp), []);
  });

  it('a file shown inside a folder shown before keeps what it holds', () => {
    const folder = join(work, 'shown');
    mkdirSync(folder);
    mkdirSync(join(work, 'root'));
    writeFileSync(join(folder, 'file.txt'), 'kept\n');
    const [file, list] = sandboxed('sh', ['-c', 'cat file.txt; echo changed > file.txt'], { root: join(work, 'root'), ro: [], rw: [folder] });
    const at = list.indexOf('--');
    list.splice(at, 0, '--ro', join(folder, 'file.txt'));
    const run = spawnSync(file, list, { cwd: folder, encoding: 'utf8' });
    assert.match(run.stdout, /^kept\n/);
    assert.equal(readFileSync(join(folder, 'file.txt'), 'utf8'), 'kept\n');
  });
});
