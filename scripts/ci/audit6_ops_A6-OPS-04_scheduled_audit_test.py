#!/usr/bin/env python3
"""Audit 6 (operations), A6-OPS-04: the dependency gate turns red on its own, and nothing looks at it.

Run: python3 scripts/ci/audit6_ops_A6-OPS-04_scheduled_audit_test.py

`pnpm audit --prod --audit-level=high` runs in CI and in dapp/deploy.sh, and both refuse a high advisory in
what ships. That is the right gate. But an advisory is published on somebody else's day: the lockfile does not
change, nobody pushes, and no workflow of this repository runs by itself. So the gate can sit red for days
without anyone knowing, and the owner finds out at the worst moment: deploy.sh refuses every deploy, also the
site fix of an incident, a rollback and the step of the upgrade runbook that lists both code hashes on the site
before the vote. The runbook says, rightly, never to weaken a gate to get past it, so the only way on is a
dependency update under time pressure.

Measured on 5 Dec 2026 at ea6ca29: four high advisories of 1 Dec 2026 apply to dapp/pnpm-lock.yaml, the last
run of CI on main was on 27 Nov 2026 (green), and the repository's list of dependency alerts is empty.

ONE test FAILS on main at ea6ca29: test_the_audit_also_runs_when_nobody_pushes.
The controls pass: CI and the deploy script both refuse a high advisory, and the deploy script does so before
it builds.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AUDIT = "pnpm audit --prod --audit-level=high"
WORKFLOWS = {path.name: path.read_text() for path in sorted((ROOT / ".github/workflows").glob("*.y*ml"))}
DEPLOY = (ROOT / "dapp/deploy.sh").read_text()


def code(text):
    """The text without its comment lines."""
    return "\n".join(line for line in text.split("\n") if not line.lstrip().startswith("#"))


def triggers(text):
    """The `on:` block of a workflow."""
    match = re.search(r"^on:\n(.*?)(?=^\S)", code(text), re.M | re.S)
    return match.group(1) if match else ""


class DependencyGate(unittest.TestCase):
    def test_ci_refuses_a_high_advisory_in_what_ships(self):
        self.assertIn(AUDIT, code(WORKFLOWS["ci.yml"]))

    def test_the_deploy_script_refuses_a_high_advisory_before_it_builds(self):
        script = code(DEPLOY)
        self.assertIn(AUDIT, script)
        self.assertLess(script.index(AUDIT), script.index('pnpm "build-$NETWORK"'))

    def test_the_audit_also_runs_when_nobody_pushes(self):
        """FAILS (A6-OPS-04): no workflow has a schedule, so a new advisory is seen only at the next push or deploy."""
        scheduled = [name for name, text in WORKFLOWS.items()
                     if re.search(r"^  schedule:\n\s+- cron: ", triggers(text), re.M) and AUDIT in code(text)]
        self.assertTrue(scheduled, "no workflow runs the dependency audit on a schedule: a high advisory published "
                                   "between two pushes blocks the next deploy and nobody is told before")


if __name__ == "__main__":
    unittest.main(verbosity=2)
