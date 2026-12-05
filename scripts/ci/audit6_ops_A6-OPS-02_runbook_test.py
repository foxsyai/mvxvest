#!/usr/bin/env python3
"""Audit 6 (operations), A6-OPS-02: the runbook for a bounced payout sends it to whoever asks first.

Run: python3 scripts/ci/audit6_ops_A6-OPS-02_runbook_test.py

A payout that a wallet or a contract in another shard refuses comes back to the vesting contract, and only the
owners can send it on: `recover-surplus <token> <to>` for tokens, `recover-bounced <id> <kind> <to>` for a key.
docs/DEPLOY.md, "A stuck key or a bounced payout", is the procedure the two signers follow. It says:

  1. the holder reaches the team with the vesting's id and the transaction, in a private report or a public
     issue; "No key, seed or signature is ever needed";
  2. the events of the transaction say whose it is;
  3. the holder gives "a wallet of theirs that is not frozen for the token", and the vote sends it there.

Everything step 1 asks for is public: anyone who watches the contract sees the bounce, the vesting and the
address it was going to. Nothing in the three steps ties the person who writes to that address, and the
recipient of step 3 is by its nature another address than the one in the events. So the first stranger who
writes "that was my payout, my other wallet is erd1..." fits the procedure as well as the holder does, also as
a comment under the holder's own public issue. The owners' tool warns that the recipient differs from the
address in the events, which is true of every honest request of this kind as well.

What nobody can change: the owners decide the recipient by hand. So the runbook is the control, and this test
asserts what it must say:
  - a request, a report or a message is not proof of whose the payout is, since anyone can read a bounce;
  - the value goes to the address the events name, once that address can receive again; it goes to another
    address only after a transaction sent from the named address (for a contract: from the contract or its
    owner on chain) names that recipient. The holder sends it alone, from their own wallet. That is still no
    key, no recovery words and nothing signed at somebody's request.

TWO tests FAIL on main at ea6ca29:
  test_a_request_is_not_proof_of_whose_it_is
  test_another_recipient_needs_a_transaction_from_the_named_address
The controls pass: the runbook reads whose it is from the events, asks for no key or recovery words, and both
signers read the events alone.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEPLOY = (ROOT / "docs/DEPLOY.md").read_text()
START = "**A stuck key or a bounced payout.**"


def procedure():
    """The part of the incident runbook about a stuck key or a bounced payout, as one line."""
    match = re.search(r"^## Incident runbook\n(.*?)(?=^## |\Z)", DEPLOY, re.M | re.S)
    if not match or START not in match.group(1):
        raise AssertionError(f"the incident runbook of docs/DEPLOY.md has no part that starts with {START}")
    return " ".join(match.group(1)[match.group(1).index(START):].split())


class BouncedPayout(unittest.TestCase):
    def test_whose_it_is_comes_from_the_events(self):
        text = procedure()
        self.assertIn("Establish whose it is from the events", text)
        self.assertIn("the holder at the time of the transaction", text)

    def test_no_key_or_recovery_words_are_asked(self):
        self.assertRegex(procedure(), r"No key, seed")

    def test_the_second_signer_reads_the_events_alone(self):
        self.assertIn("The second signer reads the events alone before signing", procedure())

    def test_a_request_is_not_proof_of_whose_it_is(self):
        """FAILS (A6-OPS-02): the runbook takes the person who writes for the holder."""
        self.assertRegex(procedure(), r"(?i)\b(request|report|message|issue|comment)s?\b[^.]*\b(is|are) (not|never) proof\b|"
                                      r"\banyone can (read|see|find|watch|report)\b",
                         "the runbook must say that a request proves nothing: anyone can read a bounce and write first")

    def test_another_recipient_needs_a_transaction_from_the_named_address(self):
        """FAILS (A6-OPS-02): a wallet 'of theirs' is taken on the requester's word."""
        self.assertRegex(procedure(), r"(?i)\btransaction (that is )?(sent )?from (that|the named|the same|the holder's|its) (address|wallet)\b",
                         "the runbook must say what shows that the address in the events asks for another recipient: "
                         "a transaction sent from that address")

    def test_copy_style(self):
        text = procedure()
        self.assertNotRegex(text, r"[–—]", "no dashes")
        self.assertNotRegex(re.sub(r"`[^`]*`", "", text), r",\s+(and|or)\b", "no comma before and or or")


if __name__ == "__main__":
    unittest.main(verbosity=2)
