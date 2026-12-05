// Audit 6 (fork), A6-FRK-06: the repository says nothing to whoever runs their
// own copy of mvxvest, and its defaults are another deployment's.
//
// The source is public under the GPL and the announcement invites forks. The
// README and docs/DEPLOY.md describe one deployment, the original, with its
// names in the code: the contract in dapp/src/config/config.mainnet.ts and in
// scripts/src/lib.ts (MAINNET_CONTRACT), its code hash, its two key
// collections, its owner multisig, quorum and three signers, the WalletConnect
// project (sharedConfig.ts, "any other origin is refused"), the repository the
// site sends people to with a stuck payout (GITHUB_REPO_URL), the security
// contact (public/.well-known/security.txt), the server and the two folders
// in dapp/deploy.sh, the protective headers that exist only in
// scripts/server/nginx-mvxvest.io.conf, the contract printed in the
// beneficiaries' PDF, and in the launch tools the collections' name and ticker
// ("MvxVestClaimKey", "VESTKEY") and key pictures served from mvxvest.io.
//
// Nothing lists them. A copy that changes the two constants the site forces
// (the contract, or nothing works; the owner, or the banner is red) passes
// every test and every gate while it still names the original's signers,
// quorum and collections as its own (A6-FRK-01, A6-FRK-03), aims its owner
// tools at the original's contract (A6-FRK-04) and mints keys with the
// original's name, ticker and pictures. Nor does anything tell its operator
// what their own users depend on: the wallet that deploys owns an upgradeable
// contract, and an owner can replace the code and with it move everything
// locked, until the hand-over to a multisig.
//
// Expected once fixed: one section, in the README or in docs/, addressed to
// whoever runs their own copy, that lists what to change, says what the owner
// key can do and asks for another name, ticker, pictures and address. These
// tests read the words, so they ask for little: a heading, and the names
// below somewhere under it.
//
//   cd scripts && node --import tsx --test src/audit6_fork_A6-FRK-06.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT } from "./lib.js";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
/** What a reader of the repository is sent to: the root's texts and the docs folder's own pages. */
const pages = () =>
  [
    "README.md",
    "CONTRIBUTING.md",
    "NOTICE",
    "NOTICE.md",
    ...readdirSync(join(ROOT, "docs"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => `docs/${name}`),
  ].filter((path) => existsSync(join(ROOT, path)));

const FOR_A_COPY = /\b(your|their|one's) own (copy|deployment|instance|service|contract)\b|\bfork(s|ing|ed)?\b|\bself.?host/i;

/** The text under the first heading addressed to whoever runs their own copy, up to the next heading of its level. */
const sectionForACopy = (): { path: string; text: string } | undefined => {
  for (const path of pages()) {
    const lines = read(path).split("\n");
    const at = lines.findIndex((line) => /^#{1,4} /.test(line) && FOR_A_COPY.test(line));
    if (at < 0) continue;
    const level = /^#+/.exec(lines[at])![0].length;
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((line) => new RegExp(`^#{1,${level}} `).test(line));
    return { path, text: [lines[at], ...(end < 0 ? rest : rest.slice(0, end))].join("\n") };
  }
  return undefined;
};
const section = () => {
  const found = sectionForACopy();
  assert.ok(found, `no heading in ${pages().join(", ")} is addressed to whoever runs their own copy`);
  return found.text;
};

test("control: the README sends a reader to docs/DEPLOY.md, which walks the launch to the hand-over", () => {
  assert.match(read("README.md"), /\[docs\/DEPLOY\.md\]\(docs\/DEPLOY\.md\)/);
  const deploy = read("docs/DEPLOY.md");
  assert.match(deploy, /pnpm tsx src\/mainnet\.ts handover/);
  assert.match(deploy, /upgradeable, readable, not payable/);
});

test("control: what a copy would have to change is where this test says it is", () => {
  const mainnet = read("dapp/src/config/config.mainnet.ts");
  for (const name of ["contractAddress", "contractCodeHashes", "keyCollections", "ownerMultisig", "ownerQuorum", "ownerSigners"]) {
    assert.match(mainnet, new RegExp(`export const ${name}\\b`), name);
  }
  const shared = read("dapp/src/config/sharedConfig.ts");
  assert.match(shared, /export const walletConnectV2ProjectId\b/);
  assert.match(shared, /export const GITHUB_REPO_URL\b/);
  assert.match(read("scripts/src/lib.ts"), /export const MAINNET_CONTRACT\b/);
  assert.match(read("dapp/deploy.sh"), /^REMOTE=/m);
  assert.match(read("scripts/server/nginx-mvxvest.io.conf"), /Content-Security-Policy/);
  assert.ok(existsSync(join(ROOT, "dapp/public/.well-known/security.txt")));
});

test("FAILS: a section tells whoever runs their own copy what to change, by name", () => {
  const text = section();
  const missing = [
    "contractAddress",
    "contractCodeHashes",
    "keyCollections",
    "ownerMultisig",
    "ownerQuorum",
    "ownerSigners",
    "walletConnectV2ProjectId",
    "GITHUB_REPO_URL",
    "MAINNET_CONTRACT",
    "deploy.sh",
    "nginx",
    "security.txt",
  ].filter((name) => !text.includes(name));
  assert.deepEqual(missing, [], "each of these is another deployment's until a copy changes it");
  assert.match(text, /beneficiar/i, "the beneficiaries' guide prints the original's contract");
});

test("FAILS: it says what their users depend on: who owns the contract and what an owner can do", () => {
  const text = section();
  assert.match(text, /upgrad/i, "the contract is upgradeable");
  assert.match(text, /owner/i);
  assert.match(text, /multisig/i, "a multisig, not one key");
  assert.match(text, /hand.?over|ChangeOwnerAddress/i, "the deploying wallet owns the contract until it is handed over");
  assert.match(text, /2 ?%|200 basis/i, "the token fee's cap");
  assert.match(text, /1 EGLD/, "the flat fee's cap");
  assert.match(text, /0\.05 EGLD/, "what issuing each collection costs");
  assert.match(text, /reproducible/i);
  assert.match(text, /code hash/i);
});

test("FAILS: it asks a copy to be told apart: another name, ticker, pictures and address", () => {
  const text = section();
  assert.match(text, /another name|(its|your|their) own name|under (a|another) name/i);
  assert.match(text, /ticker/i, "VESTKEY and VESTCANCEL are the original's tickers");
  assert.match(text, /picture|image/i, "the launch tools point new keys at pictures served from mvxvest.io");
  assert.match(text, /domain|address bar|own address/i);
});
