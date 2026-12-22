// Eighth audit, backlog: before a bounced payout goes out, the owners' tool looks for the
// same one among the multisig's pending actions (nr 32), but only among the asynchronous
// calls. The multisig can hold the same call as a transfer-execute (kind 5 of its Action
// enum, the same fields), which pays the holder just as well: that one was skipped, and
// the tool said that no other proposal pays the token out. What it cannot decode was
// skipped too, or read short; it is now said to be unread.
//
//   cd scripts && node --import tsx --test src/audit8_backlog_payout_kinds.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { Address } from "@multiversx/sdk-core";

const MULTISIG = "erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3";
const MVXVEST = "erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp";
const TOKEN = "FOXSY-5d5f3e";
const HOLDER = "22".repeat(32);
const hex = (text: string) => Buffer.from(text).toString("hex");
const u32 = (n: number) => n.toString(16).padStart(8, "0");
const nested = (bytes: string) => u32(bytes.length / 2) + bytes;

/** Action <kind>(CallActionData { to, egld_amount, endpoint_name, arguments }), as the multisig stores it. */
const call = (kind: number, endpoint: string, args: string[], to = MVXVEST) =>
  kind.toString(16).padStart(2, "0") + Address.newFromBech32(to).toHex() + nested("") + nested(hex(endpoint)) + u32(args.length) + args.map(nested).join("");
const payout = (kind: number) => call(kind, "recoverSurplus", [hex(TOKEN), HOLDER, "0f4240"]);

/** `actions` waits as #3; the payout is proposed, or performed as #7. */
const run = (command: "propose" | "perform", action: string, ...more: string[]) => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("MVXVEST_")) delete env[name];
  Object.assign(env, {
    MVXVEST_NETWORK: "devnet",
    MVXVEST_MULTISIG: MULTISIG,
    AUDIT7_CHAIN: JSON.stringify({ last: 7, signatures: 2, pending: command === "perform" ? { 7: ["recoverSurplus", hex(TOKEN), HOLDER, "0f4240"] } : {} }),
    AUDIT8_ACTIONS: JSON.stringify({ 3: action }),
  });
  const args = command === "propose" ? ["propose", "recover-surplus", TOKEN, Address.newFromHex(HOLDER).toBech32(), "1000000"] : ["perform", "7"];
  const result = spawnSync(process.execPath, ["--import", "tsx", "--import", "./src/audit8_multisig_kinds_mock.ts", "src/multisig.ts", ...args, ...more], { env, encoding: "utf8" });
  return { status: result.status, out: result.stdout, all: result.stdout + result.stderr };
};

for (const [kind, what] of [[6, "an asynchronous call (control)"], [5, "a transfer-execute"]] as const) {
  test(`the same payout pending as ${what} stops this one`, () => {
    for (const command of ["propose", "perform"] as const) {
      const { status, out, all } = run(command, payout(kind));
      assert.notEqual(status, 0, all);
      assert.match(all, /action #3/);
      assert.doesNotMatch(out, /^ {2}data:/m);
    }
  });
}

test("actions that call nothing on the contract do not stop it (control)", () => {
  const boardMember = `01${"55".repeat(32)}`;
  const quorum = `04${u32(2)}`;
  const elsewhere = call(5, "", [], Address.newFromHex(HOLDER).toBech32());
  for (const action of [boardMember, quorum, elsewhere, call(5, "pauseCreation", [])]) {
    const { status, all } = run("propose", action);
    assert.equal(status, 0, all);
    assert.doesNotMatch(all, /WARNING|could not be read/);
  }
});

test("an action this tool does not know, or cannot read to its end, is unread and not none", () => {
  for (const action of [`09${"55".repeat(40)}`, `${payout(6)}00`, `${payout(5)}00`, payout(5).slice(0, -2), payout(6).slice(0, -2)]) {
    const { status, all } = run("propose", action);
    assert.notEqual(status, 0, `said nothing of ${action.slice(0, 2)}:\n${all}`);
    assert.match(all, /pending proposals could not be read/);
    assert.equal(run("propose", action, "unread").status, 0, "a signer who read it in mvxsafe.io can go on");
  }
});
