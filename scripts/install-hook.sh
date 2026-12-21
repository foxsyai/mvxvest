#!/usr/bin/env bash
# Installs the pre-commit hook that refuses staged key material, as a copy in this clone's .git/hooks.
#
#   bash scripts/install-hook.sh      (from a checkout of main; again when .githooks/pre-commit changes)
#
# A copy, not `core.hooksPath` set to the versioned folder: with that setting git runs whatever hooks the
# branch you check out brings, so looking at a pull request could run its author's code. A clone that still
# has the old setting loses it here.
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
hook="$(cd "$root" && cd "$(git rev-parse --git-common-dir)" && pwd)/hooks/pre-commit"

if [ "$(git config --local --get core.hooksPath || true)" = ".githooks" ]; then
  git config --local --unset-all core.hooksPath
  echo "Removed the old setting core.hooksPath = .githooks."
fi
# Any other value is the user's own, and git would not look at the copy below.
if other="$(git config --get core.hooksPath)"; then
  echo "install-hook: core.hooksPath is set to '$other', so git ignores .git/hooks. Nothing installed." >&2
  exit 1
fi
if [ -e "$hook" ] && ! grep -q "Refuses a commit that stages key material" "$hook"; then
  echo "install-hook: $hook is another hook; add the check of .githooks/pre-commit to it by hand." >&2
  exit 1
fi
mkdir -p "$(dirname "$hook")"
install -m 755 "$root/.githooks/pre-commit" "$hook"
echo "Installed $hook"
