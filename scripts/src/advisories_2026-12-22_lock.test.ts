// Advisory published on 22 Dec 2026, after that day's scheduled audit passed:
// axios 1.20.0, which sdk-core brings into the owner's tool, has
// GHSA-6746-99mh-37fc (high), an uncaught exception in fetch signal cleanup
// once Object.prototype is polluted. Fixed in 1.21.0. `pnpm audit --prod
// --audit-level=high` here gates CI, so it refuses until the lock moves.
//
// Expected once fixed: an override in scripts/pnpm-workspace.yaml, as in
// dapp/pnpm-workspace.yaml, and `pnpm install`.
//
//   cd scripts && node --import tsx --test src/advisories_2026-12-22_lock.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const lock = readFileSync(join(import.meta.dirname, "..", "pnpm-lock.yaml"), "utf8");

test("the locked axios is at least 1.21.0 (GHSA-6746-99mh-37fc)", () => {
  const versions = [...lock.matchAll(/^  axios@(\d+)\.(\d+)\.(\d+):/gm)].map((m) =>
    m.slice(1, 4).map(Number),
  );
  assert.ok(versions.length > 0, "axios is not in the lock");
  const unpatched = versions
    .filter(([major, minor]) => major === 1 && minor < 21)
    .map((v) => v.join("."));
  assert.deepEqual(unpatched, [], "axios under 1.21.0 in scripts/pnpm-lock.yaml");
});
