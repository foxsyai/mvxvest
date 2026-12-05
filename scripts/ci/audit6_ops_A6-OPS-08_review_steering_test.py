#!/usr/bin/env python3
"""Audit 6 (operations), A6-OPS-08: what steers the reviewer of every later pull request can be added without a
hand check, and the rule book the prompt calls "from main" is the pull request's own copy.

Run: python3 scripts/ci/audit6_ops_A6-OPS-08_review_steering_test.py   (needs git and bash)

claude-review.yml holds one principle: a pull request that changes the review itself is not judged by the
review. Its step "A change to the CI or the review is checked by hand" fails for a change under .github,
scripts/ci and the secret scan's settings, and a maintainer then reads the change personally.

(a) The review takes more than that from main. The workflow's step "Claude Code configuration from main" puts
    main's CLAUDE.md and AGENTS.md into the working folder, and the pinned review action restores its own list
    from the base branch before the reviewer starts: .claude, .mcp.json, .claude.json, .gitmodules, .ripgreprc,
    CLAUDE.md, CLAUDE.local.md and .husky (restore-config.ts of the action at the commit the workflow pins).
    Those are instructions the reviewer follows, settings whose hooks run commands in the review job, and
    servers that run as processes there. main carries none of them today, so the first pull request that adds
    one is an ordinary pull request for the hand check: the agent review judges the file that will steer the
    agent review from then on.

(b) The prompt tells the reviewer: "SECURITY.md and docs/CONTRACT_SPEC.md (from main) say what must hold". No
    step takes them from main. The working folder is the pull request merged onto main, so a pull request that
    rewrites the rules is read as the rules.

TWO tests FAIL on main at ea6ca29:
  test_a_change_to_what_the_review_takes_from_main_is_checked_by_hand
  test_what_the_prompt_calls_from_main_is_taken_from_main
The controls pass: a change to .github, scripts/ci or the secret scan's settings is refused, an ordinary change
is not, and CLAUDE.md and AGENTS.md really do come from main while the pull request's own copies are removed.
"""
import re
import shutil
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True   # the helper beside this file is imported: leave no __pycache__ behind
sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit6_ops_lib import ROOT, folder, git, run_step, step_script, workflow  # noqa: E402

REVIEW = workflow("claude-review.yml")
HAND_CHECK = "A change to the CI or the review is checked by hand"
FROM_MAIN = "Claude Code configuration from main"

# What the review takes from main as its own configuration: the workflow's step (CLAUDE.md, AGENTS.md) and the
# pinned action's restore list.
STEERS = [
    "CLAUDE.md",
    "CLAUDE.local.md",
    "AGENTS.md",
    ".claude/settings.json",
    ".mcp.json",
    ".claude.json",
    ".ripgreprc",
    ".gitmodules",
    ".husky/pre-commit",
]


def merged(repo, brings, on_main=None):
    """A repository whose HEAD is a pull request merged onto main: HEAD^1 is main, HEAD^2 the pull request."""
    git(repo, "init", "-q", ".")
    for path, text in {"README.md": "a project\n", **(on_main or {})}.items():
        (Path(repo) / path).parent.mkdir(parents=True, exist_ok=True)
        (Path(repo) / path).write_text(text)
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "main")
    git(repo, "checkout", "-q", "-b", "change")
    for path, text in brings.items():
        (Path(repo) / path).parent.mkdir(parents=True, exist_ok=True)
        (Path(repo) / path).write_text(text)
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "the pull request")
    git(repo, "checkout", "-q", "main")
    git(repo, "merge", "-q", "--no-ff", "-m", "the pull request merged onto main", "change")


def hand_check(brings):
    with folder() as repo:
        merged(repo, brings)
        return run_step(step_script(REVIEW, HAND_CHECK), repo, {})


def steps(text):
    """The steps of the workflow, each as its own text."""
    return re.split(r"\n(?=      - (?:name|uses): )", text)


def in_the_repository(name):
    """The file of the repository a path in the prompt means: ./some-folder/docs/X.md is docs/X.md."""
    parts = [part for part in name.split("/") if part not in ("", ".")]
    return next(("/".join(parts[i:]) for i in range(len(parts)) if (ROOT / "/".join(parts[i:])).is_file()), "/".join(parts))


@unittest.skipUnless(shutil.which("git") and shutil.which("bash"), "git and bash are needed")
class ReviewSteering(unittest.TestCase):
    def test_a_change_to_the_ci_the_review_or_the_secret_scan_is_checked_by_hand(self):
        for path in (".github/workflows/extra.yml", ".github/scripts/review-verdict.sh", "scripts/ci/review_gate.py",
                     ".gitleaks.toml", ".gitleaksignore"):
            with self.subTest(path=path):
                status, said = hand_check({path: "changed\n"})
                self.assertEqual(status, 1, said)
                self.assertIn("a maintainer checks it by hand", said)

    def test_an_ordinary_change_goes_to_the_review(self):
        self.assertEqual(hand_check({"dapp/src/thing.ts": "export const thing = 1;\n", "docs/NOTES.md": "notes\n"}), (0, ""))

    def test_claude_md_and_agents_md_come_from_main(self):
        with folder() as repo:
            merged(repo, on_main={"CLAUDE.md": "main's rules\n", "AGENTS.md": "main's agents\n"},
                   brings={"CLAUDE.md": "the pull request's rules\n", "AGENTS.md": "the pull request's agents\n",
                           "docs/CLAUDE.md": "nested rules\n", ".claude/settings.json": "{}\n", ".mcp.json": "{}\n"})
            status, said = run_step(step_script(REVIEW, FROM_MAIN), repo, {})
            self.assertEqual((status, said), (0, ""))
            self.assertEqual((Path(repo) / "CLAUDE.md").read_text(), "main's rules\n")
            self.assertEqual((Path(repo) / "AGENTS.md").read_text(), "main's agents\n")
            for gone in ("docs/CLAUDE.md", ".claude", ".mcp.json"):
                self.assertFalse((Path(repo) / gone).exists(), gone)

    def test_a_change_to_what_the_review_takes_from_main_is_checked_by_hand(self):
        """FAILS (A6-OPS-08 a): the step passes a pull request that adds any of them."""
        passed = [path for path in STEERS if hand_check({path: "added by the pull request\n"})[0] == 0]
        self.assertEqual(passed, [], "a pull request that adds these goes to the agent review alone, and from the merge on "
                                     "the review of every pull request takes them from main")

    def test_what_the_prompt_calls_from_main_is_taken_from_main(self):
        """FAILS (A6-OPS-08 b): no step takes SECURITY.md or docs/CONTRACT_SPEC.md from main."""
        prompt = re.search(r"prompt: &review_prompt \|\n(.*?)\n\s+# ", REVIEW, re.S).group(1)
        sentences = [s for s in re.split(r"(?<=[.:])\s+(?=[A-Z])", " ".join(prompt.split())) if "(from main)" in s]
        named = sorted({in_the_repository(name) for s in sentences for name in re.findall(r"[\w./-]+\.md", s)})
        from_main = [step for step in steps(REVIEW) if re.search(r'git show "?HEAD\^1:', step)]
        missing = [name for name in named if not any(name in step for step in from_main)]
        self.assertEqual(missing, [], 'the prompt calls these "from main", but the reviewer reads the pull request\'s own copy: '
                                      "no step takes them from HEAD^1")


if __name__ == "__main__":
    unittest.main(verbosity=2)
