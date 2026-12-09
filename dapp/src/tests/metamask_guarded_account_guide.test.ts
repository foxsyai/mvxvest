// MetaMask with a guarded account, tried on devnet on 8 and 9 Dec 2026: three
// claims of a guarded account were signed once in MetaMask and co-signed by the
// guardian. After MetaMask signs, sdk-dapp opens the MultiversX web wallet in a
// new window, which shows the transaction and asks only for the authenticator
// code, also when the web wallet is signed out. When the browser blocks that
// window, sdk-dapp offers to continue to it. The guide's wallet step must say
// so, and the backlog must no longer list it as not tried.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../..');
const flat = (text: string) => text.replace(/\s+/g, ' ');

describe('MetaMask with a guarded account', () => {
  const guide = flat(
    readFileSync(join(root, 'dapp/src/pages/Guide.tsx'), 'utf8')
  );
  const step = guide.slice(
    guide.indexOf("title='Connect your wallet'"),
    guide.indexOf("title='Choose the token'")
  );

  it('the wallet step says a guarded account works with MetaMask', () => {
    expect(step).toMatch(/A guarded account works with MetaMask as well/);
    expect(step).toMatch(/MetaMask signs once/);
  });

  it('it says the code goes into the web wallet, which needs no sign-in', () => {
    expect(step).toMatch(/the MultiversX web wallet opens in a new window/);
    expect(step).toMatch(/the code from your authenticator app/);
    expect(step).toMatch(/without a sign-in of its own/);
  });

  it('it says what to do when the browser blocks that window', () => {
    expect(step).toMatch(/If the browser blocks that window/);
  });

  it('the backlog no longer lists it as not tried', () => {
    const backlog = readFileSync(join(root, 'docs/BACKLOG.md'), 'utf8');
    expect(backlog).not.toMatch(
      /\*\*Not tried:\*\* MetaMask with a guarded account/
    );
    expect(backlog).toMatch(
      /~~\*\*MetaMask with a guarded account:\*\*~~ Works/
    );
  });
});
