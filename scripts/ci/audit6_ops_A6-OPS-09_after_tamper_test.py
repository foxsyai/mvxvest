#!/usr/bin/env python3
"""Audit 6 (operations), A6-OPS-09: a clean deploy does not clean the visitors of a bad hour.

Run: python3 scripts/ci/audit6_ops_A6-OPS-09_after_tamper_test.py

Suppose the files of the site are changed by someone else for an hour: a stolen deploy key is enough. The
owner notices, runs dapp/deploy.sh again and the server holds the right files. The response headers come from
nginx, which the account that deploys cannot change, so they are what still protects a visitor at that
moment. Two of them do not:

(a) No `worker-src` in the content policy, so it falls back to script-src 'self': a changed page may register
    a service worker from a file of the changed site. A service worker outlives the file it came from. It
    keeps answering for the site in that browser after the clean deploy, with whatever it stored, until it
    is unregistered by hand. The app itself starts no worker of any kind, so `worker-src 'none'` costs nothing.

(b) /theme.js is a script with a fixed name that every page loads first, and the rule for scripts gives it 30
    days (7 on devnet) without a question to the server. A changed copy keeps running in the browsers that
    fetched it for that long, whatever is deployed afterwards. (The same rule fits the hashed files under
    /assets, whose names change with their content. A changed file under an unchanged name is the remaining
    case: after a tampered server the next deploy must not reuse the names. The runbook should say so.)

TWO tests FAIL on main at ea6ca29:
  test_no_page_of_the_site_can_register_a_worker
  test_a_script_with_a_fixed_name_is_asked_for_every_time
The controls pass: scripts come from the site only, the document is asked for every time, and the app's own
source starts no worker.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONF = (ROOT / "scripts/server/nginx-mvxvest.io.conf").read_text()
INDEX = (ROOT / "dapp/index.html").read_text()
HOSTS = ("mvxvest.io", "devnet.mvxvest.io")


def app_block(host):
    """The server block that serves the app of this host."""
    for block in re.split(r"^server \{\n", CONF, flags=re.M)[1:]:
        if re.search(rf"^\s*server_name {re.escape(host)};", block, re.M) and re.search(r"^\s*root /srv/mvxvest/", block, re.M):
            return block
    raise AssertionError(f"the nginx file has no app block for {host}")


def policy(host):
    """The content policy of the host: directive -> its sources."""
    value = re.search(r'^\s*add_header Content-Security-Policy "([^"]*)" always;', app_block(host), re.M).group(1)
    return {part.split()[0]: part.split()[1:] for part in value.split(";") if part.split()}


def fixed_name_scripts():
    """Scripts the page loads from the site under a name that does not change with their content."""
    return [src for src in re.findall(r'<script\b[^>]*\ssrc="(/[^"]+)"', INDEX) if not src.startswith("/src/")]


class AfterATamperedServer(unittest.TestCase):
    def test_scripts_come_from_the_site_only(self):
        for host in HOSTS:
            with self.subTest(host=host):
                self.assertEqual(policy(host)["script-src"], ["'self'"])
                self.assertEqual(policy(host)["default-src"], ["'self'"])

    def test_the_document_is_asked_for_every_time(self):
        for host in HOSTS:
            with self.subTest(host=host):
                self.assertRegex(app_block(host), r"location = /index\.html \{ expires -1; \}")

    def test_the_app_starts_no_worker(self):
        uses = []
        for path in sorted((ROOT / "dapp/src").rglob("*.ts*")) + [ROOT / "dapp/public/theme.js", ROOT / "dapp/index.html"]:
            if "/tests/" in path.as_posix() or ".test." in path.name:
                continue
            if re.search(r"new (Shared)?Worker\(|serviceWorker|\.register\(\s*['\"`/]", path.read_text()):
                uses.append(path.relative_to(ROOT).as_posix())
        self.assertEqual(uses, [], "the app uses a worker: say which, and allow exactly that")

    def test_no_page_of_the_site_can_register_a_worker(self):
        """FAILS (A6-OPS-09 a): the policy has no worker-src, so a worker from the site's own files is allowed."""
        missing = [host for host in HOSTS if policy(host).get("worker-src") != ["'none'"]]
        self.assertEqual(missing, [], "these hosts let a page register a service worker, which survives a clean deploy")

    def test_a_script_with_a_fixed_name_is_asked_for_every_time(self):
        """FAILS (A6-OPS-09 b): /theme.js is kept for 30 days (7 on devnet) without a question to the server."""
        self.assertEqual(fixed_name_scripts(), ["/theme.js"], "the page loads these scripts under a fixed name")
        kept = [f"{host}{src}" for host in HOSTS for src in fixed_name_scripts()
                if not re.search(rf"location = {re.escape(src)} \{{ expires -1; \}}", app_block(host))]
        self.assertEqual(kept, [], "a changed copy of these scripts keeps running in a visitor's browser after a clean deploy")


if __name__ == "__main__":
    unittest.main(verbosity=2)
