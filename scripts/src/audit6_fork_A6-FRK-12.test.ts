// Audit 6 (fork), A6-FRK-12: the launch tool hands a contract over to the
// multisig only after the creation of vestings is open.
//
// docs/DEPLOY.md walks a launch in this order: deploy, pause, collections,
// noburn, display, unpause, handover, sweep. The order is not only written
// down: `mainnet.ts handover` refuses a paused contract ("Unpause first: after
// the hand-over only the multisig can."). So every deployment made with the
// tool accepts vestings while the wallet that deployed it, one key in a file,
// still owns an upgradeable contract: whoever has that key can replace the
// code and with it move everything locked. Nothing ends that state but the
// operator's next command, and whoever runs their own copy can stay in it for
// as long as they like.
//
// Nothing needs that order: a multisig opens creation by a vote
// (`multisig.ts propose unpause`, which the incident runbook already uses to
// undo a pause).
//
// The tools are run for real against a stand-in chain (audit6_fork_mock.ts):
// no network, no key, nothing sent (a dry run), no file written.
//
//   cd scripts && node --import tsx --test src/audit6_fork_A6-FRK-12.test.ts
//
// The test marked FAILS fails on main at ea6ca29. Expected once fixed: a
// paused contract can be handed over, so that no vesting is ever created
// under a single key, and the multisig opens it afterwards.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { Address } from "@multiversx/sdk-core";
import { MAINNET_CONTRACT } from "./lib.js";

// The same made-up addresses as audit6_fork_mock.ts (not imported: the mock
// replaces `fetch` and the file system of whatever process loads it).
const MULTISIG = Address.newFromHex(`00000000000000000500${"33".repeat(22)}`).toBech32();
const DEPLOYER = Address.newFromHex("77".repeat(32)).toBech32();
const CONTRACT_HEX = Address.newFromBech32(MAINNET_CONTRACT).toHex();
const UNPAUSE = Buffer.from("unpauseCreation").toString("hex");
const STATE = JSON.stringify({ contract: MAINNET_CONTRACT });

/** Runs one of the tools on the stand-in mainnet, without MVXVEST_MAINNET_GO: nothing can be signed. */
const run = (tool: "mainnet" | "multisig", args: string[], env: Record<string, string>) => {
  // Nothing of the caller's shell decides what these runs do: only what the test names.
  const clean: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(clean)) if (/^(MVXVEST_|AUDIT6_)/.test(name)) delete clean[name];
  Object.assign(clean, { MVXVEST_NETWORK: "mainnet", AUDIT6_STATE: STATE }, env);
  const result = spawnSync(process.execPath, ["--import", "tsx", "--import", "./src/audit6_fork_mock.ts", `src/${tool}.ts`, ...args], {
    env: clean,
    encoding: "utf8",
  });
  const err = result.stderr
    .split("\n")
    .filter((line) => !line.startsWith("AUDIT6_"))
    .join("\n");
  const writes = result.stderr.split("\n").filter((line) => line.startsWith("AUDIT6_WRITE "));
  // What the tool said when it stopped: the error's own message.
  const said = /^Error: ([^\n]*)$/m.exec(err)?.[1] ?? "";
  return { status: result.status, out: result.stdout, err, said, writes };
};

/** A hand-over to the multisig, typed as docs/DEPLOY.md says, of a contract its deployer still owns. */
const handover = (chain: Record<string, string>) =>
  run("mainnet", ["handover"], {
    MVXVEST_MULTISIG: MULTISIG,
    MVXVEST_MULTISIG_CONFIRM: MULTISIG.slice(-6),
    AUDIT6_BEFORE_HANDOVER: "1",
    ...chain,
  });
const OFFERED = new RegExp(`ChangeOwnerAddress of ${MAINNET_CONTRACT} to ${MULTISIG}`);

test("control: an open contract that its deployer still owns is offered to the multisig", () => {
  const { status, out, err, writes } = handover({});
  assert.equal(status, 0, err);
  assert.match(out, /quorum 2 of 3 board members/, "the multisig was read");
  assert.match(out, OFFERED);
  assert.match(out, new RegExp(`owner: ${DEPLOYER}`), "nothing was sent: the deployer still owns it");
  assert.deepEqual(writes, [], "a dry run writes nothing");
});

test("control: a multisig opens a paused contract by a vote, so nothing has to be open before the hand-over", () => {
  const { status, out, err } = run("multisig", ["propose", "unpause"], { MVXVEST_MULTISIG: MULTISIG, AUDIT6_PAUSED: "1" });
  assert.equal(status, 0, err);
  assert.match(out, new RegExp(`data: {3}proposeAsyncCall@${CONTRACT_HEX}@@${UNPAUSE}`));
});

test("FAILS: a paused contract that its deployer still owns can be handed over", () => {
  const { status, out, said, writes } = handover({ AUDIT6_PAUSED: "1" });
  assert.deepEqual(writes, [], "a dry run writes nothing");
  // Today: "Unpause first: after the hand-over only the multisig can.", exit 1. The tool wants the
  // contract open, with one key as its owner, before it lets the multisig have it.
  assert.equal(said, "", "the tool refuses to hand a paused contract over");
  assert.match(out, OFFERED);
  assert.equal(status, 0);
});
