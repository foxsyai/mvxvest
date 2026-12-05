#!/usr/bin/env python3
"""Sixth audit, funds, A6-FND-01: who gets a key or a payout that bounced.

Run: python3 scripts/ci/audit6_funds_fnd_01_recovery_proof_test.py

recoverBouncedKey(id, kind, to) and recoverSurplus(token, to, [amount]) are the only two calls in the contract
whose recipient a person chooses: the owners vote `to`. A claim key the contract holds opens everything its vesting
has still to pay, so this vote is the one place where a vesting can be redirected without an upgrade.

The incident runbook (docs/DEPLOY.md, "A stuck key or a bounced payout") tells the owners how to choose `to`:
the holder writes in with the vesting's id and the transaction, the events say which address it was going to, and
then the holder gives "a wallet of theirs" that can receive. In the cases the runbook is for, a wallet frozen for
the token and a smart contract that cannot receive, that wallet is never the address the events name. Nothing says
how the owners know that whoever wrote in controls the address the events name. Everything the request needs is
public: the contract's surplus, the keys it holds, the transaction and its events. The site tells the holder to
open a public issue with the link to the transaction, so a stranger can ask first or answer in the holder's place.

The owner's tool prints the opposite rule at `sign` ("sign only if the events of the transaction that bounced
name this recipient"), which no signer can follow for a recipient the runbook itself asks for. So the signers
have two rules that disagree and neither says what turns a request into a vote.

The runbook must close this one way or the other:
- another recipient is voted only once the address the events name has asked for it on chain, in a transaction
  sent from that address (for a smart contract: sent by it or by its owner), which each signer reads alone; or
- a key or a payout only ever goes back to the address the events name.

The first test is the control and passes on ea6ca29. The second fails there and passes once the runbook says
either of the two.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEPLOY = (ROOT / "docs/DEPLOY.md").read_text()


def stuck_key_section():
    runbook = re.search(r"^## Incident runbook\n(.*?)(?=^## |\Z)", DEPLOY, re.M | re.S)
    if not runbook:
        raise AssertionError("docs/DEPLOY.md has no section called Incident runbook")
    text = " ".join(runbook.group(1).split())
    start = text.find("**A stuck key or a bounced payout.**")
    if start < 0:
        raise AssertionError("the incident runbook has no part called A stuck key or a bounced payout")
    return text[start:]


# The address the events name asks on chain: a transaction or a signed message from that address.
ON_CHAIN = (
    r"(?i)\b(transaction|message)\b[^.]{0,120}\b(sent|signed|made)?\s*(from|by|with)\s+"
    r"(that|the same|this|the named|the frozen|its)\s+(address|wallet|contract|owner)"
)
# The request alone is not enough: the requester proves that they control that address.
PROVES_CONTROL = r"(?i)\b(proof|proves?|proved|proving|shows?|shown)\b[^.]{0,160}\bcontrols?\b"
# Or the strict rule: nothing ever goes to another address than the one the events name.
ONLY_BACK = r"(?i)\bonly\b[^.]{0,80}\b(to|back to)\s+the\s+address\s+(that\s+)?the\s+events\s+name"


class RecoveryRecipient(unittest.TestCase):
    def test_control_the_events_say_whose_it_is_and_two_signers_vote(self):
        text = stuck_key_section()
        self.assertRegex(text, r"Establish whose it is from the events")
        self.assertIn("propose recover-bounced", text)
        self.assertIn("propose recover-surplus", text)
        self.assertRegex(text, r"The second signer reads the events alone")

    def test_a_request_alone_never_moves_a_key_or_a_payout_to_another_address(self):
        text = stuck_key_section()
        with_proof = re.search(PROVES_CONTROL, text) and re.search(ON_CHAIN, text)
        only_back = re.search(ONLY_BACK, text)
        self.assertTrue(
            with_proof or only_back,
            "the runbook lets the requester name another wallet (step 3) and never says how the owners know that the "
            "requester controls the address the events name: it must ask for a transaction from that address, read "
            "by each signer alone, or send a key or a payout only back to the address the events name",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
