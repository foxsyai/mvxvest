#!/usr/bin/env python3
"""The CI test of the nginx file reads the rules nginx runs, not its comments (eighth audit, open point 7).

audit5_web_nginx_test.py matched its regular expressions against the whole file. A rule kept only in a
comment (`# location = /index.html { expires -1; }`) satisfied it, and its check for an add_header in a
location stopped at the first closing brace, so one after an inner block passed. Each case below feeds that
test's own checks a copy of the real file with one such change; every check must still pass on the real file.

Run: python3 scripts/ci/audit8_open7_nginx_reading_test.py
"""
import importlib.util
import sys
import unittest
from pathlib import Path

# Loading the other test as a module would leave its bytecode in scripts/ci/__pycache__.
sys.dont_write_bytecode = True

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("nginx_policy", HERE / "audit5_web_nginx_test.py")
policy = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(policy)
REAL = policy.CONF

# The mainnet site's lines, as the real file has them.
DOCUMENT = "    location = /index.html { expires -1; }"
ROUTES = "    location / { try_files $uri /index.html; }"


def failures(conf):
    """The names of audit5_web_nginx_test's Policy checks that fail on `conf`."""
    policy.CONF = conf
    try:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(policy.Policy)
        result = unittest.TestResult()
        suite.run(result)
        # A failure inside a subTest comes as the subtest; its case names the check.
        return sorted({getattr(test, "test_case", test)._testMethodName for test, _ in result.failures + result.errors})
    finally:
        policy.CONF = REAL


class ReadsTheRules(unittest.TestCase):
    def test_the_real_file_passes(self):
        self.assertIn(DOCUMENT, REAL)
        self.assertIn(ROUTES, REAL)
        self.assertEqual(failures(REAL), [])

    def test_a_rule_kept_only_in_a_comment_is_missing(self):
        conf = REAL.replace(DOCUMENT, "    # location = /index.html { expires -1; }", 1)
        self.assertNotEqual(conf, REAL)
        self.assertIn("test_no_listing_no_maps_document_revalidated", failures(conf))

    def test_a_route_rule_kept_only_in_a_comment_is_missing(self):
        conf = REAL.replace(ROUTES, "    # location / { try_files $uri /index.html; }\n    location / { try_files $uri $uri/ /index.html; }", 1)
        self.assertNotEqual(conf, REAL)
        self.assertIn("test_no_listing_no_maps_document_revalidated", failures(conf))

    def test_an_add_header_after_an_inner_block_of_a_location(self):
        conf = REAL.replace(ROUTES, '    location / { if ($arg_x) { return 404; } add_header X-Debug "1"; try_files $uri /index.html; }', 1)
        self.assertNotEqual(conf, REAL)
        self.assertIn("test_no_add_header_in_a_location", failures(conf))

    def test_a_header_kept_only_in_a_comment_is_missing(self):
        line = next(l for l in REAL.splitlines() if l.strip().startswith('add_header X-Content-Type-Options'))
        conf = REAL.replace(line, "    # " + line.strip(), 1)
        self.assertNotEqual(conf, REAL)
        self.assertIn("test_headers_always_and_present", failures(conf))


if __name__ == "__main__":
    unittest.main(verbosity=2)
