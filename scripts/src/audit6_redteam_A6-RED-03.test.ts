// Sixth audit, red team (A6-RED-03): "all of it" pays one holder with another
// holder's bounced payout.
//
// What bounces back to the contract is kept as one figure per token, the
// surplus. recoverSurplus(token, to) without an amount sends all of it, and
// `multisig.ts propose recover-surplus <token> <to>` proposes exactly that.
// The runbook knows that "a surplus may have two owners when two payouts
// bounced". Anyone can be the second one, on purpose:
//
// 1. A holder's payout of 1,234,566 units bounces (their wallet was frozen for
//    the token between the page's check and the claim). It waits in the
//    contract for the owners' vote. The transaction is public.
// 2. The attacker makes a vesting of 1 unit of the same token for a contract of
//    theirs in another shard that cannot receive, and claims with it. That
//    payout bounces too: the surplus is now 1,234,567.
// 3. The attacker asks for "their" bounced payout, with their own transaction.
//    Every check the tool states holds for them: the events of the
//    transaction that bounced do name them (they can even prove they control
//    that contract). The owners propose the recovery as the usage line gives
//    it, without an amount.
// 4. `sign` prints "the surplus of FOXSY-5d5f3e is 1234567 units: this sends
//    all of it to <attacker>" and "sign only if the events of the transaction
//    that bounced name this recipient". They do. Two signatures later the
//    first holder's payout is the attacker's.
//
// The only thing between the attacker and the other holder's money is a
// signer noticing that 1234567 is more than the 1 unit of the transaction in
// front of them: a comparison the tool neither makes nor asks for.
//
// Expected once fixed: an "all of it" recovery is refused, or carries a
// warning that says what it is: every bounced payout of that token, whoever
// it was for, so the amount the events show must be named instead. (Best:
// `propose recover-surplus` takes no proposal without an amount.)
//
// The tool is run for real against the fifth audit's stand-in network
// (audit5_multisig_mock.ts): pending action #7, getSurplus answers 1,234,567.
//
//   cd scripts && node --import tsx --test src/audit6_redteam_A6-RED-03.test.ts
//
// The control passes on ea6ca29; the test marked FAILS fails there.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { RECIPIENT, TOKEN } from "./audit5_multisig_mock.js";

const MULTISIG = "erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3";

/** Runs `multisig.ts sign 7` on devnet with the crafted action #7 pending. */
const sign = (audit5Case: string) => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "--import", "./src/audit5_multisig_mock.ts", "src/multisig.ts", "sign", "7"],
    {
      env: { ...process.env, MVXVEST_NETWORK: "devnet", MVXVEST_MULTISIG: MULTISIG, AUDIT5_CASE: audit5Case },
      encoding: "utf8",
    },
  );
  const err = result.stderr
    .split("\n")
    .filter((line) => !line.startsWith("AUDIT5_READ "))
    .join("\n");
  return { status: result.status, out: result.stdout, all: result.stdout + err };
};

test("control: a recovery that names its amount is described and can be signed", () => {
  const { status, out, all } = sign("recover-surplus-within");
  assert.equal(status, 0, all);
  assert.match(out, new RegExp(`recoverSurplus\\(${TOKEN}, ${RECIPIENT}, 1000000 units\\)`));
  assert.match(out, /the surplus of FOXSY-5d5f3e is 1234567 units: this sends 1000000 units to/);
  assert.match(out, /data: {3}sign@07/);
  // Nothing here is "all of it": no warning about other holders' payouts is due.
  assert.doesNotMatch(all, /all of it/);
});

test("FAILS: 'all of it' is refused, or said to be every bounced payout of the token, whoever it was for", () => {
  const { status, out, all } = sign("recover-surplus-all");
  assert.match(all, /all of it/, "the tool says the action sends all of it");
  const refused = status !== 0 && !/data: {3}sign@07/.test(out) && /amount/i.test(all);
  const warned = all
    .split("\n")
    .some(
      (line) =>
        /WARNING/.test(line) &&
        /amount/i.test(line) &&
        /every|other|another|more than one|whoever|anyone else/i.test(line),
    );
  assert.ok(
    refused || warned,
    `the tool offers sign@07 for "all of it" with no word that the surplus may hold another holder's bounced payout:\n${all}`,
  );
});
