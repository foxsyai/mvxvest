#!/usr/bin/env python3
"""A CI run does not count for main when its pull request was moved to main after the run started.

GitHub names the base branch of a pull request as it is when the event is sent, not as it was when CI started. A
pull request into a branch whose ci.yml always passes, moved to main before that run ended, was a pull request
into main for report-ci.yml, which then posted mvxvest/ci for a commit main's CI never tested.

So a change of base after the run was created refuses the run. Ten minutes before it count as well: GitHub makes
the run, and the merge commit it tests, a little after the event.

Run: python3 scripts/ci/run_base_change_test.py   (needs bash and jq; without them it fails, never skips)

The steps and the stand-in gh are those of run_base_branch_test.py. Nothing calls the network.
"""
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True   # the helpers beside this file are imported: leave no __pycache__ behind
sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit6_ops_lib import workflow  # noqa: E402
from run_base_branch_test import BASE, FORK, pull, run, setUpModule  # noqa: E402,F401

MOVED = ("base_ref_changed", "automatic_base_change_succeeded")   # by hand, or by GitHub when the base is deleted


def event(kind, at):
    return {"event": kind, "created_at": at}


class TheBaseStayed(unittest.TestCase):
    # The run was created at 12:00:00.
    def test_moved_to_main_after_the_run_started_is_refused(self):
        for repo in (BASE, FORK):
            for kind in MOVED:
                for at in ("2026-12-01T12:03:00Z", "2026-12-02T09:00:00Z", "2026-12-01T11:59:58Z"):
                    with self.subTest(repo=repo, kind=kind, at=at):
                        status, said = run([pull(1, "main", repo)], repo, events={1: [
                            event("labeled", "2026-12-01T11:59:57Z"), event(kind, at)]})
                        self.assertEqual(status, 1, f"the run was accepted for main: {said}")
                        self.assertIn("::error::", said)

    def test_moved_to_main_before_the_run_is_accepted(self):
        for repo in (BASE, FORK):
            with self.subTest(repo=repo):
                self.assertEqual(run([pull(1, "main", repo)], repo, events={1: [
                    event("base_ref_changed", "2026-12-01T11:30:00Z"), event("labeled", "2026-12-01T11:59:57Z")]}), (0, ""))

    def test_what_else_happens_to_the_pull_request_does_not_matter(self):
        self.assertEqual(run([pull(1, "main")], events={1: [
            event("labeled", "2026-12-01T11:59:57Z"), event("renamed", "2026-12-01T12:01:00Z"),
            event("unlabeled", "2026-12-01T12:02:00Z")]}), (0, ""))

    def test_the_time_is_the_runs_creation_which_a_re_run_keeps(self):
        self.assertIn("CREATED: ${{ github.event.workflow_run.created_at }}", workflow("report-ci.yml"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
