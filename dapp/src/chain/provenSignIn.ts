// From lib's own modules, not its index: tests stand in for these.
import { Address, Message, MessageComputer, UserVerifier } from 'lib/sdkCore';
import {
  getAccount,
  getAccountProvider,
  getLoginInfo,
  getStore,
  logoutAction,
  ToastManager
} from 'lib/sdkDapp/sdkDapp.helpers';

// With native auth on (MetaMask's Snap logs in with nothing less), a wallet's
// answer to a sign-in names the address the app then acts as, and sdk-dapp
// takes it at its word: it never checks the signature, and it puts a
// `multisig` or `impersonate` address from the answer in place of the key that
// signed (mvxsafe's audit of 6 Nov 2026, SIN-01). So after every sign-in the
// app checks it itself: the session's address must be the key whose signature
// is over `address + login token`, the message wallets sign for native auth, or
// `address + login token + "{}"`, which is what a Ledger signs: sdk-dapp's
// Ledger login hands the device the token with "{}" appended. These two forms,
// and no other, are what sdk-native-auth-server accepts. Ported from mvxsafe.

/** How long the wallet's own logout is waited for before the session is cleared here. */
export const LOGOUT_WAIT_MS = 5000;

/** What is wrong with the sign-in this tab holds, or '' when it is proven. */
export const signInProblem = async (): Promise<string> => {
  const { address } = getAccount();
  const { tokenLogin } = getLoginInfo();
  if (!address || !tokenLogin?.loginToken || !tokenLogin.signature) {
    return 'your wallet did not prove this address';
  }
  try {
    const verifier = UserVerifier.fromAddress(new Address(address));
    const signature = Buffer.from(tokenLogin.signature, 'hex');
    for (const signedText of [
      `${address}${tokenLogin.loginToken}`,
      `${address}${tokenLogin.loginToken}{}`
    ]) {
      const message = new Message({
        address: new Address(address),
        data: Buffer.from(signedText)
      });
      const bytes = new MessageComputer().computeBytesForVerifying(message);
      if (await verifier.verify(bytes, signature)) {
        return '';
      }
    }
    return 'the sign-in signature is not this address';
  } catch {
    return 'the sign-in signature could not be read';
  }
};

/** The check under way, and for which address: run once for both callers. */
let underWay: { address: string; result: Promise<string> } | null = null;

/**
 * Called when a wallet has signed in: an unproven session is ended at once and
 * the reader is told why. The unlock panel swallows what a handler throws, so
 * this logs out itself. The panel's handler and the watch on the store below
 * both call it for one sign-in, and the check runs once for them. `restored`:
 * the session was in this tab's storage when the page loaded.
 */
export const afterSignIn = async (restored = false) => {
  const { address } = getAccount();
  // No session: nothing to prove, and nothing to end, unless a refusal is
  // still on its way to the reader (the session ends before they are told).
  if (!address) {
    return underWay ? underWay.result : '';
  }
  if (underWay?.address === address) {
    return underWay.result;
  }
  const result = refuseUnproven(restored);
  underWay = { address, result };
  try {
    return await result;
  } finally {
    if (underWay?.result === result) {
      underWay = null;
    }
  }
};

const refuseUnproven = async (restored: boolean) => {
  // Read before the session ends: the logout clears it.
  const { tokenLogin } = getLoginInfo();
  const problem = await signInProblem();
  if (!problem) {
    return '';
  }
  // A tab signed in before sign-in messages came holds no token at all. Its
  // session ends like any unproven one, but its reader did nothing wrong
  // (seventh audit, A7-TXT-03). A token that fails, or a session written to
  // the store after the page loaded, is still refused.
  const fromBefore =
    restored && !tokenLogin?.loginToken && !tokenLogin?.signature;
  // The wallet is told, but the session ends whatever it answers: a logout that
  // fails or never returns would leave the unproven address signed in. A
  // provider not set yet throws rather than rejects.
  await Promise.race([
    Promise.resolve()
      .then(() => getAccountProvider().logout())
      .catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, LOGOUT_WAIT_MS))
  ]);
  if (getAccount().address) {
    logoutAction();
  }
  await ToastManager.getInstance()
    .createCustomToast(
      fromBefore
        ? {
            toastId: 'mvxvest-connect-again',
            title: 'Connect again',
            message:
              'Connecting now asks your wallet to sign a sign-in message for this site. Your earlier session had none, so mvxvest disconnected it. Nothing was signed or sent.',
            hasCloseButton: true
          }
        : {
            toastId: 'mvxvest-sign-in-refused',
            title: 'Sign-in refused',
            message: `mvxvest disconnected your wallet: ${problem}. Nothing was signed or sent.`,
            hasCloseButton: true
          }
    )
    .catch(() => undefined);
  return problem;
};

/**
 * Every session this tab holds is checked, however it came (mvxsafe's audit of
 * 5 Dec 2026, FIN-WEB-01). sdk-dapp's login routine writes the session to the
 * store, and to this tab's storage, before it calls the panel's handler, and in
 * between it waits on reads that may never answer. So the store is watched,
 * and each new address is checked the moment it is there: the signed token is
 * stored before it. A session restored from storage when the page loads is
 * checked before anything is shown. Called once, after initApp.
 */
export const watchSignIn = async () => {
  let seen = getAccount().address;
  getStore().subscribe(() => {
    const { address } = getAccount();
    if (address === seen) {
      return;
    }
    seen = address;
    if (address) {
      afterSignIn().catch(() => undefined);
    }
  });
  if (seen) {
    await afterSignIn(true);
  }
};
