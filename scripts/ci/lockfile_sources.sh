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
# Here every package comes from the registry by its name and version, checked against its integrity: nothing
# else. pnpm writes both lockfiles of this repository that way, so this refuses a lockfile in which:
#   1. a line that names a resolution is not exactly `    resolution: {integrity: sha512-<base64>}`;
#   2. a line names a tarball, a git source or a local path (link:, file:);
#   3. a line holds a double quote or a backslash: with YAML's escapes those could spell the words above another way;
#   4. a line is not in one of the few shapes pnpm writes: a key, a key with a plain or quoted value, a list item, or
#      a {...} or [...] that closes on its own line. No anchor, alias, tag, comment or control character;
#   5. a line is not where pnpm writes it: a section, a depth or a field that is not in the lists of `shapes` below.
#      `name:` and `version:` in an entry of `packages`, or a version that is another package's (`x: other@1.0.0`),
#      install that package under this one's name. No dependency here needs such an alias today; one that does is
#      a change to this script.
# A deprecation notice is free text from the registry, so 1 to 3 leave its line out. That is safe only because of 4 and 5:
# inside an open `{`, or after a carriage return, the same line would be more than a notice.
#
# The integrity is all that is checked, so whoever names the registry chooses the bytes for an integrity that they
# also wrote. pnpm reads that from more than the lockfile. So, in the lockfile's folder, this also refuses:
#   6. any .npmrc and any pnpmfile (a hook can change the registries);
#   7. a pnpm-workspace.yaml with a setting other than those in SETTINGS below, or none at all: pnpm would then take
#      the settings of one in a folder above. A new setting is added there, after a look at what it does;
#      auditConfig only tells `pnpm audit` which advisories to pass over;
#   8. a package.json with settings for pnpm (its `pnpm` key), or one that cannot be read.
#
# What it cannot tell: that the locked version is the one the ranges would resolve to. An older version of the same
# package, or a dependency more, still comes from the registry under its own name. CI compares the versions with the
# base commit's (lockfile_versions.py).
#
# dapp/deploy.sh runs this before it installs. CI runs it before each of its two installs.
#
#   bash scripts/ci/lockfile_sources.sh dapp/pnpm-lock.yaml scripts/pnpm-lock.yaml
#
# Exit 0 when every lockfile named is clean, 1 otherwise, with each line that is not.
set -euo pipefail
export LC_ALL=C

SETTINGS="allowBuilds auditConfig minimumReleaseAge overrides"

# Prints `line:text` for every line that is not in a shape, or not at a place, that pnpm writes (4, 5).
shapes() {
  awk -v q="'" '
    BEGIN {
      quoted = q "([^" q "]|" q q ")*" q
      word = "[^][{}&*!|>%@`\"#,?: " q "-][^][{}\"#," q "]*"     # inside {...} and [...]
      item = "(" quoted "|" word ")"
      list = "\\[" item "(, " item ")*\\]"
      map = "\\{([A-Za-z]+: " item "(, [A-Za-z]+: " item ")*)?\\}"
      plain = "[^][{}&*!|>%@`\"#,?: " q "-][^{}\"#" q "]*"
      value = "(" quoted "|" plain "|" list "|" map ")"
      line = "^ *(" quoted "|" plain "):( " value ")?$"
      entry = "^ +- (" quoted "|" plain ")$"
      # A notice: any text that YAML cannot take for more than one line of text.
      notice = "^    deprecated: (" quoted "|\"([^\"\\\\]|\\\\.)*\"|[^][{}&*!|>%@`\"#,?: " q "-].*)$"
      # A version of the package itself, whole, and its peers in brackets. An alias has an `@` before any bracket.
      own = "^" q "?[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.+-]+)?(\\(.*\\))?" q "?$"
      deps = "^(dependencies|optionalDependencies)$"
    }
    function odd() { print NR ":" $0 }
    /^$/ { next }
    block && /^      / { next }
    { block = 0 }
    $0 !~ line && $0 !~ entry && !/^    deprecated: / { odd(); next }
    {
      match($0, /^ */); depth = RLENGTH / 2
      # Every step in is one level, under a key without a value: so a depth is a place.
      if (depth != int(depth) || depth > open) { odd(); next }
      text = substr($0, RLENGTH + 1)
      if (text ~ /^- /) { if (depth != 3 || (section "/" field) !~ /^(snapshots\/transitivePeerDependencies|packages\/bundledDependencies)$/) odd(); open = depth; next }
      # The key ends at the first colon with a space or the end of the line after it, past a quoted key.
      rest = text; key = ""
      if (match(text, "^" quoted)) { key = substr(text, 1, RLENGTH); rest = substr(text, RLENGTH + 1) }
      at = match(rest, /:( |$)/); key = key substr(rest, 1, at - 1); val = substr(rest, at + 2)
      open = val == "" ? depth + 1 : depth
    }
    depth == 0 {
      section = key
      if (key !~ /^(lockfileVersion|settings|overrides|importers|packages|snapshots)$/) odd()
      else if ((val == "") == (key == "lockfileVersion")) odd()
      next
    }
    section == "settings" || section == "overrides" { if (depth != 1 || val == "") odd(); next }
    depth == 1 { if (val != "" && !(section == "snapshots" && val == "{}")) odd(); next }
    depth == 2 { field = key }
    section == "importers" {
      if (depth == 2) ok = key ~ /^(dependencies|devDependencies|optionalDependencies)$/ && val == ""
      else if (depth == 3) ok = val == ""
      else ok = depth == 4 && (key == "specifier" || (key == "version" && val ~ own))
      if (!ok) odd()
      next
    }
    section == "packages" {
      if (depth == 2 && key == "deprecated") {
        if (val ~ /^[|>][-+]?$/) block = 1
        else if ($0 !~ notice) odd()
      } else if (depth == 2) {
        if (key !~ /^(resolution|engines|cpu|os|libc|hasBin|peerDependencies|peerDependenciesMeta|bundledDependencies)$/) odd()
      } else if (field !~ /^(peerDependencies|peerDependenciesMeta|bundledDependencies)$/) odd()
      next
    }
    section == "snapshots" {
      if (depth == 2) ok = (key == "optional" && val == "true") || ((key ~ deps || key == "transitivePeerDependencies") && val == "")
      else ok = depth == 3 && field ~ deps && val ~ own
      if (!ok) odd()
      next
    }
    { odd() }
  ' "$1"
}

# Prints what is wrong with the settings beside a lockfile (6 to 8).
settings() {
  local dir="$1" file="$1/pnpm-workspace.yaml"
  find "$dir/" -maxdepth 1 \( -iname .npmrc -o -iname '.pnpmfile.*' -o -iname 'pnpmfile.*' \) |
    sed 's|.*/||; s|$| can name another registry|'
  # As pnpm reads it, with a JSON parser: a key can be written with escapes.
  node -e 'const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); if (!p || typeof p !== "object" || Array.isArray(p) || "pnpm" in p) process.exit(1)' \
    "$dir/package.json" 2>/dev/null || echo "package.json holds settings for pnpm (a \"pnpm\" key), or cannot be read"
  if [ ! -f "$file" ]; then
    echo "pnpm-workspace.yaml is missing: pnpm would take the settings of a folder above"
  elif has_control "$file"; then
    echo "pnpm-workspace.yaml holds a control character"
  else
    awk -v names="$SETTINGS" '
      BEGIN { n = split(names, a, " "); for (i = 1; i <= n; i++) known[a[i]] = 1 }
      /^ *$/ || /^ *#/ { next }
      # The first setting starts its line: were it indented, so could the others be.
      /^ / && seen { next }
      { seen = 1; key = $0; sub(/:( [0-9]+)?$/, "", key) }
      key == $0 || !(key in known) { print "pnpm-workspace.yaml:" NR ": " $0 }
    ' "$file"
  fi
}

# Anything but text and line feeds: YAML ends a line at a carriage return, grep and awk do not.
has_control() { ! LC_ALL=C tr -d '\000-\011\013-\037\177' <"$1" | cmp -s - "$1"; }

[ "$#" -gt 0 ] || { echo "usage: bash scripts/ci/lockfile_sources.sh <pnpm-lock.yaml>..."; exit 1; }

status=0
for lock in "$@"; do
  if [ ! -f "$lock" ]; then
    echo "REFUSING: $lock is not a file."
    status=1
    continue
  fi
  if has_control "$lock"; then
    echo "REFUSING: $lock holds a control character, which pnpm never writes."
    status=1
    continue
  fi
  beside="$(settings "$(dirname "$lock")")"
  if [ -n "$beside" ]; then
    echo "REFUSING: the settings beside $lock may take its packages from somewhere other than the registry:"
    printf '%s\n' "$beside" | sed -n '1,20p' | cut -c1-200 | sed 's|^|  |'
    status=1
  fi
  # Numbered lines, deprecation notices left out (see above).
  lines="$(grep -anv '^    deprecated: ' "$lock" || true)"
  # 1. `resolution` as a word, which is how YAML can name that key. A package name that only contains it (with a
  #    letter, digit, dot, dash or slash beside it) is not caught.
  named="$(grep -aE '(^|[^A-Za-z0-9._@/-])resolution([^A-Za-z0-9._-]|$)' <<<"$lines" |
    grep -avE '^[0-9]+:    resolution: \{integrity: sha512-[A-Za-z0-9+/]+={0,2}\}$' || true)"
  # 2. A download address, a git source or a local path: the words; also a protocol before a value (`link:../x`,
  #    `foo@github:x/y`), so that keys such as `get-caller-file: 2.0.5` stay allowed.
  sources="$(grep -aiE "tarball|codeload|git\+[a-z]|git://|(^|[[:space:]@'{,])(link|file|github|gitlab|bitbucket):[^[:space:]]|://" <<<"$lines" || true)"
  # 3. YAML escapes.
  escapes="$(grep -aE '["\\]' <<<"$lines" || true)"
  # 4. Anything pnpm does not write.
  odd="$(shapes "$lock")"
  bad="$(printf '%s\n%s\n%s\n%s\n' "$named" "$sources" "$escapes" "$odd" | grep -a . | sort -t: -k1,1n -u || true)"
  if [ -n "$bad" ]; then
    echo "REFUSING: $lock may take a package from somewhere other than the registry. Every entry must be"
    echo "  'resolution: {integrity: sha512-...}' and nothing more: no tarball, git source, local path or escape,"
    echo "  on lines as pnpm writes them."
    printf '%s\n' "$bad" | sed -n '1,20p' | cut -c1-200 | sed "s|^|  $lock:|"
    status=1
  fi
done
exit "$status"
