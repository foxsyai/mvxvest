// Sixth audit, WEB (A6-WEB-02): the content policy lets the site register a
// service worker, which the site never does.
//
// Neither policy in scripts/server/nginx-mvxvest.io.conf names worker-src, so
// the browser falls back to script-src 'self': any script file of the site's
// own origin may be registered as a service worker. The app uses no worker of
// any kind. The only one who gains is somebody who can write a file in the web
// root for a few minutes: a worker registered then answers every later page
// load itself, with its own headers (so without this policy), and it stays in
// each visitor's browser after the files are put right again. A clean deploy
// does not remove it; the browser keeps the old worker when its file is gone.
//
// The policy is a header of nginx, which the account that writes the web root
// cannot change, so `worker-src 'none'` there holds against exactly that
// intruder: the browser refuses the registration.
//
// Expected once fixed: both policies carry `worker-src 'none'`. The fifth
// audit's pin (scripts/ci/audit5_web_nginx_test.py) forbids any worker-src so
// that none can widen script-src: it must allow this one value.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../..');
const nginx = readFileSync(
  join(root, 'scripts/server/nginx-mvxvest.io.conf'),
  'utf8'
);

/** The server blocks that serve the app (they have a root). */
const appBlocks = nginx
  .split(/^server \{$/m)
  .filter((block) => /^\s*root \/srv\/mvxvest\//m.test(block));

/** A block's policy, as directive name to its sources. */
const policyOf = (block: string) => {
  const value =
    /add_header Content-Security-Policy "([^"]*)" always;/.exec(block)?.[1] ??
    '';
  const policy: Record<string, string[]> = {};
  for (const directive of value.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name) policy[name] = sources;
  }
  return policy;
};

const blockOf = (host: string) =>
  appBlocks.find((block) => block.includes(`server_name ${host};`)) ?? '';

describe.each(['mvxvest.io', 'devnet.mvxvest.io'])(
  'audit 6, WEB: the content policy of %s',
  (host) => {
    // The control: scripts are the site's own and nothing else.
    it('runs no script but the site’s own', () => {
      const policy = policyOf(blockOf(host));
      expect(policy['script-src']).toEqual(["'self'"]);
      expect(policy['object-src']).toEqual(["'none'"]);
    });

    it('lets no page register a worker', () => {
      const policy = policyOf(blockOf(host));
      // Today: undefined, so script-src 'self' decides and a file of the
      // site's own origin can be registered as a service worker.
      expect(policy['worker-src']).toEqual(["'none'"]);
    });
  }
);

/** Every source file of the app, tests left out. */
const sourcesOf = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? entry.name === 'tests'
        ? []
        : sourcesOf(join(folder, entry.name))
      : /\.(ts|tsx|js|html)$/.test(entry.name)
        ? [join(folder, entry.name)]
        : []
  );

// The second control: the directive would break nothing of the app's own.
it('the app itself uses no worker', () => {
  const files = [
    join(root, 'dapp/index.html'),
    join(root, 'dapp/public/theme.js'),
    ...sourcesOf(join(root, 'dapp/src'))
  ];
  expect(files.length).toBeGreaterThan(40);
  const using = files.filter((file) =>
    /serviceWorker|new (Shared)?Worker\(/.test(readFileSync(file, 'utf8'))
  );
  expect(using).toEqual([]);
});
