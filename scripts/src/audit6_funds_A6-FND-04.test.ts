// Sixth audit (funds), A6-FND-04: a proposal that nobody carries out stays one
// signature from being carried out, for good, and the owners' tool neither
// keeps showing it nor can withdraw it.
//
// In the owners' multisig a proposal counts as its proposer's signature and
// never lapses. With 2 of 3, a proposal the second signer declined (a recovery
// to the wrong address, an upgrade to a source that was replaced) is carried
// out by the third signer alone, at any later time. The multisig discards an
// action only once it carries no valid signature ("cannot discard action with
// valid signatures"), so the proposer has to unsign first.
//
// The tool is run for real, as a board member would, against a stand-in
// network (audit6_funds_mock.ts): 12 proposals so far, #1 and #12 pending.
// No MVXVEST_FROM and no MVXVEST_SEND, so nothing is simulated, signed or
// sent, and the stand-in answers every read: no network is reached.
//
//   cd scripts && node --import tsx --test src/audit6_funds_A6-FND-04.test.ts
//
// The tests marked FAILS fail on main at ea6ca29:
//   - `status` reads only the last ten proposals, so the old pending #1 is
//     not shown, though one more signature carries it out;
//   - there is no `unsign`, so a proposer cannot take a signature back;
//   - `discard` prints a discardAction for an action that still carries a
//     valid signature: the multisig refuses it, and the action stays.
// The others are controls and pass.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { Address } from "@multiversx/sdk-core";

// The same made-up multisig and proposals as audit6_funds_mock.ts (not
// imported: the mock replaces `fetch` in whatever process loads it).
const MULTISIG = Address.newFromHex(`00000000000000000500${"66".repeat(22)}`).toBech32();
const OLD = 1;
const LAST = 12;

const hex = (id: number) => id.toString(16).padStart(2, "0");

/** Runs `multisig.ts <args>` against the stand-in, with no wallet named: nothing is simulated, signed or sent. */
const run = (args: string[], extra: Record<string, string> = {}) => {
  // Nothing of the caller's shell decides what these runs do: only what the test names.
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (/^(MVXVEST_|AUDIT6_)/.test(name)) delete env[name];
  Object.assign(env, { MVXVEST_NETWORK: "mainnet", MVXVEST_MULTISIG: MULTISIG }, extra);
  const result = spawnSync(process.execPath, ["--import", "tsx", "--import", "./src/audit6_funds_mock.ts", "src/multisig.ts", ...args], {
    env,
    encoding: "utf8",
  });
  return { status: result.status, out: result.stdout, err: result.stderr, all: result.stdout + result.stderr };
};

test("control: status shows the last proposal, pending with its proposer's signature", () => {
  const { status, out, err } = run(["status"]);
  assert.equal(status, 0, err);
  assert.match(out, /quorum 2/);
  assert.match(out, new RegExp(`pending #${LAST}\\b[^\\n]*\\b1 valid signature`));
  assert.match(out, /unpauseCreation\(\)/);
});

test("FAILS (A6-FND-04): status shows every pending proposal, also one that is eleven proposals old", () => {
  const { status, out, err } = run(["status"]);
  assert.equal(status, 0, err);
  assert.match(
    out,
    new RegExp(`pending #${OLD}\\b[^\\n]*\\b1 valid signature`),
    `proposal #${OLD} is still pending with one signature: one more signer carries it out, and status does not show it`,
  );
  assert.match(out, /pauseCreation\(\)/);
});

test("control: sign describes the proposal and prints the signature to send", () => {
  const { status, out, err } = run(["sign", String(LAST)]);
  assert.equal(status, 0, err);
  assert.match(out, /call unpauseCreation\(\) on/);
  assert.match(out, new RegExp(`data: {3}sign@${hex(LAST)}`));
});

test("FAILS (A6-FND-04): unsign prints the transaction that takes a signature back", () => {
  const { status, out, err } = run(["unsign", String(LAST)]);
  assert.equal(status, 0, `a proposer cannot take a signature back with this tool: ${/Error: .*/.exec(err)?.[0] ?? err}`);
  assert.match(out, new RegExp(`data: {3}unsign@${hex(LAST)}`));
});

test("control: discard of a proposal that carries no signature prints the discardAction", () => {
  const { status, out, err } = run(["discard", String(LAST)], { AUDIT6_FUNDS_SIGNATURES: "0" });
  assert.equal(status, 0, err);
  assert.match(out, new RegExp(`data: {3}discardAction@${hex(LAST)}`));
});

test("FAILS (A6-FND-04): discard of a proposal that still carries a signature says to unsign first", () => {
  const { all } = run(["discard", String(LAST)]);
  assert.doesNotMatch(
    all,
    new RegExp(`data: {3}discardAction@${hex(LAST)}`),
    "the multisig refuses to discard an action with a valid signature: the transaction fails and the proposal stays pending",
  );
  assert.match(all, /unsign/i);
});
