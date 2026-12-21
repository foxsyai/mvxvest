#!/usr/bin/env python3
"""A CI run counts for main only when no pull request into another branch can have started it.

GitHub runs the ci.yml of the merge of a pull request with its base branch, so a pull request into a branch whose
ci.yml always passes gives a green run for any head commit. The event of the finished run does not say which pull
request it was for: a head in a fork comes with none, a head in this repository only with those open at that
moment. The same commit offered to main at the same time was enough for report-ci.yml to post mvxvest/ci.

So report-ci.yml refuses the run when any pull request of that head, by its commit or by its branch, open or closed,
goes into another branch. By its branch too: a commit pushed after the run started moves the pull request's head.

Run: python3 scripts/ci/run_base_branch_test.py   (needs bash and jq; without them it fails, never skips)

Each test runs every step before the App's token, in their order, against a stand-in gh that answers from a file
through jq: a run that passes them gets the status. Nothing calls the network.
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
from audit6_ops_lib import folder, run_step, step_script, workflow  # noqa: E402

BASE = "example/vesting"
FORK = "contributor/vesting"
HEAD = "a" * 40
LATER = "b" * 40
CREATED = "2026-12-01T12:00:00Z"
# A stand-in for `gh api <path> --paginate --jq <filter>`: the answer to a path is in answers.json. As GitHub does,
# the list of pull requests holds only the open ones unless state=all is asked for, and one page unless --paginate is.
FAKE_GH = r'''#!/usr/bin/env python3
import json, os, subprocess, sys
args = sys.argv[1:]
path, _, query = args[1].partition("?")
answers = json.load(open(os.environ["ANSWERS"]))
if args[0] != "api" or path not in answers:
    sys.exit("gh: Not Found (HTTP 404)")
answer = answers[path]
if path.endswith("/pulls") and "state=all" not in query.split("&"):
    answer = [p for p in answer if p["state"] == "open"]
if "--paginate" not in args:
    answer = answer[:1]
sys.exit(subprocess.run(["jq", "-r", args[args.index("--jq") + 1]], input=json.dumps(answer), text=True).returncode)
'''


def setUpModule():
    # A skipped proof would read as a passed one in CI.
    missing = [tool for tool in ("bash", "jq") if not shutil.which(tool)]
    if missing:
        raise RuntimeError(f"these tests run a real step and need {', '.join(missing)}")


def pull(number, base, repo=BASE, branch="feature", sha=HEAD, state="open"):
    # GitHub gives no repository for a head whose fork was deleted.
    return {"number": number, "state": state, "base": {"ref": base},
            "head": {"sha": sha, "ref": branch, "repo": repo and {"full_name": repo}}}


def run(pulls, repo=BASE, branch="feature", events=None):
    """What the checks say of a finished run of HEAD. `events`: a pull request's number -> its issue events."""
    text = workflow("report-ci.yml")
    answers = {f"repos/{BASE}/pulls": pulls, f"repos/{BASE}/contents/.github": [{"name": "workflows", "sha": "c" * 40}]}
    for p in pulls:
        answers[f"repos/{BASE}/issues/{p['number']}/events"] = (events or {}).get(p["number"], [])
    # GitHub names the pull requests open at that moment, and only for a head in this repository.
    named = [p["base"]["ref"] for p in pulls if repo == BASE and p["state"] == "open" and p["head"]["sha"] == HEAD]
    said = ""
    with folder() as tools:
        gh = Path(tools) / "gh"
        gh.write_text(FAKE_GH)
        gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
        (Path(tools) / "answers.json").write_text(json.dumps(answers))
        for step in re.findall(r"(?m)^ {6}- name: (.*)$", text.split("- name: The App's token")[0]):
            status, out = run_step(step_script(text, step), tools, {
                "ANSWERS": str(Path(tools) / "answers.json"), "GITHUB_REPOSITORY": BASE, "SHA": HEAD,
                "BASES": " ".join(named), "HEAD_REPO": repo, "HEAD_BRANCH": branch, "CREATED": CREATED,
                "PATH": f"{tools}:{os.environ['PATH']}"})
            said += out
            if status:
                return status, said
    return 0, said


class NoOtherBase(unittest.TestCase):
    def refused(self, *args, **kwargs):
        status, said = run(*args, **kwargs)
        self.assertEqual(status, 1, f"the run was accepted for main: {said}")
        self.assertIn("::error::", said)

    def test_the_checks_read_the_finished_run(self):
        text = workflow("report-ci.yml")
        for line in ("SHA: ${{ github.event.workflow_run.head_sha }}",
                     "HEAD_REPO: ${{ github.event.workflow_run.head_repository.full_name }}",
                     "HEAD_BRANCH: ${{ github.event.workflow_run.head_branch }}"):
            self.assertIn(line, text)

    def test_a_run_whose_only_pull_request_goes_into_main_is_accepted(self):
        for repo in (BASE, FORK):
            with self.subTest(repo=repo):
                self.assertEqual(run([pull(1, "main", repo)], repo), (0, ""))

    def test_the_same_head_offered_to_another_branch_as_well_is_refused(self):
        for repo in (BASE, FORK):
            for state in ("open", "closed"):
                with self.subTest(repo=repo, state=state):
                    self.refused([pull(1, "main", repo, "one"), pull(2, "other", repo, "two", state=state)], repo, "two")

    def test_a_commit_pushed_after_the_run_started_does_not_hide_the_other_pull_request(self):
        self.refused([pull(1, "main", FORK, "one"), pull(2, "other", FORK, "two", sha=LATER)], FORK, "two")

    def test_the_same_commit_from_a_deleted_fork_into_another_branch_is_refused(self):
        self.refused([pull(1, "main", FORK, "one"), pull(2, "other", None, "two")], FORK, "two")

    def test_other_peoples_pull_requests_do_not_matter(self):
        # The same branch name, or the same commit, in another fork; the same branch name in a deleted fork.
        others = [pull(2, "other", "someone/vesting", "fix", sha=LATER), pull(3, "other", "someone/vesting", "fix"),
                  pull(4, "other", None, "fix", sha=LATER)]
        self.assertEqual(run([pull(1, "main", FORK, "fix"), *others], FORK, "fix"), (0, ""))

    def test_a_quote_in_a_branch_name_is_only_a_name(self):
        name = 'x" or true or "'
        self.assertEqual(run([pull(1, "main", FORK, name), pull(2, "other", "someone/vesting", "y")], FORK, name), (0, ""))


if __name__ == "__main__":
    unittest.main(verbosity=2)
