#!/usr/bin/env python3
"""Sixth audit, funds, A6-FND-04: a proposal nobody carries out stays one signature from being carried out.

Run: python3 scripts/ci/audit6_funds_fnd_04_stale_proposal_test.py

In the owners' multisig a proposal counts as its proposer's signature (docs/DEPLOY.md says so) and it never lapses.
With a quorum of 2 of 3, a proposal that the second signer declined is carried out by the third signer alone, at any
later time: a recovery of a bounced key to an address that turned out not to be its holder's, an upgrade to a source
that was replaced. The multisig discards an action only when it carries no valid signature, so the proposer has to
unsign first. Shown on the Go VM with the multisig's own code: ten years after the second signer declined, the third
signer signed and performed a recoverBouncedKey alone, and the address claimed the whole vesting.

docs/DEPLOY.md tells the signers how to propose, sign and perform. The incident runbook says "The second signer reads
the events alone before signing", which is the moment a proposal is declined, and says nothing about what happens to
it then. Nothing in the guide says that a proposal which will not be carried out is unsigned and discarded, or that
it otherwise stays pending for good.

The first test is the control and passes on ea6ca29. The other two fail there.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEPLOY = (ROOT / "docs/DEPLOY.md").read_text()


def section(title):
    match = re.search(rf"^## {re.escape(title)}[^\n]*\n(.*?)(?=^## |\Z)", DEPLOY, re.M | re.S)
    if not match:
        raise AssertionError(f"docs/DEPLOY.md has no section whose title starts with {title}")
    return " ".join(match.group(1).split())


# A sentence that ties a proposal which is not carried out to discarding it, in either order.
NOT_CARRIED_OUT = (
    r"(declin\w*|refus\w*|reject\w*|abandon\w*|withdr\w*|dropped|no\s+longer\s+wanted"
    r"|not\s+(be\s+|to\s+be\s+)?(carried\s+out|performed|signed)|does\s+not\s+sign)"
)
RULE = rf"(?i)\b{NOT_CARRIED_OUT}\b[^.]{{0,240}}\bdiscard|\bdiscard\w*\b[^.]{{0,240}}\b{NOT_CARRIED_OUT}\b"
# Why: it stays one signature away, with no end date.
STAYS = (
    r"(?i)\b(stays?|remains?|is\s+left|kept)\s+(pending|open|signed|valid)\b"
    r"|\bnever\s+(lapses?|expires?)\b"
    r"|\bone\s+(more\s+|other\s+)?(signer|signature|member)\b[^.]{0,120}\b(carr(y|ies)\s+it\s+out|performs?\s+it|is\s+enough|suffices)"
)


class StaleProposal(unittest.TestCase):
    def test_control_the_guide_says_a_proposal_is_its_proposers_signature(self):
        text = section("Owner actions through the multisig")
        self.assertRegex(text, r"`propose`, which also counts as the proposer's signature")
        self.assertRegex(text, r"`sign` by a second member")
        self.assertRegex(text, r"`perform` by any member")

    def test_the_guide_says_a_proposal_that_is_not_carried_out_is_discarded(self):
        text = section("Owner actions through the multisig") + " " + section("Incident runbook")
        self.assertRegex(
            text,
            RULE,
            "nothing tells the signers to discard a proposal that will not be carried out: it keeps its proposer's "
            "signature and one more signer carries it out at any later time",
        )
        self.assertRegex(text, r"(?i)\bunsign", "the multisig discards an action only once its signers have unsigned it")

    def test_the_guide_says_why_a_pending_proposal_never_lapses(self):
        text = section("Owner actions through the multisig") + " " + section("Incident runbook")
        self.assertRegex(
            text,
            STAYS,
            "nothing says that a pending proposal stays signed with no end date, so that one more signer is enough",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
