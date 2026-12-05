// Sixth audit, red team (A6-RED-02): who gets a bounced key or a bounced
// payout, once anyone can open an issue.
//
// A payout refused by a frozen wallet, a refund refused the same way and a
// key refused by a contract that cannot receive come back to the vesting
// contract, and only the owners' multisig can send them on (recoverSurplus,
// recoverBouncedKey). A bounced claim key is the whole rest of its vesting; a
// bounced refund is everything a cancel returned. This is the one place
// where the owners move a holder's value by hand, and the transaction that
// bounced is public: anyone can read it the minute it happens.
//
// The chain, once the repository takes issues from strangers:
//
// 1. A watches the contract for a transfer that came back (the explorer shows
//    it; the site's own "Refused" notice tells the holder to open an issue).
// 2. A opens the issue first, with the transaction's link, as the holder: "my
//    wallet is frozen for the token (or: my contract cannot receive), please
//    send it to my other wallet erd1…A".
// 3. The runbook's step 1 says the holder gives the vesting's id and the
//    transaction and that "No key, seed or signature is ever needed"; step 2
//    reads the events, which name the address it was going to; step 3 takes
//    "a wallet of theirs that is not frozen for the token". Nothing ties the
//    person who asks to the address the events name, and in exactly these
//    cases the recipient cannot be that address.
// 4. `multisig.ts sign` warns "sign only if the events of the transaction that
//    bounced name this recipient". For a wallet still frozen and for a contract
//    that cannot receive that is never true, so a signer who follows the
//    runbook has to sign through the warning, for A or for the holder alike.
//
// Expected once fixed: the runbook says how a recipient other than the address
// the events name is accepted: only on proof from that address itself (for
// example a transaction it sends to the new recipient, read on the explorer),
// or never (the payout waits until that address can receive). A request alone
// is never the proof.
//
//   cd scripts && node --import tsx --test src/audit6_redteam_A6-RED-02.test.ts
//
// The control passes on ea6ca29; the test marked FAILS fails there.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const DEPLOY = readFileSync(join(import.meta.dirname, "..", "..", "docs", "DEPLOY.md"), "utf8");

/** The runbook's part on a stuck key or a bounced payout, as one line of text. */
const section = () => {
  const match = /^\*\*A stuck key or a bounced payout\.\*\*[\s\S]*?(?=^\*\*[A-Z]|^## |(?![\s\S]))/m.exec(DEPLOY);
  assert.ok(match, "docs/DEPLOY.md has no part called 'A stuck key or a bounced payout.'");
  return match[0].replace(/\s+/g, " ");
};

/** A sentence of the text that matches every part. */
const sentenceWith = (text: string, ...parts: RegExp[]) =>
  text.split(/(?<=[.:;])\s+/).some((sentence) => parts.every((part) => part.test(sentence)));

const THE_ADDRESS_IN_THE_EVENTS =
  /address (that )?the events name|address in the events|address (it|the payout|the refund|the key) was (going to|for|sent to)|that (same )?address|the same address/i;

test("control: the runbook reads whose it is from the events and names both recoveries", () => {
  const text = section();
  assert.match(text, /Establish whose it is from the events/);
  assert.match(text, /holder at the time of the transaction/);
  assert.match(text, /propose recover-bounced/);
  assert.match(text, /propose recover-surplus/);
});

test("FAILS: a recipient other than the address the events name needs proof from that address, or is never used", () => {
  const text = section();
  const onProof = sentenceWith(text, /\bprov(e|es|ed|en|ing)\b|\bproof\b/i, THE_ADDRESS_IN_THE_EVENTS);
  const never = sentenceWith(text, /\bonly\b/i, /\b(to|back to)\b/i, THE_ADDRESS_IN_THE_EVENTS);
  assert.ok(
    onProof || never,
    "the runbook takes 'a wallet of theirs' from whoever asks: no sentence says that the address the events name must itself prove the request, or that nothing is sent anywhere else",
  );
  // And the sentence that waves any proof away is gone or made exact (a seed or a key is never needed; a proof is).
  assert.doesNotMatch(text, /No key, seed or signature is ever needed\./);
});
