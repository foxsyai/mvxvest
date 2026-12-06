/**
 * @jest-environment node
 */
// Sixth audit, fork (A6-FRK-07): the build carries none of its own protections.
//
// The content policy exists only in scripts/server/nginx-mvxvest.io.conf. The
// same build served by anything else (a static host, a bucket, the pages
// service a copy uses) runs any script injected into the page.
//
// Expected once fixed: the page Vite builds names, before anything it loads,
// the policy nginx sends for its network's host, minus what a policy in the
// page cannot carry (frame-ancestors, the reporting directives, sandbox). On
// the real host the browser applies both, so they must agree exactly: a page
// policy narrower than the header breaks the site.
//
// The frame refusal is the entry script's job (a policy in the page cannot
// refuse framing): audit6_fork_A6-FRK-07_frame_guard.test.tsx.

import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const dapp = join(__dirname, '../..');
const nginxFile = join(dapp, '../scripts/server/nginx-mvxvest.io.conf');
const nginx = readFileSync(nginxFile, 'utf8');
const source = readFileSync(join(dapp, 'index.html'), 'utf8');

/** The host each network's site is served from. */
const HOSTS = { mainnet: 'mvxvest.io', devnet: 'devnet.mvxvest.io' } as const;

/** Directives a policy in a meta element cannot carry: browsers ignore them there. */
const HEADER_ONLY = ['frame-ancestors', 'report-uri', 'report-to', 'sandbox'];

/** The policy nginx sends for a host, as a list of directives. */
const headerPolicy = (host: string): string[] => {
  const block = nginx
    .split(/^server \{$/m)
    .find(
      (text) =>
        text.includes(`server_name ${host};`) && /^\s*root \//m.test(text)
    );
  const value = block?.match(
    /^\s*add_header\s+Content-Security-Policy\s+"([^"]*)"/m
  )?.[1];
  if (!value) throw new Error(`nginx sends no policy for ${host}`);
  return value
    .split(';')
    .map((directive) => directive.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
};

/** What the page must carry for a host: the header without what a page cannot carry. */
const expectedFor = (host: string) =>
  headerPolicy(host).filter(
    (directive) => !HEADER_ONLY.includes(directive.split(' ')[0])
  );

/** Every page policy in a document, each as a list of directives. */
const pagePolicies = (html: string) =>
  [
    ...html.matchAll(
      /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/gi
    )
  ].map((match) =>
    match[1]
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .split(';')
      .map((directive) => directive.trim().replace(/\s+/g, ' '))
      .filter(Boolean)
  );

/** The policy only binds what comes after it: nothing may load before it. */
const loadsBeforePolicy = (html: string) => {
  const at = html.search(/<meta\s+http-equiv="Content-Security-Policy"/i);
  const head = html.slice(0, at < 0 ? html.length : at);
  return [...head.matchAll(/<(script|link|style|base)\b[^>]*>/gi)].map(
    (match) => match[0]
  );
};

/** The build's own step, from the module vite.config.ts uses. */
const plugin = (network: string): Plugin => {
  // Required here, not at the top, so that each case below reports on its
  // own when the module is missing.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { contentPolicy } = require('../contentPolicy');
  return contentPolicy(network, nginxFile);
};

const transform = (network: string, html = source) => {
  const hook = plugin(network).transformIndexHtml as (html: string) => string;
  return hook(html);
};

describe('the page carries the policy nginx sends for its host', () => {
  it.each(Object.entries(HOSTS))(
    '%s (%s): the same policy, but frame-ancestors',
    (network, host) => {
      const page = transform(network);
      expect(pagePolicies(page)).toEqual([expectedFor(host)]);
      expect(loadsBeforePolicy(page)).toEqual([]);
      // The character set is declared within the first 1024 bytes.
      expect(page.indexOf('<meta charset="utf-8" />')).toBeLessThan(1024 - 30);
    }
  );

  it('the two networks reach only their own hosts', () => {
    expect(pagePolicies(transform('mainnet'))[0].join('; ')).not.toContain(
      'devnet-'
    );
    expect(pagePolicies(transform('devnet'))[0].join('; ')).toContain(
      'https://devnet-api.multiversx.com'
    );
  });

  it('drops only what a page cannot carry', () => {
    const page = transform('devnet');
    const kept = pagePolicies(page)[0].map((d) => d.split(' ')[0]);
    const sent = headerPolicy(HOSTS.devnet).map((d) => d.split(' ')[0]);
    expect(sent.filter((name) => !kept.includes(name))).toEqual(
      sent.filter((name) => HEADER_ONLY.includes(name))
    );
    expect(sent).toContain('frame-ancestors');
  });

  it('refuses a network nginx serves no host for, rather than build without a policy', () => {
    expect(() => transform('testnet')).toThrow(/testnet/);
  });

  it('refuses a page it cannot place the policy in', () => {
    expect(() =>
      transform('devnet', '<!doctype html><title>x</title>')
    ).toThrow(/charset/);
  });
});

describe('vite build, under the config this run uses', () => {
  // Inside node_modules, which git ignores and deploy.sh allows; removed
  // before and after, so an interrupted run leaves at most this one folder.
  const out = join(dapp, 'node_modules/.cache/audit6-frk-07-build');

  it('writes that policy into the page before anything loads', () => {
    const network = readFileSync(
      join(dapp, 'src/config/index.ts'),
      'utf8'
    ).match(/environment = EnvironmentsEnum\.(\w+)/)?.[1];
    const host = HOSTS[network as keyof typeof HOSTS];
    expect(host).toBeDefined();
    rmSync(out, { recursive: true, force: true });
    try {
      execFileSync(
        process.execPath,
        [
          join(dapp, 'node_modules/vite/bin/vite.js'),
          'build',
          '--outDir',
          out,
          '--emptyOutDir',
          '--logLevel',
          'error'
        ],
        {
          cwd: dapp,
          env: { ...process.env, NODE_ENV: 'production' },
          stdio: 'pipe'
        }
      );
      const page = readFileSync(join(out, 'index.html'), 'utf8');
      expect(pagePolicies(page)).toEqual([expectedFor(host)]);
      expect(loadsBeforePolicy(page)).toEqual([]);
      expect(page).toMatch(/<script type="module" crossorigin src="\/assets\//);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 180_000);
});

describe('deploy.sh, now that the build reads the nginx file', () => {
  const lines = readFileSync(join(dapp, 'deploy.sh'), 'utf8').split('\n');
  const guard = lines
    .find((line) => line.includes('REFUSING: uncommitted changes'))!
    .trim();
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'audit',
    GIT_AUTHOR_EMAIL: 'audit@example.invalid',
    GIT_COMMITTER_NAME: 'audit',
    GIT_COMMITTER_EMAIL: 'audit@example.invalid',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null'
  };

  it('refuses a changed nginx file as it refuses a changed file in dapp/', () => {
    const repo = mkdtempSync(join(tmpdir(), 'audit6-frk-07-'));
    try {
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: repo, env, stdio: 'pipe' });
      git('init', '-q');
      mkdirSync(join(repo, 'dapp'));
      mkdirSync(join(repo, 'scripts/server'), { recursive: true });
      writeFileSync(join(repo, 'dapp/index.html'), '<!doctype html>\n');
      const conf = join(repo, 'scripts/server/nginx-mvxvest.io.conf');
      writeFileSync(conf, nginx);
      git('add', '.');
      git('commit', '-q', '-m', 'the pushed commit');
      const run = () =>
        spawnSync('bash', ['-c', guard], {
          cwd: join(repo, 'dapp'),
          env,
          encoding: 'utf8'
        });
      expect(run().status).toBe(0);
      writeFileSync(conf, nginx.replace("script-src 'self'", 'script-src *'));
      const refused = run();
      expect(refused.stdout).toContain('REFUSING');
      expect(refused.status).toBe(1);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
