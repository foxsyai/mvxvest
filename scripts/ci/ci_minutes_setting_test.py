#!/usr/bin/env python3
"""What keeps strangers from spending CI minutes is a setting on GitHub, and the project says so.

ci.yml starts only when a maintainer adds the label merge-check. For a pull request GitHub runs the ci.yml of the
pull request's own merge commit, so one that changes `on:`, or adds a workflow, starts runs as soon as it is
opened. No file here can stop that. The setting "Require approval for all external contributors" can: a maintainer
then starts each run of an outside contributor. The header of ci.yml and docs/BACKLOG.md gave the label as the
guarantee; whoever read them had no reason to look at the setting.

Run: python3 scripts/ci/ci_minutes_setting_test.py
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SETTING = "Require approval for all external contributors"


def header():
    text = (ROOT / ".github/workflows/ci.yml").read_text().split("\nname:")[0]
    return " ".join(line.lstrip("# ") for line in text.split("\n"))


def backlog():
    return next(line for line in (ROOT / "docs/BACKLOG.md").read_text().split("\n")
                if "start only when a maintainer adds the label `merge-check`" in line)


class TheSettingIsNamed(unittest.TestCase):
    def test_the_label_is_not_given_as_what_protects_the_minutes(self):
        for name, text in (("ci.yml", header()), ("BACKLOG.md", backlog())):
            with self.subTest(file=name):
                self.assertNotRegex(text, r"so nobody can spend[^.;]*CI minutes")

    def test_the_setting_is_named_where_the_label_is_explained(self):
        for name, text in (("ci.yml", header()), ("BACKLOG.md", backlog())):
            with self.subTest(file=name):
                self.assertIn(SETTING, text)

    def test_contributors_read_that_their_runs_may_wait_for_approval(self):
        merged = (ROOT / "CONTRIBUTING.md").read_text().split("## How it is merged", 1)[1].split("\n## ", 1)[0]
        self.assertRegex(re.sub(r"\s+", " ", merged), r"from a fork.*approve")


if __name__ == "__main__":
    unittest.main(verbosity=2)
