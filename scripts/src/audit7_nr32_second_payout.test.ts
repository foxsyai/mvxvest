// Seventh audit, nr 32: the same bounced payout can be voted a second time.
//
// What bounced back is one figure per token, the surplus. The contract keeps
// no record of which bounced transaction was already paid back, only the
// event surplusRecovered(token, to; amount). A holder who was paid can ask
// again with the same transaction: its events still name them and the amount,
// so every check of the runbook holds, and while another holder's payout of
// at least that amount waits in the surplus, the contract pays it out to the
// first one. `sign` compared the amount with the surplus and nothing else.
//
// The tool now reads the contract's surplusRecovered events and the
// multisig's pending proposals. An equal payout (the token and the amount,
// whoever receives it: the holder can ask for another address the second
// time) is refused until the signer adds the word "again", for an honest
// second one. What could not be read is said, never taken for "none".
//
// A review of the first repair found three gaps, tested at the end: EGLD
// spelled another way was not matched, what could not be read did not stop a
// perform, and only an equal amount was noticed.
//
//   cd scripts && node --import tsx --test src/audit7_nr32_second_payout.test.ts
//
// The controls pass on 66785bc; the tests marked FAILS fail there.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Address } from "@multiversx/sdk-core";

// As in audit7_multisig_mock.ts (not imported: the mock replaces `fetch` in whatever process loads it).
const MULTISIG = "erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3";
const TOKEN = "FOXSY-5d5f3e";
const HOLDER = "22".repeat(32);
const OTHER = "44".repeat(32);
const bech32 = (hex: string) => Address.newFromHex(hex).toBech32();
const hex = (text: string) => Buffer.from(text).toString("hex");
/** 1,000,000 units. */
const AMOUNT = "0f4240";
const HASH = "ab".repeat(32);

const recover = (to = HOLDER, amount: string | undefined = AMOUNT) => ["recoverSurplus", hex(TOKEN), to, ...(amount ? [amount] : [])];
const sent = (to = HOLDER, amount = AMOUNT, token = TOKEN, txHash = HASH) => ({
  txHash,
  identifier: "recoverSurplus",
  topics: [hex("surplusRecovered"), hex(token), to],
  data: amount,
});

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
const propose = (chain: unknown, ...more: string[]) =>
  run(["propose", "recover-surplus", TOKEN, bech32(HOLDER), "1000000", ...more], chain);

test("control: a first payout is proposed, signed and performed", () => {
  const proposed = propose({});
  assert.equal(proposed.status, 0, proposed.all);
  assert.match(proposed.out, /data: {3}proposeAsyncCall@/);
  for (const [command, data] of [["sign", "sign@07"], ["perform", "performAction@07"]]) {
    const { status, out, all } = run([command, "7"], { pending: { 7: recover() } });
    assert.equal(status, 0, all);
    assert.ok(out.includes(`data:   ${data}`), all);
    assert.doesNotMatch(all, /WARNING|could not be read/);
  }
});

test("FAILS: a payout equal to one already sent is refused by propose, sign and perform, naming its transaction", () => {
  const chain = { pending: { 7: recover() }, events: [sent()] };
  for (const result of [propose({ events: chain.events }), run(["sign", "7"], chain), run(["perform", "7"], chain)]) {
    assert.notEqual(result.status, 0, `the same payout goes out twice:\n${result.all}`);
    assert.doesNotMatch(result.out, /^ {2}data:/m);
    assert.ok(result.all.includes(HASH), "the signer needs the earlier transaction to compare");
    assert.match(result.all, /"again"/, "how an honest second payout is made must be said");
  }
});

test("FAILS: the second time to another address is the same payout too", () => {
  const { status, all } = run(["sign", "7"], { pending: { 7: recover(OTHER) }, events: [sent(HOLDER)] });
  assert.notEqual(status, 0, all);
  assert.ok(all.includes(bech32(HOLDER)), "whom the earlier one paid is said");
});

test("FAILS: a payout equal to one still pending is refused, naming the action", () => {
  const pending = { 3: recover(), 7: recover() };
  const second = run(["sign", "7"], { pending });
  assert.notEqual(second.status, 0, second.all);
  assert.match(second.all, /action #3/);
  const proposed = propose({ pending: { 3: recover() } });
  assert.notEqual(proposed.status, 0, proposed.all);
  assert.match(proposed.all, /action #3/);
});

test("FAILS: a pending payout without an amount sends the whole surplus, so this one too", () => {
  const { status, all } = propose({ pending: { 3: recover(OTHER, "") } });
  assert.notEqual(status, 0, all);
  assert.match(all, /action #3/);
});

test("FAILS: a payout without an amount is compared by what it would send", () => {
  const { status, all } = run(["sign", "7"], { pending: { 7: recover(HOLDER, "") }, events: [sent()], surplus: 1_000_000 });
  assert.notEqual(status, 0, all);
  assert.ok(all.includes(HASH));
});

test("FAILS: an honest second payout goes on with the word again, which is said", () => {
  const events = [sent()];
  const chain = { pending: { 7: recover() }, events };
  for (const [result, data] of [
    [propose({ events }, "again"), "proposeAsyncCall@"],
    [run(["sign", "7", "again"], chain), "sign@07"],
    [run(["perform", "7", "again"], chain), "performAction@07"],
  ] as const) {
    assert.equal(result.status, 0, result.all);
    assert.ok(result.out.includes(`data:   ${data}`), result.all);
    assert.match(result.out, /WARNING: .*may be this same one/, "the choice is still visible to who reads the output");
    assert.ok(result.out.includes(HASH));
  }
  assert.match(propose({ events }, "again").out, new RegExp(`data: {3}proposeAsyncCall@[^\\n]*@${AMOUNT}\\n`), "the word is not sent to the contract");
});

test("FAILS: other payouts of the token are listed and do not stop this one", () => {
  const { status, out, all } = run(["sign", "7"], {
    pending: { 5: ["pauseCreation"], 7: recover() },
    events: [sent(OTHER, "05"), sent(HOLDER, AMOUNT, "OTHER-a1b2c3", "cd".repeat(32))],
  });
  assert.equal(status, 0, all);
  assert.match(out, new RegExp(`5 units .*${bech32(OTHER)}.*${HASH}`));
  assert.doesNotMatch(all, /(cd){32}/, "another token's payout is not this one's");
});

test("FAILS: an equal payout behind more than a page of events is found", () => {
  const events = [...Array.from({ length: 130 }, (_, i) => sent(OTHER, "05", TOKEN, i.toString(16).padStart(64, "0"))), sent()];
  const { status, all } = run(["sign", "7"], { pending: { 7: recover() }, events });
  assert.notEqual(status, 0, "the first page is not the whole list");
  assert.ok(all.includes(HASH));
});

test("FAILS: payouts already sent that cannot be read are said to be unread, never none", () => {
  const base64 = (text: string) => Buffer.from(text, "hex").toString("base64");
  for (const state of [
    { fails: { events: "http" } },
    { fails: { events: "body" } },
    { events: [{ ...sent(), data: null }] },
    { events: [{ ...sent(), topics: [hex("surplusRecovered"), hex(TOKEN)] }] },
    // Not in the shape this tool knows: skipping it would read as "none".
    { events: [{ ...sent(), topics: sent().topics.map(base64) }], unfiltered: true },
  ]) {
    const { all, out } = run(["sign", "7"], { pending: { 7: recover() }, ...state });
    assert.match(out, /WARNING: .*already sent could not be read/, `${JSON.stringify(state)}\n${all}`);
    assert.doesNotMatch(out, /no earlier payout/);
  }
});

test("FAILS: pending proposals that cannot be read are said to be unread, never none", () => {
  for (const view of ["getActionLastIndex", "getActionData 03"]) {
    for (const how of ["http", "code", "body"]) {
      const { out, all } = run(["sign", "7"], { pending: { 3: recover(), 7: recover() }, fails: { [view]: how } });
      assert.match(out, /WARNING: .*pending proposals could not be read/, `${view} ${how}\n${all}`);
      assert.doesNotMatch(out, /no other pending proposal/);
    }
  }
});

test("control: a payout that will not be carried out can still be withdrawn", () => {
  const { status, out, all } = run(["unsign", "7"], { pending: { 7: recover() }, events: [sent()] });
  assert.equal(status, 0, all);
  assert.match(out, /data: {3}unsign@07/);
});

test("FAILS: the runbook has the signers look for an earlier payout before the vote, and says what again means", () => {
  const deploy = readFileSync(join(import.meta.dirname, "..", "..", "docs", "DEPLOY.md"), "utf8");
  const part = /^\*\*A stuck key or a bounced payout\.\*\*[\s\S]*?(?=^\*\*[A-Z]|^## )/m.exec(deploy)?.[0] ?? "";
  const beforeTheVote = part.slice(0, part.indexOf("**Vote it:**"));
  assert.match(beforeTheVote, /not (yet )?(been )?sent (on )?(already|before|yet)/i);
  assert.match(beforeTheVote, /MAINNET\.md/);
  assert.match(beforeTheVote, /surplusRecovered/);
  assert.match(part, /`again`/);
});

/** What the contract takes for EGLD (TokenId::new_backwards_compatible, multiversx-sc 0.65.1): all three are EGLD-000000. */
const EGLD = ["EGLD-000000", "EGLD", ""];
const recoverEgld = (token: string) => ["recoverSurplus", hex(token), HOLDER, AMOUNT];

test("FAILS (review 1): EGLD is one token however an action or an event spells it", () => {
  const events = [sent(HOLDER, AMOUNT, "EGLD-000000")];
  const signed = run(["sign", "7"], { pending: { 7: recoverEgld("EGLD") }, events });
  assert.notEqual(signed.status, 0, signed.all);
  assert.ok(signed.all.includes(HASH));
  assert.match(signed.out, /call recoverSurplus\(EGLD-000000, /, "the signer reads the token the contract takes");
  for (const spelled of EGLD) {
    for (const mine of ["EGLD-000000", "EGLD"]) {
      const { status, all } = run(["sign", "7"], { pending: { 3: recoverEgld(spelled), 7: recoverEgld(mine) } });
      assert.notEqual(status, 0, `"${mine}" against "${spelled}"\n${all}`);
      assert.match(all, /action #3/);
    }
  }
  const proposed = run(["propose", "recover-surplus", "EGLD", bech32(HOLDER), "1000000"], { events });
  assert.notEqual(proposed.status, 0, proposed.all);
  assert.match(proposed.out, /propose: recoverSurplus\(EGLD-000000, /);
});

const UNREAD = [{ events: "http" }, { events: "body" }, { getActionLastIndex: "code" }, { "getActionData 03": "http" }];

test("FAILS (review 2): propose and perform refuse when the earlier payouts cannot be read; again does not cover it", () => {
  for (const fails of UNREAD) {
    const chain = { pending: { 3: ["pauseCreation"], 7: recover() }, fails };
    for (const word of [[], ["again"]]) {
      for (const result of [propose(chain, ...word), run(["perform", "7", ...word], chain)]) {
        assert.notEqual(result.status, 0, `${JSON.stringify(fails)} ${word}\n${result.all}`);
        assert.doesNotMatch(result.out, /^ {2}data:/m);
        assert.match(result.all, /could not be read/);
        assert.match(result.all, /"unread"/, "the word that goes on is said");
      }
    }
  }
});

test("FAILS (review 2): the word unread goes on with a WARNING, and does not cover an equal payout", () => {
  for (const fails of UNREAD) {
    const { status, out, all } = run(["perform", "7", "unread"], { pending: { 3: ["pauseCreation"], 7: recover() }, fails });
    assert.equal(status, 0, all);
    assert.match(out, /WARNING: .*could not be read/);
    assert.match(out, /data: {3}performAction@07/);
  }
  const both = { pending: { 7: recover() }, events: [sent()], fails: { getActionLastIndex: "http" } };
  assert.notEqual(run(["perform", "7", "unread"], both).status, 0);
  assert.notEqual(run(["perform", "7", "again"], both).status, 0);
  const said = run(["perform", "7", "again", "unread"], both);
  assert.equal(said.status, 0, said.all);
});

test("FAILS (review 3): an earlier payout to the same recipient needs the word, whatever its amount", () => {
  const events = [sent(HOLDER, "05")];
  const refused = run(["perform", "7"], { pending: { 7: recover() }, events });
  assert.notEqual(refused.status, 0, refused.all);
  assert.match(refused.all, /same recipient/);
  assert.equal(run(["perform", "7", "again"], { pending: { 7: recover() }, events }).status, 0);
  assert.notEqual(run(["sign", "7"], { pending: { 3: recover(HOLDER, "05"), 7: recover() } }).status, 0);
});

test("FAILS (review 3): a payout of the whole surplus needs the word after any earlier one of the token", () => {
  const { status, all } = run(["sign", "7"], { pending: { 7: recover(HOLDER, "") }, events: [sent(OTHER, "05")] });
  assert.notEqual(status, 0, all);
  assert.match(all, /names no amount/);
});

test("FAILS (review 3): the tool and the runbook say what the check cannot know", () => {
  const read = (...path: string[]) => readFileSync(join(import.meta.dirname, "..", "..", ...path), "utf8").replace(/\n\/\/ /g, " ");
  for (const text of [read("scripts", "src", "multisig.ts"), read("docs", "DEPLOY.md")]) {
    assert.match(text, /cannot know which bounced transaction an earlier payout answered/);
  }
});
