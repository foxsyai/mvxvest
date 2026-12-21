#!/usr/bin/env python3
"""Seventh audit, nr 24: whose word counts for a smart contract that a bounced key or payout was for.

Run: python3 scripts/ci/audit7_nr24_contract_owner_proof_test.py

The incident runbook (docs/DEPLOY.md, "A stuck key or a bounced payout") sends a key or a payout to another address
only on a transaction from the address the events name. For a smart contract it also took one "by its owner on
chain", without a condition. That owner is usually the wallet that deployed the contract. When the contract is
upgradeable the owner can replace its code, so what the contract holds is in their reach anyway. When it is not, they
have no power over it: the runbook gave a deployer the claim key of a vesting that belongs to the contract's users.

The rule must stand in the runbook and in what scripts/src/multisig.ts prints to the signers. The control passes on
66785bc; the two tests on the owner fail there.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEPLOY = (ROOT / "docs/DEPLOY.md").read_text()
TOOL = (ROOT / "scripts/src/multisig.ts").read_text()


def recipient_step():
    """Step 3 of the procedure, as one line."""
    match = re.search(r"^3\. \*\*The recipient is the address the events name,\*\*.*?(?=^4\. )", DEPLOY, re.M | re.S)
    if not match:
        raise AssertionError("docs/DEPLOY.md has no step 3 on the recipient of a bounced key or payout")
    return " ".join(match.group(0).split())


def printed_rule():
    match = re.search(r"const RECIPIENT_RULE = \[(.*?)\];", TOOL, re.S)
    if not match:
        raise AssertionError("scripts/src/multisig.ts has no RECIPIENT_RULE")
    return " ".join(match.group(1).split())


ONLY_UPGRADEABLE = r"(?i)\bowner\b[^.]*\bonly\b[^.]*\bupgradeable\b"


class ContractOwner(unittest.TestCase):
    def test_control_the_contract_itself_can_ask(self):
        self.assertRegex(recipient_step(), r"(?i)smart contract")
        self.assertRegex(printed_rule(), r"(?i)for a contract")

    def test_the_runbook_takes_an_owner_only_when_the_contract_is_upgradeable(self):
        self.assertRegex(recipient_step(), ONLY_UPGRADEABLE, "an owner who cannot replace the code has no say")
        self.assertRegex(recipient_step(), r"(?i)not upgradeable")

    def test_the_tool_prints_the_same_condition(self):
        self.assertRegex(printed_rule(), ONLY_UPGRADEABLE)


if __name__ == "__main__":
    unittest.main(verbosity=2)
