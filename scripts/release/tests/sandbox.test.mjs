// What the packages' code can reach while a release is built (scripts/release/sandbox.sh).
//
// The build ran under `unshare -rn`: no network, but the maintainer's whole home, the release key's file in it, and
// the terminal that is asked for the passphrase a moment later.
//
// It needs a Linux where a user may make namespaces, as a release does. Elsewhere it is skipped, unless
// MVXVEST_SANDBOX_REQUIRED=1 (CI) says that it must run.
//
//   node --test scripts/release/tests/*.test.mjs

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { sandboxed } from '../release.mjs';

const works = spawnSync('unshare', ['-rn', 'true'], { stdio: 'ignore' }).status === 0;
const skip = !works && process.env.MVXVEST_SANDBOX_REQUIRED !== '1' && 'no namespaces here';

describe('the sandbox of the release build', { skip }, () => {
  let work;
  let secret;
  let home;
  before(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'mvxvest-sandbox-')));
    for (const name of ['root', 'dapp', 'src']) mkdirSync(join(work, name));
    writeFileSync(join(work, 'src', 'file.txt'), 'the source\n');
    // Beside the folders that are shown, and in the user's home.
    secret = join(work, 'secret.pem');
    writeFileSync(secret, 'a stand-in key\n');
    home = mkdtempSync(join(homedir(), '.mvxvest-sandbox-test-'));
    writeFileSync(join(home, 'key.pem'), 'a stand-in key\n');
  });
  const cleanUp = () => {
    for (const folder of [work, home]) if (folder) rmSync(folder, { recursive: true, force: true });
  };
  after(cleanUp);
  // Interrupted, `after` does not run, and one of the folders is in the user's home.
  const interrupted = () => {
    cleanUp();
    process.exit(130);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, interrupted);

  const run = (script, input) => {
    const [file, args] = sandboxed('bash', ['-c', script], { root: join(work, 'root'), ro: [join(work, 'src')], rw: [join(work, 'dapp')] });
    const done = spawnSync(file, args, { cwd: join(work, 'dapp'), encoding: 'utf8', input, env: { PATH: '/usr/bin:/bin', HOME: join(work, 'dapp') } });
    return { code: done.status, out: done.stdout, err: done.stderr };
  };

  it('runs a command in its folder, which it can write, and passes on its exit code (the control)', () => {
    const r = run(`pwd; cat ${work}/src/file.txt; echo built > out.txt; exit 7`);
    assert.equal(r.out, `${work}/dapp\nthe source\n`, r.err);
    assert.equal(r.code, 7);
    assert.equal(readFileSync(join(work, 'dapp', 'out.txt'), 'utf8'), 'built\n');
  });

  it('shows no file of the user', () => {
    for (const path of [secret, join(home, 'key.pem')]) {
      assert.ok(existsSync(path));
      const r = run(`cat '${path}' 2>&1`);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /No such file/);
    }
    // Nor the folders where agents keep their sockets.
    assert.equal(run('ls -d /run /var /old /root/.ssh /tmp/ssh-* 2>/dev/null; true').out, '');
  });

  it('leaves what is shown read only as it is, and cannot make it writable or unmount it', () => {
    for (const script of [
      `echo x > ${work}/src/file.txt`,
      `echo x > ${work}/src/new.txt`,
      'echo x > /usr/bin/new',
      'echo x > /etc/passwd',
      `mount -o remount,bind,rw ${work}/src`,
      `umount ${work}/src`,
      `unshare -Urm bash -c 'mount -o remount,bind,rw ${work}/src && echo x > ${work}/src/new.txt'`,
      `unshare -Urm bash -c 'umount ${work}/src'`
    ]) {
      assert.notEqual(run(script).code, 0, script);
    }
    assert.equal(readFileSync(join(work, 'src', 'file.txt'), 'utf8'), 'the source\n');
    assert.ok(!existsSync(join(work, 'src', 'new.txt')));
  });

  it('makes a mount below a shown folder read only too, or does not start', () => {
    // In namespaces of the test's own, where it may mount: a writable tmpfs in the folder, a space in its name.
    const inner = join(work, 'src', 'a mount');
    mkdirSync(inner, { recursive: true });
    const [file, args] = sandboxed('bash', ['-c', `test -d '${inner}' && ! touch '${inner}/x' 2>/dev/null && echo refused`], { root: join(work, 'root'), ro: [join(work, 'src')], rw: [join(work, 'dapp')] });
    const start = (path) =>
      spawnSync('unshare', ['-Urm', 'bash', '-c', `mount -t tmpfs tmpfs '${inner}' && cd '${join(work, 'dapp')}' && "$@"`, 'test', file, ...args], { encoding: 'utf8', env: { PATH: path, HOME: work } });
    const good = start('/usr/bin:/bin');
    assert.equal(good.stdout, 'refused\n', good.stderr);
    // A findmnt that fails.
    const bin = join(work, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'findmnt'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const bad = start(`${bin}:/usr/bin:/bin`);
    assert.notEqual(bad.status, 0);
    assert.equal(bad.stdout, '');
  });

  it('has no network and sees no process but its own', async () => {
    // A server of this machine: outside it answers (the control), in there it does not.
    const server = createServer((socket) => socket.end());
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const connect = `exec 3<>/dev/tcp/127.0.0.1/${server.address().port}`;
    const outside = spawn('bash', ['-c', connect], { stdio: 'ignore' });
    assert.equal(await new Promise((done) => outside.on('close', done)), 0);
    assert.notEqual(run(connect).code, 0);
    server.close();
    assert.equal(run('tail -n +2 /proc/net/route | wc -l').out.trim(), '0');
    const seen = run('cat /proc/[0-9]*/cmdline | tr "\\0" " "').out;
    assert.doesNotMatch(seen, /node/);
  });

  it('holds no capability', () => {
    assert.match(run('grep -E "^Cap(Inh|Prm|Eff|Bnd)" /proc/self/status | sort -u -k2,2').out, /^Cap\w+:\t0+\n$/);
  });

  it('hands over neither the terminal nor what is typed, and leaves no process behind', async () => {
    const r = run('read -r line; echo "read:$line"; for f in 0 1 2; do test -t $f && echo "terminal $f"; done; (setsid sleep 60 >/dev/null 2>&1 &) ; true', 'a passphrase\n');
    assert.equal(r.out, 'read:\n', r.err);
    // The namespace's processes are gone when the step is over.
    const left = spawnSync('sh', ['-c', 'cat /proc/[0-9]*/cmdline 2>/dev/null | tr "\\0" " "'], { encoding: 'utf8' }).stdout;
    assert.doesNotMatch(left, /sleep 60/);
  });

  it('ends when the step is interrupted', async () => {
    const [file, args] = sandboxed('sleep', ['61'], { root: join(work, 'root'), ro: [], rw: [join(work, 'dapp')] });
    const child = spawn(file, args, { cwd: join(work, 'dapp'), stdio: 'ignore', detached: true });
    await new Promise((done) => setTimeout(done, 700));
    process.kill(-child.pid, 'SIGTERM');
    await new Promise((done) => setTimeout(done, 700));
    assert.doesNotMatch(spawnSync('sh', ['-c', 'cat /proc/[0-9]*/cmdline 2>/dev/null | tr "\\0" " "'], { encoding: 'utf8' }).stdout, /sleep 61/);
  });
});
