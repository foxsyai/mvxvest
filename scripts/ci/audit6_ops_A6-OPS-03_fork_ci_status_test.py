#!/usr/bin/env python3
"""Audit 6 (operations), A6-OPS-03: the result of CI can never reach a pull request from a fork.

Run: python3 scripts/ci/audit6_ops_A6-OPS-03_fork_ci_status_test.py   (needs bash and jq, as the runner has)

report-ci.yml posts the required status "mvxvest/ci" after CI ends. Before it does, its step "The run belongs to
a pull request into main" makes sure the run was one of a pull request into main. For a head in this repository
GitHub names the pull request in the event. For a head in a fork it names none, and the step asks GitHub:

    gh api "repos/$GITHUB_REPOSITORY/commits/$SHA/pulls"

and wants one open pull request into main with exactly that head. Asked of the base repository, GitHub answers
that question with an EMPTY list when the head commit lives in a fork (measured by mvxsafe's audit of 5 Dec 2026
on public repositories: 0 of 9 fork heads found, 8 of 8 heads of the same repository; its FIN-OPS-08). The step
then fails, "Post mvxvest/ci" never runs, and the status main requires stays missing. A pull request from a fork
could only be merged with the admin bypass, which skips every other rule too. Until the announcement every pull
request here came from a branch of this repository, so this path has never run.

The test runs the real step with a stand-in for `gh` that answers as GitHub does (from a list in a file,
through jq, no network), with the step's own env block resolved from the event GitHub sends.

ONE test FAILS on main at ea6ca29: test_the_run_of_a_pull_request_from_a_fork_into_main_is_accepted.
The controls pass: a pull request of this repository is accepted, and a head that no open pull request into
main carries is refused, from this repository or from a fork.

One control guards the fix itself: test_a_head_from_a_fork_with_another_ci_file_is_refused. The event does not
say which pull request a fork's run belonged to. The same head can be offered to main and to another branch of
this repository at once, and for the second pull request GitHub runs the copy of ci.yml that the merge with
that branch gives. A step that only looks for "an open pull request into main with this head" would post that
run's result on the head. So a fork's run counts only when the head carries main's own .github: then the file
that ran was main's, and main's runs only for pull requests into main.

The stand-in for `gh` knows these read-only calls, which is all a fix needs:
  repos/<base>/commits/<sha>/pulls, repos/<base>/pulls?state&base&head, repos/<base>/pulls/<number>,
  repos/<base>/contents/<path>?ref=<sha or main>, repos/<base>/git/trees/<sha or main>[?recursive=1]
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
from audit6_ops_lib import folder, run_step, step_env, step_script, workflow  # noqa: E402

STEP = "The run belongs to a pull request into main"
REPORT = workflow("report-ci.yml")
BASE = "example/vesting"
FORK = "contributor/vesting"
FROM_FORK = "f" * 40
FROM_FORK_ELSEWHERE = "e" * 40
FROM_FORK_OTHER_CI = "c" * 40
SAME_REPOSITORY = "a" * 40
SAME_REPOSITORY_ELSEWHERE = "b" * 40


def pull(number, repo, branch, sha, base, ci="main"):
    """An open pull request. `ci` says which .github its head commit carries: main's, or another."""
    return {"number": number, "state": "open", "base": {"ref": base, "repo": {"full_name": BASE}}, "ci": ci,
            "head": {"sha": sha, "ref": branch, "repo": {"full_name": repo}, "user": {"login": repo.split("/")[0]}}}


# The open pull requests of the repository.
PULLS = [
    pull(7, FORK, "fix-typo", FROM_FORK, "main"),
    pull(8, BASE, "feature", SAME_REPOSITORY, "main"),
    pull(9, FORK, "experiment", FROM_FORK_ELSEWHERE, "release"),
    pull(10, BASE, "backport", SAME_REPOSITORY_ELSEWHERE, "release"),
    # A head from a fork that is offered to main, and that carries a ci.yml which is not main's.
    pull(11, FORK, "other-ci", FROM_FORK_OTHER_CI, "main", ci="other"),
]

# A stand-in for `gh api <path> [--paginate] [--jq <filter>]`, read-only.
#   repos/<base>/commits/<sha>/pulls    only pull requests whose head is in the base repository: what GitHub
#                                       answers for a commit that lives in a fork is an empty list
#   repos/<base>/pulls?state&base&head  the list, filtered as GitHub filters it
#   repos/<base>/pulls/<number>         one pull request
#   repos/<base>/contents/<path>?ref=   a file or a folder under .github at main or at a head commit
#   repos/<base>/git/trees/<ref>        the tree of main or of a head commit, with ?recursive=1 or without
FAKE_GH = r'''#!/usr/bin/env python3
import hashlib, json, os, re, subprocess, sys
args = sys.argv[1:]
if not args or args[0] != "api":
    sys.exit("the stand-in for gh knows only: gh api")
path, jq, i = "", ".", 1
while i < len(args):
    a = args[i]
    if a in ("--jq", "-q"):
        jq = args[i + 1]; i += 2
    elif a in ("--paginate", "--slurp"):
        i += 1
    elif a in ("-H", "--header"):
        i += 2
    elif a in ("-X", "--method"):
        if args[i + 1] != "GET":
            sys.exit("the stand-in for gh is read-only")
        i += 2
    elif a.startswith("-"):
        sys.exit(f"the stand-in for gh does not know the option {a}")
    else:
        path = a.lstrip("/"); i += 1
path, _, query = path.partition("?")
params = dict(p.split("=", 1) for p in query.split("&") if "=" in p)
pulls = json.load(open(os.path.join(os.environ["GH_ANSWERS"], "pulls.json")))
base = os.environ["GITHUB_REPOSITORY"]


def files(ref):
    """The files under .github at main or at the head of a pull request: path -> made-up blob id."""
    which = "main" if ref in ("main", "heads/main", "refs/heads/main") else next((p["ci"] for p in pulls if p["head"]["sha"] == ref), None)
    if which is None:
        sys.exit("gh: Not Found (HTTP 404)")
    ci = "1" * 40 if which == "main" else "9" * 40
    return {".github/scripts/review-verdict.sh": "2" * 40, ".github/workflows/ci.yml": ci,
            ".github/workflows/claude-review.yml": "3" * 40, ".github/workflows/report-ci.yml": "4" * 40}


def folder_id(found, path):
    """A made-up id of a folder: it changes when anything under the folder changes."""
    inside = sorted((p, i) for p, i in found.items() if p.startswith(path + "/"))
    return hashlib.sha1(repr(inside).encode()).hexdigest() if inside else None


def children(found, path):
    out = {}
    for p in found:
        if path == "" or p.startswith(path + "/"):
            name = p[len(path) + 1 if path else 0:].split("/")[0]
            full = f"{path}/{name}" if path else name
            out[full] = ("blob", found[full]) if full in found else ("tree", folder_id(found, full))
    return out


m = re.fullmatch(r"repos/([^/]+/[^/]+)/commits/([0-9a-f]+)/pulls", path)
if m:
    answer = [p for p in pulls if p["head"]["sha"] == m.group(2) and p["head"]["repo"]["full_name"] == m.group(1)]
elif path == f"repos/{base}/pulls":
    state, wanted_base, head = params.get("state", "open"), params.get("base", ""), params.get("head", "")
    answer = [p for p in pulls
              if (state == "all" or p["state"] == state) and (not wanted_base or p["base"]["ref"] == wanted_base)
              and (not head or p["head"]["user"]["login"] + ":" + p["head"]["ref"] == head)]
elif re.fullmatch(rf"repos/{re.escape(base)}/pulls/\d+", path):
    number = int(path.rsplit("/", 1)[1])
    found = [p for p in pulls if p["number"] == number]
    if not found:
        sys.exit("gh: Not Found (HTTP 404)")
    answer = found[0]
elif path.startswith(f"repos/{base}/contents/"):
    found, wanted = files(params.get("ref", "main")), path.split("/contents/", 1)[1].strip("/")
    if wanted in found:
        answer = {"type": "file", "name": wanted.rsplit("/", 1)[-1], "path": wanted, "sha": found[wanted]}
    elif children(found, wanted):
        answer = [{"type": "file" if kind == "blob" else "dir", "name": p.rsplit("/", 1)[-1], "path": p, "sha": i}
                  for p, (kind, i) in sorted(children(found, wanted).items())]
    else:
        sys.exit("gh: Not Found (HTTP 404)")
elif path.startswith(f"repos/{base}/git/trees/"):
    found = files(path.split("/git/trees/", 1)[1])
    if params.get("recursive"):
        folders = {"/".join(p.split("/")[:n]) for p in found for n in range(1, p.count("/") + 1)}
        tree = [{"path": p, "type": "tree", "sha": folder_id(found, p)} for p in sorted(folders)]
        tree += [{"path": p, "type": "blob", "sha": i} for p, i in sorted(found.items())]
    else:
        tree = [{"path": p, "type": kind, "sha": i} for p, (kind, i) in sorted(children(found, "").items())]
    answer = {"sha": folder_id(found, ".github"), "tree": tree, "truncated": False}
else:
    sys.exit(f"the stand-in for gh does not know: {path}")
sys.exit(subprocess.run(["jq", "-r", jq], input=json.dumps(answer), text=True).returncode)
'''


def event_of(sha, repo, branch):
    """The event of a finished CI run of a pull request, as GitHub sends it."""
    return {
        "workflow_run": {
            "conclusion": "success", "event": "pull_request", "head_branch": branch, "head_sha": sha,
            "head_repository": {"full_name": repo, "name": repo.split("/")[1], "owner": {"login": repo.split("/")[0]}},
            "path": ".github/workflows/ci.yml",
            # GitHub names the pull request only when the head is in this repository.
            "pull_requests": [{"number": p["number"], "base": {"ref": p["base"]["ref"]}} for p in PULLS
                              if p["head"]["sha"] == sha and repo == BASE],
        },
        "repository": {"full_name": BASE, "name": BASE.split("/")[1]},
    }


def dig(value, path):
    """`a.b.*.c` in the event: `*` maps over a list."""
    for i, key in enumerate(path):
        if value is None:
            return None
        if key == "*":
            return [dig(v, path[i + 1:]) for v in value]
        value = value.get(key)
    return value


def resolve(expression, event):
    """The few expressions a step's env uses: the token, the repository, a field of the event, join(...)."""
    inner = re.fullmatch(r"\$\{\{\s*(.*?)\s*\}\}", expression)
    if not inner:
        return expression
    inner = inner.group(1)
    if inner == "github.token":
        return "none"
    if inner == "github.repository":
        return BASE
    field = re.fullmatch(r"github\.event\.([\w.*]+)", inner)
    if field:
        found = dig(event, field.group(1).split("."))
        return "" if found is None else str(found)
    joined = re.fullmatch(r"join\(github\.event\.([\w.*]+),\s*'([^']*)'\)", inner)
    if joined:
        return joined.group(2).join(dig(event, joined.group(1).split(".")))
    raise AssertionError(f"this test cannot resolve the expression: {expression}")


def belongs(sha, repo, branch):
    with folder() as tools:
        gh = Path(tools) / "gh"
        gh.write_text(FAKE_GH)
        gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
        (Path(tools) / "pulls.json").write_text(json.dumps(PULLS))
        event = event_of(sha, repo, branch)
        env = {name: resolve(value, event) for name, value in step_env(REPORT, STEP).items()}
        env.update({"GH_ANSWERS": tools, "GITHUB_REPOSITORY": BASE, "PATH": f"{tools}:{os.environ['PATH']}"})
        return run_step(step_script(REPORT, STEP), tools, env)


@unittest.skipUnless(shutil.which("jq") and shutil.which("bash"), "bash and jq are needed, as the runner has them")
class ForkCiStatus(unittest.TestCase):
    def test_the_step_and_its_env_are_read_from_the_workflow(self):
        self.assertIn("SHA", step_env(REPORT, STEP))
        self.assertIn("gh api", step_script(REPORT, STEP))
        self.assertIn("context=mvxvest/ci", REPORT)

    def test_the_run_of_a_pull_request_of_this_repository_into_main_is_accepted(self):
        self.assertEqual(belongs(SAME_REPOSITORY, BASE, "feature"), (0, ""))

    def test_a_head_of_this_repository_whose_pull_request_goes_elsewhere_is_refused(self):
        status, said = belongs(SAME_REPOSITORY_ELSEWHERE, BASE, "backport")
        self.assertEqual(status, 1, said)
        self.assertIn("::error::", said)

    def test_a_head_from_a_fork_that_no_open_pull_request_into_main_has_is_refused(self):
        for sha in (FROM_FORK_ELSEWHERE, "d" * 40):
            status, said = belongs(sha, FORK, "experiment")
            self.assertEqual(status, 1, said)
            self.assertIn("::error::", said)

    def test_a_head_from_a_fork_with_another_ci_file_is_refused(self):
        """Guards the fix: an open pull request into main has this head, but the head does not carry main's
        .github, so the CI file that ran may be another branch's."""
        status, said = belongs(FROM_FORK_OTHER_CI, FORK, "other-ci")
        self.assertEqual(status, 1, said)
        self.assertIn("::error::", said)

    def test_the_run_of_a_pull_request_from_a_fork_into_main_is_accepted(self):
        """FAILS (A6-OPS-03): "::error::no open pull request into main has this head", and the status is never posted."""
        self.assertEqual(belongs(FROM_FORK, FORK, "fix-typo"), (0, ""),
                         "the CI result of a pull request from a fork into main is refused, so mvxvest/ci is never posted for it")


if __name__ == "__main__":
    unittest.main(verbosity=2)
