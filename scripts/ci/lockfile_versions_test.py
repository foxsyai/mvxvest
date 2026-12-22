#!/usr/bin/env python3
"""scripts/ci/lockfile_versions.py against lockfiles that go back to an older version of a package.

Run: python3 scripts/ci/lockfile_versions_test.py   (git only; toy repositories in a temporary folder, no network)

lockfile_sources.sh proves that every package comes from the registry, and says that an older version of the same
package still does. Each case here is a repository whose commit is the base and whose working tree is the change,
as in CI. The script that runs is a copy of the real one, so that it reads the toy repository's allow list.
"""
import re
import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True   # the helpers beside this file are imported: leave no __pycache__ behind
sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit6_ops_lib import ROOT, folder, git  # noqa: E402

SCRIPT = "scripts/ci/lockfile_versions.py"
ALLOWED = "scripts/ci/lockfile_downgrades.txt"
LOCKS = ["dapp/pnpm-lock.yaml", "scripts/pnpm-lock.yaml"]


def integrity(letter="A"):
    return "sha512-" + letter * 86 + "=="


def entry(key, letter="A"):
    quote = "'" if key.startswith("@") else ""
    return f"  {quote}{key}{quote}:\n    resolution: {{integrity: {integrity(letter)}}}\n    engines: {{node: '>=8'}}\n\n"


def lock(*entries):
    return ("lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n\noverrides:\n  x@<1.0.0: 1.0.0\n\n"
            "importers:\n\n  .: {}\n\npackages:\n\n" + "".join(entries) + "snapshots:\n\n  x@0.0.1: {}\n")


def of(*versions):
    """A lockfile that holds these versions of the package x, and one more package."""
    return lock(entry("other@3.0.0"), *(entry(f"x@{v}") for v in versions))


class Case(unittest.TestCase):
    def setUp(self):
        self._tmp = folder()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        git(self.dir, "init", "-q")
        self.write(SCRIPT, (ROOT / SCRIPT).read_text())
        for name in LOCKS:
            self.write(name, of("1.0.0"))
        self.commit()

    def write(self, name, text):
        (self.dir / name).parent.mkdir(parents=True, exist_ok=True)
        (self.dir / name).write_bytes(text.encode() if isinstance(text, str) else text)

    def commit(self):
        git(self.dir, "add", "-A")
        git(self.dir, "commit", "-q", "--allow-empty", "-m", "base")
        self.base = git(self.dir, "rev-parse", "HEAD")

    def change(self, base, new, name=LOCKS[0]):
        """The base holds the first lockfile, the change the second."""
        self.write(name, base)
        self.commit()
        self.write(name, new)

    def check(self, base=None, locks=LOCKS):
        return subprocess.run([sys.executable, SCRIPT, self.base if base is None else base, *locks], cwd=self.dir,
                              capture_output=True, text=True)

    def refused(self, *said, **how):
        done = self.check(**how)
        self.assertEqual((done.returncode, done.stderr), (1, ""), f"not refused cleanly: {done.stdout}{done.stderr}")
        self.assertIn("REFUSING", done.stdout)
        for text in said:
            self.assertIn(text, done.stdout)

    def passes(self, *said, **how):
        done = self.check(**how)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        for text in said:
            self.assertIn(text, done.stdout)


class Versions(Case):
    def test_a_newer_version_or_none_passes(self):
        for base, new in [
            (["1.0.0"], ["1.0.0"]),
            (["1.0.0"], ["1.0.1"]),
            (["1.2.9"], ["1.2.10"]),
            (["9.0.0"], ["10.0.0"]),
            (["1.0.0"], []),
            (["1.9.0", "2.1.0"], ["2.1.0"]),
            (["1.9.0", "2.1.0"], ["1.9.1", "2.1.0"]),
            (["7.7.3", "7.8.5"], ["7.7.4", "7.9.0"]),
            (["7.7.3", "7.8.5"], ["7.7.3", "7.8.5", "8.0.0"]),
            (["1.8.0", "1.9.1", "1.9.7"], ["1.8.0", "1.9.7"]),
            # As bech32 on 7 Dec 2026: what needed 2.0.0 went away.
            (["1.1.4", "2.0.0"], ["1.1.4"]),
            (["1.0.0-beta.2"], ["1.0.0"]),
            (["1.0.0-beta.2"], ["1.0.0-beta.11"]),
            (["1.0.0-9"], ["1.0.0-alpha"]),
            (["1.0.0-beta"], ["1.0.0-beta.1"]),
        ]:
            with self.subTest(base=base, new=new):
                self.change(of(*base), of(*new))
                self.passes()

    def test_an_older_version_is_refused(self):
        for base, new, was, now in [
            (["1.0.1"], ["1.0.0"], "1.0.1", "1.0.0"),
            (["10.0.0"], ["9.0.0"], "10.0.0", "9.0.0"),
            (["2.1.0"], ["1.9.0"], "2.1.0", "1.9.0"),
            (["1.0.0"], ["1.0.0-beta.2"], "1.0.0", "1.0.0-beta.2"),
            (["1.0.0-beta.11"], ["1.0.0-beta.2"], "1.0.0-beta.11", "1.0.0-beta.2"),
            (["1.0.0-alpha"], ["1.0.0-9"], "1.0.0-alpha", "1.0.0-9"),
            (["1.0.0-beta.1"], ["1.0.0-beta"], "1.0.0-beta.1", "1.0.0-beta"),
        ]:
            with self.subTest(base=base, new=new):
                self.change(of(*base), of(*new))
                self.refused(f"x {was} {now}")

    def test_an_older_version_among_several_is_refused(self):
        for base, new, was, now in [
            (["1.9.0", "2.1.0"], ["1.8.0", "2.1.0"], "1.9.0", "1.8.0"),
            # Beside the newer one, which stays: as fsevents on 14 Oct 2026.
            (["2.3.3"], ["2.3.2", "2.3.3"], "2.3.3", "2.3.2"),
            (["5.0.0", "7.0.0"], ["5.0.0", "6.1.0", "7.0.0"], "7.0.0", "6.1.0"),
            (["7.7.3", "7.8.5"], ["7.7.3", "7.8.0"], "7.8.5", "7.8.0"),
            (["7.7.3", "7.8.5"], ["7.8.0"], "7.8.5", "7.8.0"),
            # Nothing new, but what had 7.8.5 may now get 7.7.3.
            (["7.7.3", "7.8.5"], ["7.7.3"], "7.8.5", "7.7.3"),
            # Two at once, where the other one's step up would hide the step down.
            (["1.9.0", "2.1.0"], ["2.0.0", "3.0.0"], "2.1.0", "2.0.0"),
            (["1.1.5", "1.2.5"], ["1.2.1", "1.3.0"], "1.2.5", "1.2.1"),
        ]:
            with self.subTest(base=base, new=new):
                self.change(of(*base), of(*new))
                self.refused(f"x {was} {now}")

    def test_names_as_pnpm_writes_them(self):
        for name in ["@scope/x", "x-y", "x.js", "@a/b_c"]:
            for peers in ["", "(react@18.3.1)", "(react@18.3.1)(y@1.0.0(z@2.0.0))"]:
                with self.subTest(name=name, peers=peers):
                    self.change(lock(entry(f"{name}@1.0.1{peers}")), lock(entry(f"{name}@1.0.0{peers}")))
                    self.refused(f"{name} 1.0.1 1.0.0")

    def test_one_version_with_two_sets_of_peers_is_one_version(self):
        both = [entry(f"x@1.0.0(react@{v})") for v in ("17.0.2", "18.3.1")]
        self.change(lock(entry("x@1.0.0")), lock(*both))
        self.passes()

    def test_every_lockfile_named_is_compared(self):
        for name in LOCKS:
            with self.subTest(name=name):
                for other in LOCKS:
                    self.write(other, of("1.0.0"))
                self.change(of("1.0.1"), of("1.0.0"), name)
                self.refused(f"{name}", "x 1.0.1 1.0.0")

    def test_each_downgrade_is_named(self):
        self.change(lock(entry("a@2.0.0"), entry("b@2.0.0")), lock(entry("a@1.0.0"), entry("b@1.0.0")))
        self.refused("a 2.0.0 1.0.0", "b 2.0.0 1.0.0")


class Integrity(Case):
    def test_other_bytes_for_the_same_version_are_refused(self):
        self.change(lock(entry("x@1.0.0")), lock(entry("x@1.0.0", "B")))
        self.refused("x 1.0.0", "integrity")

    def test_the_allow_list_does_not_cover_it(self):
        self.change(lock(entry("x@1.0.0")), lock(entry("x@1.0.0", "B")))
        self.write(ALLOWED, "x 1.0.0 1.0.0 published again\n")
        self.refused("integrity")


class CannotTell(Case):
    ODD = {
        "no version": lock("  x:\n    resolution: {integrity: " + integrity() + "}\n"),
        "a tag": lock(entry("x@latest")),
        "a range": lock(entry("x@1.0")),
        "a link": lock(entry("x@link:../x")),
        "a value on the key's line": lock("  x@1.0.0: {resolution: {integrity: " + integrity() + "}}\n"),
        "a double quote": lock(entry("x@1.0.0").replace("x@1.0.0", '"x@1.0.0"')),
        "no resolution": lock("  x@1.0.0:\n    engines: {node: '>=8'}\n"),
        "no resolution before the next": lock("  x@1.0.0:\n    engines: {node: '>=8'}\n", entry("y@1.0.0")),
        "no resolution for the last": lock(entry("x@1.0.0"), "  y@1.0.0:\n    engines: {node: '>=8'}\n"),
        "another resolution": lock(entry("x@1.0.0").replace("}\n    e", ", tarball: https://example.invalid/x.tgz}\n    e")),
        "a weaker hash": lock(entry("x@1.0.0").replace("sha512-", "sha1-")),
        "two resolutions": lock(entry("x@1.0.0").replace("    engines", f"    resolution: {{integrity: {integrity('B')}}}\n    engines")),
        "the same entry twice": lock(entry("x@1.0.0"), entry("x@1.0.0", "B")),
        "another depth": lock(entry("x@1.0.0").replace("  x@", "   x@")),
        "a comment that looks like the end": lock(entry("x@1.0.0"), "# snapshots:\n", entry("y@latest")),
        "a tab that looks like the end": lock(entry("x@1.0.0"), "\t\n", entry("y@latest")),
        "no packages": lock(),
        "no packages section": "lockfileVersion: '9.0'\n",
        "an empty packages section": "lockfileVersion: '9.0'\n\npackages: {}\n",
        "two packages sections": of("1.0.0") + "\npackages:\n\n" + entry("y@1.0.0"),
        "nothing": "",
        "not text": b"packages:\n\xff\xfe\n",
    }

    def test_a_lockfile_it_cannot_read_is_refused(self):
        for what, text in self.ODD.items():
            with self.subTest(what=what):
                self.change(of("1.0.0"), text)
                self.refused(LOCKS[0])

    def test_a_base_it_cannot_read_is_refused(self):
        for what, text in self.ODD.items():
            with self.subTest(what=what):
                self.change(text, of("1.0.0"))
                self.refused(LOCKS[0], self.base[:12])

    def test_a_base_that_is_not_there_is_refused(self):
        for base in ["", "0" * 40, "nope", "--help", "HEAD:dapp"]:
            with self.subTest(base=base):
                self.refused("base", base=base)

    def test_a_lockfile_that_is_gone_is_refused(self):
        (self.dir / LOCKS[1]).unlink()
        self.refused(LOCKS[1])

    def test_nothing_to_compare_is_refused(self):
        done = self.check(locks=[])
        self.assertEqual(done.returncode, 1)
        self.assertIn("usage", done.stdout)


class NewLockfile(Case):
    def test_it_passes_and_is_named(self):
        self.write("tool/pnpm-lock.yaml", of("1.0.0"))
        self.passes("tool/pnpm-lock.yaml is new", locks=[*LOCKS, "tool/pnpm-lock.yaml"])

    def test_it_is_still_read(self):
        self.write("tool/pnpm-lock.yaml", lock(entry("x@latest")))
        self.refused("tool/pnpm-lock.yaml", locks=["tool/pnpm-lock.yaml"])


class AllowList(Case):
    LINE = "x 1.0.1 1.0.0 the reason is here\n"

    def setUp(self):
        super().setUp()
        self.change(of("1.0.1"), of("1.0.0"))

    def test_a_line_of_this_change_allows_the_downgrade_and_shows_it(self):
        self.write(ALLOWED, "# A comment.\n\n" + self.LINE)
        self.passes("x 1.0.1 1.0.0", "the reason is here")

    def test_one_version_takes_one_line(self):
        # 1.8.0 is lower than both, and is named with the nearest: the one of its own major.
        self.change(of("1.9.0", "2.1.0"), of("1.8.0"))
        self.refused("x 1.9.0 1.8.0")
        self.assertNotIn("2.1.0", self.check().stdout)
        self.write(ALLOWED, "x 1.9.0 1.8.0 why\n")
        self.passes()

    def test_a_line_for_something_else_does_not(self):
        for line in ["y 1.0.1 1.0.0 why\n", "x 1.0.2 1.0.0 why\n", "x 1.0.1 0.9.0 why\n", "x 1.0.0 1.0.1 why\n"]:
            with self.subTest(line=line):
                self.write(ALLOWED, line)
                self.refused("x 1.0.1 1.0.0")

    def test_a_line_the_base_already_has_is_used_up(self):
        # Otherwise x could go up to 1.0.1 and back to 1.0.0 again, years later, with nobody asked.
        self.write(ALLOWED, "# A comment.\n" + self.LINE)
        self.change(of("1.0.1"), of("1.0.0"))
        self.refused("x 1.0.1 1.0.0")
        self.write(ALLOWED, "# A comment.\n" + self.LINE + "x 1.0.1 1.0.0 and again, for another reason\n")
        self.passes("and again")

    def test_a_line_it_cannot_read_is_refused(self):
        for line in ["x 1.0.1 1.0.0\n", "x 1.0.1\n", "x * 1.0.0 why\n", "x 1.0.1 latest why\n"]:
            with self.subTest(line=line):
                self.write(ALLOWED, self.LINE + line)
                self.refused(ALLOWED.rsplit("/", 1)[1])


def used(uses, direct=None):
    """A lockfile that holds x 1.1.4 and 2.0.0 whatever `uses` says: {package and version: the x it depends on}."""
    names = sorted({re.sub(r"\(.*", "", key) for key in uses})
    text = lock(entry("x@1.1.4"), entry("x@2.0.0"), *map(entry, names))
    for key, version in uses.items():
        text += f"\n  {key}:\n    dependencies:\n      other: 3.0.0\n      x: {version}\n    transitivePeerDependencies:\n      - supports-color\n"
    if direct:
        text = text.replace("  .: {}\n", f"  .:\n    dependencies:\n      x:\n        specifier: '>=1'\n        version: {direct}\n")
    return text


class WhoDependsOnIt(Case):
    """The review of the first form: 1.1.4 is in the base for another package, so nothing older came in."""
    BACK = "x 2.0.0 1.1.4"

    def test_a_package_moved_to_an_older_version_that_the_base_has_too_is_refused(self):
        self.change(used({"a@1.0.0": "2.0.0", "b@1.0.0": "1.1.4"}), used({"a@1.0.0": "1.1.4", "b@1.0.0": "1.1.4"}))
        self.refused(self.BACK, "a")

    def test_also_when_that_removes_the_newer_one(self):
        gone = used({"a@1.0.0": "1.1.4", "b@1.0.0": "1.1.4"}).replace(entry("x@2.0.0"), "")
        self.assertNotIn("2.0.0", gone)
        self.change(used({"a@1.0.0": "2.0.0", "b@1.0.0": "1.1.4"}), gone)
        self.refused(self.BACK)

    def test_also_when_the_package_itself_goes_up(self):
        self.change(used({"a@1.0.0": "2.0.0", "b@1.0.0": "1.1.4"}), used({"a@1.0.1": "1.1.4", "b@1.0.0": "1.1.4"}))
        self.refused(self.BACK)

    def test_one_of_two_versions_or_of_two_sets_of_peers_is_refused_too(self):
        for kept, moved in [("a@1.0.0", "a@2.0.0"), ("a@1.0.0(p@1.0.0)", "a@1.0.0(p@2.0.0)")]:
            with self.subTest(moved=moved):
                self.change(used({kept: "1.1.4", moved: "2.0.0"}), used({kept: "1.1.4", moved: "1.1.4"}))
                self.refused(self.BACK)

    def test_also_when_its_peers_change_in_the_same_go(self):
        self.change(used({"a@1.0.0": "1.1.4", "a@2.0.0(p@1.0.0)": "2.0.0"}),
                    used({"a@1.0.0": "1.1.4", "a@2.0.0(p@2.0.0)": "1.1.4"}))
        self.refused(self.BACK)

    def test_the_projects_own_dependency_is_refused_too(self):
        self.change(used({"b@1.0.0": "1.1.4"}, "2.0.0"), used({"b@1.0.0": "1.1.4"}, "1.1.4"))
        self.refused(self.BACK)

    def test_a_line_in_the_list_allows_it(self):
        self.change(used({"a@1.0.0": "2.0.0"}), used({"a@1.0.0": "1.1.4"}))
        self.write(ALLOWED, self.BACK + " a works only with the old one\n")
        self.passes("allowed: " + self.BACK)

    def test_what_goes_up_goes_away_or_is_new_passes(self):
        for base, new in [
            ({"a@1.0.0": "1.1.4"}, {"a@1.0.0": "2.0.0"}),
            ({"a@1.0.0": "2.0.0", "b@1.0.0": "1.1.4"}, {"b@1.0.0": "1.1.4"}),
            ({"b@1.0.0": "1.1.4"}, {"b@1.0.0": "1.1.4", "a@1.0.0": "1.1.4"}),
            ({"a@1.0.0": "1.1.4", "a@2.0.0": "2.0.0"}, {"a@2.0.0": "2.0.0"}),
        ]:
            with self.subTest(base=base, new=new):
                self.change(used(base), used(new))
                self.passes()

    def test_a_line_it_does_not_know_there_is_refused(self):
        good = used({"a@1.0.0": "2.0.0"}, "2.0.0")
        for old, new in [
            ("      x: 2.0.0\n", "      x: >-\n        1.1.4\n"),
            ("      x: 2.0.0\n", "      x: y@1.1.4\n"),
            ("      x: 2.0.0\n", '      "x": 1.1.4\n'),
            ("    dependencies:\n      other", "    dependencies: {x: 1.1.4}\n    more:\n      other"),
            ("\n  a@1.0.0:\n    dep", "\n  ? a@1.0.0\n  :\n    dep"),
            ("        version: 2.0.0\n", "        version: link:../x\n"),
            ("        version: 2.0.0\n", ""),
        ]:
            with self.subTest(new=new):
                self.assertEqual(good.count(old), 1)
                self.change(good, good.replace(old, new))
                self.refused("cannot read")


class ThisRepository(unittest.TestCase):
    def test_the_way_back_the_review_found_is_refused(self):
        with folder() as tmp:
            git(tmp, "init", "-q")
            (Path(tmp) / "scripts/ci").mkdir(parents=True)
            text, lockfile = (ROOT / LOCKS[0]).read_text(), Path(tmp) / "pnpm-lock.yaml"
            (Path(tmp) / SCRIPT).write_text((ROOT / SCRIPT).read_text())
            lockfile.write_text(text)
            git(tmp, "add", "-A")
            git(tmp, "commit", "-q", "-m", "base")
            self.assertEqual(text.count("      bech32: 2.0.0\n"), 1)
            back = text.replace("      bech32: 2.0.0\n", "      bech32: 1.1.4\n")
            back = re.sub(r"\n  bech32@2\.0\.0:(\n    .*)+\n|\n  bech32@2\.0\.0: \{\}\n", "", back)
            self.assertNotIn("bech32@2.0.0", back)
            lockfile.write_text(back)
            done = subprocess.run([sys.executable, SCRIPT, "HEAD", "pnpm-lock.yaml"], cwd=tmp, capture_output=True, text=True)
            self.assertEqual(done.returncode, 1, done.stdout + done.stderr)
            self.assertIn("bech32 2.0.0 1.1.4", done.stdout)

    def test_both_lockfiles_are_read_whole(self):
        done = subprocess.run([sys.executable, SCRIPT, "HEAD", *LOCKS], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        for name in LOCKS:
            count = len(re.findall(r"^    resolution: ", (ROOT / name).read_text(), re.M))
            self.assertGreater(count, 100)
            self.assertIn(f"{name}: {count} packages", done.stdout)


class TheWorkflow(unittest.TestCase):
    def test_every_other_job_waits_for_it(self):
        text = (Path(__file__).resolve().parents[2] / ".github/workflows/ci.yml").read_text()
        jobs = re.split(r"(?m)^  (?=[\w-]+:$)", text[text.index("\njobs:\n"):])[1:]
        gate = next(job for job in jobs if job.startswith("gate:"))
        self.assertIn('python3 scripts/ci/lockfile_versions.py "$base" dapp/pnpm-lock.yaml scripts/pnpm-lock.yaml\n', gate)
        self.assertGreater(len(jobs), 3)
        for job in jobs:
            if job is not gate:
                self.assertRegex(job, r"(?m)^    needs: gate$", job.splitlines()[0])


if __name__ == "__main__":
    unittest.main(verbosity=2)
