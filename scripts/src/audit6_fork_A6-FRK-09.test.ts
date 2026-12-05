// Audit 6 (fork), A6-FRK-09: the incident runbook has no case for the incident
// a public release makes most likely: a copy of the site at another address, a
// look-alike key collection on a marketplace, or a fake "new version" that
// asks holders to send their keys.
//
// docs/DEPLOY.md's runbook covers a bug in the contract, a fault of the site
// and a stuck key or payout. For a look-alike it says nothing: who checks that
// it is one, where it is reported (the address's registrar and host, the
// wallets' and explorers' lists of fraudulent sites, the marketplace), where
// holders are told and in which words, and what the site itself shows
// meanwhile. On the day it happens the answer is made up under pressure, and
// the one place holders would look, the site, has no way to say it.
//
// Expected once fixed: a case in the runbook. The control passes today.
//
//   cd scripts && node --import tsx --test src/audit6_fork_A6-FRK-09.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT } from "./lib.js";

const deploy = readFileSync(join(ROOT, "docs/DEPLOY.md"), "utf8");
const runbook = deploy.slice(deploy.indexOf("## Incident runbook"));

test("control: the runbook is there and covers a bug and a stuck key", () => {
  assert.ok(deploy.includes("## Incident runbook"));
  assert.match(runbook, /\*\*A bug is found or reported\*\*/);
  assert.match(runbook, /\*\*A stuck key or a bounced payout\.\*\*/);
  assert.match(runbook, /nobody will ever ask for a key or a signature/);
});

test("FAILS: the runbook has a case for a copy of the site, a look-alike collection or a fake new version", () => {
  const paragraphs = runbook.split(/\n\s*\n/);
  const found = paragraphs.find((paragraph) => /look-?alike|copy of the site|phishing|fake|impersonat/i.test(paragraph));
  assert.ok(found, "no paragraph of the runbook speaks of a look-alike, a copy of the site, phishing or a fake version");
  // Where it is reported and where holders are told.
  const at = runbook.indexOf(found);
  const section = runbook.slice(at, at + 3000);
  assert.match(section, /report/i, "where a look-alike is reported");
  assert.match(section, /holders|users/i, "what holders are told, and where");
});
