// Sixth audit, WEB (A6-WEB-03): one script of the site is kept by browsers for
// thirty days under a name that never changes.
//
// index.html is revalidated on every load, so a deploy reaches returning
// visitors at once, and the bundle it names carries a hash in its file name.
// /theme.js is the exception: index.html loads it first on every page, under a
// fixed name, and nginx's rule for *.js gives it `expires 30d` on mvxvest.io
// (7 days on devnet). A browser that fetched it once does not ask again for a
// month.
//
// Two things follow. A change to theme.js does not reach returning visitors
// with the deploy that ships it. And if the web root is ever written by
// someone else for a few minutes, the theme.js served then keeps running, on
// every page and before the app, in the browsers that loaded it, for up to
// thirty days after the files are put right: a clean deploy cannot call it
// back. It runs in the site's origin, where the transactions are built.
//
// The bundle has the same weakness in one case no caching rule can close: its
// name is a hash of the honest content, and the name is all a cache goes by.
// A copy overwritten in place and fetched during an intrusion is used again
// after a clean deploy of the same commit, which puts the same names back.
// The incident runbook calls a deploy of the good commit the fix and says
// nothing of what browsers kept.
//
// Expected once fixed: every script index.html loads under a fixed name is
// revalidated like the document (`location = /theme.js { expires -1; }` in
// both server blocks), or none is left (the build gives it a hashed name);
// and the incident runbook says how to make browsers drop what they kept
// after the web root was written by someone else: `Clear-Site-Data: "cache",
// "storage"` on every answer, the 404s too, for as long as the longest
// `expires`. In a real browser that drops the kept theme.js and the kept
// bundle on the next load, and a worker registered during the intrusion at
// the browser's next check for a newer one.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../..');
const nginx = readFileSync(
  join(root, 'scripts/server/nginx-mvxvest.io.conf'),
  'utf8'
);
const index = readFileSync(join(root, 'dapp/index.html'), 'utf8');

/** The server blocks that serve the app (they have a root). */
const appBlocks = nginx
  .split(/^server \{$/m)
  .filter((block) => /^\s*root \/srv\/mvxvest\//m.test(block));
const blockOf = (host: string) =>
  appBlocks.find((block) => block.includes(`server_name ${host};`)) ?? '';

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** nginx asks the browser to revalidate this exact path on every load. */
const revalidated = (block: string, path: string) =>
  new RegExp(`location = ${escaped(path)} \\{ expires -1; \\}`).test(block);

/**
 * The scripts index.html loads that the build copies as they are, under the
 * name written there: files of public/. What the build bundles (/src/...)
 * gets a hash in its name instead.
 */
const fixedNameScripts = [...index.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((src) => existsSync(join(root, 'dapp/public', src)));

describe.each(['mvxvest.io', 'devnet.mvxvest.io'])(
  'audit 6, WEB: what %s lets a browser keep',
  (host) => {
    // The control: the document and the version file are asked for every time.
    it('revalidates the document and version.txt', () => {
      expect(revalidated(blockOf(host), '/index.html')).toBe(true);
      expect(revalidated(blockOf(host), '/version.txt')).toBe(true);
    });

    it('keeps no script under a fixed name without asking again', () => {
      const kept = fixedNameScripts.filter(
        (src) => !revalidated(blockOf(host), src)
      );
      // Today: ['/theme.js'], which the *.js rule keeps for 30 days (7 on
      // devnet).
      expect(kept).toEqual([]);
    });
  }
);

describe('audit 6, WEB: the incident runbook and what browsers kept', () => {
  const runbook = readFileSync(join(root, 'docs/DEPLOY.md'), 'utf8');
  const incident = runbook.slice(runbook.indexOf('## Incident runbook'));

  // The control: the runbook is there and covers a fault of the site.
  it('has a step for a fault of the site itself', () => {
    expect(runbook).toContain('## Incident runbook');
    expect(incident).toMatch(/If the site itself is at fault/);
  });

  it('says how to make browsers drop what they fetched during an intrusion', () => {
    // Today: a rollback or a deploy of the good commit, and no word about
    // the thirty days a browser keeps a script.
    expect(incident).toMatch(/Clear-Site-Data/);
  });
});
