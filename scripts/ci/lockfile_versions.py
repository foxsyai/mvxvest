#!/usr/bin/env python3
"""Refuses a pnpm lockfile that takes a package back to an older version than the base commit has.

lockfile_sources.sh proves that every package comes from the registry by its name, version and integrity. An older
version of the same package does too: one changed line puts a version with a known hole back, and package.json may
not change at all. Here each lockfile is compared with the same file in a base commit. For every package name:
  1. the same version must have the same integrity: the registry never changes a published version;
  2. versions the base does not have are matched with those that are gone, both from the highest down. One that is
     lower than its match is refused. One without a match came beside the others: it must be higher than all;
  3. the highest version within a major must not go down, even to one that the base has too;
  4. what depends on it must not be moved back, also not to an older version that the base has for something else.
Rule 2 is applied to all versions of the name, then within each major, then within each minor: when 1.9.0 and 2.1.0
become 2.0.0 and 3.0.0, only the major shows that 2.1.0 went back to 2.0.0. So 1.9.0 + 2.1.0 may become 1.9.1 + 2.1.0
or only 2.1.0, but not 1.8.0 + 2.1.0, nor 1.9.0 + 2.0.0 + 2.1.0. Versions are ordered as semver orders them.
Rule 4 is rules 2 and 3 again, for the versions one dependent uses: the project itself, and every package by its name,
by its version and by its set of peers. So bech32 2.0.0 may go when what used it went, but whoever used 2.0.0 may not
be given the 1.1.4 that is there for another package.

A new dependency can honestly bring an older version of something in. That downgrade takes a line in
lockfile_downgrades.txt beside this script, `name from to reason`, as the refusal prints it. A line counts only in
the change that adds it: once the base has it, it is history and allows nothing. A change to that file, as to all
of scripts/ci, is reviewed by hand. Rule 1 has no exception.

An override lowered or removed in pnpm-workspace.yaml counts only once the lockfile follows it, so it is seen here.

It fails when it cannot tell: a base it cannot read, a line of `importers`, `packages` or `snapshots` that is not as
pnpm writes it, no packages at all. A lockfile the base does not have is read, named and accepted: there is nothing to compare it with.
The rest of the file's shape is the work of lockfile_sources.sh, so this is worth something only beside it.

What it cannot tell: that a package which is new here, or what a new dependent uses, is an old version that the base
also has; that a version is a bad one.

  python3 scripts/ci/lockfile_versions.py <base commit> dapp/pnpm-lock.yaml scripts/pnpm-lock.yaml

Only python3 and git. Exit 0 when nothing went back, 1 otherwise, with each package that did.
"""
import os
import re
import subprocess
import sys
from pathlib import Path

ALLOWED = Path(__file__).resolve().parent / "lockfile_downgrades.txt"
VERSION = r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?"
NAME = r"(?:@[\w.~-]+/)?[\w.~-]+"
# `  name@1.0.0:`, in single quotes when the name has a scope, with any peers in brackets after the version.
ENTRY = re.compile(rf"  ('?)({NAME})@({VERSION})(?:\([^']*\))?\1:", re.A)
RESOLUTION = re.compile(r"    resolution: \{integrity: (sha512-[A-Za-z0-9+/]+={0,2})\}")
# `      name: 1.0.0`, with any peers after the version. A dependency is the package of its own name: no alias.
USES = re.compile(rf"      ('?)({NAME})\1: ({VERSION})(?:\([^']*\))?", re.A)
DIRECT = re.compile(rf"      ('?)({NAME})\1:", re.A)
DIRECT_VERSION = re.compile(rf"        version: ({VERSION})(?:\([^']*\))?", re.A)
DOWNGRADE = re.compile(rf"({NAME})\s+({VERSION})\s+({VERSION})\s+(\S.*)", re.A)


class CannotTell(Exception):
    pass


def git(folder, *args):
    done = subprocess.run(["git", "-C", str(folder), *args], capture_output=True)
    if done.returncode:
        raise CannotTell(f"git {args[0]} failed: {done.stderr.decode(errors='replace').strip()[:200]}")
    return done.stdout


def in_base(base, path):
    """The file as the base commit has it, or None when that commit does not have it."""
    folder, name = os.path.split(os.path.abspath(path))
    # ls-tree says nothing about a file that is not there, and fails on a commit it cannot read.
    if not git(folder, "ls-tree", base, "--", name):
        return None
    return git(folder, "show", f"{base}:./{name}")


def packages(data):
    """{name: {version: integrity}} of a lockfile's `packages`."""
    try:
        lines = data.decode().split("\n")
    except UnicodeDecodeError:
        raise CannotTell("it is not text")
    starts = [i for i, line in enumerate(lines) if re.match(r"['\"]?packages\b", line)]
    if len(starts) != 1 or lines[starts[0]] != "packages:":
        raise CannotTell("it does not have one `packages:` section")
    found, waiting = {}, None      # waiting: the entry whose resolution has not come yet
    for number, line in enumerate(lines[starts[0] + 1:], starts[0] + 2):
        if line == "snapshots:":       # no other line ends the section: what follows one would go unread
            break
        if not line or line.startswith("    ") and not line.startswith("    resolution:"):
            continue
        entry, resolution = ENTRY.fullmatch(line), RESOLUTION.fullmatch(line)
        if entry and not waiting:
            waiting = entry[2], entry[3]
        elif resolution and waiting and found.setdefault(waiting[0], {}).setdefault(waiting[1], resolution[1]) == resolution[1]:
            waiting = None
        else:
            raise CannotTell(f"line {number} is not what pnpm writes there: {line[:150]!r}")
    if waiting or not found:
        raise CannotTell(f"{'@'.join(waiting)} has no resolution" if waiting else "it holds no packages")
    return found


def section(lines, name, end):
    """[(line number, line)] between two top-level keys, without the empty lines."""
    try:
        start = lines.index(name)
        stop = lines.index(end, start) if end else len(lines)
    except ValueError:
        raise CannotTell(f"it does not have `{name}`" + (f" before `{end}`" if end else ""))
    return [(number, line) for number, line in enumerate(lines[start + 1:stop], start + 2) if line]


def dependents(data):
    """{dependent: {name: {versions it uses}}}. A package counts three times: by name, by version and with its peers."""
    lines, found = data.decode().split("\n"), {}

    def odd(number, line):
        return CannotTell(f"line {number} is not what pnpm writes there: {line[:150]!r}")

    def uses(keys, name, version):
        for key in keys:
            found.setdefault(key, {}).setdefault(name, set()).add(version)

    keys, group, waiting = [], None, None      # waiting: the direct dependency whose version has not come yet
    for number, line in section(lines, "importers:", "packages:") + [(0, "  end:")]:
        direct, version = DIRECT.fullmatch(line), DIRECT_VERSION.fullmatch(line)
        if waiting and not version and not line.startswith("        specifier: "):
            raise odd(number, f"{waiting} has no version")
        if re.fullmatch(r"  [\w./-]+:(?: \{\})?", line, re.A):
            keys, group = ["the project " + line.split(":")[0].strip()], None
        elif keys and re.fullmatch(r"    (?:dependencies|devDependencies|optionalDependencies):", line):
            group = line
        elif group and direct:
            waiting = direct[2]
        elif waiting and version:
            uses(keys, waiting, version[1])
            waiting = None
        elif not waiting:
            raise odd(number, line)
    keys, group = [], None
    for number, line in section(lines, "snapshots:", None):
        entry, use = ENTRY.fullmatch(line.removesuffix(" {}")), USES.fullmatch(line)
        if entry:
            keys, group = [entry[2], f"{entry[2]}@{entry[3]}", line.strip(" :{}'")], None
        elif keys and re.fullmatch(r"    (?:dependencies|optionalDependencies|transitivePeerDependencies):", line):
            group = line.strip(" :")
        elif keys and line == "    optional: true":
            group = None
        elif group in ("dependencies", "optionalDependencies") and use:
            uses(keys, use[2], use[3])
        elif not (group == "transitivePeerDependencies" and line.startswith("      - ")):
            raise odd(number, line)
    return found


def order(version):
    """A key that sorts versions as semver does: 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc < 1.0.0."""
    numbers, _, pre = version.partition("+")[0].partition("-")
    parts = tuple((0, int(p), "") if p.isdigit() else (1, 0, p) for p in pre.split(".")) if pre else ()
    return (*map(int, numbers.split(".")), not pre, parts)


def downgrades(base, new):
    """[(from, to)] for the versions of one name in the base and now (rules 2 and 3)."""
    found = {}                     # to: from. The last one found is the nearest, so each version is named once.
    for depth in (0, 1, 2):        # the whole name, each major, each minor
        for line in {order(v)[:depth] for v in base}:
            had, has = (sorted((v for v in side if order(v)[:depth] == line), key=order, reverse=True) for side in (base, new))
            gone = [v for v in had if v not in has]
            added = [v for v in has if v not in had]
            pairs = [(gone[i] if i < len(gone) else had[0], v) for i, v in enumerate(added)]
            if depth == 1 and has:
                pairs.append((had[0], has[0]))
            found.update((now, was) for was, now in pairs if order(now) < order(was))
    return sorted((was, now) for now, was in found.items())


def allowed(data):
    """{(name, from, to, reason)} of an allow list."""
    found = set()
    for line in data.decode(errors="replace").split("\n"):
        if line.strip() and not line.startswith("#"):
            entry = DOWNGRADE.fullmatch(line.strip())
            if not entry:
                raise CannotTell(f"not `name from to reason`: {line[:150]!r}")
            found.add(entry.groups())
    return found


def compare(base, path, reasons):
    """Prints what it finds in one lockfile. True when nothing in it went back."""
    try:
        now_here = Path(path).read_bytes()
        new, new_uses = packages(now_here), dependents(now_here)
    except (CannotTell, OSError) as why:
        print(f"REFUSING: cannot read {path}: {why}")
        return False
    try:
        data = in_base(base, path)
        old, old_uses = (None, None) if data is None else (packages(data), dependents(data))
    except CannotTell as why:
        print(f"REFUSING: cannot read {path} in the base {base[:12]}: {why}")
        return False
    count = f"{path}: {sum(map(len, new.values()))} packages"
    if old is None:
        print(f"{count}. {path} is new: the base {base[:12]} does not have it, so nothing was compared.")
        return True
    bytes_changed, back = [], {}               # back: {(name, from, to): who was moved, when only that shows it}
    for name in sorted(old.keys() & new.keys()):
        bytes_changed += [f"{name} {v}" for v in old[name] if new[name].get(v, old[name][v]) != old[name][v]]
        back.update({(name, was, now): "" for was, now in downgrades(old[name], new[name])})
    for who in sorted(old_uses.keys() & new_uses.keys()):
        for name in sorted(old_uses[who].keys() & new_uses[who].keys()):
            for was, now in downgrades(old_uses[who][name], new_uses[who][name]):
                back.setdefault((name, was, now), f" (for {who})")
    went_back = []
    for (name, was, now), who in sorted(back.items()):
        if (name, was, now) in reasons:
            print(f"{path}: allowed: {name} {was} {now} {reasons[name, was, now]}")
        else:
            went_back.append(f"{name} {was} {now}{who}")
    if bytes_changed:
        print(f"REFUSING: {path} has another integrity than the base {base[:12]} for the same version:")
        print("".join(f"  {line}\n" for line in bytes_changed), end="")
    if went_back:
        print(f"REFUSING: {path} goes back to an older version than the base {base[:12]} has (name, from, to):")
        print("".join(f"  {line}\n" for line in went_back), end="")
        print(f"  If that is meant, add each line, with a reason after it, to scripts/ci/{ALLOWED.name} in this change.")
    if bytes_changed or went_back:
        return False
    print(f"{count}, none older than in the base {base[:12]}.")
    return True


def main(args):
    if len(args) < 2:
        print("usage: python3 scripts/ci/lockfile_versions.py <base commit> <pnpm-lock.yaml>...")
        return 1
    try:
        base = git(ALLOWED.parent, "rev-parse", "--verify", "--end-of-options", args[0] + "^{commit}").decode().strip()
    except CannotTell as why:
        print(f"REFUSING: cannot read the base commit {args[0]!r}: {why}")
        return 1
    try:
        # Only the lines this change adds: one that the base has was for an earlier change.
        lines = allowed(ALLOWED.read_bytes()) if ALLOWED.exists() else set()
        lines -= allowed(in_base(base, ALLOWED) or b"")
    except (CannotTell, OSError) as why:
        print(f"REFUSING: cannot read {ALLOWED.name}: {why}")
        return 1
    reasons = {(name, was, now): why for name, was, now, why in lines}
    return 0 if all([compare(base, path, reasons) for path in args[1:]]) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
