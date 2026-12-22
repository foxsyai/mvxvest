#!/usr/bin/env python3
"""A daily check that hangs fails by itself (eighth audit, nr 15).

The daily workflows open an issue `if: failure()`. GitHub cancels a job that passes its timeout-minutes, and a
cancelled job is no failed one: a site or a registry that only stalls would end the watch with no issue. So each
command that waits for the network has a limit of its own, `timeout`, and all of them together end before the job's.

Run: python3 scripts/ci/daily_checks_hang_test.py   (needs bash)

Each test runs the real step with a stand-in command that never answers, and a stand-in `timeout` that notes the
limit it was given and ends the command after a moment. Nothing calls the network.
"""
import os
import re
import signal
import subprocess
import sys
import unittest

sys.dont_write_bytecode = True   # the helper beside this file is imported: leave no __pycache__ behind
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from audit6_ops_lib import ROOT, folder, step_script  # noqa: E402

# Workflow, job, step and the command in it that waits for the network.
CHECKS = [
    ("release-watch.yml", "verify", "Both sites serve the newest signed release and the chain is what it says", "node"),
    ("release-watch.yml", "certificates", "Every certificate has 25 days or more left", "openssl"),
    ("dependency-audit.yml", "audit", "No high advisory in what ships", "pnpm"),
]
UNITS = {"s": 1, "": 1, "m": 60}
# Minutes of a job left for the steps before the check: checkout and the tools.
BEFORE = 2

TIMEOUT = f"""#!{sys.executable}
import subprocess, sys
args = sys.argv[1:]
while args[0].startswith("-"):
    args = args[2:] if args[0] == "-k" else args[1:]
with open("limits", "a") as out:
    out.write(args[0] + "\\n")
try:
    sys.exit(subprocess.run(args[1:], timeout=0.3).returncode)
except subprocess.TimeoutExpired:
    sys.exit(124)
"""
# `openssl x509` reads what s_client gave: only s_client hangs.
HANGS = '#!/bin/bash\n[[ "$1" == x509 ]] && { cat >/dev/null; exit 1; }\nexec sleep 60\n'


def minutes_of(text, name):
    job = re.search(rf"(?ms)^  {name}:\n(.*?)(?=^  \S|\Z)", text).group(1)
    return int(re.search(r"(?m)^    timeout-minutes: (\d+)$", job).group(1))


class ACheckThatHangs(unittest.TestCase):
    def test_it_fails_by_itself_before_github_cancels_its_job(self):
        for file, job, step, command in CHECKS:
            with self.subTest(workflow=file, job=job), folder() as tmp:
                text = (ROOT / ".github/workflows" / file).read_text()
                for name, body in (("timeout", TIMEOUT), (command, HANGS)):
                    path = os.path.join(tmp, name)
                    with open(path, "w") as out:
                        out.write(body)
                    os.chmod(path, 0o755)
                run = subprocess.Popen(["bash", "-e", "-c", step_script(text, step)], cwd=tmp, start_new_session=True,
                                       env={"PATH": f"{tmp}:{os.environ['PATH']}"},
                                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
                try:
                    said, _ = run.communicate(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(run.pid, signal.SIGKILL)
                    run.communicate()
                    self.fail(f"{command} hangs until GitHub cancels the job, and no issue is opened")
                self.assertNotEqual(run.returncode, 0, said)
                with open(os.path.join(tmp, "limits")) as noted:
                    limits = [re.fullmatch(r"(\d+)([sm]?)", line.strip()).groups() for line in noted]
                spent = sum(int(number) * UNITS[unit] for number, unit in limits)
                self.assertLessEqual(spent, (minutes_of(text, job) - BEFORE) * 60, "the job's own limit comes first")

    def test_an_action_that_hangs_is_a_failed_step_too(self):
        """The runner fails a step past its own timeout-minutes (StepsRunner.cs: TaskResult.Failed); past the job's
        it cancels the job. So every `uses:` step has a limit, and all limits of a job fit into the job's."""
        for file in ("release-watch.yml", "dependency-audit.yml"):
            text = (ROOT / ".github/workflows" / file).read_text()
            for job in re.findall(r"(?m)^  (\w+):$", text[text.index("\njobs:"):]):
                with self.subTest(workflow=file, job=job):
                    body = re.search(rf"(?ms)^  {job}:\n(.*?)(?=^  \S|\Z)", text).group(1)
                    steps = re.split(r"(?m)^      - ", body.split("    steps:\n", 1)[1])[1:]
                    spent = 0
                    for step in steps:
                        own = re.search(r"(?m)^        timeout-minutes: (\d+)$", step)
                        if step.startswith("uses:"):
                            self.assertIsNotNone(own, step.splitlines()[0])
                        limits = [int(n) * UNITS[u] for n, u in re.findall(r"\btimeout -k \d+ (\d+)([sm]?) ", step)]
                        spent += int(own.group(1)) * 60 if own else sum(limits)
                    self.assertLess(spent, minutes_of(text, job) * 60, "the job's own limit comes first")


if __name__ == "__main__":
    unittest.main()
