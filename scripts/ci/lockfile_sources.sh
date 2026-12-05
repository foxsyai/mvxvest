#!/usr/bin/env bash
# Refuses a pnpm lockfile that says where to download a package (sixth audit, A6-RED-01).
#
# An entry of pnpm-lock.yaml may carry its own download address,
#   resolution: {integrity: sha512-..., tarball: https://...}
# or a git source. `pnpm install --frozen-lockfile` then fetches the package from there and checks it only against
# the integrity written beside it, in the same file. So one changed line installs anyone's bytes, while
# package.json still names the registry's package and version: pnpm prints no warning; `pnpm audit` asks about
# the name and the version only; `minimumReleaseAge` does not apply. A list of allowed hosts would not do: the
# address may be another package's file on registry.npmjs.org itself.
#
# Here every package comes from the registry by its name and version, checked against its integrity, and nothing
# else. pnpm writes both lockfiles of this repository that way, so this refuses a lockfile in which:
#   1. a line that names a resolution is not exactly `    resolution: {integrity: sha512-<base64>}`;
#   2. a line names a tarball, a git source or a local path (link:, file:);
#   3. a line holds a double quote or a backslash: with YAML's escapes those could spell the words above another way.
# A deprecation notice is free text from the registry and can set none of this, so its line is left out.
#
# dapp/deploy.sh runs this before it installs. CI runs it before each of its two installs.
#
#   bash scripts/ci/lockfile_sources.sh dapp/pnpm-lock.yaml scripts/pnpm-lock.yaml
#
# Exit 0 when every lockfile named is clean, 1 otherwise, with each line that is not.
set -euo pipefail
export LC_ALL=C

[ "$#" -gt 0 ] || { echo "usage: bash scripts/ci/lockfile_sources.sh <pnpm-lock.yaml>..."; exit 1; }

status=0
for lock in "$@"; do
  if [ ! -f "$lock" ]; then
    echo "REFUSING: $lock is not a file."
    status=1
    continue
  fi
  # Numbered lines, deprecation notices left out (see above).
  lines="$(grep -anv '^    deprecated: ' "$lock" || true)"
  # 1. `resolution` as a word, which is how YAML can name that key. A package name that only contains it (with a
  #    letter, digit, dot, dash or slash beside it) is not caught.
  named="$(grep -aE '(^|[^A-Za-z0-9._@/-])resolution([^A-Za-z0-9._-]|$)' <<<"$lines" |
    grep -avE '^[0-9]+:    resolution: \{integrity: sha512-[A-Za-z0-9+/]+={0,2}\}$' || true)"
  # 2. A download address, a git source or a local path: the words, or a protocol before a value (`link:../x`,
  #    `foo@github:x/y`), so that keys such as `get-caller-file: 2.0.5` stay allowed.
  sources="$(grep -aiE "tarball|codeload|git\+[a-z]|git://|(^|[[:space:]@'{,])(link|file|github|gitlab|bitbucket):[^[:space:]]" <<<"$lines" || true)"
  # 3. YAML escapes.
  escapes="$(grep -aE '["\\]' <<<"$lines" || true)"
  bad="$(printf '%s\n%s\n%s\n' "$named" "$sources" "$escapes" | grep -a . | sort -t: -k1,1n -u || true)"
  if [ -n "$bad" ]; then
    echo "REFUSING: $lock may take a package from somewhere other than the registry. Every entry must be"
    echo "  'resolution: {integrity: sha512-...}' and nothing more: no tarball, git source, local path or escape."
    printf '%s\n' "$bad" | sed -n '1,20p' | cut -c1-200 | sed "s|^|  $lock:|"
    status=1
  fi
done
exit "$status"
