// Sixth audit (5 Dec 2026), proto, A6-PRO-03: the hash a signer "derives
// alone" follows a folder that any earlier contract build could have changed.
//
// `sc-meta reproducible-build build` runs the pinned image with three folders
// of the host mounted read-write: /tmp/multiversx_sc_meta_builder/cargo-registry,
// cargo-git and cargo-target-dir. The path is fixed (TMPDIR does not move it),
// it sits in the system's temp folder, it is shared by every project built on
// the machine and nothing ever empties it. Cargo never checks an unpacked
// crate again, and a project's build script runs inside the container with
// those folders writable. Shown in the audit with the same image and command
// on a private copy of the cache:
//
//   1. the repository at ea6ca29, empty cache        -> 0e9ebff7... (the release)
//   2. a look-alike (one build.rs added), same cache -> builds, exit 0
//   3. the repository at ea6ca29 again, untouched    -> a365fcf0..., exit 0, no warning
//
// So a signer who once built someone else's contract (a fork to check, a
// look-alike, any project with a hostile dependency) derives another hash for
// mvxvest afterwards, and that hash is the attacker's to choose. docs/DEPLOY.md
// sends every signer to the command in "1. Build" and says each derives the
// release hash alone: the command must start from an empty cache.
//
// The first test passes today; the second fails until the build section
// removes the builder's cache before it builds.
//
//   cd scripts && node --import tsx --test src/audit6_proto_A6-PRO-03.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const DEPLOY = readFileSync(new URL("../../docs/DEPLOY.md", import.meta.url), "utf8");

/** "## 1. Build": the one command every runbook sends a signer to. */
const buildSection = () => {
  const section = /^## 1\. Build\n([\s\S]*?)(?=^## )/m.exec(DEPLOY);
  assert.ok(section, "docs/DEPLOY.md has a section called 1. Build");
  return section![1];
};

test("control: the build section pins the image by digest, and the runbooks send each signer to it", () => {
  assert.match(buildSection(), /sc-meta reproducible-build build --docker-image multiversx\/sdk-rust-contract-builder@sha256:[0-9a-f]{64}/);
  // The incident runbook: "Build the release with the reproducible build", "each deriving the release hash alone".
  assert.match(DEPLOY, /\[reproducible build\]\(#1-build\)/);
  assert.match(DEPLOY, /each deriving the release hash alone/);
});

test("A6-PRO-03: the build a signer derives the hash from starts from an empty builder cache", () => {
  const section = buildSection();
  const build = section.indexOf("sc-meta reproducible-build build");
  const emptied = section.search(/rm -rf\s+\/tmp\/multiversx_sc_meta_builder\b/);
  assert.ok(
    emptied >= 0 && emptied < build,
    "docs/DEPLOY.md, 1. Build: nothing removes /tmp/multiversx_sc_meta_builder before `sc-meta reproducible-build build`, " +
      "so the build reuses whatever an earlier build of any project left there and can give another code hash without a word",
  );
});
