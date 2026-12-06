#!/usr/bin/env python3
"""Audit 6 (operations), A6-OPS-07: CI's secret scan does not know this project's own key format.

Run: python3 scripts/ci/audit6_ops_A6-OPS-07_wallet_file_scan_test.py   (needs docker, as CI's secrets job does)

A MultiversX wallet file is a PEM whose first line carries the address: five dashes, BEGIN, the two words
for a private key, then "for erd1..." and five dashes again. (The line is not written out here: the
pre-commit hook would refuse this file.)

The scripts of this repository load exactly such files (the deployer's, the signers' and the devnet wallets),
and every contributor who rehearses on devnet has one next to a clone. gitleaks' rule for private keys wants
the two words and the closing dashes in one piece, so the address in the middle makes the line something
else, and the body is hex in base64, which no other default rule reports. CI's `secrets` job therefore
passes a commit that carries a wallet file under any name the ignore rules do not list, or pasted into a
fixture.

The pre-commit hook of this repository does know the format, but a hook is switched on per clone
(`git config core.hooksPath .githooks`) and a fork has it off. From the announcement on, pull requests come
from forks, and the public history is where a leaked key stays for good.

ONE test FAILS on main at ea6ca29: test_ci_reports_a_wallet_file_of_this_chain.
The controls pass: the scan runs and reports an ordinary private key, a token identifier stays allowed, and
the pre-commit hook refuses the same wallet file.

AUDIT6_GITLEAKS_CONFIG=<file> points the test at another copy of .gitleaks.toml: a mended one, to show that
the test passes once the format has a rule.

Every key here is made up at run time from fixed words, and the lines are put together from pieces, so this
file holds nothing that a scan or the hook would report.
"""
import base64
import hashlib
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONFIG = Path(os.environ.get("AUDIT6_GITLEAKS_CONFIG") or ROOT / ".gitleaks.toml")
CI = (ROOT / ".github/workflows/ci.yml").read_text()
IMAGE = "ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f"   # v8.30.1, the digest ci.yml runs

DASHES = "-" * 5
WHAT = "PRIV" + "ATE KEY"
MADE_UP_ADDRESS = "erd1" + "q" * 58   # not an address: its checksum is wrong on purpose


def wallet_file():
    """A wallet file in the chain's format, with a made-up address and a made-up key."""
    made_up = hashlib.sha256(b"audit6 ops probe: secret").hexdigest() + hashlib.sha256(b"audit6 ops probe: public").hexdigest()
    body = base64.b64encode(made_up.encode()).decode()
    lines = [body[i:i + 64] for i in range(0, len(body), 64)]
    return "\n".join([f"{DASHES}BEGIN {WHAT} for {MADE_UP_ADDRESS}{DASHES}", *lines, f"{DASHES}END {WHAT} for {MADE_UP_ADDRESS}{DASHES}"]) + "\n"


def ordinary_key():
    """An ordinary private key block with a made-up body, which every secret scan knows."""
    body = base64.b64encode(hashlib.sha512(b"audit6 ops probe: ordinary").digest() * 4).decode()
    lines = [body[i:i + 70] for i in range(0, len(body), 70)]
    return "\n".join([f"{DASHES}BEGIN OPENSSH {WHAT}{DASHES}", *lines, f"{DASHES}END OPENSSH {WHAT}{DASHES}"]) + "\n"


def scan(files):
    """Scans a folder with these files as CI's job scans the repository: same image, this repository's config."""
    with tempfile.TemporaryDirectory(prefix="mvxvest-audit6-") as tmp:
        folder = Path(os.path.realpath(tmp))
        os.chmod(folder, 0o755)
        shutil.copy(CONFIG, folder / ".gitleaks.toml")
        for name, text in files.items():
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_text(text)
        run = subprocess.run(["docker", "run", "--rm", "-v", f"{folder}:/probe:ro", IMAGE, "dir", "/probe",
                              "--config", "/probe/.gitleaks.toml", "--no-banner", "--redact", "--verbose"],
                             capture_output=True, text=True, timeout=300)
        return run.returncode, run.stdout + run.stderr


@unittest.skipUnless(shutil.which("docker"), "docker is needed to run gitleaks, as CI's secrets job does")
class SecretScan(unittest.TestCase):
    def test_ci_runs_this_image_with_this_config(self):
        self.assertIn(IMAGE, CI)
        self.assertIn("--config /repo/.gitleaks.toml", CI)

    def test_the_scan_reports_an_ordinary_private_key(self):
        status, said = scan({"notes/id_key.txt": ordinary_key()})
        self.assertNotEqual(status, 0, said)
        self.assertIn("id_key.txt", said)

    def test_a_token_identifier_stays_allowed(self):
        status, said = scan({"keys.ts": 'const claimKey = "VESTKEY-8f217c-c9";\nconst token = "TFOX-d61b09";\n'})
        self.assertEqual(status, 0, said)

    def test_ci_reports_a_wallet_file_of_this_chain(self):
        """FAILS (A6-OPS-07): gitleaks finds nothing in a wallet file, alone or pasted into a fixture."""
        fixture = "export const signer = `\n" + wallet_file() + "`;\n"
        status, said = scan({"rehearsal/alice.txt": wallet_file(), "src/fixture.ts": fixture})
        missed = [name for name in ("alice.txt", "fixture.ts") if name not in said]
        self.assertEqual(missed, [], "the secret scan of CI passes a commit that carries a wallet's private key in these files")
        self.assertNotEqual(status, 0, said)


@unittest.skipUnless(shutil.which("git") and shutil.which("bash"), "git and bash are needed")
class PreCommitHook(unittest.TestCase):
    def test_the_hook_refuses_the_same_wallet_file_where_it_is_switched_on(self):
        with tempfile.TemporaryDirectory(prefix="mvxvest-audit6-") as repo:
            env = {"PATH": os.environ["PATH"], "HOME": repo, "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1"}
            subprocess.run(["git", "-c", "init.defaultBranch=main", "init", "-q", "."], cwd=repo, env=env, check=True)
            (Path(repo) / "alice.txt").write_text(wallet_file())
            subprocess.run(["git", "add", "alice.txt"], cwd=repo, env=env, check=True)
            run = subprocess.run(["bash", str(ROOT / ".githooks/pre-commit")], cwd=repo, env=env, capture_output=True, text=True)
            self.assertEqual(run.returncode, 1, run.stdout + run.stderr)
            self.assertIn("a staged change contains a private key", run.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
