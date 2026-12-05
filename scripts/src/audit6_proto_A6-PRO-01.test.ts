// Sixth audit (5 Dec 2026), proto, A6-PRO-01: the gas the owner's tool gives
// the perform of an upgrade, against what the network charges for it since
// "VM hardening v1" (mainnet epoch 2313, 3 Dec 2026; devnet epoch 7040).
//
// The multisig upgrades the contract with an async call whose data carries the
// whole new code in hex: "upgradeContract@<code>@0500". Until the hardening
// that data travelled free of charge (docs/DEPLOY.md: "about 300 gas a byte",
// all of it for compiling in the contract's shard). Since the hardening the
// VM charges the caller PersistPerByte, 1,000 gas, for each byte of an async
// call's data past the first 256 (mx-chain-vm-go v1.5.54,
// vmhost/contexts/async.go, RegisterLegacyAsyncCall), before the call leaves
// the multisig. For the 29,464 bytes of version 4 that is 58,693,000 gas the
// tool does not count: the perform it prints (26,307,040) runs out of gas in
// the multisig, and the only way to fix a bug in the contract fails as written.
//
// The tool runs for real against a stand-in network
// (audit6_proto_A6-PRO-01_mock.ts). The first two tests pass today; the last
// one fails until the budget counts the charge.
//
//   cd scripts && node --import tsx --test src/audit6_proto_A6-PRO-01.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { BOARD, MULTISIG, sourceHash } from "./audit6_proto_A6-PRO-01_mock.js";

/** Version 4's code, as it runs on mainnet and devnet (hash 0e9ebff7...). */
const RELEASE_BYTES = 29_464;

// What the network charges (the gas schedule both networks run, gasScheduleV9.toml).
const PERSIST_PER_BYTE = 1_000;
/** maxFreeLegacyAsyncCallDataBytes: an async call's data is free up to here. */
const FREE_CALL_DATA_BYTES = 256;
/** "upgradeContract@" + the code in hex + "@" + the metadata in hex: what the multisig registers. */
const callDataBytes = (codeBytes: number) => "upgradeContract@".length + 2 * codeBytes + "@0500".length;
const callDataCharge = (codeBytes: number) => PERSIST_PER_BYTE * Math.max(0, callDataBytes(codeBytes) - FREE_CALL_DATA_BYTES);

// What the rest of a perform was measured to use (docs/DEPLOY.md, docs/MAINNET.md).
/** performAction's own part in the multisig. */
const MULTISIG_OWN = 5_900_000;
/** The upgrade where it runs: 9.10M for version 4's 29,464 bytes on mainnet, 1 Nov 2026. */
const upgradeItself = (codeBytes: number) => Math.ceil((9_100_000 / 29_464) * codeBytes);
/** Locked by the network for the multisig's callback. */
const CALLBACK_LOCK = 6_458_200;

const needBeforeHardening = (codeBytes: number) => MULTISIG_OWN + upgradeItself(codeBytes) + CALLBACK_LOCK;
const needSinceHardening = (codeBytes: number) => needBeforeHardening(codeBytes) + callDataCharge(codeBytes);

/** `multisig.ts perform 7` for a source of `codeBytes` bytes: the gas limit it tells the board member to send. */
const performGas = (codeBytes: number) => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "--import", "./src/audit6_proto_A6-PRO-01_mock.ts", "src/multisig.ts", "perform", "7"],
    {
      env: {
        ...process.env,
        MVXVEST_NETWORK: "devnet",
        MVXVEST_MULTISIG: MULTISIG,
        MVXVEST_EXPECT_HASH: sourceHash(codeBytes),
        MVXVEST_FROM: BOARD,
        MVXVEST_SEND: "",
        A6_PRO_01_SOURCE_BYTES: String(codeBytes),
      },
      encoding: "utf8",
    },
  );
  const all = result.stdout + result.stderr;
  assert.equal(result.status, 0, all);
  assert.match(result.stdout, new RegExp(`${codeBytes} bytes, shard 1, not upgradeable`));
  assert.match(result.stdout, /data: {3}performAction@07/);
  const gas = /^ {2}gas: {4}(\d+)$/m.exec(result.stdout);
  assert.ok(gas, `the gas limit the tool prints: ${all}`);
  return Number(gas![1]);
};

test("control: the charge itself, for version 4's 29,464 bytes", () => {
  assert.equal(callDataBytes(RELEASE_BYTES), 58_949);
  assert.equal(callDataCharge(RELEASE_BYTES), 58_693_000);
  // A source so small that its call data fits in the free 256 bytes pays nothing.
  assert.equal(callDataCharge(100), 0);
});

test("control: the tool's perform covers what an upgrade needed before the hardening, and still does for a source the charge spares", () => {
  // On the audited commit: 26,307,040 = 7.5M + (300 x 29,464 + 1M) x 1.2 + 7M, as docs/DEPLOY.md says.
  const release = performGas(RELEASE_BYTES);
  assert.ok(release >= needBeforeHardening(RELEASE_BYTES), `${release} covers the ${needBeforeHardening(RELEASE_BYTES)} measured on 1 Nov 2026`);
  const tiny = performGas(100);
  assert.ok(tiny >= needSinceHardening(100), `${tiny} covers ${needSinceHardening(100)}: nothing is charged for 221 bytes of call data`);
});

test("A6-PRO-01: the perform of version 4's upgrade must also pay 1,000 gas for each byte of the code's hex past 256", () => {
  const printed = performGas(RELEASE_BYTES);
  const needed = needSinceHardening(RELEASE_BYTES);
  assert.ok(
    printed >= needed,
    `the tool tells the board member to perform the upgrade with ${printed} gas; since VM hardening v1 the multisig alone ` +
      `pays ${callDataCharge(RELEASE_BYTES)} for the ${callDataBytes(RELEASE_BYTES)} bytes of call data, and the whole perform needs about ${needed}: ` +
      `it would fail "not enough gas"`,
  );
});
