# Signed releases

Each release of the two sites, https://mvxvest.io and https://devnet.mvxvest.io, is signed. A release is
one file, `release.json`: every file of both sites with its sha256 and size, the headers each host sends
and the contract each site works with. `release.json.sig` holds its signatures. Both files are served
beside the sites and attached to the release on GitHub. Anyone with Node 22 and a clone of this
repository, nothing installed, can check that the sites serve the release and that the contract on chain
is the one it describes.

The key is FOXSY's release key, the one that also signs foxleague-agent's releases (Ed25519):

```
SHA256:7495 86b5 53e1 20e4 b277 c639 fb86 0c62 688a e559 d5fb 9141 d68a 4816 1707 d05e
```

The same fingerprint is in `release-key.pub` (the file the checker trusts), [SECURITY.md](../SECURITY.md),
[README.md](../README.md) and each site's `/.well-known/security.txt`. The owners' multisig names the key
on chain, where one GitHub account cannot write ([the trust root](#the-trust-root)).

The tools are in [scripts/release/](../scripts/release/): `verify.mjs` checks, `release.mjs` builds and
signs, `dapp/deploy.sh --release` ships. They answer the ops audit of 5 Dec 2026, section 9.

## Check the sites

```sh
git clone https://github.com/foxsyai/mvxvest && cd mvxvest
node scripts/release/verify.mjs
```

| Exit | Means |
|---|---|
| 0 | Both sites serve exactly the newest signed release and the chain is what the release says. |
| 1 | Something is different (it says what). Sign nothing from the site until the team explains it. |
| 2 | Something could not be checked: a site, the chain or GitHub did not answer or no signed release exists. Nothing it did check was different. |

It checks:

- the signature of `release.json` with the keys in `release-key.pub`;
- every file of both sites, byte for byte and by size, asked with `accept-encoding: identity`, no redirect
  followed and no cache;
- `/`, a deep path (`/vesting/1`) and the first part of every route of the app (`/create`, `/v` and the
  others) against the release's `index.html`: a page added in a folder under a route answers there;
- that the page names and runs nothing outside the release;
- the headers each host sends with each file (security headers and `Cache-Control`) and the redirects to
  each host (`www` and port 80);
- that a page no release holds (`/mvxvest-verifier-no-such-page.html`) is answered with 404, as the
  release's nginx file answers every page it does not name: the server runs that file;
- the contract on chain, read from the API and from the gateway, which must agree: its code hash is one the
  release lists, its owner is the multisig, its code metadata is `0500` and the blake2b-256 of the code
  itself is its code hash, computed here (Node has no blake2b, so it is built in and tested against
  known vectors and the live contract);
- that both key collections belong to the contract and that the pictures one key of each shows are `/nft/`
  files of the release;
- that the owners' note on chain names the key that signed;
- that no newer signed release exists than the one the sites serve.

Which release: the one the sites serve at `/release.json`, else the newest one published on GitHub. Other
choices: `v1.2.3` checks one release by its tag, `--network mainnet` one site, `--dir <folder>` a release
in a folder, `--key <file>` other keys, `--no-freshness` leaves out the last check. Every option is at the
top of `verify.mjs`.

What a site answers cannot keep the check busy. An answer far larger than the release's file is not read
to its end and counts as different. A request may take 60 seconds and the whole check ten minutes; what
is left then counts as not checked. On a slow connection, `--timeout <seconds>` gives each request more and
the check ten times that.

### What it does not prove

- **Files outside the list.** It asks for the files the release lists. A file the server holds beyond them
  is not seen, unless the page names it or it sits under a route of the app. The server opens no such file as
  a page: its own file lets only the document and the SVGs the site ships, by name, open as one.
- **What another visitor got.** The server can answer you one thing and someone else another.
- **What a browser kept.** A script or a service worker kept from an earlier visit is not on the server.
- **Every key's picture.** Each key carries its own picture addresses. It reads one key of each
  collection, the first the API lists.
- **More than the copy you run.** Whoever can write this repository can change the checker and the key
  file. Compare the fingerprint it prints with the owners' note on chain and with a clone you made
  earlier.
- **That the code is right.** An OK says the sites are the release that was signed, not that the release
  is free of bugs. The audits in [reviews/](reviews/) say what they checked.

## The trust root

The owners' 2 of 3 multisig, the contract's owner on chain, names the release keys in a note: an action
that sends 0 EGLD to a wallet with the data `mvxvest-release-keys@<key id>`. The key id is the
fingerprint without spaces. The checker reads the perform transactions listed in
`scripts/release/anchors.json` from the API and the gateway, takes the newest note and fails a release
that no key it names signed. The owner is read from the chain, so the repository cannot name another
multisig.

Until the owners have voted, the checker says "not anchored on chain yet": a note, not a failure. The list
of transactions is in the repository, so whoever can write it can empty it and the checker says the same
again. Once a note is listed, that message from a checker means its copy lost the list: read the
multisig's transactions on the explorer.

**For the board, once. No tool sends it and no agent does it.**

1. **Rehearse on devnet** with the devnet owners' multisig (2 of 2, the same code):
   `node scripts/release/release.mjs anchor <your devnet wallet> --network devnet` prints the proposal.
   Send it from a board member's wallet: to the multisig, 0 EGLD, the printed data, the gas the wallet
   simulates. Sign and perform it in mvxsafe.io. On the devnet explorer, the perform's result from the
   multisig must read `mvxvest-release-keys@749586b553e120e4b277c639fb860c62688ae559d5fb9141d68a48161707d05e`.
   Write down the gas the proposal used.
2. **Vote it on mainnet:** `node scripts/release/release.mjs anchor <a board member's wallet>`. The board
   member sends the printed proposal, with at most 1.5 times the gas the devnet proposal used. The second
   signer checks the card in mvxsafe.io: 0 EGLD to that wallet, the function `mvxvest-release-keys` and the
   argument `749586b5…d05e`, the fingerprint without spaces. Then any member performs it in mvxsafe.io.
3. **List it:** add the perform's transaction hash to `scripts/release/anchors.json`
   (`{"mainnet": ["<hash>"]}`) in a pull request, which is checked by hand. `verify.mjs` then says "the key
   is anchored by the owners' multisig".

**Rotation is a new vote:** a note that names the new key (or the old and the new while both sign; a note
names up to four), the new key in `release-key.pub` and the new hash in `anchors.json`. The newest note
wins: a release that only a key it does not name signed fails.

## The key

- **One key for FOXSY.** It also signs foxleague-agent's releases. It stays with the maintainers: never on
  GitHub, never in CI, never on the server.
- **Two forms.** `release.mjs` reads an encrypted PKCS#8 PEM, as foxleague-agent's `keygen` writes it, and
  mvxsafe's scrypt-sealed form. It refuses a key in the clear before it builds anything. It asks the
  passphrase on the terminal only, after the build, three tries at most; never from an argument, a
  variable or a file. It never makes or writes a key file.
- **Paste the signing step on its own.** What was typed or pasted before the prompt is thrown away, never
  tried as the passphrase (since v0.2.1: on 7 Dec 2026 the lines pasted after the signing step reached the
  prompt as passphrases). Steps pasted with it do not run: paste them again once it has signed.
- **Off the machine that deploys, if you like.** `build --unsigned` there, copy the folder to the machine
  that holds the key and run `release.mjs sign <folder> --ci <hash>` there. `sign` checks the folder
  against `release.json` and CI's hash before it asks for the passphrase. Copy `release.json.sig` back.
- **A second owner co-signs** with `release.mjs sign <folder> --key <their key>` once their public key is
  in `release-key.pub` at the release's commit. The signature file is a list, one line a key.

## Making a release

**Once, before the first release:**

- **The server's nginx file** must be the repository's at the release's commit: the release takes the
  headers from that file and the live check compares them. Back up the server's file, copy it, run
  `nginx -t` and reload ([DEPLOY.md](DEPLOY.md#the-site)).
- **GitHub (an admin of the repository, in its settings):**
  - Settings, Rules, Rulesets, New ruleset, New tag ruleset: name `release tags: admins only`,
    enforcement Active, the Repository admin role alone in the bypass list, targets `v*` and `contract-v*`
    by pattern, rules "Restrict creations", "Restrict updates", "Restrict deletions" and "Block force
    pushes". Only an admin creates, moves or deletes a release tag (since 7 Dec 2026, as on mvxsafe).
  - Settings, General, Releases: turn on release immutability, so a published release's tag and files
    never change.

**Each release:**

1. **The version.** `dapp/package.json` holds it. Raise it in the pull request the release ships;
   `release.mjs` refuses a tag whose `package.json` says another version. The first release can be 0.1.0,
   the version it holds today.
2. **Merge and tag.** Once the pull request is merged and CI is green on main:

   ```sh
   git fetch origin && git checkout --detach origin/main
   git tag -a v0.1.0 -m v0.1.0 && git push origin v0.1.0
   ```

3. **CI's hash.** On every push to main CI builds both sites, prints every file's sha256 and then
   `site files sha256: <hash>`:

   ```sh
   COMMIT=$(git rev-parse 'v0.1.0^{commit}')
   RUN=$(gh run list --repo foxsyai/mvxvest --workflow CI --commit "$COMMIT" --event push \
     --json databaseId,conclusion --jq '[.[] | select(.conclusion == "success")][0].databaseId')
   gh run view "$RUN" --repo foxsyai/mvxvest --log | grep -o 'site files sha256: [0-9a-f]*'
   ```

   If a later push cancelled that run, run CI on the tag (`gh workflow run CI --repo foxsyai/mvxvest
   --ref v0.1.0`) and read that run, with `--event workflow_dispatch`.
4. **Notes.** A plain text file of at most 1,500 characters: what changed for a visitor. They go into
   `release.json` and onto GitHub.
5. **Build and sign**, from the clone that holds the tag:

   ```sh
   node scripts/release/release.mjs build 0.1.0 --first --notes ~/notes-v0.1.0.txt --ci <hash from step 3>
   ```

   It checks that the tag is on origin/main, holds the version and holds `release-key.pub`. In a fresh
   clone of the tag, in a temporary folder with a clean environment, it checks the lockfile's sources,
   runs `pnpm audit` and fetches the locked packages (the only download). Then it installs, runs
   the tests and builds under each network's config, and makes deploy.sh's checks on each build. Those
   steps run the packages' code, so they run in a sandbox (`scripts/release/sandbox.sh`): no network, and
   of this computer only the system's programs, node, pnpm and the build's own folder. Your home, your
   keys, the agent and the terminal are not in it, and nothing it starts outlives its step. It reads the contract from the API and the gateway, writes
   `release.json` and compares its file list with CI's. Only then does it ask for the passphrase. It
   removes its temporary folder, also when it fails or is stopped. The release lands in
   `~/mvxvest-releases/v0.1.0`. Later releases leave out `--first`: the previous release is the newest
   one on GitHub (or `--previous <folder>`) and the new one names its sha256.
6. **Deploy devnet, then mainnet:**

   ```sh
   cd dapp
   ./deploy.sh devnet --release ~/mvxvest-releases/v0.1.0
   ./deploy.sh mainnet --release ~/mvxvest-releases/v0.1.0
   ```

   The working copy must be the release's commit: the tip of origin/main or the tag checked out with
   `OLD_COMMIT=1` when main has moved on. Every gate of deploy.sh runs as before. Then it checks the
   signature with the commit's own `release-key.pub`, checks that the folder holds exactly the signed files
   and uploads those with `release.json` and its signatures beside them. Nothing is installed and nothing
   is built. Last, it checks the live site against the release. If that fails it exits 1: do not publish
   the release until the site matches.

   Each site has its own deploy key, `~/.ssh/mvxvest_deploy_devnet` and `~/.ssh/mvxvest_deploy_mainnet`
   (`DEPLOY_KEY_DEVNET` and `DEPLOY_KEY_MAINNET` name others). The server lets each one do a single thing:
   run rsync on its own site's folder, as the account `mvxvest` (sixth audit, A6-OPS-01), through
   `rrsync -munge`, so a link an upload brings leads nowhere. The
   upload asks no questions, so a key with a passphrase goes into the agent first, on its own line:
   `ssh-add -t 900 ~/.ssh/mvxvest_deploy_devnet`.
7. **Publish**, only when both live checks passed:

   ```sh
   gh release create v0.1.0 --repo foxsyai/mvxvest --title v0.1.0 --verify-tag \
     --notes-file ~/mvxvest-releases/v0.1.0/notes.txt \
     ~/mvxvest-releases/v0.1.0/release.json ~/mvxvest-releases/v0.1.0/release.json.sig
   ```

8. **Check from a clean clone:** `node scripts/release/verify.mjs` must say OK.

## What the tools refuse

| Tool | Refuses |
|---|---|
| `release.mjs build` | a key in the clear; no `--ci`; a tag that is missing or not on origin/main; a `package.json` with another version; a commit with no `release-key.pub`; a key that is not in it; a previous release that is not valid, not an ancestor or not older; an output folder inside the repository or not empty; a machine where `unshare -Urnmpif` (the sandbox) does not work; a failed test, audit or check; CI's list differing from its own; `--skip-tests` and `--skip-audit` unless the build is `--unsigned` |
| `release.mjs sign` | a passphrase not typed on a terminal; a folder whose files are not the manifest's; signatures already there that do not hold; a first signature without `--ci` or with another hash; a key that signed already; a key not in `release-key.pub` at the release's commit |
| `deploy.sh --release` | a changed byte, a missing or extra file or a link in the folder; a release of another commit; a signature by a key that `release-key.pub` does not hold; a `release.json` changed after signing; changes in `scripts/release/` or `release-key.pub` not committed; testnet |
| `deploy.sh` without `--release` | a failed test or build; a link in the build; a machine where the sandbox does not work, unless `UNSANDBOXED=<commit>` (its first 7 characters); changes in `scripts/release/`, `scripts/ci/` or `release-key.pub` not committed |
| `verify.mjs` | an unknown field, a path with `..` or a `release.json` not in its one canonical form |

The tests in `scripts/release/tests/` make each of these happen with tampered sites, chains, manifests and
release folders, with throwaway keys. They run in CI with plain Node.

## The manifest

`release.json` is canonical JSON: keys sorted, two spaces, one final newline. The checker refuses any
other form and any field it does not know.

- `format`, `name`, `version`, `sequence` (1 for the first release, then one more each time), `previous`
  (the sha256 of the previous release's `release.json`), `commit`, `tag`, `published` and `notes`.
- `beside`: the two files served beside the sites but not listed, with the reason. `release.json` cannot list its
  own hash and `release.json.sig` is made after it. The checker compares the served `release.json` byte
  for byte with the release it checks.
- `sites.mainnet` and `sites.devnet`: the address; every file with sha256, size and the `Cache-Control`
  nginx gives it; the `/nft/` files flagged as what wallets show; the headers the host sends; the
  redirects to it; the scripts and names the page holds.
- `contract.mainnet` and `contract.devnet`: address, the code hashes the site lists (two while an
  upgrade is under way, the old and the new), code metadata `0500`, owner, both collections and the code:
  its hash, sha256 and size. `from: "chain"` says the sha256 and size are those of the code the chain
  returns, whose blake2b-256 is the code hash. The release tool does not rebuild the contract: CI's
  contract job makes the reproducible build and checks its hash against the list (its step "Reproducible
  build matches a known mainnet code hash"). `contract.source` gives the contract's tag and commit and the
  builder image by its digest.

## Two builders

The release tool builds in a fresh clone with no network; CI builds the same commit on GitHub's runner.
Both start from the same lockfile and are meant to give the same files byte for byte. The tool refuses to
sign when the two lists differ. On a pull request CI's hash is of GitHub's merge commit, which
no release names: use the run of the push to main.

## The watcher

[release-watch.yml](../.github/workflows/release-watch.yml) runs every day with no secret and a read-only
token: `verify.mjs` against both sites and the chain, then the certificates of the three names (fewer than
25 days left fails). The dependency audit runs every day in
[dependency-audit.yml](../.github/workflows/dependency-audit.yml). Until the first release is published
the check exits 2 ("no signed release found") and the run is red.

When either fails, it opens an issue ("The daily release watch fails" or "The daily dependency audit
fails") or comments on the one it opened before, so everyone watching the repository sees it. GitHub mails a
failed daily run only to whoever last changed its schedule. Close the issue once the run passes again; the
next failure opens a new one.

## Incidents

- **An emergency fix of the site is a release too:** merge, tag, build, deploy and publish as above. The
  build takes a few minutes.
- **When there is no time for a release,** a plain `./deploy.sh mainnet` still works and says that it is
  not a signed release. It tests and builds in the release's sandbox, so it needs the same Linux; on another
  machine `UNSANDBOXED=<commit>` builds in your shell, where the packages' code can read the deploy key. From then on the check fails for mvxvest.io. Say so publicly at once, in a pinned
  issue and on the project's channels: what was shipped, why it is not signed and when the release
  follows. Then make the release.
- **A rollback is a new release** of the good code, with a higher version: revert on main, then tag,
  build, deploy and publish. Shipping an old release again fails every check, because a newer one exists.
- **A lost or stolen key:** rotate it ([the trust root](#the-trust-root)) and say publicly from when the old
  key must not be trusted. The key alone cannot change the sites. Whoever also controls the server could
  serve what it signs, until `release-key.pub` and the owners' note name the new key.
- **A red watcher run:** read which check failed. If a site differs and nobody deployed, follow "If someone
  else wrote the web root" in the [incident runbook](DEPLOY.md#incident-runbook).
