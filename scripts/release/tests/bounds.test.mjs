// What a site answers must not decide how long the check runs or how much it
// holds. A hostile server could send a body with no end, never finish an answer
// or serve a page that keeps the parser busy for hours, and the daily check
// then ended at its job's time limit with no summary (audit of 21 Dec 2026,
// nr 9). Each case must end soon, with a result that is not OK.
//
//   node --test scripts/release/tests/*.test.mjs

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { verifyLive } from '../check.js';
import { NETWORKS, pageNames } from '../manifest.js';
import { REPO, fakeWorld, fixtureManifest, newKey, removeFolder, signRelease, tempFolder } from './fixture.mjs';

const owner = newKey();
const MiB = 1 << 20;

/** The whole check, with `answer(url)` in place of the fake world's answer where it gives one. */
const run = async (answer) => {
  const manifest = fixtureManifest();
  const release = signRelease(manifest, [owner]);
  const { world, fetcher } = fakeWorld(manifest, release);
  const { report } = await verifyLive({
    release,
    keys: [owner.publicKey],
    latest: async () => release,
    fetcher: async (url, init) => answer(url, world) ?? fetcher(url, init)
  });
  return report;
};
const texts = (report, kind, code) => report.findings.filter((f) => f.kind === kind && f.code === code).map((f) => f.text);

/** An answer of 64 MiB, a MiB at a time; `sent` counts what was asked of it. */
const large = (sent, init = {}) => {
  let left = 64;
  return new Response(
    new ReadableStream(
      {
        pull(controller) {
          if (left-- === 0) return controller.close();
          sent.bytes += MiB;
          controller.enqueue(new Uint8Array(MiB).fill(0x20));
        }
      },
      { highWaterMark: 0 }
    ),
    init
  );
};

describe('the size of an answer', () => {
  for (const [what, path, code] of [
    ['a file', '/theme.js', 'file'],
    ['the page', '/', 'route'],
    ['release.json', '/release.json', 'served-release'],
    ['release.json.sig', '/release.json.sig', 'served-release']
  ]) {
    it(`is counted while reading: ${what} far larger than the release's is different, and is not read to its end`, async () => {
      const sent = { bytes: 0 };
      const url = `${NETWORKS.mainnet.site}${path}`;
      const report = await run((asked) => (asked === url ? large(sent) : undefined));
      assert.ok(sent.bytes <= 4 * MiB, `${sent.bytes / MiB} MiB were read`);
      assert.equal(report.status, 1);
      assert.equal(texts(report, 'different', code).length, 1, JSON.stringify(report.findings.filter((f) => f.kind !== 'ok')));
      assert.deepEqual(texts(report, 'unknown', code), []);
    });
  }

  it('is counted for the chain too, where an answer that is too large was not checked', async () => {
    const sent = { bytes: 0 };
    const report = await run((asked) => (asked.startsWith(`${NETWORKS.mainnet.api}/accounts/`) ? large(sent) : undefined));
    assert.ok(sent.bytes <= 8 * MiB, `${sent.bytes / MiB} MiB were read`);
    assert.equal(report.status, 2);
    assert.match(texts(report, 'unknown', 'chain').join(), /larger than/);
  });

  it('does not let a changed page fill the log', async () => {
    const page = Buffer.from('<a href=/x0></a>'.repeat(20000).replace(/x0/g, () => `x${Math.random()}`));
    const report = await run((asked, world) => {
      world.files.mainnet['index.html'] = page;
    });
    assert.equal(report.status, 1);
    assert.ok(texts(report, 'different', 'page-name').length <= 30, `${texts(report, 'different', 'page-name').length} lines`);
    const scripts = await run((asked, world) => {
      world.files.mainnet['index.html'] = Buffer.from('<script></script>'.repeat(20000));
    });
    assert.ok(texts(scripts, 'different', 'page-script')[0].length < 5000);
  });
});

describe('the parser of a page', () => {
  // Half a MiB of each took from half a second to 50 seconds before.
  for (const [what, unit, end = ''] of [
    ['comments never closed', '<!--'],
    ['tags never closed', '<a '],
    ['script tags never closed', '<script'],
    ['scripts never closed', '<script>'],
    ['scripts whose end tag is never closed', '<script></script'],
    ['attributes without a value', ' src=', '>']
  ]) {
    it(`takes a time that grows with the page, not with its square: ${what}`, () => {
      const page = (end ? '<a' : '') + unit.repeat(Math.ceil((MiB / 2) / unit.length)) + end;
      const from = performance.now();
      pageNames(page);
      const took = performance.now() - from;
      assert.ok(took < 400, `${Math.round(took)} ms`);
    });
  }

  it('reads a page as before', () => {
    // What the patterns gave until 21 Dec 2026, kept here to compare with.
    const before = (html) => {
      const text = String(html).replace(/<!--[\s\S]*?-->/g, '');
      const names = new Set();
      for (const match of text.matchAll(/<[a-z][^>]*>/gi)) {
        for (const attr of match[0].matchAll(/\s(src|href)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) names.add(attr[3] ?? attr[4] ?? attr[5]);
      }
      const scripts = [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map((match) => {
        const src = /\ssrc\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(match[1]);
        return src ? (src[2] ?? src[3] ?? src[4]) : 'inline';
      });
      return { names: [...names].sort(), scripts };
    };
    const pieces = ['<!--', '-->', '<!-->', '-', '<script', '<SCRIPT>', '<scripts>', '</script', '</Script >', '>', '<', '<a', '<b ', ' src=', ' href = "/x"', " src='/y'", ' src=/z', '"', "'", '\n', ' ', 't', '/'];
    let seed = 1;
    const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 20000; i++) {
      const page = Array.from({ length: 1 + next(24) }, () => pieces[next(pieces.length)]).join('');
      assert.deepEqual(pageNames(page), before(page), JSON.stringify(page));
    }
  });
});

describe('the time of a check', () => {
  /** verify.mjs itself against a local site; it reaches no other host. */
  const verify = async (site, args) => {
    const dir = tempFolder();
    const server = createServer(site);
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      const release = signRelease(fixtureManifest(), [owner]);
      mkdirSync(join(dir, 'release'));
      writeFileSync(join(dir, 'release', 'release.json'), release.bytes);
      writeFileSync(join(dir, 'release', 'release.json.sig'), release.sig);
      writeFileSync(join(dir, 'key.pub'), owner.publicKey.export({ type: 'spki', format: 'pem' }));
      writeFileSync(
        join(dir, 'local.mjs'),
        "const real = fetch;\nglobalThis.fetch = async (url, init) => {\n  if (!String(url).startsWith('http://127.0.0.1:')) throw new Error('no network in this test');\n  return real(url, init);\n};\n"
      );
      const from = performance.now();
      const child = spawn(
        process.execPath,
        ['--import', join(dir, 'local.mjs'), join(REPO, 'scripts/release/verify.mjs'), '--site', `http://127.0.0.1:${server.address().port}`, '--network', 'devnet', '--key', join(dir, 'key.pub'), '--no-freshness', '--pause', '0', ...args(dir)],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let out = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => (out += text));
      const stop = setTimeout(() => child.kill('SIGKILL'), 20000);
      const status = await new Promise((done) => child.on('close', done));
      clearTimeout(stop);
      return { status, out, seconds: (performance.now() - from) / 1000 };
    } finally {
      server.closeAllConnections();
      server.close();
      removeFolder(dir);
    }
  };
  /** A body that goes on a byte at a time and never ends. */
  const drip = (request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    const timer = setInterval(() => response.write(' '), 20);
    response.on('close', () => clearInterval(timer));
  };

  it('ends when the site never answers', async () => {
    const r = await verify(() => {}, () => ['--timeout', '0.3']);
    assert.equal(r.status, 2, `${r.status} after ${r.seconds} s: ${r.out}`);
    assert.match(r.out, /COULD NOT CHECK {2}the release could not be read/);
  });

  it('ends when no answer of the site ever does, within the time of the whole check', async () => {
    const r = await verify(drip, (dir) => ['--dir', join(dir, 'release'), '--timeout', '0.3']);
    assert.equal(r.status, 2, `${r.status} after ${r.seconds} s: ${r.out}`);
    assert.match(r.out, /COULD NOT CHECK {2}devnet \/index\.html could not be read/);
    assert.match(r.out, /ran out of its 3 seconds/);
    assert.match(r.out, /COULD NOT CHECK: \d+ things could not be checked/);
    assert.ok(r.seconds < 8, `${r.seconds} s`);
  });

  it('refuses a --timeout that is no time', async () => {
    const r = await verify(() => {}, () => ['--timeout', 'soon']);
    assert.equal(r.status, 2);
    assert.match(r.out, /--timeout is a number of seconds/);
  });
});
