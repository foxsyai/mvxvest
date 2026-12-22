#!/usr/bin/env bash
# Builds and ships mvxvest.io to the websites droplet (adapted from mvxsafe.io's).
#
#   ./deploy.sh devnet     # devnet build   -> https://devnet.mvxvest.io
#   ./deploy.sh mainnet    # mainnet build  -> https://mvxvest.io (ask Sebastian first)
#   ./deploy.sh mainnet --release ~/mvxvest-releases/vX.Y.Z
#       ships a signed release (docs/RELEASING.md): no install and no build here.
#       It checks the signature and that the folder holds exactly the files the
#       release lists, uploads those and the release itself, then checks the live
#       site against it. Every gate on the working copy below still runs; the
#       working copy must be the release's commit.
#
# The network is always named: a bare ./deploy.sh used to mean mainnet.
# What it refuses is proven by scripts/ci/audit5_ops_deploy_gates.mjs and
# scripts/ci/audit6_ops_A6-OPS-05_06_deploy_gates.mjs, which run this script in a
# throwaway clone with rsync, ssh and curl stood in for. The lockfile and the
# store: scripts/src/audit6_redteam_A6-RED-01.test.ts and A6-RED-07.test.ts.
#
# The droplet serves about ten other sites from the same nginx. Since 8 Dec 2026
# mvxvest has its own account there, `mvxvest`, which can do one thing: run
# rsync on one folder (sixth audit, A6-OPS-01; as mvxsafe since 6 Dec). Its
# two keys are each bound by `restrict,command="rrsync -munge <folder>"` to one
# site: mvxvest.io is /srv/mvxvest/mvxvest.io, devnet.mvxvest.io is
# /srv/mvxvest/devnet.mvxvest.io. -munge turns a link an upload brings into one
# that leads nowhere, so the devnet key cannot write the other site's folder
# through a link (eighth audit, open point 2). /srv/mvxvest is root's, so the
# shared `web` account, which other sites' deploys use, can neither write nor
# swap them. This script never touches the nginx config
# (scripts/server/nginx-mvxvest.io.conf).
# The key images live in public/nft/, so they are part of every build, survive
# rsync --delete and are written by this site's key alone.
set -euo pipefail

NETWORK="${1:-}"
REMOTE="mvxvest@134.209.228.52"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

case "$NETWORK" in
  mainnet|devnet) ;;
  *) echo "Name the network: ./deploy.sh devnet | mainnet"; exit 1 ;;
esac

# A signed release, built and signed by scripts/release/release.mjs.
RELEASE=""
case "${2:-}" in
  "") ;;
  --release)
    [ -n "${3:-}" ] && [ -d "${3:-}" ] || { echo "Name the release folder: ./deploy.sh $NETWORK --release <folder>"; exit 1; }
    RELEASE="$(cd "$3" && pwd)" ;;
  *) echo "Unknown option ${2}: ./deploy.sh <network> [--release <folder>]"; exit 1 ;;
esac

# The key for this site only: the server binds it to the site's folder, so the
# upload below names no path. The key, not this script, decides where files land.
# One key for both sites is refused.
[ -z "${DEPLOY_KEY:-}" ] || { echo "REFUSING: DEPLOY_KEY is set; name the key per site with DEPLOY_KEY_MAINNET or DEPLOY_KEY_DEVNET."; exit 1; }
case "$NETWORK" in
  mainnet) KEY="${DEPLOY_KEY_MAINNET:-$HOME/.ssh/mvxvest_deploy_mainnet}"; KEY_VAR=DEPLOY_KEY_MAINNET ;;
  devnet)  KEY="${DEPLOY_KEY_DEVNET:-$HOME/.ssh/mvxvest_deploy_devnet}"; KEY_VAR=DEPLOY_KEY_DEVNET ;;
esac
# By its full path: the script changes folder below, and the check must hold there.
case "$KEY" in /*) ;; *) echo "REFUSING: name the deploy key by its full path, not $KEY ($KEY_VAR)."; exit 1 ;; esac
[ -r "$KEY" ] || { echo "REFUSING: no deploy key at $KEY ($KEY_VAR=<file> names another)."; exit 1; }
# A connection of its own: one shared with another session would carry that
# session's key, and with it another folder.
export RSYNC_RSH="ssh -o IdentitiesOnly=yes -o BatchMode=yes -o ControlMaster=no -o ControlPath=none -i $KEY"

cd "$HERE"

# Mainnet has no contract yet: refuse rather than publish a site that points nowhere.
# (The address may sit on the line after "contractAddress =".)
if [ "$NETWORK" = mainnet ] && ! tr -d ' \n' < src/config/config.mainnet.ts | grep -Eq "contractAddress='erd1[02-9ac-hj-np-z]{58}'"; then
  echo "REFUSING: no mainnet contract address in src/config/config.mainnet.ts."; exit 1
fi

# What goes live must be what is on GitHub, on every network (the guide's
# pictures come from devnet, and both sites show their commit): no changed or
# untracked file in dapp/ (Vite copies all of public/ into the build) or in the
# nginx file (the build writes its content policy into the page: sixth audit,
# A6-FRK-07); a commit that origin/main already contains.
#
# The commit is read once, here; everything below is held to it. The gates
# on the working copy run now and again right after the build: the install, the
# audit, the tests and the build take minutes. A file written or a commit made
# in that time used to ship under this commit's name (sixth audit, A6-OPS-05).
COMMIT="$(git rev-parse HEAD)"
# The release tools build the site, read its config's facts and check a release,
# with the commit's key file, and the lockfile check runs below: they are held to
# the commit like dapp/ is.
GATED=(. :/scripts/server/nginx-mvxvest.io.conf :/scripts/release :/release-key.pub :/scripts/ci)
tree_gates() {
  [ "$(git rev-parse HEAD)" = "$COMMIT" ] ||
    { echo "REFUSING: the commit changed while this script ran ($(git rev-parse --short HEAD), not ${COMMIT:0:7})."; exit 1; }
  [ -z "$(git status --porcelain --untracked-files=all -- "${GATED[@]}")" ] || { echo "REFUSING: uncommitted changes. Commit and push first."; git status --short -- "${GATED[@]}"; exit 1; }
  # git status does not list what .gitignore hides. Vite copies all of public/ as
  # it is, so a *.pem there shipped under a clean commit's name (OPZ-01), and it
  # reads .env.production.local, whose NODE_ENV turns the build into a development
  # build (OPZ-07). Nothing git ignores may sit here but what is known to be
  # generated. The list is per directory, so node_modules is one line.
  stray="$(git ls-files --others --ignored --exclude-standard --directory | grep -vE '^(node_modules|build|coverage)/?$|^src/config/index\.ts$' || true)"
  [ -z "$stray" ] || { echo "REFUSING: files git ignores would ship or change the build:"; echo "$stray" | sed 's/^/  /'; exit 1; }
  # Nor is git status told about a tracked file flagged skip-worktree or
  # assume-unchanged, which then ships changed (OPZ-01).
  flagged="$(git ls-files -v -- "${GATED[@]}" | grep -E '^[a-zS] ' || true)"
  [ -z "$flagged" ] || { echo "REFUSING: files hidden from git status (skip-worktree or assume-unchanged):"; echo "$flagged" | sed 's/^/  /'; exit 1; }
  # A tracked symbolic link passes every check above, while Vite copies what it
  # points to: a file of this machine, outside the repository (sixth audit,
  # A6-OPS-06). There are none.
  links="$(git ls-files -s -- "${GATED[@]}" | grep '^120000' || true)"
  [ -z "$links" ] || { echo "REFUSING: tracked symbolic links, whose targets would ship:"; echo "$links" | sed 's/^/  /'; exit 1; }
}
tree_gates
git fetch -q origin main
git merge-base --is-ancestor HEAD origin/main ||
  { echo "REFUSING: $(git rev-parse --short HEAD) is not on origin/main. Push it first."; exit 1; }
# Any older commit of main passed the check above, so a laptop that did not pull
# rolled the site back. The tip of origin/main is what a deploy means; an older
# commit only on purpose (fifth audit, OPZ-01 and VSD-07; mvxsafe's OPX-02).
[ "${OLD_COMMIT:-}" = 1 ] || [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] ||
  { echo "REFUSING: $(git rev-parse --short HEAD) is behind origin/main ($(git rev-parse --short origin/main)). Pull first, or OLD_COMMIT=1 to ship an older commit on purpose."; exit 1; }
# Exactly the locked dependencies, and nothing ships that fails its tests, run
# against the network's own config.
#
# Every package from the registry by its name, version and integrity: a lock
# entry with its own download address (tarball:) or a git source is fetched
# from there by a frozen install, checked only against the integrity written
# beside it (sixth audit, A6-RED-01).
bash "$HERE/../scripts/ci/lockfile_sources.sh" pnpm-lock.yaml || exit 1
# --force links every package again from the store: a frozen install leaves a
# file changed in node_modules as it is, since the tree looks up to date (sixth
# audit, A6-RED-07). It also installs the optional packages of other systems;
# the build is the same, byte for byte. A release was installed and built in
# a fresh clone with no network; nothing is installed or built here for it.
[ -n "$RELEASE" ] || pnpm install --frozen-lockfile --force
# No high advisory with a fix in what ships; pnpm-workspace.yaml lists the
# overrides (OPZ-01). It reads the lockfile only, so it runs for a release too.
pnpm audit --prod --audit-level=high ||
  { echo "REFUSING: pnpm audit found a high advisory in what ships."; exit 1; }
# node_modules holds hard links into pnpm's store, which every project on this
# machine shares: a file changed in place changes there too. --force then links
# it again. Only this compares what is installed with the hashes taken when
# each package was unpacked (A6-RED-07). It is told the store node_modules was
# linked from, as node_modules/.modules.yaml records it. After the install
# above that is the store pnpm uses here; named, it is also right for a tree
# linked from another disk, as in the deploy gate tests, where pnpm would look
# for a store on the clone's own disk.
store_dir=()
linked_from="$(sed -n 's/^storeDir: //p' node_modules/.modules.yaml 2>/dev/null || true)"
[ -z "$linked_from" ] || store_dir=(--store-dir "$linked_from")
[ -n "$RELEASE" ] || pnpm store status "${store_dir[@]}" ||
  { echo "REFUSING: pnpm store status did not pass (above): either installed packages differ from what was unpacked or it could not check them. If they differ, something changed files on this machine: find out what first. Then remove node_modules and the store (pnpm store path names it) and install again."; exit 1; }

# The site must know the code its network runs, or every visitor gets the red
# banner. CI checks the same, but a maintainer's merge can skip CI (fifth audit,
# OPS-6). During an upgrade the config lists both hashes, so the old one still
# passes here and the new one will. A read that fails refuses.
case "$NETWORK" in
  mainnet) API="https://api.multiversx.com" ;;
  *)       API="https://devnet-api.multiversx.com" ;;
esac
CONFIG="src/config/config.$NETWORK.ts"
# The facts a release signs, read the same way: not one left in a comment or a
# string while the site is built with another (eighth audit, open point 9).
FACTS="$(node "$HERE/../scripts/release/release.mjs" facts "$NETWORK")" ||
  { echo "REFUSING: could not read the contract and its code hashes from $CONFIG (above)."; exit 1; }
CONTRACT="$(python3 -c 'import json, sys; print(json.loads(sys.argv[1])["address"])' "$FACTS")"
CODE_HASH="$(curl -fsS --max-time 30 --retry 2 "$API/accounts/$CONTRACT?fields=codeHash")" ||
  { echo "REFUSING: could not read the code hash of $CONTRACT from $API."; exit 1; }
python3 - "$CONFIG" "$CODE_HASH" "$FACTS" <<'PY'
import base64, json, sys
answer, known = sys.argv[2], json.loads(sys.argv[3])['codeHashes']
try:
    live = base64.b64decode(json.loads(answer)['codeHash'], validate=True).hex()
except (ValueError, KeyError, TypeError):
    sys.exit(f'REFUSING: could not read the code hash from the answer: {answer[:200]}')
if live not in known:
    sys.exit(f'REFUSING: the network runs {live}, which is not in contractCodeHashes of {sys.argv[1]}: {known}')
print(f'The network runs {live}, listed in {sys.argv[1]}.')
PY

if [ -n "$RELEASE" ]; then
  # A signed release: the files are copied once into a folder of this run and
  # checked there; exactly that folder is uploaded. The check is the
  # commit's own verifier, with no network: the signature by a key of
  # release-key.pub, the release's commit, every file by sha256 and size,
  # nothing more and no link. release.json and its signatures go beside the
  # files: the verifier reads them from the site.
  STAGE="$(mktemp -d "${TMPDIR:-/tmp}/mvxvest-deploy-XXXXXX")"
  trap 'rm -rf "$STAGE"' EXIT
  trap 'exit 130' INT TERM HUP
  mkdir -p "$STAGE/site"
  [ -d "$RELEASE/site/$NETWORK" ] || { echo "REFUSING: $RELEASE holds no site/$NETWORK."; exit 1; }
  cp -R "$RELEASE/site/$NETWORK" "$STAGE/site/$NETWORK"
  cp "$RELEASE/release.json" "$RELEASE/release.json.sig" "$STAGE/" ||
    { echo "REFUSING: $RELEASE holds no release.json and release.json.sig."; exit 1; }
  cp "$STAGE/release.json" "$STAGE/release.json.sig" "$STAGE/site/$NETWORK/"
  node "$HERE/../scripts/release/verify.mjs" --dir "$STAGE" --files "$NETWORK" --commit "$COMMIT" ||
    { echo "REFUSING: the release in $RELEASE is not exactly the signed release of $COMMIT for $NETWORK (above)."; exit 1; }
  BUILD="$STAGE/site/$NETWORK"
else
  # The packages' code runs in the tests and in the build. In this shell it could
  # read the deploy key, an SSH agent or the working copy: it runs in the release
  # build's sandbox, on a fresh clone of the commit (eighth audit, backlog). That
  # needs a Linux whose users can make namespaces; elsewhere only on purpose.
  # The sandbox does not see this shell's NODE_ENV, but whoever set it expects
  # another build than the one that would ship.
  [ "${NODE_ENV:-production}" = production ] ||
    { echo "REFUSING: NODE_ENV=$NODE_ENV in this shell asks for a development build. Unset it first."; exit 1; }
  echo "Building for $NETWORK..."
  if [ -n "${UNSANDBOXED:-}" ]; then
    # Asked for by the commit it builds, so a value left in a shell's settings builds nothing here.
    [ "$UNSANDBOXED" = "${COMMIT:0:7}" ] ||
      { echo "REFUSING: UNSANDBOXED is $UNSANDBOXED, not this commit: UNSANDBOXED=${COMMIT:0:7} builds ${COMMIT:0:7} in this shell, on purpose."; exit 1; }
    echo "WARNING: UNSANDBOXED=${COMMIT:0:7}: the packages' code runs in this shell and can read what you can, the deploy key too."
    pnpm -s "copy-$NETWORK-config"
    pnpm -s exec jest --bail=0 --silent
    pnpm "build-$NETWORK"
    # Held to the nginx file's types as the sandboxed build is (the review of the eighth audit's follow-up).
    node "$HERE/../scripts/release/release.mjs" describe "$NETWORK" "$HERE/build" ||
      { echo "REFUSING: the build holds what the release would refuse (above)."; exit 1; }
  else
    node "$HERE/../scripts/release/release.mjs" site "$NETWORK" --commit "$COMMIT" --out "$HERE/build" ||
      { echo "REFUSING: the tests or the build did not pass in the sandbox (above). On a machine that cannot make one, UNSANDBOXED=${COMMIT:0:7} builds ${COMMIT:0:7} in this shell, on purpose."; exit 1; }
  fi
  BUILD=build
  [ "$NETWORK" != mainnet ] ||
    echo "NOTE: not a signed release. scripts/release/verify.mjs fails for mvxvest.io until a release covers it or until the team says publicly why (docs/RELEASING.md, incidents)."
fi

# The working copy is still what the gates saw at the start (A6-OPS-05).
tree_gates

# Plain files only, whoever built them: rsync would send a link as it is.
odd="$(find "$BUILD" ! -type f ! -type d)"
[ -z "$odd" ] || { echo "REFUSING: $BUILD/ holds what are neither files nor folders:"; echo "$odd" | sed 's/^/  /'; exit 1; }

# The bundle has to say, twice and independently, that it is what we are about
# to publish: the marker the build writes from its config, and the network that
# was actually compiled into the code. A "mainnet" build used to be able to
# carry devnet when its steps raced (ops audit OPS-01 and OPS-03, 7 Oct 2026).
read -r built_commit built_network < "$BUILD/version.txt" || true
[ "${built_network:-}" = "$NETWORK" ] ||
  { echo "REFUSING: $BUILD/ says it is a '${built_network:-}' build, not $NETWORK."; exit 1; }
[ "${built_commit:-}" = "$COMMIT" ] ||
  { echo "REFUSING: $BUILD/ is commit '${built_commit:-}', not $COMMIT."; exit 1; }
compiled="$(grep -ohE 'environment=[A-Za-z0-9_$]+\.(mainnet|devnet|testnet)' "$BUILD"/assets/index-*.js | head -1)"
case "$compiled" in
  *".$NETWORK") echo "build/ is ${COMMIT:0:7}, compiled for $NETWORK." ;;
  *) echo "REFUSING: the code in $BUILD/ was compiled for '${compiled:-nothing recognisable}', not $NETWORK."; exit 1 ;;
esac
# A production React carries its error decoder; NODE_ENV=development in the shell
# leaves no file for the gates above to see (OPZ-07).
grep -q 'Minified React error' "$BUILD"/assets/index-*.js ||
  { echo "REFUSING: $BUILD/ is a development build (NODE_ENV=${NODE_ENV:-unset} in the shell?)."; exit 1; }

# devnet goes to its own host, which exists so the whole cycle can be tried with
# play money.
case "$NETWORK" in
  mainnet) URL="https://mvxvest.io/" ;;
  devnet)  URL="https://devnet.mvxvest.io/" ;;
  *) echo "REFUSING: no host for $NETWORK."; exit 1 ;;
esac

# The key, not this script, decides the folder. Before anything there is
# replaced, it must hold this network's site: version.txt names the network. A
# key file named for the other site, or two keys swapped on the server, stops
# here rather than after a --delete (independent review of #38).
there="$(mktemp -d "${TMPDIR:-/tmp}/mvxvest-there-XXXXXX")"
# rsync skips a link or a folder of that name without an error and writes nothing.
if ! rsync -q "$REMOTE:version.txt" "$there/version.txt" 2>/dev/null || [ ! -f "$there/version.txt" ]; then
  rm -rf "$there"; echo "REFUSING: could not read version.txt through the $NETWORK key ($KEY): nothing was uploaded."; exit 1
fi
seen="$(cat "$there/version.txt")"; rm -rf "$there"
[ "${seen##* }" = "$NETWORK" ] ||
  { echo "REFUSING: the $NETWORK key reaches the folder of ${seen##* } ('$seen'), not $NETWORK's: nothing was uploaded. Check $KEY_VAR and the server's keys."; exit 1; }

echo "Shipping to $REMOTE, into the $NETWORK site's folder (its key's) ..."
# Every file lands under a temporary name and all are switched in together at
# the end, the old ones deleted after: deleting first removed the old bundle
# while the old index.html still named it, a blank page for whoever loaded the
# site during the upload (OPZ-01).
# The files' modes are set here, not taken from this machine.
rsync -a --delete --delay-updates --delete-delay --chmod=D755,F644 "$BUILD/" "$REMOTE:"
# With --delay-updates rsync never deletes a folder named .~tmp~, so what someone
# left in one stayed on the real address through every clean deploy. The same
# again without it, into the same folder (":." is ":" to rsync): everything is up
# to date, so this only deletes.
rsync -a --delete --delete-delay --chmod=D755,F644 "$BUILD/" "$REMOTE:."

# If the site is ever behind a password again (it was during the private
# beta, 12 to 13 Oct 2026), pass it as MVXVEST_BETA_AUTH=user:password.
AUTH=()
[ -n "${MVXVEST_BETA_AUTH:-}" ] && AUTH=(-u "$MVXVEST_BETA_AUTH")
code=$(curl -s "${AUTH[@]}" -o /dev/null -w '%{http_code}' "$URL")
echo "$URL -> HTTP $code"
[ "$code" = "200" ] || { echo "The site did not answer 200 (behind a password? set MVXVEST_BETA_AUTH)."; exit 1; }

# A 200 says nothing about WHICH build answered; the version file does.
live="$(curl -s "${AUTH[@]}" "${URL}version.txt")"
[ "$live" = "$(cat "$BUILD/version.txt")" ] ||
  { echo "The live site does not serve this build: version.txt says '$live'."; exit 1; }
echo "Live: ${COMMIT:0:7} on $NETWORK."

# A release is published on GitHub only after the live site matches it: every
# file, the headers nginx sends and the contract on chain.
if [ -n "$RELEASE" ]; then
  node "$HERE/../scripts/release/verify.mjs" --dir "$STAGE" --network "$NETWORK" --no-freshness ||
    { echo "The live site does not match the release (above): do not publish it until it does."; exit 1; }
fi

