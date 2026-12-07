#!/usr/bin/env python3
"""The two daily workflows say in an issue when they fail (as mvxsafe's daily audit, ported from its
src/tests/auditWorkflow.test.ts on 7 Dec 2026).

A red scheduled run alone reaches no one for sure: GitHub mails it only to whoever last changed the cron line.
An issue reaches everyone watching the repository. So dependency-audit.yml and release-watch.yml each have a job
`report` that runs when a job before it failed and opens an issue, or comments on the one it opened before and
nobody has closed yet. That job holds the only write permission in its workflow (issues), checks nothing out and
runs no action; every other job only reads.

Run: python3 scripts/ci/daily_failure_issue_test.py   (needs bash and jq; without them it fails, never skips)

Each test runs the real step against a stand-in gh on PATH, or reads the workflow's own text. Nothing calls the
network, and every folder made here is removed again. A test whose name ends in _control passed before the change
too: it guards what stays.
"""
import json
import os
import re
import shutil
import stat
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True   # the helper beside this file is imported: leave no __pycache__ behind
sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit6_ops_lib import ROOT, folder, run_step, step_env, step_script  # noqa: E402

STEP = "Open an issue, or comment on the open one"
BOT = "github-actions[bot]"
REPO = "example/repository"
RUN = "https://github.com/example/repository/actions/runs/42"

# Each workflow, the jobs its report waits for and the title of its issue. DAILY_AUDIT_WORKFLOW=<file> or
# DAILY_WATCH_WORKFLOW=<file> runs these tests against another copy of a workflow.
DAILY = {
    "dependency-audit.yml": {
        "override": "DAILY_AUDIT_WORKFLOW",
        "needs": "needs: audit",
        "jobs": ["audit"],
        "title": "The daily dependency audit fails",
        "means": ["high advisory", "dapp", "scripts", "could not finish", "deploy.sh refuses to deploy"],
    },
    "release-watch.yml": {
        "override": "DAILY_WATCH_WORKFLOW",
        "needs": "needs: [verify, certificates]",
        "jobs": ["verify", "certificates"],
        "title": "The daily release watch fails",
        "means": ["site", "contract", "certificate", "not what it should be", "could not be read"],
    },
}
OTHER = {"dependency-audit.yml": "release-watch.yml", "release-watch.yml": "dependency-audit.yml"}
MISSING = [tool for tool in ("bash", "jq") if not shutil.which(tool)]


def setUpModule():
    # A skipped proof would read as a passed one in CI.
    if MISSING:
        raise RuntimeError(f"these tests run real steps and need {', '.join(MISSING)}")


def text_of(name):
    override = os.environ.get(DAILY[name]["override"], "")
    return Path(override or ROOT / ".github/workflows" / name).read_text()


def job(text, name):
    """The lines of a job, from its key up to the next job or top-level key."""
    lines = text.split("\n")
    if f"  {name}:" not in lines:
        raise AssertionError(f'the workflow has no job "{name}"')
    start = lines.index(f"  {name}:")
    out = [lines[start]]
    for line in lines[start + 1:]:
        if re.match(r"^ {0,2}\S", line):
            break
        out.append(line)
    return "\n".join(out)


def permissions_of(text):
    """The `permissions:` block of a job, one `scope: access` per entry."""
    lines = text.split("\n")
    at = next((i for i, line in enumerate(lines) if re.fullmatch(r"\s+permissions:\s*", line)), None)
    if at is None:
        return []
    indent = len(lines[at]) - len(lines[at].lstrip())
    out = []
    for line in lines[at + 1:]:
        if line.strip() and len(line) - len(line.lstrip()) <= indent:
            break
        if line.strip() and not line.strip().startswith("#"):
            out.append(line.strip())
    return out


def jobs_of(text):
    """The names of the workflow's jobs."""
    block = text.split("\njobs:\n", 1)[1]
    return re.findall(r"(?m)^  ([A-Za-z_][\w-]*):\s*$", block)


# A stand-in gh: it keeps the arguments of every call (one file per call, each argument ended by a NUL, since jq
# would read a -X after --args as its own option), answers the issue list from issues.json through jq as
# `gh api --jq` does, and answers a POST with {} (or refuses it when told to). nullglob: the first call's folder is
# empty, and an empty glob would stay literal.
STAND_IN = r"""#!/usr/bin/env bash
shopt -s nullglob
calls=("$CALLS"/*)
printf '%s\0' "$@" > "$CALLS/$(printf %03d ${#calls[@]})"
if [[ " $* " == *" -X POST "* ]]; then
  [[ -n "${REFUSE:-}" ]] && { echo 'HTTP 403: Resource not accessible by integration' >&2; exit 1; }
  echo '{}'
  exit 0
fi
filter=
while (($#)); do
  [[ $1 == --jq ]] && filter=$2
  shift
done
jq -r "$filter" "$ISSUES"
"""


def report(name, issues, **extra):
    """Runs the report step of the workflow against the stand-in. Returns (status, output, calls)."""
    with folder() as tmp:
        tmp = Path(tmp)
        (tmp / "bin").mkdir()
        gh = tmp / "bin" / "gh"
        gh.write_text(STAND_IN)
        gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
        (tmp / "issues.json").write_text(json.dumps(issues))
        (tmp / "calls").mkdir()
        status, said = run_step(step_script(text_of(name), STEP), tmp, {
            "PATH": f"{tmp / 'bin'}:{os.environ['PATH']}", "CALLS": str(tmp / "calls"),
            "ISSUES": str(tmp / "issues.json"), "GH_TOKEN": "the-run-token", "GH_REPO": REPO, "RUN_URL": RUN,
            **extra})
        calls = [(tmp / "calls" / f).read_text().split("\0")[:-1] for f in sorted(os.listdir(tmp / "calls"))]
        return status, said, calls


def field(call, name):
    return next((arg[len(name) + 1:] for arg in call if arg.startswith(f"{name}=")), None)


def posts(calls):
    return [call for call in calls if "-X POST" in " ".join(call)]


def issue(number, title, login=BOT, pull=False):
    out = {"number": number, "title": title, "user": {"login": login}}
    if pull:
        out["pull_request"] = {"url": f"https://example.invalid/pulls/{number}"}
    return out


class AFailureOpensAnIssue(unittest.TestCase):
    def test_a_new_issue_links_to_the_failed_run_when_none_is_open(self):
        for name, daily in DAILY.items():
            with self.subTest(workflow=name):
                status, said, calls = report(name, [])
                self.assertEqual(status, 0, said)
                sent = posts(calls)
                self.assertEqual(len(sent), 1, calls)
                self.assertIn(f"repos/{REPO}/issues", sent[0])
                self.assertEqual(field(sent[0], "title"), daily["title"])
                body = field(sent[0], "body")
                self.assertIn(RUN, body)
                # What the red means, and what to do with the issue.
                for words in daily["means"]:
                    self.assertIn(words, body)
                self.assertIn("Close this issue once", body)

    def test_its_own_open_issue_gets_a_comment_instead_of_a_second_issue(self):
        for name, daily in DAILY.items():
            with self.subTest(workflow=name):
                status, said, calls = report(name, [issue(7, daily["title"])])
                self.assertEqual(status, 0, said)
                sent = posts(calls)
                self.assertEqual(len(sent), 1, calls)
                self.assertIn(f"repos/{REPO}/issues/7/comments", sent[0])
                self.assertIsNone(field(sent[0], "title"))
                self.assertIn(RUN, field(sent[0], "body"))

    def test_with_two_of_its_own_open_only_the_first_gets_a_comment(self):
        for name, daily in DAILY.items():
            with self.subTest(workflow=name):
                status, said, calls = report(name, [issue(9, daily["title"]), issue(7, daily["title"])])
                self.assertEqual(status, 0, said)
                sent = posts(calls)
                self.assertEqual(len(sent), 1, calls)
                self.assertIn(f"repos/{REPO}/issues/9/comments", sent[0])

    def test_an_issue_that_is_not_its_own_is_not_taken(self):
        # The same title from someone else, the same title on a pull request, the other workflow's issue.
        for name, daily in DAILY.items():
            with self.subTest(workflow=name):
                status, said, calls = report(name, [
                    issue(3, daily["title"], login="someone"),
                    issue(4, daily["title"], pull=True),
                    issue(5, DAILY[OTHER[name]]["title"]),
                ])
                self.assertEqual(status, 0, said)
                sent = posts(calls)
                self.assertEqual(len(sent), 1, calls)
                self.assertIn(f"repos/{REPO}/issues", sent[0])
                self.assertEqual(field(sent[0], "title"), daily["title"])

    def test_every_page_of_the_open_issues_is_read(self):
        for name in DAILY:
            with self.subTest(workflow=name):
                _, said, calls = report(name, [])
                lists = [call for call in calls if "POST" not in call]
                self.assertEqual(len(lists), 1, calls)
                self.assertIn("--paginate", lists[0])
                address = next((arg for arg in lists[0] if arg.startswith(f"repos/{REPO}/issues?")), "")
                self.assertRegex(address, r"[?&]state=open(&|$)")

    def test_a_refused_post_fails_the_step_so_the_run_shows_it(self):
        for name in DAILY:
            with self.subTest(workflow=name):
                status, said, _ = report(name, [], REFUSE="1")
                self.assertNotEqual(status, 0)
                self.assertIn("HTTP 403", said)


class TheReportJob(unittest.TestCase):
    def test_it_runs_after_the_other_jobs_and_only_when_one_failed(self):
        for name, daily in DAILY.items():
            with self.subTest(workflow=name):
                text = job(text_of(name), "report")
                self.assertRegex(text, rf"(?m)^ {{4}}{re.escape(daily['needs'])}$")
                self.assertRegex(text, r"(?m)^ {4}if: failure\(\)$")
                self.assertRegex(text, r"(?m)^ {4}timeout-minutes: 5$")

    def test_it_holds_the_only_write_permission_to_issues_and_every_other_job_only_reads(self):
        for name, daily in DAILY.items():
            with self.subTest(workflow=name):
                text = text_of(name)
                self.assertRegex(text, r"(?m)^permissions: \{\}$")
                self.assertEqual(permissions_of(job(text, "report")), ["issues: write"])
                others = [j for j in jobs_of(text) if j != "report"]
                self.assertEqual(sorted(others), sorted(daily["jobs"]))
                for other in others:
                    self.assertEqual(permissions_of(job(text, other)), ["contents: read"], other)
                writes = [line for line in text.split("\n")
                          if re.search(r":\s*write\b", line) and not line.strip().startswith("#")]
                self.assertEqual(writes, ["      issues: write"])

    def test_it_checks_nothing_out_and_runs_no_action(self):
        for name in DAILY:
            with self.subTest(workflow=name):
                self.assertNotRegex(job(text_of(name), "report"), r"(?m)^\s+(- )?uses:")

    def test_it_uses_the_runs_own_token(self):
        for name in DAILY:
            with self.subTest(workflow=name):
                self.assertEqual(step_env(text_of(name), STEP), {
                    "GH_TOKEN": "${{ github.token }}",
                    "GH_REPO": "${{ github.repository }}",
                    "RUN_URL": "${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}",
                })

    def test_no_secret_in_either_workflow_control(self):
        for name in DAILY:
            with self.subTest(workflow=name):
                self.assertNotIn("secrets.", text_of(name))

    def test_the_header_says_who_the_issue_reaches(self):
        for name in DAILY:
            with self.subTest(workflow=name):
                header = " ".join(line.lstrip("# ") for line in text_of(name).split("\nname:")[0].split("\n"))
                self.assertIn("opens an issue", header)
                self.assertIn("everyone watching the repository", header)


if __name__ == "__main__":
    unittest.main(verbosity=2)
