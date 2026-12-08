// Sixth audit, red team (A6-RED-07): what is in node_modules and in pnpm's
// store ships under the commit's name.
//
// dapp/deploy.sh refuses a changed file, a file git ignores and a file hidden
// from git status, "but what is known to be generated": node_modules is on
// that list by name. It then runs `pnpm install --frozen-lockfile` and calls
// the result "exactly the locked dependencies". With the pnpm this repository
// pins (10.28.2), shown on 5 Dec 2026 in a throwaway project:
//
// - a file of a dependency replaced in node_modules stays as it is: the
//   install answers "Lockfile is up to date, resolution step is skipped" and
//   touches nothing;
// - a file changed in place is changed in pnpm's store as well (node_modules
//   holds hard links into it), for every project on the machine. With the
//   file's time put back, removing node_modules and installing again links
//   the changed file once more, and so does `--force` then. Only
//   `pnpm store status` says "Packages in the store have been mutated".
//
// So the bundle every visitor loads is built from whatever those two places
// hold on the laptop. How they come to differ from the lock:
//
// 1. Honestly: a line added to a dependency while hunting a bug, never taken
//    out. Nothing in git changes; every gate is green; the site names a clean
//    commit of main.
// 2. On purpose: a contributor's branch tried once on that laptop (its tests
//    run as the maintainer) rewrites a file of the SDK that builds
//    transactions, in the store, and puts its time back. Back on main the
//    tree is clean. The next ./deploy.sh mainnet ships it, from a commit that
//    never held it. No pull request is merged.
//
// Expected once fixed: deploy.sh does not build from a node_modules it found
// (it removes it first, or forces the install), and it does not trust a store
// that was changed (it asks `pnpm store status` and refuses, or installs from
// a store of its own).
//
// This runs the real dapp/deploy.sh of the commit in a throwaway clone: a
// local bare copy stands in for GitHub, pnpm is a stand-in that records its
// calls and what it finds and installs nothing, rsync and ssh only record,
// and curl fails, so the run ends where deploy.sh reads the chain's code hash:
// after the install and the audit, before anything is built. Nothing leaves
// the machine and the clone is removed.
//
//   cd scripts && node --import tsx --test src/audit6_redteam_A6-RED-07.test.ts
//
// The control passes on ea6ca29; the two tests marked FAILS fail there.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const REPO = join(import.meta.dirname, "..", "..");
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A dependency's file as the laptop holds it, inside the clone's dapp/. */
const CHANGED = join("node_modules", ".pnpm", "standin-dep@1.0.0", "node_modules", "standin-dep", "index.js");

/**
 * Runs the commit's dapp/deploy.sh for devnet in a throwaway clone.
 * `changedDependency`: node_modules already holds a dependency file that is not the lock's.
 * `storeChanged`: what `pnpm store status` answers, as pnpm does for a store that was mutated.
 */
function deploy({ changedDependency = false, storeChanged = false } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "mvxvest-audit6-"));
  try {
    const origin = join(tmp, "origin.git");
    const work = join(tmp, "work");
    const shim = join(tmp, "shim");
    const log = join(tmp, "calls.log");
    execFileSync("git", ["clone", "-q", "--bare", "--no-hardlinks", REPO, origin], { stdio: "ignore" });
    git(origin, "update-ref", "refs/heads/main", git(REPO, "rev-parse", "--verify", "HEAD^{commit}"));
    execFileSync("git", ["clone", "-q", origin, work], { stdio: "ignore" });
    git(work, "checkout", "-q", "--detach", "origin/main");
    git(work, "fetch", "-q", "origin", "main");
    if (changedDependency) {
      mkdirSync(join(work, "dapp", CHANGED, ".."), { recursive: true });
      writeFileSync(join(work, "dapp", CHANGED), "module.exports = 'changed on the laptop';\n");
      // git sees nothing: node_modules is ignored, and deploy.sh's own list lets it be.
      assert.equal(git(work, "status", "--porcelain", "--untracked-files=all", "--", "dapp"), "");
    }
    mkdirSync(shim);
    const standIn = (name: string, body: string) => {
      writeFileSync(join(shim, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
      chmodSync(join(shim, name), 0o755);
    };
    // Like pnpm on a tree it calls up to date, the install touches nothing; it notes what it found.
    standIn(
      "pnpm",
      [
        'case "$1 $2" in',
        `  "install "*|"install ") [ -e "${CHANGED}" ] && echo "AT-INSTALL the changed file is still there" >> "${log}"; exit 0;;`,
        `  "store status") ${storeChanged ? 'echo " ERR_PNPM_MODIFIED_DEPENDENCY  Packages in the store have been mutated" >&2; exit 1' : "exit 0"};;`,
        '  "audit "*) exit 0;;',
        "esac",
        'echo "(stand-in) pnpm $* was not expected" >&2',
        "exit 97",
      ].join("\n"),
    );
    for (const name of ["rsync", "ssh"]) standIn(name, "exit 0");
    // What `curl -f` answers when the API cannot be read: deploy.sh refuses there, before it builds.
    standIn("curl", "exit 22");
    // The devnet site's own deploy key (A6-OPS-01): a stand-in file, never read, since ssh is a stand-in.
    const key = join(shim, "..", "deploy-key");
    writeFileSync(key, "a stand-in key, never read\n");
    const run = spawnSync("bash", ["deploy.sh", "devnet"], {
      cwd: join(work, "dapp"),
      env: { ...process.env, DEPLOY_KEY_DEVNET: key, PATH: `${shim}:${process.env.PATH}` },
      encoding: "utf8",
    });
    const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    const install = calls.find((call) => call.startsWith("pnpm install")) ?? "";
    return {
      status: run.status,
      refusal: (run.stdout + run.stderr).split("\n").filter((line) => line.startsWith("REFUSING")).join(" "),
      install,
      builtFromTheChangedFile: calls.includes("AT-INSTALL the changed file is still there") && !/--force\b/.test(install),
      askedTheStore: calls.some((call) => call.startsWith("pnpm store status")),
      uploaded: calls.some((call) => call.startsWith("rsync ")),
      all: run.stdout + run.stderr,
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("control: a clean checkout with nothing installed and a clean store is installed, and stops at the code hash it cannot read", () => {
  const result = deploy();
  assert.equal(result.status, 1, result.all);
  assert.match(result.install, /^pnpm install --frozen-lockfile/, `deploy.sh did not reach the install: ${result.refusal || result.all}`);
  assert.match(result.refusal, /could not read the code hash/);
  assert.equal(result.uploaded, false);
});

test("FAILS: a dependency file changed in node_modules is not what the build gets", () => {
  const result = deploy({ changedDependency: true });
  assert.equal(result.uploaded, false);
  assert.match(result.install, /^pnpm install --frozen-lockfile/, `deploy.sh did not reach the install: ${result.refusal || result.all}`);
  assert.equal(
    result.builtFromTheChangedFile,
    false,
    `node_modules still held the changed file when deploy.sh ran \`${result.install}\`, which leaves an up to date tree as it is: remove node_modules first, or force the install`,
  );
});

test("FAILS: a store that was changed is refused, or not used", () => {
  const result = deploy({ storeChanged: true });
  assert.equal(result.uploaded, false);
  const ownStore = /--store-dir\b/.test(result.install);
  const refused = result.askedTheStore && /\bstore\b/i.test(result.refusal);
  assert.ok(
    ownStore || refused,
    `deploy.sh ${result.askedTheStore ? "asked" : "never asked"} \`pnpm store status\` and ran \`${result.install || "no install"}\`: it links whatever the machine's store holds. It said: ${result.refusal || `exit ${result.status}`}`,
  );
});
