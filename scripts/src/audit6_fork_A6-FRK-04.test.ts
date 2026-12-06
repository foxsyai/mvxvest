// Audit 6 (fork), A6-FRK-04: the owner's tools know one contract on mainnet,
// the one in scripts/src/lib.ts (MAINNET_CONTRACT, fifth audit OPS-4), and
// never compare who is using them with who owns it.
//
// The tools are run for real against a stand-in chain (audit6_fork_mock.ts):
// no network, no key, no file written. On that chain MAINNET_CONTRACT is owned
// by OWNER, a multisig. OTHER_MULTISIG is the multisig of someone who runs
// their own copy of mvxvest and follows docs/DEPLOY.md with these tools.
//
//   cd scripts && node --import tsx --test src/audit6_fork_A6-FRK-04.test.ts
//
// The tests marked FAILS fail on main at ea6ca29:
//   - multisig.ts builds an owner call for MAINNET_CONTRACT for ANY multisig
//     it is given and never reads the contract's owner. Whoever runs their own
//     copy gets "proposeAsyncCall@<the original's contract>@@pauseCreation" to
//     send to their own multisig: their board signs and performs it, the call
//     fails on a contract they do not own, and their own contract is not
//     paused. `status` goes further and prints "multisig <theirs>, owner of
//     <the original's contract>", read from nowhere;
//   - a state file that names their own contract stops the tool with "remove
//     the file or correct it". Removing it is what points every later command
//     at the original's contract; nothing says how to use the tools for a
//     deployment of one's own;
//   - mainnet.ts still takes "is it deployed" from the state file git ignores:
//     on a clone without it `status` says "contract: not deployed" and the
//     dry run of `deploy` offers to deploy, although lib.ts names a contract
//     that runs. Whoever follows that deploys a second contract, and from then
//     on every step fails on the message above.
// The others pin what holds: the owner's multisig proposes and reads as
// before, and a state file that agrees with lib.ts is accepted.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { Address } from "@multiversx/sdk-core";
import { MAINNET_CONTRACT } from "./lib.js";

const contractOf = (byte: string) => Address.newFromHex(`00000000000000000500${byte.repeat(22)}`).toBech32();
// The same made-up addresses as audit6_fork_mock.ts (not imported: the mock
// replaces `fetch` and the file system of whatever process loads it).
const OWNER = contractOf("33");
const OTHER_MULTISIG = contractOf("22");
const OWN_CONTRACT = contractOf("11");
const RELEASE_HASH = "0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246";
const CONTRACT_HEX = Address.newFromBech32(MAINNET_CONTRACT).toHex();
const PAUSE = Buffer.from("pauseCreation").toString("hex");

/** Runs one of the tools on the stand-in mainnet, without MVXVEST_MAINNET_GO: nothing can be signed. */
const run = (tool: "mainnet" | "multisig", args: string[], env: Record<string, string> = {}) => {
  // Nothing of the caller's shell decides what these runs do: only what the test names.
  const clean: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(clean)) if (/^(MVXVEST_|AUDIT6_)/.test(name)) delete clean[name];
  Object.assign(clean, { MVXVEST_NETWORK: "mainnet" }, env);
  const result = spawnSync(process.execPath, ["--import", "tsx", "--import", "./src/audit6_fork_mock.ts", `src/${tool}.ts`, ...args], {
    env: clean,
    encoding: "utf8",
  });
  const lines = (prefix: string) =>
    result.stderr
      .split("\n")
      .filter((line) => line.startsWith(prefix))
      .map((line) => line.slice(prefix.length));
  const err = result.stderr
    .split("\n")
    .filter((line) => !line.startsWith("AUDIT6_"))
    .join("\n");
  // What the tool said when it stopped: the error's own message, without the source line node prints above
  // it, the stack under it, or the folders it names (a clone may live in a folder called anything).
  const said = (/^Error: ([^\n]*)$/m.exec(err)?.[1] ?? "").replace(/\S*\/\S*/g, "<path>");
  return { status: result.status, out: result.stdout, err, said, all: result.stdout + err, reads: lines("AUDIT6_READ "), writes: lines("AUDIT6_WRITE ") };
};

// ------------------------------------------------------------ multisig.ts

test("control: the owner's multisig proposes a pause of the contract it owns", () => {
  const { status, out, err } = run("multisig", ["propose", "pause"], { MVXVEST_MULTISIG: OWNER });
  assert.equal(status, 0, err);
  assert.match(out, new RegExp(`to: {5}${OWNER}`));
  assert.match(out, new RegExp(`data: {3}proposeAsyncCall@${CONTRACT_HEX}@@${PAUSE}`));
});

test("FAILS: propose pause for a multisig that does not own the contract is refused, and says who does", () => {
  const { status, out, all } = run("multisig", ["propose", "pause"], { MVXVEST_MULTISIG: OTHER_MULTISIG });
  // Today: exit 0 and "data:   proposeAsyncCall@<MAINNET_CONTRACT in hex>@@pauseCreation", to be sent to
  // OTHER_MULTISIG. Its board would sign and perform a pause that the contract refuses.
  assert.doesNotMatch(out, /data: {3}proposeAsyncCall/, `an owner call was built for ${MAINNET_CONTRACT} through a multisig that does not own it`);
  assert.notEqual(status, 0, "the tool must stop: this multisig cannot pause this contract");
  assert.match(all, new RegExp(OWNER), "the refusal names the contract's owner, read from the chain");
});

test("control: status for the owner's multisig says so", () => {
  const { status, out, err } = run("multisig", ["status"], { MVXVEST_MULTISIG: OWNER });
  assert.equal(status, 0, err);
  assert.match(out, new RegExp(`multisig ${OWNER} \\(mainnet\\), owner of ${MAINNET_CONTRACT}`));
  assert.match(out, /quorum 2/);
});

test("FAILS: status never calls a multisig the owner of a contract it does not own", () => {
  const { out, all } = run("multisig", ["status"], { MVXVEST_MULTISIG: OTHER_MULTISIG });
  // Today: "multisig <OTHER_MULTISIG> (mainnet), owner of <MAINNET_CONTRACT>".
  assert.doesNotMatch(out, new RegExp(`multisig ${OTHER_MULTISIG} \\(mainnet\\), owner of ${MAINNET_CONTRACT}`));
  assert.match(all, new RegExp(OWNER), "the contract's owner is read from the chain and named");
});

test("control: a state file that names the contract lib.ts names is accepted", () => {
  const { status, out, err } = run("multisig", ["propose", "pause"], {
    MVXVEST_MULTISIG: OWNER,
    AUDIT6_STATE: JSON.stringify({ contract: MAINNET_CONTRACT }),
  });
  assert.equal(status, 0, err);
  assert.match(out, new RegExp(`proposeAsyncCall@${CONTRACT_HEX}@@${PAUSE}`));
});

test("FAILS: a state file that names one's own contract: the refusal says how to use the tool for it, not only to remove the file", () => {
  const { status, all, said } = run("multisig", ["propose", "pause"], {
    MVXVEST_MULTISIG: OTHER_MULTISIG,
    AUDIT6_STATE: JSON.stringify({ contract: OWN_CONTRACT }),
  });
  // What holds, and must keep holding (OPS-4): the file does not redefine the contract.
  assert.notEqual(status, 0);
  assert.doesNotMatch(all, /data: {3}proposeAsyncCall/);
  assert.match(all, new RegExp(MAINNET_CONTRACT));
  // Today the whole advice is "remove the file or correct it": doing that is what aims every later command
  // at the original's contract. Whoever runs their own deployment needs to be told where the tools take the
  // contract from (lib.ts, or a guide for running one's own copy).
  assert.match(said, /remove the file or correct it/, "the stand-in reached the refusal");
  assert.match(
    said.replace(/remove the file or correct it/, ""),
    /own (copy|deployment|contract)|your contract|\bfork|MAINNET_CONTRACT\b|\bDEPLOY\b|\bguide\b/i,
    "the refusal must say what to do for a deployment of one's own",
  );
});

// ------------------------------------------------------------- mainnet.ts

test("control: mainnet.ts status with a state file that agrees with lib.ts reads the contract", () => {
  const { status, out, err, reads } = run("mainnet", ["status"], { AUDIT6_STATE: JSON.stringify({ contract: MAINNET_CONTRACT }) });
  assert.equal(status, 0, err);
  assert.match(out, new RegExp(`contract: ${MAINNET_CONTRACT}`));
  assert.match(out, new RegExp(`owner: ${OWNER}`));
  assert.match(out, new RegExp(`code hash: ${RELEASE_HASH}`));
  assert.match(out, /claim keys: VESTKEY-f56bea/);
  assert.ok(reads.some((line) => line.includes("getClaimKeyCollection")), "the stand-in answered the SDK's query");
});

test("FAILS: mainnet.ts status on a clone without a state file names the contract lib.ts names, not 'not deployed'", () => {
  const { out, all } = run("mainnet", ["status"]);
  // Today: "contract: not deployed".
  assert.doesNotMatch(out, /not deployed/);
  assert.match(all, new RegExp(MAINNET_CONTRACT));
});

test("FAILS: mainnet.ts deploy does not offer to deploy while lib.ts names a contract that runs", () => {
  const { status, out, all, writes } = run("mainnet", ["deploy"]);
  assert.deepEqual(writes, [], "a dry run writes nothing");
  // Today: "Would run (dry run, nothing sent): deploy 8 bytes, code hash 0e9ebff7..., upgradeable, readable,
  // not payable", then "contract: not deployed", exit 0.
  assert.doesNotMatch(out, /Would run[^\n]*deploy/, "the step offers a second deployment of a contract that is already deployed");
  assert.notEqual(status, 0);
  assert.match(all, new RegExp(MAINNET_CONTRACT), "the refusal names the contract that is already there");
});
