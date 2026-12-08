// Sixth audit, OPS (A6-OPS-01), from the review of the docs that close it:
// since the fix, deploy.sh reads the site folder's version.txt through the
// site's own key before it replaces anything, and refuses when the file is
// missing or names the other network. Whoever held a stolen deploy key could
// also delete or rewrite that file, so in exactly the incident the runbook
// covers ("If someone else wrote the web root") the clean deploy is refused.
// The check fails closed and nothing is uploaded wrongly; the runbook must say
// how to get the clean deploy through.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../..');

describe('audit 6, OPS-01: the incident runbook and the folder check', () => {
  const runbook = readFileSync(join(root, 'docs/DEPLOY.md'), 'utf8');
  const section = runbook.slice(
    runbook.indexOf('**If someone else wrote the web root**')
  );
  const rotate = section.slice(0, section.indexOf('\n- **Make browsers drop'));

  // The control: the step that rotates the keys is there.
  it('rotates both deploy keys', () => {
    expect(rotate).toMatch(/Rotate the deploy keys/);
    expect(rotate).toMatch(/mvxvest_deploy_mainnet/);
    expect(rotate).toMatch(/mvxvest_deploy_devnet/);
  });

  it('says what to do when a changed version.txt makes deploy.sh refuse the clean deploy', () => {
    expect(rotate).toMatch(/version\.txt/);
    // where each key is bound to its folder
    expect(rotate).toMatch(/\/home\/mvxvest\/\.ssh\/authorized_keys/);
    // the file goes back as the account that owns the folder
    expect(rotate).toMatch(/sudo -u mvxvest/);
  });

  it('removes the name before writing it, so a link left there is not followed', () => {
    // A key bound with rrsync can leave version.txt as a symbolic link, to
    // the other site's index.html for example; tee would write through it.
    const removed = rotate.indexOf('sudo -u mvxvest rm -f');
    const written = rotate.indexOf('sudo -u mvxvest tee');
    expect(removed).toBeGreaterThan(-1);
    expect(written).toBeGreaterThan(removed);
  });
});
