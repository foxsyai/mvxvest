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
common="$(cd "$root" && cd "$(git rev-parse --git-common-dir)" && pwd -P)"
hook="$common/hooks/pre-commit"
# The clone's own folder: in a worktree the setting names the main clone's .githooks.
main_root="$(dirname "$common")"

# A folder as git reads core.hooksPath (relative to the working tree), with links resolved where it exists.
where() {
  local path="$1"
  case "$path" in /*) ;; *) path="$root/$path" ;; esac
  (cd "$path" 2>/dev/null && pwd -P) || printf '%s\n' "${path%/}"
}
inside() { case "$1/" in "$2"/*) return 0 ;; *) return 1 ;; esac; }

if value="$(git config --get core.hooksPath)"; then
  scope="$(git config --show-scope --get core.hooksPath | cut -f1)"
  folder="$(where "$value")"
  own_root="$(cd "$root" && pwd -P)"
  if { [ "$folder" = "$own_root/.githooks" ] || [ "$folder" = "$main_root/.githooks" ]; } &&
    { [ "$scope" = local ] || [ "$scope" = worktree ]; }; then
    # However it was spelled (.githooks, ./.githooks/, its full path): the old setting.
    git config "--$scope" --unset-all core.hooksPath
    echo "Removed the old setting core.hooksPath = $value."
  elif inside "$folder" "$own_root" || inside "$folder" "$main_root"; then
    echo "install-hook: core.hooksPath is set to '$value' ($scope), a folder inside this repository: git would run the hooks of whatever branch is checked out. Remove it (git config --$scope --unset-all core.hooksPath) and run this again. Nothing installed." >&2
    exit 1
  else
    # Outside the repository: the user's own, and git would not look at the copy below.
    echo "install-hook: core.hooksPath is set to '$value' ($scope), so git ignores .git/hooks. Nothing installed." >&2
    exit 1
  fi
fi
if [ -e "$hook" ] && ! grep -q "Refuses a commit that stages key material" "$hook"; then
  echo "install-hook: $hook is another hook; add the check of .githooks/pre-commit to it by hand." >&2
  exit 1
fi
mkdir -p "$(dirname "$hook")"
install -m 755 "$root/.githooks/pre-commit" "$hook"
echo "Installed $hook"
