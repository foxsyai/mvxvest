#!/usr/bin/env python3
"""A deploy leaves nothing in the web root that is not in the build, not even in a folder named .~tmp~.

deploy.sh uploads with `rsync --delete --delay-updates`. That option keeps new files in folders named .~tmp~ until
the end, and rsync then neither sends nor deletes anything under that name (man rsync, --delay-updates and
--partial-dir). Whoever wrote the web root once, with a stolen key for example, could leave a page and a script in
/.~tmp~/ that every later clean deploy kept, served from the real address.

Run: python3 scripts/ci/deploy_leftovers_test.py   (needs bash and rsync; without them it fails, never skips)

The test runs deploy.sh's own upload lines with the real rsync at both ends. In place of ssh a stand-in runs the
server's half in a folder of the test. Nothing calls the network.
"""
import os
import shutil
import stat
import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True   # the helper beside this file is imported: leave no __pycache__ behind
sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit6_ops_lib import ROOT, folder, run_step  # noqa: E402

SITE = {"index.html": "new page", "version.txt": "new devnet", "assets/index-new.js": "new code", "nft/key.png": "key"}


def setUpModule():
    # A skipped proof would read as a passed one in CI.
    missing = [tool for tool in ("bash", "rsync") if not shutil.which(tool)]
    if missing:
        raise RuntimeError(f"these tests run the real upload and need {', '.join(missing)}")


def upload_lines():
    """From the upload to the first look at the live site."""
    text = (ROOT / "dapp/deploy.sh").read_text()
    start = text.index("\nrsync -a --delete")
    return text[start:text.index("\nAUTH=()", start)] + "\n"


def write(root, files):
    for name, body in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(body)


def files_of(root):
    return {str(p.relative_to(root)): p.read_text() for p in root.rglob("*") if p.is_file()}


class TheWebRootAfterADeploy(unittest.TestCase):
    def deploy(self, there):
        with folder() as tmp:
            tmp = Path(tmp)
            write(tmp / "build", SITE)
            (tmp / "server").mkdir()
            write(tmp / "server", there)
            # As the server's key does: whatever is asked runs in the site's folder.
            ssh = tmp / "ssh"
            ssh.write_text(f'#!/bin/sh\nshift\ncd "{tmp}/server" && exec sh -c "$*"\n')
            ssh.chmod(ssh.stat().st_mode | stat.S_IXUSR)
            status, said = run_step("set -u\n" + upload_lines(), tmp, {
                "BUILD": str(tmp / "build"), "REMOTE": "server", "NETWORK": "devnet", "RSYNC_RSH": str(ssh)})
            self.assertEqual(status, 0, said)
            left = [str(p.relative_to(tmp / "server")) for p in (tmp / "server").rglob("*") if p.is_dir()]
            return files_of(tmp / "server"), sorted(left)

    def test_what_someone_left_in_the_temporary_folders_is_gone(self):
        files, folders = self.deploy({
            ".~tmp~/a.html": "a stranger's page", ".~tmp~/a.js": "a stranger's code", ".~tmp~/deep/b.js": "more",
            "assets/.~tmp~/a.js": "a stranger's code", "nft/.~tmp~/a.js": "a stranger's code"})
        self.assertEqual(files, SITE)
        self.assertEqual(folders, ["assets", "nft"])

    def test_the_old_build_is_replaced_control(self):
        files, folders = self.deploy({"index.html": "the page before", "assets/index-old.js": "old", "old/x.js": "old"})
        self.assertEqual(files, SITE)
        self.assertEqual(folders, ["assets", "nft"])

    def test_a_build_already_there_stays_as_it_is_control(self):
        self.assertEqual(self.deploy(SITE), (SITE, ["assets", "nft"]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
