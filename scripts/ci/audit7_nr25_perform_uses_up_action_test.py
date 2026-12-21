#!/usr/bin/env python3
"""Seventh audit, nr 25: one board member can use up an action that two others approved.

Run: python3 scripts/ci/audit7_nr25_perform_uses_up_action_test.py

Any member can send the perform and chooses its gas. With enough for the multisig and too little for the call, the
call fails in the contract's shard and the action is used up: docs/DEPLOY.md measured it (an unpause with 14M). So one
key of three can hold up a pause or the upgrade that repairs a bug, each time for a new proposal and a new signature.
No funds move. The tool's gas budget protects only a member who uses it, so the procedure is the control:
  - the second signer performs at once, in the same session, which leaves no approved action waiting;
  - the incident runbook says how to tell who used an action up, and that a member who does it on purpose is voted out
    before the action is proposed again.

The control passes on 66785bc; the two other tests fail there.
"""
import re
import unittest
from pathlib import Path

DEPLOY = (Path(__file__).resolve().parents[2] / "docs/DEPLOY.md").read_text()


def section(title):
    match = re.search(rf"^## {title}.*?\n(.*?)(?=^## |\Z)", DEPLOY, re.M | re.S)
    if not match:
        raise AssertionError(f"docs/DEPLOY.md has no section {title}")
    return " ".join(match.group(1).split())


class UsedUpAction(unittest.TestCase):
    def test_control_a_perform_that_fails_in_the_contracts_shard_uses_the_action_up(self):
        self.assertRegex(section("Owner actions through the multisig"), r"fails in the contract's shard .*?uses the action up")

    def test_the_second_signer_performs_at_once(self):
        self.assertRegex(section("Owner actions through the multisig"),
                         r"(?i)second signer[^.]*\bperform[^.]*\b(at once|right after|immediately)\b")

    def test_the_incident_runbook_has_a_step_for_a_member_who_uses_actions_up(self):
        text = section("Incident runbook")
        self.assertRegex(text, r"(?i)\bmember\b[^.]*\buse[sd]? (it|an approved action|the action|approved actions) up\b")
        self.assertRegex(text, r"(?i)(remov|voted? out)[^.]*\bbefore\b[^.]*\bpropos")


if __name__ == "__main__":
    unittest.main(verbosity=2)
