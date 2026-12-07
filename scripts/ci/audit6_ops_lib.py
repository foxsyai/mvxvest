"""Audit 6 (operations): runs one step of a workflow exactly as it is written under .github/workflows,
outside GitHub. Used by the audit6_ops_* tests in this folder.

A step is found by its name and its `run: |` script is run with bash, as the runner runs it (`bash -e -o
pipefail`), with the environment the test gives it. Nothing here calls the network, and every folder made here
is removed again, also when a test fails.

AUDIT6_REVIEW_WORKFLOW=<file> or AUDIT6_REPORT_WORKFLOW=<file> points a test at another copy of a workflow: a
mended one, to show that the test passes once the step is fixed.
"""
import os
import re
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def workflow(name):
    override = {"claude-review.yml": "AUDIT6_REVIEW_WORKFLOW", "report-ci.yml": "AUDIT6_REPORT_WORKFLOW"}.get(name)
    path = os.environ.get(override or "", "") or ROOT / ".github/workflows" / name
    return Path(path).read_text()


def _indent(line):
    return len(line) - len(line.lstrip(" "))


def _step_lines(text, name):
    lines = text.split("\n")
    starts = [i for i, line in enumerate(lines) if line.strip() == f"- name: {name}"]
    if len(starts) != 1:
        raise AssertionError(f'the workflow has {len(starts)} steps named "{name}"')
    start = starts[0]
    out = [lines[start]]
    for line in lines[start + 1:]:
        # The next step, a comment above it, or the end of the job.
        if line.strip() and _indent(line) <= _indent(lines[start]):
            break
        out.append(line)
    return out


def _block(lines, key):
    """The lines under `key:` in those lines, without their indentation."""
    # A script that other steps reuse is written `run: &name |`.
    at = next((i for i, line in enumerate(lines) if re.fullmatch(rf"{key}:( &[\w-]+)?( \|)?", line.strip())), None)
    if at is None:
        return []
    body = []
    for line in lines[at + 1:]:
        if line.strip() and _indent(line) <= _indent(lines[at]):
            break
        body.append(line)
    cut = min((_indent(line) for line in body if line.strip()), default=0)
    return [line[cut:] for line in body]


def step_script(text, name):
    """The `run: |` script of the step with this name, or its one-line `run: <command>`."""
    lines = _step_lines(text, name)
    body = _block(lines, "run")
    if not body:
        body = [line.strip()[len("run: "):] for line in lines if re.fullmatch(r"run: [^|>&].*", line.strip())][:1]
    if not body:
        raise AssertionError(f'the step "{name}" has no run script')
    return "\n".join(body) + "\n"


def step_env(text, name):
    """The `env:` of the step: each name with the expression the workflow gives it."""
    out = {}
    for line in _block(_step_lines(text, name), "env"):
        if ":" in line and not line.startswith((" ", "#")):
            key, value = line.split(":", 1)
            out[key.strip()] = value.strip()
    return out


def run_step(script, cwd, env):
    """Runs the script as a GitHub runner does. Returns (exit status, what it printed)."""
    hermetic = {
        "PATH": os.environ["PATH"],
        "HOME": str(cwd),
        "LANG": "C.UTF-8",
        # The user's own git settings (signing, hooks, templates) stay out of it.
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_CONFIG_NOSYSTEM": "1",
    }
    run = subprocess.run(["bash", "--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script], cwd=cwd,
                         env={**hermetic, **env}, capture_output=True, text=True, timeout=120)
    return run.returncode, run.stdout + run.stderr


def folder():
    """A new empty folder that removes itself: use it in a `with`."""
    return tempfile.TemporaryDirectory(prefix="mvxvest-audit6-")


def git(cwd, *args):
    env = {"PATH": os.environ["PATH"], "HOME": str(cwd), "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_AUTHOR_NAME": "proof", "GIT_AUTHOR_EMAIL": "proof@example.invalid",
           "GIT_COMMITTER_NAME": "proof", "GIT_COMMITTER_EMAIL": "proof@example.invalid"}
    return subprocess.run(["git", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", *args], cwd=cwd, env=env,
                          capture_output=True, text=True, check=True).stdout.strip()
