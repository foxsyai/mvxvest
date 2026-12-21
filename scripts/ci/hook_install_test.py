#!/usr/bin/env python3
"""The pre-commit hook must not turn a checkout of someone else's branch into code that runs.

Run: python3 scripts/ci/hook_install_test.py   (git and bash; toy repositories in a temporary folder)

`git config core.hooksPath .githooks` made git run hooks from the working tree, so from whatever branch was
checked out: a pull request that adds an executable .githooks/post-checkout ran on the machine of anyone who
only looked at it. The hook is now a copy in .git/hooks, which no branch can write.
"""
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCS = ["README.md", "CONTRIBUTING.md"]
COMMAND = "bash scripts/install-hook.sh"


class HookInstall(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp = Path(self._tmp.name)
        self.marker = self.tmp / "marker"
        # No config of the machine that runs the test, and a home of its own.
        self.env = {
            "PATH": os.environ["PATH"], "HOME": str(self.tmp), "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": str(self.tmp / "gitconfig"),
        }
        (self.tmp / "gitconfig").write_text("[user]\n\tname = t\n\temail = t@example.invalid\n")
        origin = self.tmp / "origin"
        (origin / ".githooks").mkdir(parents=True)
        (origin / "scripts").mkdir()
        for name in [".githooks/pre-commit", "scripts/install-hook.sh"]:
            if (ROOT / name).exists():
                (origin / name).write_bytes((ROOT / name).read_bytes())
                (origin / name).chmod(0o755)
        self.git(origin, "init", "-q", "-b", "main")
        self.git(origin, "add", ".")
        self.git(origin, "commit", "-qm", "base")
        self.git(origin, "switch", "-qc", "theirs")
        for hook in ["post-checkout", "post-merge"]:
            (origin / ".githooks" / hook).write_text(f'#!/bin/sh\necho ran > "{self.marker}"\n')
            (origin / ".githooks" / hook).chmod(0o755)
        self.git(origin, "add", ".")
        self.git(origin, "commit", "-qm", "theirs")
        self.git(origin, "switch", "-q", "main")
        self.clone = self.tmp / "clone"
        self.git(self.tmp, "clone", "-q", str(origin), str(self.clone))

    def run_in(self, cwd, *command):
        return subprocess.run(command, cwd=cwd, env=self.env, capture_output=True, text=True)

    def git(self, cwd, *args):
        done = self.run_in(cwd, "git", *args)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout.strip()

    def install(self, cwd=None):
        return self.run_in(cwd or self.clone, "bash", "scripts/install-hook.sh")

    def check_out_theirs(self, cwd=None):
        self.git(cwd or self.clone, "fetch", "-q", "origin", "theirs")
        self.git(cwd or self.clone, "switch", "-q", "--detach", "FETCH_HEAD")

    def test_control_the_old_setting_runs_a_hook_of_the_branch(self):
        self.git(self.clone, "config", "core.hooksPath", ".githooks")
        self.check_out_theirs()
        self.assertTrue(self.marker.exists(), "the harness no longer shows the defect")

    def test_a_checkout_runs_nothing_of_the_branch(self):
        done = self.install()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.check_out_theirs()
        self.assertFalse(self.marker.exists())

    def test_a_clone_with_the_old_setting_is_repaired(self):
        self.git(self.clone, "config", "core.hooksPath", ".githooks")
        done = self.install()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.run_in(self.clone, "git", "config", "core.hooksPath").stdout, "")
        self.check_out_theirs()
        self.assertFalse(self.marker.exists())

    def test_the_old_setting_is_repaired_however_it_is_spelled(self):
        # The review of the eighth audit's repairs: a clone set up with the folder's full path (as a setup
        # script writes it) was told the setting was its own, and kept running the branch's hooks.
        for value in [str(self.clone / ".githooks"), str(self.clone / ".githooks") + "/", "./.githooks", ".githooks/"]:
            with self.subTest(value=value):
                self.git(self.clone, "config", "core.hooksPath", value)
                done = self.install()
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertEqual(self.run_in(self.clone, "git", "config", "core.hooksPath").stdout, "")
                self.assertTrue(os.access(self.clone / ".git/hooks/pre-commit", os.X_OK))
        self.check_out_theirs()
        self.assertFalse(self.marker.exists())

    def test_another_folder_of_the_repository_is_refused_as_unsafe(self):
        (self.clone / "tools").mkdir()
        self.git(self.clone, "config", "core.hooksPath", "tools")
        done = self.install()
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("inside this repository", done.stderr)
        self.assertIn("whatever branch is checked out", done.stderr)

    def test_the_installed_hook_still_refuses_a_key_file(self):
        self.assertEqual(self.install().returncode, 0)
        (self.clone / "wallet.pem").write_text("x\n")
        self.git(self.clone, "add", "-f", "wallet.pem")
        done = self.run_in(self.clone, "git", "commit", "-qm", "no")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("refusing to commit wallet.pem", done.stderr)

    def test_a_worktree_installs_for_the_whole_clone(self):
        tree = self.tmp / "tree"
        self.git(self.clone, "worktree", "add", "-q", "--detach", str(tree))
        self.assertEqual(self.install(tree).returncode, 0)
        self.assertTrue(os.access(self.clone / ".git/hooks/pre-commit", os.X_OK))

    def test_someone_elses_hook_is_kept(self):
        hook = self.clone / ".git/hooks/pre-commit"
        hook.parent.mkdir(exist_ok=True)
        hook.write_text("#!/bin/sh\nexit 0\n")
        done = self.install()
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(hook.read_text(), "#!/bin/sh\nexit 0\n")

    def test_a_global_hooks_path_is_reported(self):
        self.git(self.clone, "config", "--global", "core.hooksPath", str(self.tmp / "elsewhere"))
        done = self.install()
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("core.hooksPath", done.stderr)

    def test_the_documents_give_the_safe_command(self):
        for name in DOCS:
            text = (ROOT / name).read_text()
            self.assertIn(COMMAND, text, name)
        for name in DOCS + [".githooks/pre-commit"]:
            self.assertIsNone(re.search(r"git config core\.hooksPath \.githooks", (ROOT / name).read_text()), name)


if __name__ == "__main__":
    sys.exit(unittest.main(verbosity=2))
