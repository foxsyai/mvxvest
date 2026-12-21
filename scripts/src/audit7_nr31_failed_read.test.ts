// Seventh audit, nr 31: a read that fails is not "nothing pending".
//
// `status` is how the owners find a proposal that must be withdrawn: one more
// signature carries it out at any later time (sixth audit, A6-FND-04). It took
// an error of the API (a rate limit, an outage) for an empty answer: the
// action was left out of the list or shown with "0 valid signature(s)", which
// reads as "nobody has to unsign". `sign` said "No pending action" the same way.
//
//   cd scripts && node --import tsx --test src/audit7_nr31_failed_read.test.ts
//
// The controls pass on 66785bc; the tests marked FAILS fail there.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

// As in audit7_multisig_mock.ts (not imported: the mock replaces `fetch` in whatever process loads it).
const MULTISIG = "erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3";

const run = (args: string[], chain: unknown) => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("MVXVEST_")) delete env[name];
  Object.assign(env, { MVXVEST_NETWORK: "devnet", MVXVEST_MULTISIG: MULTISIG, AUDIT7_CHAIN: JSON.stringify(chain) });
  const result = spawnSync(process.execPath, ["--import", "tsx", "--import", "./src/audit7_multisig_mock.ts", "src/multisig.ts", ...args], {
    env,
    encoding: "utf8",
  });
  return { status: result.status, out: result.stdout, all: result.stdout + result.stderr };
};
const pending = { 3: ["pauseCreation"], 7: ["unpauseCreation"] };
const HOW = ["http", "code", "body"];

test("control: status lists both pending actions with their signatures, and passes over the finished ones", () => {
  const { status, out, all } = run(["status"], { pending, last: 8 });
  assert.equal(status, 0, all);
  assert.match(out, /quorum 2/);
  assert.match(out, /actions so far: 8/);
  assert.deepEqual(out.match(/pending #\d+, \d+ valid/g), ["pending #3, 1 valid", "pending #7, 1 valid"]);
});

test("control: an action nobody signed is shown with 0, and a multisig without actions with none", () => {
  assert.match(run(["status"], { pending, signatures: 0 }).out, /pending #3, 0 valid signature/);
  const none = run(["status"], {});
  assert.equal(none.status, 0, none.all);
  assert.match(none.out, /actions so far: 0/);
});

for (const [view, what] of [
  ["getActionData 03", "an action"],
  ["getActionLastIndex", "how many actions there are"],
  ["getActionValidSignerCount 03", "an action's signatures"],
  ["getQuorum", "the quorum"],
  ["getAllBoardMembers", "the board"],
]) {
  test(`FAILS: status stops when ${what} cannot be read, and says so`, () => {
    // The action and the board can be empty by right; a number always has a value.
    for (const how of /Data|Board/.test(view) ? HOW : [...HOW, "empty"]) {
      const { status, out, all } = run(["status"], { pending, fails: { [view]: how } });
      assert.notEqual(status, 0, `${view} ${how}: the list looks complete\n${all}`);
      assert.match(all, new RegExp(`${view.split(" ")[0]} could not be read`));
      assert.doesNotMatch(out, /#3, 0 valid|actions so far: 0|quorum 0/);
    }
  });
}

test("FAILS: a list that stops half way says that it is not complete", () => {
  const { out, all } = run(["status"], { pending, fails: { "getActionData 05": "http" } });
  assert.match(out, /pending #3/);
  assert.match(all, /not complete/i);
});

test("FAILS: sign does not say 'No pending action' when the action cannot be read", () => {
  for (const how of HOW) {
    const { status, all } = run(["sign", "7"], { pending, fails: { "getActionData 07": how } });
    assert.notEqual(status, 0);
    assert.doesNotMatch(all, /No pending action/);
    assert.match(all, /getActionData could not be read/);
  }
  assert.match(run(["sign", "4"], { pending }).all, /No pending action 4/);
});

test("control: discard stops when the signatures cannot be read", () => {
  for (const how of HOW) {
    const { status, out, all } = run(["discard", "7"], { pending, fails: { "getActionValidSignerCount 07": how } });
    assert.notEqual(status, 0, all);
    assert.doesNotMatch(out, /data: {3}discardAction/);
  }
});
