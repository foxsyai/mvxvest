#!/usr/bin/env python3
"""CI installs the Go VM scenario runner from one pinned release, checked by its sha256 (since 7 Dec 2026).

`sc-meta install mx-scenario-go` asked GitHub's API for the newest release of mx-chain-scenario-cli-go with no
token. On GitHub's runners that request shares its rate limit with every other job from the same address, so the
contract job failed at random ("API rate limit exceeded", five tries) and was run again by hand. It also ran
whatever release was newest. The step "Install the Go VM scenario runner" in ci.yml now downloads one release's
zip from the release page, which is not the API, checks its sha256 and unpacks it where sc-meta put it.

Run: python3 scripts/ci/scenario_runner_install_test.py   (needs bash, cp, mkdir, rm, sha256sum and unzip; without them
it fails, never skips)

Each test runs the real step with a stand-in curl on PATH that hands over a zip made here, or reads the
workflow's own text. Nothing calls the network, and every folder made here is removed again.
SCENARIO_CI_WORKFLOW=<file> runs them against another copy of ci.yml. A test whose name ends in _control passed
before the change too: it guards what stays.
"""
import hashlib
import os
import re
import shutil
import stat
import sys
import unittest
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True   # the helper beside this file is imported: leave no __pycache__ behind
sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit6_ops_lib import ROOT, folder, run_step, step_env, step_script  # noqa: E402

STEP = "Install the Go VM scenario runner"
TESTS = "Tests (Rust VM, and the Go VM scenarios)"
ZIP = "mx_scenario_go_linux_amd64.zip"
# What the release's zip holds; sc-meta unpacked all of it into the cargo bin folder.
FILES = ["mx-scenario-go", "libwasmer_linux_amd64.so", "libvmexeccapi.so"]
TOOLS = ["bash", "cp", "mkdir", "rm", "sha256sum", "unzip"]
MISSING = [tool for tool in TOOLS if not shutil.which(tool)]

# A curl that downloads nothing: it writes down its arguments, one a line, and hands over the zip made here.
STAND_IN_CURL = """#!/usr/bin/env bash
printf '%s\\n' "$@" >> "$CURL_LOG"
out=
while [ $# -gt 0 ]; do
  case "$1" in -o) out=$2; shift ;; esac
  shift
done
cp "$FAKE_ZIP" "$out"
"""


def setUpModule():
    # A skipped proof would read as a passed one in CI.
    if MISSING:
        raise RuntimeError(f"these tests run the real step and need {', '.join(MISSING)}")


def ci_text():
    return Path(os.environ.get("SCENARIO_CI_WORKFLOW") or ROOT / ".github/workflows/ci.yml").read_text()


def make_zip(path, marker=b""):
    """A zip shaped like the release's: its three files, the runner executable."""
    with zipfile.ZipFile(path, "w") as z:
        for name in FILES:
            info = zipfile.ZipInfo(name)
            info.external_attr = (stat.S_IFREG | 0o755) << 16
            z.writestr(info, b"not the real file\n" + marker)
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def run(where, sha256):
    """Runs the step in `where` with the stand-in curl, the workflow's env and `sha256` as the hash it checks."""
    where = Path(where)
    stand_in = where / "stand-in"
    stand_in.mkdir()
    (stand_in / "curl").write_text(STAND_IN_CURL)
    (stand_in / "curl").chmod(0o755)
    temp = where / "runner-temp"
    temp.mkdir()
    cargo = where / "cargo-home"
    # Only the folders of the tools the step needs: never a real curl or sc-meta.
    tools = sorted({str(Path(shutil.which(tool)).parent) for tool in TOOLS})
    env = {**step_env(ci_text(), STEP), "SHA256": sha256,
           "PATH": os.pathsep.join([str(stand_in), str(cargo / "bin"), *tools]),
           "CARGO_HOME": str(cargo), "RUNNER_TEMP": str(temp),
           "CURL_LOG": str(where / "curl.log"), "FAKE_ZIP": str(where / "fake.zip")}
    code, out = run_step(step_script(ci_text(), STEP), where, env)
    log = (where / "curl.log").read_text().split("\n") if (where / "curl.log").exists() else []
    return code, out, [arg for arg in log if arg.startswith("http")], cargo / "bin", sorted(os.listdir(temp))


class TheRunnerComesFromOnePinnedRelease(unittest.TestCase):
    def test_the_step_pins_a_release_and_its_sha256_and_asks_no_api(self):
        env = step_env(ci_text(), STEP)
        self.assertRegex(env.get("TAG", ""), r"^v\d+\.\d+\.\d+$", "the release, by its full tag")
        self.assertRegex(env.get("SHA256", ""), r"^[0-9a-f]{64}$", "the zip's sha256")
        script = step_script(ci_text(), STEP)
        self.assertNotIn("sc-meta install", script)
        self.assertNotIn("api.github.com", script)

    def test_a_zip_with_the_pinned_sha256_is_unpacked_where_sc_meta_put_it(self):
        with folder() as where:
            sha256 = make_zip(Path(where) / "fake.zip")
            code, out, urls, bin_folder, left = run(where, sha256)
            self.assertEqual(code, 0, out)
            tag = re.escape(step_env(ci_text(), STEP).get("TAG", "no tag"))
            self.assertEqual(len(urls), 1, out)
            self.assertRegex(urls[0], rf"^https://github\.com/[\w.-]+/[\w.-]+/releases/download/{tag}/{ZIP}$")
            for name in FILES:
                self.assertTrue((bin_folder / name).is_file(), name)
            self.assertTrue(os.access(bin_folder / "mx-scenario-go", os.X_OK))
            self.assertEqual(left, [], "the downloaded zip is removed")

    def test_a_zip_with_another_sha256_fails_and_installs_nothing(self):
        with folder() as where:
            make_zip(Path(where) / "fake.zip")
            other = make_zip(Path(where) / "other.zip", marker=b"another build\n")
            code, out, urls, bin_folder, left = run(where, other)
            self.assertNotEqual(code, 0, out)
            self.assertEqual(len(urls), 1, "the download was made and its hash refused")
            self.assertIn("FAILED", out)
            self.assertFalse((bin_folder / "mx-scenario-go").exists())
            self.assertEqual(left, [], "the refused zip is removed too")

    def test_the_runner_is_installed_before_the_tests_that_use_it_control(self):
        lines = [line.strip() for line in ci_text().split("\n")]
        self.assertLess(lines.index(f"- name: {STEP}"), lines.index(f"- name: {TESTS}"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
