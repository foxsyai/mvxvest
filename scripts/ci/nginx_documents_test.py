#!/usr/bin/env python3
"""Only the release's own documents open as pages (eighth audit, the last piece of its high finding).

verify.mjs asks for the files a release lists. A page added beside them (/create/index.html, /nft/new.svg) is not
asked for, so whoever can write a web root could still send people a direct link to a page of theirs on the real
address, where a wallet trusts what it is asked. Nothing outside the server can list the folder. So the server opens
as a document only index.html and the pictures (SVG can run scripts) that the site ships by name; any other .html or
.svg is not found, and a file of a type no site here ships is a download.

This runs real nginx, in a container with no network, on scripts/server/nginx-mvxvest.io.conf.

    docker pull nginx@sha256:5616878291a2eed594aee8db4dade5878cf7edcb475e59193904b198d9b830de
    python3 scripts/ci/nginx_documents_test.py

Without docker or the image the first class is skipped; NGINX_TEST_REQUIRED=1 makes that a failure.
"""
import os
import re
import subprocess
import sys
import unittest

sys.dont_write_bytecode = True   # the test beside this file is imported: leave no __pycache__ behind
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nginx_symlinks_test import CONF, HOSTS, IMAGE, ready, without_tls  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PUBLIC = os.path.join(ROOT, "dapp", "public")
# What a browser opens as a page that can run a script.
ACTIVE = re.compile(r"^(text/html|image/svg|application/xhtml|text/xml|application/xml|[^;]*\+xml|multipart/)")

ADDED = [
    "/create/index.html", "/new.html", "/new.HTML", "/new.htm", "/new.shtml", "/new.xhtml", "/new.xht", "/new.xml",
    "/new.svg", "/new.SVG", "/new.svgz", "/new.rss", "/new.atom", "/new.xsl", "/new.mml", "/new.kml", "/new.xspf",
    "/new.mhtml", "/new", "/nft/new.html", "/nft/new.svg", "/nft/new.svgz", "/nft/new.xhtml", "/nft/new",
    "/assets/new.html", "/assets/new.svg", "/.well-known/new.html", "/.~tmp~/new.html",
]


def shipped():
    """The files of dapp/public, as the site serves them, and one of each kind the build adds."""
    out = ["/index.html", "/version.txt", "/release.json", "/release.json.sig", "/assets/index-abc.js",
           "/assets/index-abc.css", "/assets/Satoshi-abc.woff2"]
    for folder, _, names in os.walk(PUBLIC):
        out += ["/" + os.path.relpath(os.path.join(folder, name), PUBLIC) for name in names if name != ".DS_Store"]
    return sorted(out)


SCRIPT = r"""
set -e
cat > /asked
for host in mvxvest.io devnet.mvxvest.io; do
  root=/srv/mvxvest/$host
  mkdir -p $root; echo "the document" > $root/index.html
  while read -r path; do
    mkdir -p "$root$(dirname "$path")"
    [ "$path" = /index.html ] || echo "file $path" > "$root$path"
  done < /asked
done
printf '%s' "$CONF" > /etc/nginx/conf.d/default.conf
rm /var/log/nginx/access.log
nginx -t 2>/tmp/said || { cat /tmp/said >&2; exit 1; }
nginx
for host in mvxvest.io devnet.mvxvest.io; do
  while read -r path; do
    said=$(curl -s -o /tmp/body -w '%{http_code}|%{content_type}' -H "Host: $host" "http://127.0.0.1:443$path")
    printf '%s|%s|%s|%s\n' "$host" "$path" "$said" "$(head -n 1 /tmp/body | tr -d '\r')"
  done < /asked
done
"""


def answers(paths):
    run = subprocess.run(
        ["docker", "run", "--rm", "-i", "--pull", "never", "--network", "none", "-e", f"CONF={without_tls(CONF)}",
         "--entrypoint", "sh", IMAGE, "-c", SCRIPT],
        input="".join(path + "\n" for path in paths), capture_output=True, text=True, timeout=120,
    )
    if run.returncode != 0:
        raise AssertionError(f"the container ended with {run.returncode}: {run.stdout[-500:]}{run.stderr[-1500:]}")
    out = {}
    for line in run.stdout.splitlines():
        host, path, status, kind, body = line.split("|", 4)
        out[(host, path)] = (int(status), kind, body)
    return out


@unittest.skipUnless(ready() or os.environ.get("NGINX_TEST_REQUIRED") == "1", f"needs docker and {IMAGE}")
class Documents(unittest.TestCase):
    def test_an_added_file_opens_as_no_page(self):
        got = answers(ADDED)
        self.assertEqual(len(got), len(HOSTS) * len(ADDED))
        for (host, path), (status, kind, body) in got.items():
            with self.subTest(host=host, path=path):
                if body == f"file {path}":
                    self.assertNotRegex(kind, ACTIVE, f"nginx answers {status} with the added file, as a page")

    def test_every_file_of_the_site_is_served(self):
        files = shipped()
        self.assertGreater(len(files), 40)
        got = answers(files)
        for host in HOSTS:
            for path in files:
                with self.subTest(host=host, path=path):
                    status, kind, body = got[(host, path)]
                    self.assertEqual((status, body), (200, "the document" if path == "/index.html" else f"file {path}"))
                    want = {
                        ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml",
                        ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2",
                        ".pdf": "application/pdf", ".txt": "text/plain", ".json": "application/json",
                        ".webmanifest": "application/manifest+json", ".sig": "application/octet-stream",
                    }[os.path.splitext(path)[1]]
                    self.assertEqual(kind, want)

    def test_routes_answer_with_the_document(self):
        routes = ["/", "/vesting/1", "/create", "/t/FOXSY-5d5f3e", "/nothing.txt"]
        # None of these is written: the list is asked of a server that holds the document alone.
        run = subprocess.run(
            ["docker", "run", "--rm", "-i", "--pull", "never", "--network", "none", "-e", f"CONF={without_tls(CONF)}",
             "--entrypoint", "sh", IMAGE, "-c", SCRIPT.replace('[ "$path" = /index.html ] || echo', "true || echo")],
            input="".join(route + "\n" for route in routes), capture_output=True, text=True, timeout=120)
        self.assertEqual(run.returncode, 0, run.stderr[-800:])
        self.assertEqual(len(run.stdout.splitlines()), len(HOSTS) * len(routes))
        for line in run.stdout.splitlines():
            with self.subTest(line=line):
                self.assertRegex(line, r"\|200\|text/html\|the document$")


class Named(unittest.TestCase):
    """Needs no docker: a picture added to the site without its line here would not be served."""

    def test_every_svg_the_site_ships_has_its_own_line_on_both_hosts(self):
        svgs = [path for path in shipped() if path.endswith(".svg")]
        self.assertTrue(svgs)
        for path in svgs:
            with self.subTest(path=path):
                self.assertEqual(CONF.count(f"location = {path} {{"), len(HOSTS),
                                 "an SVG can run scripts, so each is served by its name: add its line to both sites")


if __name__ == "__main__":
    unittest.main(verbosity=2)
