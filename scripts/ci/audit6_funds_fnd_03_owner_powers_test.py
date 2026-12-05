#!/usr/bin/env python3
"""Sixth audit, funds, A6-FND-03: the README's list of what the owner can do is not the whole list.

Run: python3 scripts/ci/audit6_funds_fnd_03_owner_powers_test.py

The contract has twelve owner endpoints (docs/CONTRACT_SPEC.md, "Owner endpoints"). README.md, "The contract in one
page", is where a reader of the repository learns what the owner can do without an upgrade. On ea6ca29 it lists
issuing the collections, how new keys look, the fees, the pause, collecting fees and returning what bounced, and then
says "In the code as it stands it can never move locked funds."

Two things are missing:
- the stamp switch (setKeyStamping): the owner can turn off the stamp that says on a claim key what has been
  claimed, which is what a buyer of a key reads on a marketplace. The site's guide names it; the README does not.
- the one exception to "never move locked funds": a claim key that bounced back to the contract is sent on by a
  vote of the multisig to an address the multisig chooses (recoverBouncedKey), and whoever holds that key claims
  everything the vesting has still to pay. The site's guide says so ("the one case in which a vesting can be
  redirected"); the README says only "return".

The first test is the control and passes on ea6ca29; the other two fail there.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
README = (ROOT / "README.md").read_text()


def owner_bullet():
    match = re.search(r"^- \*\*Owner \(a multisig\):\*\*(.*?)(?=^- \*\*|^## |\Z)", README, re.M | re.S)
    if not match:
        raise AssertionError("README.md has no bullet that starts with **Owner (a multisig):**")
    return " ".join(match.group(1).split())


class OwnerPowers(unittest.TestCase):
    def test_control_the_bullet_names_the_pause_the_fees_and_the_upgrade(self):
        text = owner_bullet()
        self.assertRegex(text, r"pause creation \(never claims or cancels\)")
        self.assertRegex(text, r"capped at 2%")
        self.assertRegex(text, r"capped at 1 EGLD")
        self.assertRegex(text, r"upgradeable by the multisig")

    def test_the_bullet_names_the_stamp_switch(self):
        self.assertRegex(
            owner_bullet(),
            r"(?i)\bstamp",
            "the owner can turn off the stamp of claim keys (setKeyStamping): the README's list does not say so",
        )

    def test_the_bullet_names_the_one_case_in_which_a_vesting_can_be_redirected(self):
        self.assertRegex(
            owner_bullet(),
            r"(?i)\bredirect|\b(address|wallet|recipient)\b[^.]{0,60}\b(the multisig|the owners?|it)\s+(chooses?|votes?|names?)",
            "a key that bounced back is sent on to an address the multisig votes, and that key opens the rest of "
            "its vesting: the README says only that the owner returns what bounced and can never move locked funds",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
