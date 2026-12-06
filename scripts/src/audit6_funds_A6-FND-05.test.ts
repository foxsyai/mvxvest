// Sixth audit (funds), A6-FND-05: the launch tool hands the contract to any
// contract that answers as a multisig, and never asks who owns that multisig.
//
// `mainnet.ts handover` gives the owner's place, with every owner call and the
// upgrade, to MVXVEST_MULTISIG. It checks that the address is a contract which
// answers getQuorum and getNumBoardMembers. It does not read that contract's
// own owner. A multisig is deployed by a wallet and belongs to that wallet
// until it is handed to itself (scripts/src/devnet-multisig.ts does that step:
// "It owns itself, as on mainnet: changing it needs its own quorum"). While a
// wallet owns an upgradeable multisig, that one key can replace the multisig's
// code, whatever its board thinks, and with it do everything the owner of the
// vesting contract can: upgrade it and move all that is locked. The tool then
// prints "quorum 2 of 3 board members" and "owner is now the multisig", and
// docs/DEPLOY.md never says to check.
//
// The tool is run for real against a stand-in mainnet (audit6_funds_mock.ts):
// no network, no key, and without MVXVEST_MAINNET_GO, so a step only says what
// it would do.
//
//   cd scripts && node --import tsx --test src/audit6_funds_A6-FND-05.test.ts
//
// The test marked FAILS fails on main at ea6ca29. The other is the control.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { Address } from "@multiversx/sdk-core";
import { MAINNET_CONTRACT } from "./lib.js";

// The same made-up addresses as audit6_funds_mock.ts (not imported: the mock
// replaces `fetch` in whatever process loads it).
const MULTISIG = Address.newFromHex(`00000000000000000500${"66".repeat(22)}`).toBech32();
const SAFE_DEPLOYER = Address.newFromHex("88".repeat(32)).toBech32();

/** A dry run of the hand-over, typed as docs/DEPLOY.md says, of a contract its deployer still owns. */
const handover = (chain: Record<string, string>) => {
  // Nothing of the caller's shell decides what these runs do: only what the test names.
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (/^(MVXVEST_|AUDIT6_)/.test(name)) delete env[name];
  Object.assign(
    env,
    { MVXVEST_NETWORK: "mainnet", MVXVEST_MULTISIG: MULTISIG, MVXVEST_MULTISIG_CONFIRM: MULTISIG.slice(-6), AUDIT6_FUNDS_BEFORE_HANDOVER: "1" },
    chain,
  );
  const result = spawnSync(process.execPath, ["--import", "tsx", "--import", "./src/audit6_funds_mock.ts", "src/mainnet.ts", "handover"], {
    env,
    encoding: "utf8",
  });
  return { status: result.status, out: result.stdout, err: result.stderr, all: result.stdout + result.stderr };
};
const OFFERED = new RegExp(`ChangeOwnerAddress of ${MAINNET_CONTRACT} to ${MULTISIG}`);

test("control: a multisig that is its own owner is offered the contract", () => {
  const { status, out, err } = handover({});
  assert.equal(status, 0, err);
  assert.match(out, /quorum 2 of 3 board members/);
  assert.match(out, /dry run, nothing sent/);
  assert.match(out, OFFERED);
});

test("FAILS (A6-FND-05): a multisig that one wallet owns and can upgrade is not offered the contract", () => {
  const { status, out, all } = handover({ AUDIT6_FUNDS_MULTISIG_OWNER: "wallet" });
  assert.doesNotMatch(
    out,
    OFFERED,
    `the multisig is upgradeable and owned by ${SAFE_DEPLOYER}: that one key can replace its code and then owns the vesting contract alone`,
  );
  assert.notEqual(status, 0);
  assert.match(all, new RegExp(SAFE_DEPLOYER), "the refusal names the wallet that owns the multisig");
});
