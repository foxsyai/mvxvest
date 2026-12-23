// The compiled releases kept in the repository for the upgrade tests are the
// code mainnet ran: each file's blake2b-256, the chain's code hash, is the
// release's (CHANGELOG.md, MAINNET.md). The upgrade scenarios say "from the
// code mainnet runs" and are only worth what these files are; a file replaced
// by another build would leave them green (review of PR #63, 23 Dec 2026).
// Versions 1 and 3 are also checked by scripts/release/tests/blake2b.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blake2b } from "@noble/hashes/blake2b";

const scenarios = join(process.cwd(), "../contracts/vesting/scenarios");
const codeHash = (file: string) => Buffer.from(blake2b(readFileSync(join(scenarios, file)), { dkLen: 32 })).toString("hex");

const releases: [string, string, number][] = [
  ["v1/mvxvest-v1.wasm", "fd32f4e161653fe2f5c5b673dc8f2786d718a21f4ec25b663c365afcf5a67d32", 1],
  ["v3/mvxvest-v3.wasm", "65c689b9d0cefdc5e39e2d1f4e7110e0c3da787a8a56dbf163a3d59ce6e6101d", 3],
  ["v4/mvxvest-v4.wasm", "0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246", 4],
];

for (const [file, hash, version] of releases) {
  test(`scenarios/${file} is version ${version} as mainnet ran it`, () => {
    assert.equal(codeHash(file), hash);
  });
}
