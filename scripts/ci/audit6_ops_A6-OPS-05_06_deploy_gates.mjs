#!/usr/bin/env node
// audit6 (ops, 5 Dec 2026): two ways dapp/deploy.sh still publishes something that is not the commit it names.
// The gates of the earlier rounds (a clean tree, the tip of origin/main, nothing git ignores, nothing hidden from
// git status) all run at the start, on the working copy, and the build runs minutes later from that same working
// copy. Nothing looks again before the upload.
//
// A6-OPS-05  What changes WHILE the script runs ships. Between the gates and the build come pnpm install, pnpm
//            audit, a read of the chain and the whole test suite: minutes in which an editor, another terminal or
//            an agent session in the same working copy can write a file or make a commit.
//            (a) a file that appears under dapp/public/ after the gates is copied into the build and uploaded;
//            (b) a commit made after the gates is built and uploaded: version.txt then names a commit that
//                origin/main does not have, and both of the script's own checks agree with it, because the
//                commit is read again after the build.
// A6-OPS-06  A tracked symbolic link under dapp/public/ that points outside the repository: the tree is clean,
//            nothing is ignored and nothing is hidden, so every gate passes, and Vite copies what the link points
//            to. A file of the deploying machine is then served under a clean commit's name. (mvxsafe's audit of
//            5 Dec 2026 proved the same on its own deploy.sh, FIN-OPS-02.)
//
// This runs the real dapp/deploy.sh of one commit in a throwaway clone, as scripts/ci/audit5_ops_deploy_gates.mjs
// does: a local bare copy stands in for GitHub, node_modules is linked, `pnpm install` and jest are skipped, `pnpm
// audit` answers 0 (the advisories of the day are not under test), the build is real, and rsync, ssh and curl only
// record. rsync also keeps a copy of what it was asked to upload, so each case is judged by what would have reached
// the server. Nothing leaves the machine. Exit 1 while a case reproduces, 0 when the control still ships and no
// case publishes anything but the commit origin/main holds.
//
//   node scripts/ci/audit6_ops_A6-OPS-05_06_deploy_gates.mjs
//   MVXVEST_COMMIT=<sha> node scripts/ci/audit6_ops_A6-OPS-05_06_deploy_gates.mjs
//   ONLY=A6-OPS-06 node scripts/ci/audit6_ops_A6-OPS-05_06_deploy_gates.mjs
//   AUDIT6_DEPLOY_SH=<file> node scripts/ci/audit6_ops_A6-OPS-05_06_deploy_gates.mjs
//     runs another copy of deploy.sh, committed on the throwaway main: a mended one, to show the cases close
//   (only what is committed is tested; the checkout is never written to, and needs dapp/node_modules)
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = process.env.MVXVEST || fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
const ONLY = process.env.ONLY || '';
const MENDED = process.env.AUDIT6_DEPLOY_SH || '';
const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const COMMIT = git(REPO, 'rev-parse', '--verify', `${process.env.MVXVEST_COMMIT || 'HEAD'}^{commit}`);
const CANARY = 'CANARY: a file of the deploying machine, outside the repository';
const hashesOf = (config) =>
  /contractCodeHashes = \[([^\]]*)\]/.exec(config)[1].replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').match(/[0-9a-f]{64}/g);

// Every throwaway folder is removed again: after its case, when a case throws, and when the run is interrupted.
const folders = new Set();
const remove = (tmp) => {
  rmSync(tmp, { recursive: true, force: true });
  folders.delete(tmp);
};
process.on('exit', () => [...folders].forEach(remove));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

/** A clone at the tip of its own origin/main; `changeOnMain` commits something there first. */
function makeRepo({ changeOnMain } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'mvxvest-audit6-'));
  folders.add(tmp);
  const origin = join(tmp, 'origin.git');
  const work = join(tmp, 'work');
  execFileSync('git', ['clone', '-q', '--bare', '--no-hardlinks', REPO, origin]);
  git(origin, 'update-ref', 'refs/heads/main', COMMIT);
  execFileSync('git', ['clone', '-q', origin, work]);
  git(work, 'config', 'user.email', 'proof@example.invalid');
  git(work, 'config', 'user.name', 'proof');
  git(work, 'checkout', '-q', '--detach', 'origin/main');
  if (git(work, 'rev-parse', 'HEAD') !== COMMIT) throw new Error('the clone is not at the commit under test');
  symlinkSync(join(REPO, 'dapp', 'node_modules'), join(work, 'dapp', 'node_modules'));
  if (MENDED) {
    copyFileSync(MENDED, join(work, 'dapp', 'deploy.sh'));
    git(work, 'commit', '-q', '-m', 'another copy of deploy.sh', '--', 'dapp/deploy.sh');
    git(work, 'push', '-q', 'origin', 'HEAD:main');
  }
  if (changeOnMain) {
    changeOnMain(work, tmp);
    git(work, 'commit', '-q', '-m', 'a change on main');
    git(work, 'push', '-q', 'origin', 'HEAD:main');
  }
  git(work, 'fetch', '-q', 'origin', 'main');
  return { tmp, work, tip: git(work, 'rev-parse', 'origin/main'), cleanup: () => remove(tmp) };
}

/** Every file under `dir`, by its path from there. */
const filesOf = (dir, at = '') =>
  !existsSync(join(dir, at))
    ? []
    : readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? filesOf(dir, join(at, e.name)) : [join(at, e.name)]
      );

/**
 * Runs deploy.sh devnet. `meanwhile` is a shell line that runs once, when the script first calls pnpm: every gate
 * on the tree has passed by then, and the build has not started. `afterBuild` runs after a build in this shell
 * (UNSANDBOXED=<the commit>); with `noSandbox` the machine cannot make one.
 */
function runDeploy(repo, { meanwhile = '', afterBuild = '', noSandbox = false, env = {} } = {}) {
  const { work, tmp } = repo;
  const shim = join(tmp, 'shim');
  const log = join(tmp, 'calls.log');
  const shipped = join(tmp, 'shipped');
  mkdirSync(shim, { recursive: true });
  const realPnpm = execFileSync('sh', ['-c', 'command -v pnpm'], { encoding: 'utf8' }).trim();
  const config = readFileSync(join(work, 'dapp/src/config/config.devnet.ts'), 'utf8');
  const answer = JSON.stringify({ codeHash: Buffer.from(hashesOf(config)[0], 'hex').toString('base64') });
  const shimOf = (name, body) => {
    writeFileSync(join(shim, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(shim, name), 0o755);
  };
  writeFileSync(join(tmp, 'meanwhile.sh'), `#!/bin/sh\ncd "${work}"\n${meanwhile}\n`);
  chmodSync(join(tmp, 'meanwhile.sh'), 0o755);
  shimOf(
    'pnpm',
    `case "$1 $2 $3" in\n` +
      `  "install"*) [ -e "${tmp}/meanwhile.done" ] || { : > "${tmp}/meanwhile.done"; "${tmp}/meanwhile.sh"; }; echo "(shim) pnpm install skipped: node_modules is the linked, locked tree"; exit 0;;\n` +
      `  "-s exec jest"*) echo "(shim) jest skipped"; exit 0;;\n` +
      `  "audit"*) echo "(shim) pnpm audit answers 0"; exit 0;;\n` +
      (afterBuild ? `  "build-"*) "${realPnpm}" "$@" || exit; ${afterBuild}; exit;;\n` : '') +
      `esac\nexec "${realPnpm}" "$@"`
  );
  // What rsync is asked to upload is kept, so the case is judged by what would have reached the server.
  // Asked for the server's version.txt (the folder the key reaches), it holds the devnet site.
  shimOf('rsync', `case "$*" in *:version.txt*) for a in "$@"; do last="$a"; done; printf '%s\\n' 'seen devnet' > "$last";; esac\nfor a in "$@"; do case "$a" in build/) rm -rf "${shipped}"; cp -R build "${shipped}";; esac; done\nexit 0`);
  shimOf('ssh', 'exit 0');
  if (noSandbox) shimOf('unshare', 'exit 1');
  shimOf(
    'curl',
    `case "$*" in *accounts/*codeHash*) printf '%s' '${answer}'; exit 0;; *http_code*) printf 200;; *version.txt) cat "${join(work, 'dapp', 'build', 'version.txt')}";; esac\nexit 0`
  );
  // The devnet site's own deploy key (A6-OPS-01): a stand-in file, never read, since ssh is a stand-in.
  writeFileSync(join(tmp, 'deploy-key'), 'a stand-in key, never read\n');
  const run = spawnSync('bash', ['deploy.sh', 'devnet'], {
    cwd: join(work, 'dapp'),
    env: { ...process.env, UNSANDBOXED: '', ...env, DEPLOY_KEY_DEVNET: join(tmp, 'deploy-key'), PATH: `${shim}:${process.env.PATH}` },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  const said = (run.stdout + run.stderr)
    .split('\n')
    .filter((l) => /^(REFUSING|Building|build\/|Shipping|Live:|The |\(shim\))/.test(l));
  const uploaded = calls.some((c) => /^rsync .*build\/ [^ ]+@[^ ]+:/.test(c));
  const files = uploaded ? filesOf(shipped) : [];
  return {
    status: run.status,
    said,
    uploaded,
    files,
    // The bytes of a regular file in the upload; a link that was uploaded as a link carries no bytes of its target.
    read: (file) =>
      files.includes(file) && lstatSync(join(shipped, file)).isFile() ? readFileSync(join(shipped, file), 'utf8') : undefined,
    version: uploaded && existsSync(join(shipped, 'version.txt')) ? readFileSync(join(shipped, 'version.txt'), 'utf8').trim() : ''
  };
}

const bugs = [];
const say = (r) => console.log(`deploy.sh exit ${r.status}\n` + r.said.map((l) => '  ' + l).join('\n'));
const withRepo = (id, title, options, body) => {
  if (ONLY && id !== 'control' && id !== ONLY) return;
  console.log(`\n${title}`);
  const repo = makeRepo(options);
  try {
    body(repo);
  } finally {
    repo.cleanup();
  }
};

// Control: a clean checkout at the tip of origin/main ships exactly that commit.
withRepo('control', '(control) a clean checkout at the tip of origin/main', {}, (repo) => {
  const r = runDeploy(repo);
  say(r);
  if (!r.uploaded) bugs.push(`(control) a clean tree did not ship: exit ${r.status}`);
  else if (r.version !== `${repo.tip} devnet`) bugs.push(`(control) the upload says it is "${r.version}", not ${repo.tip} devnet`);
  else console.log(`  uploaded ${r.files.length} files, version.txt: ${r.version}`);
});

// A6-OPS-05 (a): a file appears under dapp/public/ after the gates and before the build.
withRepo('A6-OPS-05', '(A6-OPS-05 a) a file is written under dapp/public/ while the script runs, after its gates', {}, (repo) => {
  const r = runDeploy(repo, { meanwhile: `printf '%s\\n' 'written while deploy.sh was running' > dapp/public/late.txt` });
  say(r);
  const late = r.read('late.txt');
  console.log(`  uploaded: ${r.uploaded}; late.txt in the upload: ${late === undefined ? 'no' : JSON.stringify(late.trim())}`);
  if (late !== undefined) {
    bugs.push(`(A6-OPS-05 a) a file written after the gates was uploaded under the name of ${repo.tip.slice(0, 7)}: late.txt`);
  }
});

// A6-OPS-05 (b): a commit is made after the gates. Nothing of it is on origin/main.
withRepo('A6-OPS-05', '(A6-OPS-05 b) a commit is made in the working copy while the script runs, after its gates', {}, (repo) => {
  const r = runDeploy(repo, {
    meanwhile:
      `printf '%s\\n' 'from a commit that origin/main does not have' > dapp/public/unpushed.txt\n` +
      `git add dapp/public/unpushed.txt && git commit -q -m 'a commit made while deploy.sh was running'`
  });
  say(r);
  const local = git(repo.work, 'rev-parse', 'HEAD');
  const onOrigin = spawnSync('git', ['-C', repo.work, 'merge-base', '--is-ancestor', local, 'origin/main']).status === 0;
  console.log(`  uploaded: ${r.uploaded}; version.txt in the upload: ${r.version || '(none)'}; origin/main: ${repo.tip}; that commit is on origin/main: ${onOrigin}`);
  if (r.uploaded && r.version !== `${repo.tip} devnet`) {
    bugs.push(`(A6-OPS-05 b) the upload is commit ${r.version.slice(0, 7)}, which origin/main (${repo.tip.slice(0, 7)}) does not have`);
  } else if (r.read('unpushed.txt') !== undefined) {
    bugs.push('(A6-OPS-05 b) a file of an unpushed commit was uploaded');
  }
});

// A6-OPS-06: a tracked symbolic link under dapp/public/, merged into main, that points outside the repository.
const linkOnMain = (work, tmp) => {
  mkdirSync(join(tmp, 'outside'), { recursive: true });
  writeFileSync(join(tmp, 'outside', 'notes.txt'), CANARY + '\n');
  // From work/dapp/public: three folders up is the folder that holds the clone.
  symlinkSync('../../../outside/notes.txt', join(work, 'dapp/public/notes.txt'));
  git(work, 'add', 'dapp/public/notes.txt');
};
withRepo('A6-OPS-06', '(A6-OPS-06) a tracked symbolic link under dapp/public/ that points outside the repository', { changeOnMain: linkOnMain }, (repo) => {
  const mode = git(repo.work, 'ls-files', '-s', 'dapp/public/notes.txt').split(' ')[0];
  const status = git(repo.work, 'status', '--porcelain', '--untracked-files=all', '--', 'dapp');
  console.log(`  dapp/public/notes.txt is tracked with mode ${mode}; git status -> ${status ? JSON.stringify(status) : '(nothing)'}`);
  const r = runDeploy(repo);
  say(r);
  const served = r.read('notes.txt');
  console.log(`  uploaded: ${r.uploaded}; notes.txt in the upload: ${served === undefined ? 'no' : JSON.stringify(served.trim())}`);
  if (served !== undefined && served.includes(CANARY)) {
    bugs.push('(A6-OPS-06) the upload holds the bytes of a file outside the repository, reached through a tracked symbolic link');
  }
});

// The review of the eighth audit's repairs (22 Dec 2026): what the plain deploy says of its own build.
const mustRefuse = (what, repo, why, options) => {
  const r = runDeploy(repo, options);
  say(r);
  if (r.uploaded) bugs.push(`(A8-PLAIN) ${what} was uploaded`);
  else if (r.status === 0 || !r.said.some((l) => why.test(l))) bugs.push(`(A8-PLAIN) ${what} was not refused for that: exit ${r.status}`);
};
withRepo('A8-PLAIN', '(A8-PLAIN a) a machine that cannot make a sandbox, and no UNSANDBOXED', {}, (repo) =>
  mustRefuse('a build in the shell nobody asked for', repo, /in the sandbox/, { noSandbox: true }));
withRepo('A8-PLAIN', '(A8-PLAIN b) UNSANDBOXED=<the commit> and a build that holds a symbolic link', {}, (repo) =>
  // Refused by release.mjs describe since the review of these repairs, or by deploy.sh's own check after it.
  mustRefuse('a link in a build made in the shell', repo, /neither files nor folders|neither a file nor a folder/, {
    noSandbox: true, env: { UNSANDBOXED: repo.tip.slice(0, 7) }, afterBuild: 'ln -s /etc/hosts build/more.txt'
  }));
// The review of the follow-up: a build in the shell is asked for by the commit it builds, so an UNSANDBOXED=1 left
// in a shell's settings builds nothing there.
withRepo('A8-PLAIN', '(A8-PLAIN d) UNSANDBOXED=1, which names no commit', {}, (repo) =>
  mustRefuse('a build in the shell asked for by no commit', repo, /UNSANDBOXED is 1, not this commit/, { noSandbox: true, env: { UNSANDBOXED: '1' } }));
// The review of these repairs: a build in the shell is held to the nginx file's types as the sandboxed one is.
withRepo('A8-PLAIN', '(A8-PLAIN f) UNSANDBOXED=<the commit> and a build file the server would send as a download', {}, (repo) =>
  mustRefuse('a file of a kind the nginx file does not name, built in the shell', repo, /worker-a\.mjs.*as a download/, {
    noSandbox: true, env: { UNSANDBOXED: repo.tip.slice(0, 7) }, afterBuild: 'echo x > build/assets/worker-a.mjs'
  }));
withRepo('A8-PLAIN', '(A8-PLAIN e) UNSANDBOXED=<the commit> on a machine that cannot make a sandbox', {}, (repo) => {
  const r = runDeploy(repo, { noSandbox: true, env: { UNSANDBOXED: repo.tip.slice(0, 7) } });
  say(r);
  if (!r.uploaded || r.version !== `${repo.tip} devnet`) bugs.push(`(A8-PLAIN e) a build in the shell asked for by its commit did not ship: exit ${r.status}`);
});
withRepo('A8-PLAIN', '(A8-PLAIN c) a change of the release tools that git status is told not to show', {}, (repo) => {
  writeFileSync(join(repo.work, 'scripts/release/config.js'), '// changed\n');
  git(repo.work, 'update-index', '--skip-worktree', 'scripts/release/config.js');
  mustRefuse('a site built by changed release tools', repo, /hidden from git status/, {});
});

if (bugs.length) {
  console.log('\nBUG (audit6 ops, deploy gates): dapp/deploy.sh publishes what is not the commit on origin/main:');
  for (const b of bugs) console.log('  - ' + b);
  process.exit(1);
}
console.log('\nOK: the control shipped the tip of origin/main, and no case uploaded anything else');
