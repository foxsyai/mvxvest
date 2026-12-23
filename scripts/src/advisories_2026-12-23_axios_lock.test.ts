// Advisory published on the evening of 23 Dec 2026: axios 1.21.1, which
// sdk-core brings into the owner's tool, has GHSA-26pv-57r2-4g6r (medium).
// With a baseURL of nothing but slashes, a path that starts with a backslash
// or a tab leaves for another host, with the default headers. Fixed in 1.22.0.
// The tool only asks full https addresses, so nothing here reaches it.
//
// Expected once fixed: the override in scripts/pnpm-workspace.yaml raised, as
// in dapp/pnpm-workspace.yaml, and `pnpm install`.
//
//   cd scripts && node --import tsx --test src/advisories_2026-12-23_axios_lock.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const lock = readFileSync(join(import.meta.dirname, "..", "pnpm-lock.yaml"), "utf8");

test("the locked axios is at least 1.22.0 (GHSA-26pv-57r2-4g6r)", () => {
  const versions = [...lock.matchAll(/^  axios@(\d+)\.(\d+)\.(\d+):/gm)].map((m) =>
    m.slice(1, 4).map(Number),
  );
  assert.ok(versions.length > 0, "axios is not in the lock");
  const unpatched = versions
    .filter(([major, minor]) => major === 1 && minor < 22)
    .map((v) => v.join("."));
  assert.deepEqual(unpatched, [], "axios under 1.22.0 in scripts/pnpm-lock.yaml");
});
