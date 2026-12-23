#!/usr/bin/env python3
"""scripts/ci/lockfile_sources.sh against lockfiles and settings that take a package from somewhere else.

Run: python3 scripts/ci/lockfile_sources_test.py   (bash only; toy projects in a temporary folder, no network)

The script left out every line that starts like a deprecation notice, and read nothing but the lockfile. Each
case of `Refused` was installed with pnpm 10.28.2 on 21 Dec 2026, from a stand-in registry on 127.0.0.1, unless
it says otherwise: `pnpm install --frozen-lockfile` put the other bytes in place and printed no warning. On a
Mac's disk `.NPMRC` is `.npmrc`.
"""
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/ci/lockfile_sources.sh"
THEIRS = "sha512-" + "A" * 86 + "=="
HOST = "http://127.0.0.1:18766/"
ENTRY = f"""  is-number@7.0.0:
    resolution: {{integrity: {THEIRS}}}
    engines: {{node: '>=0.12.0'}}
"""
LOCK = f"""lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      is-number:
        specifier: 7.0.0
        version: 7.0.0

packages:

{ENTRY}
snapshots:

  is-number@7.0.0: {{}}
"""
WORKSPACE = """# A comment.
allowBuilds:
  '@swc/core': false
minimumReleaseAge: 1440
overrides:
  # Another.
  ws@>=8.0.0 <8.23.0: 8.23.0
"""
PACKAGE = '{"name": "toy", "version": "1.0.0", "dependencies": {"is-number": "7.0.0"}}'


class Case(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.write("pnpm-lock.yaml", LOCK)
        self.write("pnpm-workspace.yaml", WORKSPACE)
        self.write("package.json", PACKAGE)

    def write(self, name, text):
        (self.dir / name).write_bytes(text.encode())

    def entry(self, text):
        self.assertIn(ENTRY, LOCK)
        self.write("pnpm-lock.yaml", LOCK.replace(ENTRY, text))

    def gate(self):
        # As the callers do: from the project's folder, with the bare name.
        return subprocess.run(["bash", str(SCRIPT), "pnpm-lock.yaml"], cwd=self.dir, capture_output=True, text=True)

    def refused(self, names):
        done = self.gate()
        self.assertEqual(done.returncode, 1, f"passed: {done.stdout}{done.stderr}")
        self.assertIn("REFUSING", done.stdout)
        self.assertIn(names, done.stdout)

    def passes(self):
        done = self.gate()
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)


class Accepted(Case):
    def test_the_toy_project(self):
        self.passes()

    def test_versions_as_pnpm_writes_them(self):
        for version in ["7.0.0-rc.1+build.2", "7.0.0(react@18.3.1)(x@1.0.0(y@2.0.0))", "7.0.0(@types/node@24.0.0)"]:
            with self.subTest(version=version):
                self.write("pnpm-lock.yaml", LOCK.replace("version: 7.0.0", f"version: {version}"))
                self.passes()

    def test_both_projects_of_this_repository(self):
        for folder in ["dapp", "scripts"]:
            done = subprocess.run(["bash", str(SCRIPT), str(ROOT / folder / "pnpm-lock.yaml")], capture_output=True, text=True)
            self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_advisories_the_audit_passes_over(self):
        # auditConfig tells `pnpm audit` which advisories to pass over and names no source of a package.
        self.write("pnpm-workspace.yaml", WORKSPACE + "auditConfig:\n  ignoreGhsas:\n    - GHSA-42h4-gpjh-8xhf\n")
        self.passes()

    def test_deprecation_notices_as_pnpm_writes_them(self):
        for notice in [
            "Use your platform's {native} [atob] instead, see https://example.invalid/x # tarball: resolution",
            "'Gone: use other''s \"thing\"'",
            "|-\n      First line: {\n      second line",
        ]:
            with self.subTest(notice=notice):
                self.entry(ENTRY + f"    deprecated: {notice}\n")
                self.passes()


class RefusedLockfile(Case):
    SOURCE = f"resolution: {{integrity: {THEIRS}, tarball: '{HOST}x.tgz'}}"

    def test_a_source_behind_a_notice_in_a_flow_mapping(self):
        for source in [self.SOURCE, self.SOURCE.replace("tarball:", "tarball :")]:
            with self.subTest(source=source):
                self.entry(f"  is-number@7.0.0: {{\n    deprecated: x, {source},\n    engines: {{node: '>=0.12.0'}}\n    }}\n")
                self.refused("is-number@7.0.0: {")

    def test_another_package_under_the_name(self):
        # By its own fields, and by an alias (`string-width-cjs: string-width@4.2.3` is an honest one).
        self.entry(ENTRY + "    name: other\n    version: 1.0.0\n")
        self.refused("name: other")
        alias = LOCK.replace("        version: 7.0.0", "        version: other@1.0.0").replace("  is-number@7.0.0:", "  other@1.0.0:")
        self.write("pnpm-lock.yaml", alias)
        self.refused("version: other@1.0.0")
        self.write("pnpm-lock.yaml", alias.replace("other@", "0other@"))
        self.refused("version: 0other@1.0.0")

    # From here on: read in the YAML rules, not installed with pnpm.
    def test_a_carriage_return_after_a_notice(self):
        self.entry(f"  is-number@7.0.0:\n    deprecated: x\r    {self.SOURCE}\n")
        self.refused("control character")

    def test_an_anchor_on_a_notice(self):
        self.entry(f"  is-number@7.0.0:\n    deprecated: &a {{{self.SOURCE}}}\n    <<: *a\n")
        self.refused("deprecated: &a")

    def test_a_notice_that_is_itself_a_mapping_or_left_open(self):
        for value in ["{x: y}", "[x", "'x", '"x', "!!str x", "*a"]:
            with self.subTest(value=value):
                self.entry(ENTRY + f"    deprecated: {value}\n")
                self.refused("deprecated: ")

    def test_a_flow_mapping_whose_brackets_only_look_closed(self):
        for line in ["  x@1.0.0: {a: '}'", "  x@1.0.0: {a: {b: c}", "  x@1.0.0: {a: b # }", "  x@1.0.0: ["]:
            with self.subTest(line=line):
                self.entry(f"{line}\n    deprecated: x, {self.SOURCE}}}\n")
                self.refused("x@1.0.0")

    def test_an_alias_below_a_dependency(self):
        for name in ["other@1.0.0", "'@other/x@1.0.0'", "/other@1.0.0", "0other@1.0.0", "1.0.0@1.0.0", "'1.0.0-x@1.0.0(y@1.0.0)'", "1"]:
            with self.subTest(name=name):
                self.write("pnpm-lock.yaml", LOCK.replace("  is-number@7.0.0: {}", f"  is-number@7.0.0:\n    dependencies:\n      x: {name}"))
                self.refused(f"x: {name}")

    def test_a_field_where_its_depth_hides_it(self):
        for text in [
            f"  is-number@7.0.0:\n      resolution: {{integrity: {THEIRS}}}\n      name: other\n",
            f"   is-number@7.0.0:\n     name: other\n",
            f"  is-number@7.0.0: {{name: other, version: 1.0.0}}\n",
            ENTRY + "    'name': other\n",
        ]:
            with self.subTest(text=text):
                self.entry(text)
                self.refused("is-number@7.0.0" if "{name" in text or text.startswith("   ") else "name")

    def test_a_section_pnpm_does_not_write_here(self):
        for section in ["pnpmfileChecksum: sha256-x", "patchedDependencies:", "'packages':", "catalogs:"]:
            with self.subTest(section=section):
                self.write("pnpm-lock.yaml", LOCK + f"\n{section}\n")
                self.refused(section)

    def test_an_address_as_a_version(self):
        self.write("pnpm-lock.yaml", LOCK.replace("version: 7.0.0", "version: https://example.invalid/x.tgz"))
        self.refused("https://example.invalid")


class RefusedSettings(Case):
    REGISTRIES = f"registries:\n  default: {HOST}\n"

    def test_an_npmrc_beside_the_lockfile(self):
        for name in [".npmrc", ".NPMRC"]:
            with self.subTest(name=name):
                self.write(name, f"registry={HOST}\n")
                self.refused(name)
                (self.dir / name).unlink()

    def test_a_pnpmfile(self):
        for name in [".pnpmfile.cjs", ".pnpmfile.mjs"]:
            with self.subTest(name=name):
                self.write(name, "module.exports = {}\n")
                self.refused(name)
                (self.dir / name).unlink()

    def test_registries_in_the_workspace_file(self):
        for text in [
            WORKSPACE + self.REGISTRIES,
            WORKSPACE + '"regi\\x73tries":\n  default: x\n',
            f"{{registries: {{default: '{HOST}'}}}}\n",
            f" registries:\n   default: {HOST}\n allowBuilds:\n   esbuild: false\n",
            f"overrides: {{}}\rregistries:\r  default: {HOST}\n",
            WORKSPACE + "---\n" + self.REGISTRIES,
            WORKSPACE + "<<: *a\n",
        ]:
            with self.subTest(text=text):
                self.write("pnpm-workspace.yaml", text)
                self.refused("pnpm-workspace.yaml")

    def test_settings_in_the_package_file(self):
        # A configDependency is a package of its own that pnpm installs before all others.
        for text in [
            PACKAGE[:-1] + ', "pnpm": {"configDependencies": {"other": "1.0.0+' + THEIRS + '"}}}',
            PACKAGE[:-1] + ', "\\u0070npm": {}}',
            "not json",
            "[]",
        ]:
            with self.subTest(text=text):
                self.write("package.json", text)
                self.refused("package.json")
        (self.dir / "package.json").unlink()
        self.refused("package.json")

    def test_no_workspace_file(self):
        # pnpm then takes the settings, and the lockfile, of one in a folder above.
        (self.dir / "pnpm-workspace.yaml").unlink()
        self.refused("pnpm-workspace.yaml")


class Callers(unittest.TestCase):
    def test_the_gate_runs_before_every_install(self):
        ci = (ROOT / ".github/workflows/ci.yml").read_text()
        installs = [m.start() for m in re.finditer(r"pnpm install", ci)]
        gates = [m.start() for m in re.finditer(r"run: bash \.\./scripts/ci/lockfile_sources\.sh", ci)]
        self.assertEqual((len(gates), len(installs)), (2, 2))
        self.assertTrue(gates[0] < installs[0] < gates[1] < installs[1])


if __name__ == "__main__":
    unittest.main(verbosity=2)
