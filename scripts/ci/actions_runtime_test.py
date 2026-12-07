#!/usr/bin/env python3
"""Every action the workflows use runs on Node.js 24 (as mvxsafe's src/tests/actionsRuntime.test.ts, ported here
on 7 Dec 2026).

GitHub deprecated Node.js 20 for actions and runs such an action on Node.js 24 anyway, with a warning on every run
(seen on 7 Dec 2026 for checkout v4.4.0, setup-node v4.4.0, pnpm/action-setup v4.3.0 and create-github-app-token
v2.2.2). Each action is pinned by full commit with its version after it (fourth audit, OPS-5); the version says
which Node.js it runs on, as its action.yml at that commit says (`runs.using`).

The checks App's token is asked for by client ID (as mvxsafe's PR #45, ported here on 7 Dec 2026):
create-github-app-token v3 deprecates `app-id` and warned "Use 'client-id' instead" on every run of report-ci and
claude-review. The client ID is public and sits in the repository variable CHECKS_APP_CLIENT_ID.

Run: python3 scripts/ci/actions_runtime_test.py
     MVXVEST_LIVE=1 python3 scripts/ci/actions_runtime_test.py   (also reads each pinned action.yml from GitHub)

A test whose name ends in _control passed before the change too: it guards what stays.
"""
import os
import re
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FOLDER = ROOT / ".github/workflows"

# For each action: the first version whose action.yml says `using: node24`, or "composite" for an action that runs
# no Node.js of its own (claude-code-action: its one action, setup-bun at the commit it pins, runs on node24).
# rust-cache: v2.8.2 runs on node20, v2.9.0 is the first on node24.
NODE24 = {
    "actions/checkout": (5, 0, 0),
    "actions/setup-node": (5, 0, 0),
    "pnpm/action-setup": (5, 0, 0),
    "actions/create-github-app-token": (3, 0, 0),
    "Swatinem/rust-cache": (2, 9, 0),
    "anthropics/claude-code-action": "composite",
}

# A step that runs an action: `uses:` at the start of the line (`statuses: write` ends in "uses:" too).
USES = re.compile(r"^\s*(?:- )?uses:")
PIN = re.compile(r"uses:\s*([\w.-]+/[\w.-]+)@([0-9a-f]{40})\s+#\s+v(\d+)\.(\d+)\.(\d+)\s*$")


def uses_in(files):
    """Every `uses:` of the given {file: text}, as dicts (action, commit and version empty when not pinned so)."""
    out = []
    for file, text in files.items():
        for line in text.split("\n"):
            if not USES.match(line):
                continue
            m = PIN.search(line)
            out.append({"file": file, "line": line.strip(), "action": m.group(1) if m else "",
                        "commit": m.group(2) if m else "",
                        "version": tuple(int(n) for n in m.group(3, 4, 5)) if m else None})
    return out


def unpinned(uses):
    return [u["line"] for u in uses if u["version"] is None]


def unknown(uses):
    return [f"{u['file']}: {u['action']}" for u in uses if u["version"] and u["action"] not in NODE24]


def on_node20(uses):
    return [f"{u['file']}: {u['action']} v{'.'.join(map(str, u['version']))}" for u in uses
            if u["version"] and isinstance(NODE24.get(u["action"]), tuple) and u["version"] < NODE24[u["action"]]]


def split_pins(uses):
    pins = {}
    for u in uses:
        if u["version"]:
            pins.setdefault(u["action"], set()).add((u["commit"], u["version"]))
    return sorted(action for action, seen in pins.items() if len(seen) > 1)


APP_TOKEN = "actions/create-github-app-token@"
CLIENT_ID = "client-id: ${{ vars.CHECKS_APP_CLIENT_ID }}"


def app_token_steps(files):
    """Each step that runs create-github-app-token, as (file, its lines from `uses:` to the step's end, stripped).
    The step ends at the first line indented less than its `uses:` key (the next step's `- `)."""
    out = []
    for file, text in files.items():
        lines = text.split("\n")
        for i, line in enumerate(lines):
            if not (USES.match(line) and APP_TOKEN in line):
                continue
            key = len(line) - len(line.lstrip(" -"))
            step = [line.strip()]
            for rest in lines[i + 1:]:
                if rest.strip() and len(rest) - len(rest.lstrip(" ")) < key:
                    break
                step.append(rest.strip())
            out.append((file, step))
    return out


def app_token_problems(steps):
    out = []
    for file, step in steps:
        if CLIENT_ID not in step:
            out.append(f"{file}: no {CLIENT_ID}")
        if any(line.startswith("app-id:") for line in step):
            out.append(f"{file}: app-id")
    return out


WORKFLOWS = {path.name: path.read_text() for path in sorted(FOLDER.glob("*.y*ml"))}
USED = uses_in(WORKFLOWS)


class EveryActionRunsOnNode24(unittest.TestCase):
    def test_every_action_is_read_as_owner_name_at_commit_and_version_control(self):
        self.assertGreater(len(USED), 10)
        self.assertEqual(unpinned(USED), [])

    def test_the_runtime_of_every_action_in_use_is_known_control(self):
        self.assertEqual(unknown(USED), [])

    def test_no_action_runs_on_node20(self):
        self.assertEqual(on_node20(USED), [], "these versions run on Node.js 20, which GitHub deprecated for actions")

    def test_each_action_is_pinned_to_one_commit_and_one_version_control(self):
        self.assertEqual(split_pins(USED), [])


class TheChecksAppTokenIsAskedForByClientId(unittest.TestCase):
    def test_both_steps_that_ask_for_the_token_are_found_control(self):
        self.assertEqual(sorted(file for file, _ in app_token_steps(WORKFLOWS)),
                         ["claude-review.yml", "report-ci.yml"])

    def test_each_passes_client_id_from_its_variable_and_no_app_id(self):
        self.assertEqual(app_token_problems(app_token_steps(WORKFLOWS)), [],
                         "create-github-app-token v3 deprecates app-id: use client-id from CHECKS_APP_CLIENT_ID")


class TheChecksCatchWhatTheySay(unittest.TestCase):
    """Each check on made-up lines, so a check that never fires on the real workflows still proves it would."""

    A = "a" * 40
    B = "b" * 40

    def test_a_line_without_a_full_commit_and_version_is_caught(self):
        for line in ("      - uses: actions/checkout@v4", f"      - uses: actions/checkout@{self.A}",
                     f"      - uses: actions/checkout@{self.A} # v4", "      - uses: ./local-action",
                     "      - uses: docker://alpine:3"):
            with self.subTest(line=line):
                self.assertEqual(unpinned(uses_in({"x.yml": line})), [line.strip()])

    def test_statuses_write_is_not_read_as_an_action(self):
        self.assertEqual(uses_in({"x.yml": "          permission-statuses: write"}), [])

    def test_an_action_not_in_the_table_is_caught(self):
        self.assertEqual(unknown(uses_in({"x.yml": f"      - uses: someone/thing@{self.A} # v1.0.0"})),
                         ["x.yml: someone/thing"])

    def test_a_version_before_the_first_on_node24_is_caught(self):
        for action, version, caught in (("actions/checkout", "v4.4.0", True), ("actions/checkout", "v5.0.0", False),
                                        ("Swatinem/rust-cache", "v2.8.2", True), ("Swatinem/rust-cache", "v2.9.0", False),
                                        ("actions/create-github-app-token", "v2.2.2", True),
                                        ("anthropics/claude-code-action", "v1.0.0", False)):
            with self.subTest(action=action, version=version):
                found = on_node20(uses_in({"x.yml": f"      - uses: {action}@{self.A} # {version}"}))
                self.assertEqual(bool(found), caught, found)

    def test_one_action_pinned_to_two_commits_is_caught(self):
        files = {"x.yml": f"      - uses: actions/checkout@{self.A} # v7.0.1",
                 "y.yml": f"      - uses: actions/checkout@{self.B} # v7.0.1"}
        self.assertEqual(split_pins(uses_in(files)), ["actions/checkout"])

    def test_a_token_step_with_app_id_or_without_the_client_id_variable_is_caught(self):
        client = "          client-id: ${{ vars.CHECKS_APP_CLIENT_ID }}\n"
        app = "          app-id: ${{ vars.CHECKS_APP_ID }}\n"
        other = "          client-id: ${{ vars.SOMETHING_ELSE }}\n"
        missing, has_app = f"x.yml: no {CLIENT_ID}", "x.yml: app-id"
        for name, keys, after, problems in (
                ("client-id", client, "", []),
                ("app-id", app, "", [missing, has_app]),
                ("both", client + app, "", [has_app]),
                ("another variable", other, "", [missing]),
                ("client-id only in the next step", "", "        with:\n" + client, [missing])):
            for first in ("      - name: token\n        uses:", "      - uses:"):
                text = (f"{first} {APP_TOKEN}{self.A} # v3.4.0\n        with:\n{keys}"
                        "          private-key: ${{ secrets.KEY }}\n\n      - name: next\n        run: true\n" + after)
                with self.subTest(name=name, first=first.strip()):
                    steps = app_token_steps({"x.yml": text})
                    self.assertEqual(len(steps), 1)
                    self.assertEqual(app_token_problems(steps), problems)


@unittest.skipUnless(os.environ.get("MVXVEST_LIVE") == "1", "set MVXVEST_LIVE=1 to read each action.yml from GitHub")
class ThePinnedActionYmlSaysSo(unittest.TestCase):
    def test_each_pinned_commit_runs_on_node24_or_is_composite(self):
        for action, commit in sorted({(u["action"], u["commit"]) for u in USED}):
            with self.subTest(action=action):
                text = ""
                for name in ("action.yml", "action.yaml"):
                    try:
                        url = f"https://raw.githubusercontent.com/{action}/{commit}/{name}"
                        with urllib.request.urlopen(url, timeout=30) as answer:
                            text = answer.read().decode()
                        break
                    except OSError:
                        continue
                using = re.search(r"(?m)^\s+using:\s*['\"]?([\w-]+)", text)
                want = "composite" if NODE24[action] == "composite" else "node24"
                self.assertEqual(using and using.group(1), want)


if __name__ == "__main__":
    unittest.main(verbosity=2)
