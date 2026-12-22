"""A symbolic link in a web root must not lead nginx out of it (audit of 21 Dec 2026, nr 30).

The upload key of a site may do one thing: write that site's folder. rsync can
write a link there too, and nginx followed it, so the key could read any file
the server's nginx can. This runs real nginx, in a container with no network,
on scripts/server/nginx-mvxvest.io.conf (without its TLS lines: there are no
certificates here) with toy folders under /srv, and asks for the links and for
everything that must go on answering as before.

    docker pull nginx@sha256:5616878291a2eed594aee8db4dade5878cf7edcb475e59193904b198d9b830de
    python3 scripts/ci/nginx_symlinks_test.py

Without docker or the image it is skipped; NGINX_TEST_REQUIRED=1 makes that a failure.
"""

import os
import re
import shutil
import subprocess
import unittest
from pathlib import Path

CONF = (Path(__file__).resolve().parents[2] / "scripts/server/nginx-mvxvest.io.conf").read_text()
# 1.29-alpine. Docker's official images are on Amazon's public registry too: the digest makes them the same bytes.
IMAGES = [f"{name}@sha256:5616878291a2eed594aee8db4dade5878cf7edcb475e59193904b198d9b830de"
          for name in ("nginx", "public.ecr.aws/docker/library/nginx")]


def present(image):
    return bool(shutil.which("docker")) and subprocess.run(["docker", "image", "inspect", image], capture_output=True).returncode == 0


IMAGE = next(filter(present, IMAGES), IMAGES[0])
HOSTS = ("mvxvest.io", "devnet.mvxvest.io")

# In the container: the toy sites, then nginx, then one line per request read from the list below.
SCRIPT = r"""
set -e
mkdir -p /etc/other /data/web /srv/mvxvest/acme/.well-known/acme-challenge
echo SECRET > /etc/other/secret; echo SECRET > /etc/other/secret.png
echo challenge > /srv/mvxvest/acme/.well-known/acme-challenge/token
for host in mvxvest.io devnet.mvxvest.io; do
  root=/srv/mvxvest/$host
  mkdir -p $root/nft $root/assets $root/.well-known
  echo document > $root/index.html; echo version > $root/version.txt; echo theme > $root/theme.js
  echo bundle > $root/assets/a.js; echo picture > $root/nft/claim.png; echo contact > $root/.well-known/security.txt
  ln -s /etc/other/secret $root/link.txt
  ln -s /etc/other/secret.png $root/link.png
  ln -s /etc/other/secret.png $root/nft/link.png
  ln -s ../../../etc/other $root/folder
done
printf '%s' "$CONF" > /etc/nginx/conf.d/default.conf
if [ -n "$MOVED" ]; then mv /srv/mvxvest /data/web/; ln -s /data/web/mvxvest /srv/mvxvest; fi
rm /var/log/nginx/access.log # the image links it to this output
nginx -t 2>/dev/null; nginx
while read -r port host path; do
  printf '%s %s %s ' "$port" "$host" "$path"
  curl -s -o /tmp/body -w '%{http_code} ' -H "Host: $host" "http://127.0.0.1:$port$path"
  head -n 1 /tmp/body
done
"""


def without_tls(text):
    text = re.sub(r"^\s*(ssl_\w+|include /etc/letsencrypt)[^;]*;\n", "", text, flags=re.M)
    return text.replace("443 ssl;", "443;")


def answers(asked, moved=False):
    """{(port, host, path): (status, first line of the body)} from nginx itself."""
    lines = "".join(f"{port} {host} {path}\n" for port, host, path in asked)
    run = subprocess.run(
        ["docker", "run", "--rm", "-i", "--pull", "never", "--network", "none", "-e", f"CONF={without_tls(CONF)}",
         "-e", f"MOVED={'1' if moved else ''}", "--entrypoint", "sh", IMAGE, "-c", SCRIPT],
        input=lines, capture_output=True, text=True, timeout=120,
    )
    if run.returncode != 0:
        raise AssertionError(f"the container ended with {run.returncode}: {run.stdout[-500:]}{run.stderr[-1500:]}")
    out = {}
    for line in run.stdout.splitlines():
        port, host, path, status, *body = line.split(" ", 4)
        out[(int(port), host, path)] = (int(status), body[0] if body else "")
    return out


def ready():
    return present(IMAGE)


@unittest.skipUnless(ready() or os.environ.get("NGINX_TEST_REQUIRED") == "1", f"needs docker and {IMAGE}")
class Links(unittest.TestCase):
    LINKS = ("/link.txt", "/link.png", "/nft/link.png", "/folder/secret", "/folder/secret.png")
    FILES = {
        "/": "document", "/index.html": "document", "/version.txt": "version", "/theme.js": "theme",
        "/assets/a.js": "bundle", "/nft/claim.png": "picture", "/.well-known/security.txt": "contact",
        # Routes of the app and unknown paths answer with the document.
        "/create": "document", "/vesting/1": "document", "/nothing.txt": "document",
    }

    def test_no_link_leads_out_of_a_web_root(self):
        got = answers([(443, host, path) for host in HOSTS for path in self.LINKS])
        self.assertEqual(len(got), len(HOSTS) * len(self.LINKS))
        for asked, (status, body) in got.items():
            with self.subTest(asked=asked):
                self.assertNotIn("SECRET", body, f"nginx answered {status} with the file the link leads to")

    def check_files(self, moved):
        challenge = "/.well-known/acme-challenge/token"
        got = answers(
            [(443, host, path) for host in HOSTS for path in self.FILES] + [(80, host, challenge) for host in HOSTS],
            moved,
        )
        for host in HOSTS:
            for path, body in self.FILES.items():
                with self.subTest(host=host, path=path):
                    self.assertEqual(got[(443, host, path)], (200, body))
            self.assertEqual(got[(80, host, challenge)], (200, "challenge"))

    def test_files_routes_and_the_certificate_challenge_answer_as_before(self):
        self.check_files(moved=False)

    def test_a_link_above_the_web_root_is_the_owners_and_still_works(self):
        # /srv/mvxvest is root's: a server where it is a link must not stop answering.
        self.check_files(moved=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
