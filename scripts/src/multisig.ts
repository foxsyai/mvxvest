// Owner actions on mvxvest through its multisig: the legacy mx-contracts-rs
// multisig that mvxsafe deploys (the mainnet owner erd1...ul78u3 runs exactly
// that code, hash f5658529...). mvxsafe.io proposes contract calls and upgrades
// too (docs/DEPLOY.md); this builds the same owner actions from a terminal.
//
//   pnpm tsx src/multisig.ts status
//   pnpm tsx src/multisig.ts propose pause | unpause | fee <egld> | tokenfee <bps> | claimfees
//                                   | display <Claim|Cancel> <png url> <svg url>
//                                   | recover-bounced <id> <Claim|Cancel> <erd1 to>
//                                   | recover-surplus <token> <erd1 to> <amount> [again] [unread]
//                                   | stamping <on|off>
//   pnpm tsx src/multisig.ts propose-upgrade <erd1 source>
//   pnpm tsx src/multisig.ts sign <id> [again] | perform <id> [again] [unread] | unsign <id> | discard <id>
//   pnpm tsx src/multisig.ts stage          (devnet: deploy the upgrade's source)
//
// A proposal counts as its proposer's signature and never lapses: one that
// will not be carried out is unsigned by each member who signed it, then
// discarded (sixth audit, A6-FND-04). `status` lists every pending action.
//
// A recover-surplus that may have been sent already is refused: the same
// bounced payout would go out twice, the second time out of another holder's.
// That is one with the amount or the recipient of a payout of the token
// already sent or still pending, or where either names no amount. The tool
// cannot know which bounced transaction an earlier payout answered: it lists
// them all, and `again` at the end of propose, sign and perform is each
// signer's word that this is a second one. When the earlier payouts cannot be
// read, propose and perform refuse and sign warns; `unread` at the end is the
// word of a signer who read them elsewhere (eighth audit, nr 32).
//
// The tool works only through the multisig that owns the vesting contract: it
// reads the contract's owner from the chain and refuses any other multisig
// (sixth audit, A6-FRK-04). On mainnet the contract is MAINNET_CONTRACT in
// lib.ts, the one place a copy of mvxvest names its own (README.md, "Running
// your own copy").
//
// Environment: MVXVEST_NETWORK, MVXVEST_MULTISIG (the owner multisig),
// MVXVEST_FROM (the board member who sends it: its gas is simulated with its
// guardian, if any). Each command prints the transaction to send from that
// member's wallet: to the multisig, 0 EGLD, the data and the gas limit.
// On devnet MVXVEST_SEND=<owner|holder> signs it with that devnet key and sends
// it (the rehearsal in docs/DEPLOY.md). Mainnet is never signed here.
//
// An upgrade's source is a copy of the new build deployed IN THE MULTISIG'S
// SHARD (performAction reads its code there) by any wallet. Set
// MVXVEST_EXPECT_HASH to the release's code hash (the reproducible build's):
// propose-upgrade, sign and perform refuse a source with another hash, an
// upgradeable source or one in another shard.
//
// Nothing is signed blind (second audit, red team H1/M1): `status`, `sign`
// and `perform` decode each pending action and say it in words, and `sign`
// and `perform` refuse anything but one of mvxvest's owner calls or an
// upgrade of mvxvest from the release's source with metadata 0500. Use
// mvxsafe.io for the multisig's other actions. Fees take strict values:
// `fee 0.1` (EGLD), `tokenfee 10` (basis points: 10 = 0.1%).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Transaction, TransactionComputer } from "@multiversx/sdk-core";
import { blake2b } from "@noble/hashes/blake2b";
import { MAINNET_CONTRACT, OWN_COPY_HINT, ROOT, abi, api, contractAddress, entrypoint, network, onNetwork, send, signer } from "./lib.js";

const multisigAddress = process.env.MVXVEST_MULTISIG ?? "";
if (!Address.isValid(multisigAddress)) throw new Error("Set MVXVEST_MULTISIG to the owner multisig's address.");
const multisig = Address.newFromBech32(multisigAddress);
const chainID = network() === "mainnet" ? "1" : network() === "devnet" ? "D" : "T";
const [command, ...rest] = process.argv.slice(2);
/** The signer's words on a payout: see earlierPayouts. */
const again = rest.includes("again");
const unread = rest.includes("unread");

/** Upgradeable and readable, not payable: what mvxvest was deployed with. */
const CODE_METADATA = "0500";
/**
 * What the call performAction makes needs on our contract, measured (devnet
 * rehearsal and the mainnet launch: pause 3.78M, setKeyDisplay 5.06M) times
 * ~1.2. An upgrade's need depends on the source's size: see upgradeNeed.
 */
const INNER_GAS: Record<string, bigint> = {
  pauseCreation: 4_600_000n,
  unpauseCreation: 4_600_000n,
  setFee: 4_600_000n,
  setTokenFee: 4_600_000n,
  claimFees: 6_000_000n,
  setKeyDisplay: 6_100_000n,
  recoverBouncedKey: 10_000_000n,
  recoverSurplus: 10_000_000n,
  // Version 3: a storage write and an event, like a pause.
  setKeyStamping: 4_600_000n,
};
/** The fewest and the most arguments each takes (the ABI's; setKeyDisplay's URIs are variadic). */
const ARGUMENTS: Record<string, [number, number]> = {
  pauseCreation: [0, 0],
  unpauseCreation: [0, 0],
  setFee: [1, 1],
  setTokenFee: [1, 1],
  claimFees: [0, 0],
  setKeyDisplay: [2, Infinity],
  recoverBouncedKey: [3, 3],
  recoverSurplus: [2, 3],
  setKeyStamping: [1, 1],
};
/** The contract's caps (contracts/vesting/src/admin.rs): 1 EGLD a vesting, 200 basis points. */
const FEE_CAP = 10n ** 18n;
const TOKEN_FEE_CAP = 200n;
/** A token the contract could hold: EGLD, or a ticker and its six hex characters. */
const TOKEN_IDENTIFIER = /^EGLD(-000000)?$|^[A-Z0-9]{3,10}-[0-9a-f]{6}$/;
/**
 * An upgrade from source compiles the new code in the contract's shard, at
 * about 300 gas a byte, and runs its `upgrade` (which does nothing in
 * mvxvest): measured by mvxsafe on devnet, 13 Oct 2026, 8,264,045 for the
 * 26,540-byte release. Plus a fifth. (The 106M first assumed worked and was
 * about ten times the need.)
 */
const upgradeNeed = (codeBytes: number) => ((300n * BigInt(codeBytes) + 1_000_000n) * 12n) / 10n;
/**
 * What the multisig itself pays for the data of the call it makes, since the
 * network's "VM hardening v1" (mainnet epoch 2313, 3 Dec 2026; devnet epoch
 * 7040): 1,000 gas (PersistPerByte) for each byte of an async call's data past
 * the first 256 (maxFreeLegacyAsyncCallDataBytes), charged in the multisig's
 * shard before the call leaves (mx-chain-vm-go v1.5.54, RegisterLegacyAsyncCall).
 * An upgrade's data is "upgradeContract@<code in hex>@0500": 58,949 bytes and
 * 58,693,000 gas for version 4's 29,464 bytes (sixth audit, A6-PRO-01).
 * Without it the perform fails "not enough gas" in the multisig; that failure
 * reverts the whole transaction and keeps the action.
 */
const PERSIST_PER_BYTE = 1_000n;
const FREE_CALL_DATA_BYTES = 256;
const callDataCharge = (dataBytes: number) => PERSIST_PER_BYTE * BigInt(Math.max(0, dataBytes - FREE_CALL_DATA_BYTES));
/** "upgradeContract@" + the code in hex + "@0500": the data of an upgrade's call. */
const upgradeDataBytes = (codeBytes: number) => "upgradeContract@".length + 2 * codeBytes + `@${CODE_METADATA}`.length;
/** "endpoint@arg@arg", each argument in hex: the data of an owner call. */
const callDataBytes = (endpoint: Buffer, args: Buffer[]) => endpoint.length + args.reduce((sum, arg) => sum + 1 + 2 * arg.length, 0);
/**
 * Locked by the network for the multisig's callback when a call leaves its
 * shard: callbacks came back with 6,458,200 on devnet, and a token transfer
 * performed with only 5M for it ran out (mvxsafe's rehearsal, 13 Oct 2026).
 * Without enough, the call fails in the contract's shard and the action is
 * used up (an unpause with 8M forwarded failed "not enough gas").
 */
const CALLBACK_GAS = 7_000_000n;
// Mainnet was performed with a 118.5M floor for an upgrade until one had been
// measured there (Sebastian, 14 Oct 2026). The version 2 upgrade measured the
// same as devnet (upgrade 8.50M, callback 3.39M: MAINNET.md), so the budget
// below applies on mainnet too.
/** performAction's own part: 5.9M measured in the devnet rehearsal, x1.27. */
const PERFORM_OWN_GAS = BigInt(process.env.MVXVEST_PERFORM_OWN_GAS ?? "7500000");

const hex = (text: string) => Buffer.from(text).toString("hex");
const u32 = (n: number) => (n === 0 ? "" : n.toString(16).padStart(n.toString(16).length + (n.toString(16).length % 2), "0"));

/** The vesting contract's own encoding of a call: "fn@arg@arg", split. */
async function innerCall(fn: string, args: unknown[]): Promise<string[]> {
  const factory = entrypoint().createSmartContractTransactionsFactory(abi());
  const tx = await factory.createTransactionForExecute(multisig, {
    contract: contractAddress(),
    function: fn,
    arguments: args,
    gasLimit: 1n,
  });
  return Buffer.from(tx.data).toString().split("@");
}

/**
 * The vesting contract this tool means: contractAddress(). On mainnet a state
 * file that disagrees gives MAINNET_CONTRACT with the reason it is refused, so
 * the action is still said in words.
 */
function vestingContract(): { address: string; problems: string[] } {
  try {
    return { address: contractAddress().toBech32(), problems: [] };
  } catch (failure) {
    if (network() !== "mainnet") throw failure;
    return { address: MAINNET_CONTRACT, problems: [(failure as Error).message] };
  }
}

/** The contract's owner as the chain states it; undefined when it cannot be read. */
async function ownerOf(contract: string): Promise<string | undefined> {
  const response = await fetch(`${api()}/accounts/${contract}`);
  if (!response.ok) return undefined;
  const owner = ((await response.json()) as { ownerAddress?: unknown }).ownerAddress;
  return typeof owner === "string" && Address.isValid(owner) ? owner : undefined;
}

/**
 * Whether MVXVEST_MULTISIG owns the vesting contract, read from the chain
 * (sixth audit, A6-FRK-04): an owner call through any other multisig is
 * refused by the contract after two signatures. The contract the signers
 * meant is left as it was.
 */
async function ownerProblems(contract: string): Promise<string[]> {
  const owner = await ownerOf(contract);
  if (!owner) return [`the owner of the vesting contract ${contract} could not be read from the chain; try again`];
  if (owner === multisig.toBech32()) return [];
  return [
    `the vesting contract ${contract} is owned by ${owner}, not by the multisig ${multisig.toBech32()}: set MVXVEST_MULTISIG to its owner. ${OWN_COPY_HINT}`,
  ];
}

/**
 * Who may receive a bounced key or payout (sixth audit, A6-FND-01, A6-RED-02):
 * printed by `propose`, `sign` and `perform` of a recovery, as the runbook says it.
 */
const RECIPIENT_RULE = [
  "  the recipient is the address the events of the transaction that bounced name, once it can receive",
  "  another recipient only with proof from that address: a transaction it sent",
  "  (for a contract: sent by the contract; one from its owner counts only when the contract is upgradeable, read on the explorer)",
  "  that names the vesting and this recipient, which each signer reads on the explorer alone; a request or a message is never proof",
  "  nobody is ever asked for recovery words or keys",
];

async function proposal(): Promise<{ data: string; perform?: { kind: string; need: bigint; dataBytes: number } }> {
  if (command === "propose" || command === "propose-upgrade") {
    // Only the contract's owner can carry out an owner call (sixth audit, A6-FRK-04).
    const problems = await ownerProblems(contractAddress().toBech32());
    if (problems.length) throw new Error(`Not proposed:\n  - ${problems.join("\n  - ")}`);
  }
  if (command === "propose") {
    const [action, ...a] = rest;
    const kind = (k: string) => {
      if (k !== "Claim" && k !== "Cancel") throw new Error(`Kind is Claim or Cancel, not ${k}`);
      return k;
    };
    const calls: Record<string, () => [string, unknown[]]> = {
      pause: () => ["pauseCreation", []],
      unpause: () => ["unpauseCreation", []],
      fee: () => ["setFee", [feeUnits(a[0])]],
      // Version 2: basis points of each vesting's total (10 = 0.1%, 100 = 1%,
      // at most 200). Whole numbers only: "0.1" would be encoded as 0.
      tokenfee: () => ["setTokenFee", [basisPoints(a[0])]],
      claimfees: () => ["claimFees", []],
      // Version 3: whether claims stamp the keys they return (on unless turned off).
      stamping: () => ["setKeyStamping", [onOff(a[0])]],
      display: () => ["setKeyDisplay", [kind(a[0]), "", a[1], a[2]]],
      "recover-bounced": () => ["recoverBouncedKey", [BigInt(a[0]), kind(a[1]), Address.newFromBech32(a[2])]],
      // Version 2: an amount in the token's smallest units. The contract also takes none ("all of
      // it"), but the surplus is every bounced payout of the token, whoever it was for, so this tool
      // always names the amount the events show (sixth audit, A6-RED-03).
      "recover-surplus": () => {
        if (a[2] === undefined) {
          throw new Error(
            "Give the amount, in the token's smallest units, that the events of the transaction that bounced show: " +
              "without one recoverSurplus sends the whole surplus, every bounced payout of the token, whoever it was for.",
          );
        }
        return ["recoverSurplus", [tokenOf(Buffer.from(a[0])).toString(), Address.newFromBech32(a[1]), wholeNumber(a[2], "amount")]];
      },
    };
    const make = calls[action];
    if (!make) throw new Error(`Unknown action ${action}: one of ${Object.keys(calls).join(", ")}`);
    const [fn, args] = make();
    console.log(`propose: ${fn}(${args.map((arg) => (arg instanceof Address ? arg.toBech32() : String(arg))).join(", ")})${fn === "setTokenFee" ? ` = ${Number(args[0]) / 100}% of each vesting` : ""}`);
    if (fn === "recoverBouncedKey" || fn === "recoverSurplus") for (const line of RECIPIENT_RULE) console.log(line);
    const [name, ...encoded] = await innerCall(fn, args);
    if (fn === "recoverSurplus") {
      const earlier = await earlierPayouts(encoded.map((arg) => Buffer.from(arg, "hex")));
      for (const line of earlier.lines) console.log(line);
      if (earlier.problems.length) throw new Error(`Not proposed:\n  - ${earlier.problems.join("\n  - ")}`);
    }
    // proposeAsyncCall(to, egld_amount, function_and_arguments...)
    return { data: ["proposeAsyncCall", contractAddress().toHex(), "", hex(name), ...encoded].join("@") };
  }
  if (command === "propose-upgrade") {
    const source = Address.newFromBech32(rest[0] ?? "");
    // The source is checked before anything is proposed, on every network.
    const facts = await sourceFacts(source.toBech32());
    console.log(describeSource(facts));
    const problems = await sourceProblems(facts);
    if (problems.length) throw new Error(`Not proposed:\n  - ${problems.join("\n  - ")}`);
    // proposeSCUpgradeFromSource(sc_address, amount, source, code_metadata, args...)
    return { data: ["proposeSCUpgradeFromSource", contractAddress().toHex(), "", source.toHex(), CODE_METADATA].join("@") };
  }
  const id = Number(rest[0]);
  if (!Number.isInteger(id) || id < 1) throw new Error("Give the action id.");
  if (command !== "sign" && command !== "perform" && command !== "unsign" && command !== "discard") throw new Error(`Unknown command ${command}`);
  // Never a blind signature: what is signed or performed is read from the
  // chain, said in words and checked first (second audit, red team H1, M1).
  const inspection = await inspectAction(id);
  for (const line of inspection.lines) console.log(line);
  // Taking a signature back or discarding is always allowed: it is how a
  // proposal that will not be carried out is withdrawn (sixth audit, A6-FND-04).
  if (command === "unsign" || command === "discard") {
    for (const problem of inspection.problems) console.log(`  note: ${problem}`);
    if (command === "unsign") return { data: `unsign@${u32(id)}` };
    // The multisig refuses to discard an action that still carries a valid
    // signature ("cannot discard action with valid signatures").
    const [count] = await query("getActionValidSignerCount", [u32(id).padStart(2, "0")]);
    if (count === undefined || count === null) throw new Error(`The signatures of action ${id} could not be read; try again.`);
    const signatures = num(count);
    if (signatures > 0n) {
      throw new Error(
        `Action ${id} still carries ${signatures} valid signature(s), its proposer's included: the multisig refuses to discard it. ` +
          `Each member who signed it runs \`unsign ${id}\` first, then \`discard ${id}\`.`,
      );
    }
    return { data: `discardAction@${u32(id)}` };
  }
  inspection.problems.push(...(await ownerProblems(vestingContract().address)));
  if (inspection.problems.length) {
    throw new Error(`REFUSED, do not ${command} action ${id}:\n  - ${inspection.problems.join("\n  - ")}`);
  }
  if (command === "sign") return { data: `sign@${u32(id)}` };
  return { data: `performAction@${u32(id)}`, perform: inspection };
}

/**
 * A view's answer. A read that fails throws: taken for an empty answer, it
 * would say "nothing pending" (eighth audit, nr 31). An ok without data is an
 * empty answer, as in the SDK (SmartContractQueryResponse).
 */
const query = async (funcName: string, args: string[] = [], scAddress = multisig) => {
  const response = await fetch(`${api()}/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scAddress: scAddress.toBech32(), funcName, args }),
  });
  const answer = response.ok ? ((await response.json()) as { returnData?: string[] | null; returnCode?: string }) : {};
  if (answer.returnCode === undefined ? !answer.returnData : answer.returnCode !== "ok") {
    throw new Error(`${funcName} could not be read (${answer.returnCode ?? `HTTP ${response.status}`}); try again`);
  }
  return answer.returnData ?? [];
};
/** For what says itself that it could not be read: a failed read gives no value. */
const queryOrNone = (...asked: Parameters<typeof query>) => query(...asked).catch((): string[] => []);
/** A number the multisig always gives (0 comes as an empty value): no value at all is a failed read, never 0. */
const numberOf = async (funcName: string, args: string[] = []) => {
  const [value] = await query(funcName, args);
  if (value === undefined || value === null) throw new Error(`${funcName} could not be read; try again`);
  return num(value);
};
const num = (b64?: string) => BigInt(`0x${Buffer.from(b64 ?? "", "base64").toString("hex") || "0"}`);

const readNested = (bytes: Buffer, at: number) => {
  const length = bytes.readUInt32BE(at);
  // Cut short, subarray would hand back less without a word.
  if (at + 4 + length > bytes.length) throw new Error("the data ends early");
  return { value: bytes.subarray(at + 4, at + 4 + length), next: at + 4 + length };
};
const bigOf = (bytes: Buffer) => (bytes.length ? BigInt(`0x${bytes.toString("hex")}`) : 0n);
const bech32Of = (bytes: Buffer) => Address.newFromHex(bytes.toString("hex")).toBech32();

/** "0.1" EGLD as base units, exactly (no floating point). */
function egldUnits(text: string | undefined): bigint {
  const match = /^(\d+)(?:\.(\d{1,18}))?$/.exec(text ?? "");
  if (!match) throw new Error(`"${text}" is not an amount of EGLD (for example 0.1).`);
  return BigInt(match[1]) * 10n ** 18n + BigInt((match[2] ?? "").padEnd(18, "0"));
}
function onOff(text: string | undefined): boolean {
  if (text !== "on" && text !== "off") throw new Error(`Stamping is on or off, not "${text}".`);
  return text === "on";
}
function feeUnits(text: string | undefined): bigint {
  const units = egldUnits(text);
  if (units > FEE_CAP) throw new Error(`${egldText(units)} is above the contract's cap of 1 EGLD.`);
  return units;
}
function wholeNumber(text: string | undefined, what: string): bigint {
  if (!/^\d+$/.test(text ?? "")) throw new Error(`The ${what} "${text}" must be a whole number of the token's smallest units.`);
  return BigInt(text!);
}
function basisPoints(text: string | undefined): number {
  if (!/^\d+$/.test(text ?? "")) {
    throw new Error(`"${text}" is not a number of basis points: 10 is 0.1%, 100 is 1% (whole numbers only).`);
  }
  const bps = Number(text);
  if (bps > 200) throw new Error(`${bps} basis points is ${bps / 100}%, above the contract's cap of 2% (200).`);
  return bps;
}
const egldText = (units: bigint) => {
  const whole = units / 10n ** 18n;
  const fraction = (units % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""} EGLD`;
};

/**
 * Raw bytes from an action, for the terminal. Whoever proposed the action wrote
 * them, so a carriage return or an escape in them could forge what a second
 * signer reads (fifth audit, OPS-2): anything but plain ASCII is shown as \xNN.
 * So is a quote: describeArgs puts arguments between quotes, and one inside
 * would read as the end of an argument (eighth audit, nr 13).
 */
const printable = (bytes: Buffer) =>
  [...bytes].map((b) => (b >= 0x20 && b < 0x7f && b !== 0x5c && b !== 0x22 ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, "0")}`)).join("");

/**
 * The token the contract takes an argument for: an empty one and the old
 * "EGLD" are EGLD-000000 (TokenId::new_backwards_compatible, multiversx-sc
 * 0.65.1). Compared and shown only this way.
 */
const tokenOf = (arg: Buffer) => (arg.length === 0 || arg.toString("latin1") === "EGLD" ? Buffer.from("EGLD-000000") : arg);

/** The arguments of an mvxvest owner call, in words. */
function describeArgs(endpoint: string, args: Buffer[]): string {
  const kind = (b?: Buffer) => (bigOf(b ?? Buffer.alloc(0)) === 0n ? "Claim" : "Cancel");
  switch (endpoint) {
    case "setFee":
      return egldText(bigOf(args[0] ?? Buffer.alloc(0)));
    case "setTokenFee": {
      const bps = Number(bigOf(args[0] ?? Buffer.alloc(0)));
      return `${bps} = ${bps / 100}% of each vesting`;
    }
    case "recoverSurplus":
      return [
        args[0] && printable(tokenOf(args[0])),
        args[1]?.length === 32 ? bech32Of(args[1]) : `?${args[1]?.toString("hex")}`,
        ...(args[2] ? [`${bigOf(args[2])} units`] : ["all of it"]),
      ].join(", ");
    case "recoverBouncedKey":
      return `vesting ${bigOf(args[0] ?? Buffer.alloc(0))}, ${kind(args[1])} key, to ${args[2]?.length === 32 ? bech32Of(args[2]) : "?"}`;
    case "setKeyDisplay":
      return [kind(args[0]), ...args.slice(1).map((b) => `"${printable(b)}"`)].join(", ");
    case "setKeyStamping":
      return bigOf(args[0] ?? Buffer.alloc(0)) === 0n ? "off" : "on";
    default:
      return args.map((b) => `0x${b.toString("hex").slice(0, 40)}${b.length > 20 ? "…" : ""}`).join(", ");
  }
}

/**
 * What the contract would refuse in an owner call, found before two
 * signatures are spent on it: a failed perform uses the action up (fourth
 * audit, OPS-2).
 */
function argumentProblems(endpoint: string, args: Buffer[], mvxvest: string): string[] {
  const [least, most] = Object.hasOwn(ARGUMENTS, endpoint) ? ARGUMENTS[endpoint] : [0, 0];
  if (args.length < least || args.length > most) {
    const takes = least === most ? `${least}` : most === Infinity ? `at least ${least}` : `${least} or ${most}`;
    return [`${printable(Buffer.from(endpoint, "latin1"))} takes ${takes} argument(s), not ${args.length}: the contract would refuse it and the action would be used up`];
  }
  const problems: string[] = [];
  const refused = (what: string) => problems.push(`${what}: the contract would refuse it and the action would be used up`);
  // What the contract decodes, on the Go VM (1 Nov 2026): a KeyKind is a number
  // of any length, so 00 and 0001 pass; a bool is at most one byte.
  const isKind = (b: Buffer) => bigOf(b) <= 1n;
  const isBool = (b: Buffer) => b.length <= 1 && bigOf(b) <= 1n;
  if (endpoint === "setFee" && bigOf(args[0]) > FEE_CAP) refused(`${egldText(bigOf(args[0]))} is above the cap of 1 EGLD`);
  if (endpoint === "setTokenFee" && bigOf(args[0]) > TOKEN_FEE_CAP) refused(`${bigOf(args[0])} basis points is above the cap of 200 (2%)`);
  if ((endpoint === "setKeyDisplay" && !isKind(args[0])) || (endpoint === "recoverBouncedKey" && !isKind(args[1]))) {
    refused("the key kind is neither Claim (0) nor Cancel (1)");
  }
  if (endpoint === "recoverBouncedKey" && args[0].length > 8) refused("the vesting id is longer than a u64");
  if (endpoint === "setKeyStamping" && !isBool(args[0])) refused("the value is not a bool (on 1, off 0)");
  if (endpoint === "recoverSurplus" && !TOKEN_IDENTIFIER.test(args[0].toString("latin1"))) refused("the token is not a token identifier");
  if (endpoint === "recoverSurplus" && args[2] && bigOf(args[2]) === 0n) refused("the amount is 0");
  const recipient = endpoint === "recoverBouncedKey" ? args[2] : endpoint === "recoverSurplus" ? args[1] : undefined;
  if (recipient) {
    // require_valid_recipient in contracts/vesting/src/claim.rs (fifth audit, OPS-1).
    if (recipient.length !== 32) refused("the recipient is not an address");
    else if (bigOf(recipient) === 0n) refused("the recipient is the zero address");
    else if (bech32Of(recipient) === mvxvest) refused("the recipient is the vesting contract itself");
  }
  return problems;
}

interface Payout {
  /** Undefined: no amount named, so the whole surplus. */
  amount?: bigint;
  to: string;
  where: string;
}

/**
 * The payouts of `token` that recoverSurplus sent, from the contract's
 * surplusRecovered(token, to; amount) events. Read as the site reads its
 * history (dapp/src/chain/reads.ts): one topic as the filter, in any position,
 * topics and data in hex, 100 at a time to the end. An answer in another shape
 * throws: skipped, it would read as "none".
 */
async function* sentPayouts(token: Buffer): AsyncGenerator<Payout> {
  const name = hex("surplusRecovered");
  for (let from = 0; from < 10_000; from += 100) {
    const response = await fetch(`${api()}/events?address=${contractAddress().toBech32()}&topics=${name}&from=${from}&size=100`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const events = (await response.json()) as { topics?: string[]; data?: string | string[]; txHash?: string }[];
    if (!Array.isArray(events)) throw new Error("the answer is not a list");
    for (const { topics, data, txHash } of events) {
      if (!Array.isArray(topics) || !topics.includes(name)) throw new Error("an event is not what this tool knows");
      if (topics[0] !== name || !tokenOf(Buffer.from(topics[1] ?? "", "hex")).equals(token)) continue;
      const amount = String(Array.isArray(data) ? data[0] : data);
      if (!/^([0-9a-f]{2})+$/.test(amount) || !/^[0-9a-f]{64}$/.test(topics[2] ?? "")) throw new Error("an event is not what this tool knows");
      yield { amount: BigInt(`0x${amount}`), to: Address.newFromHex(topics[2]).toBech32(), where: `sent in transaction ${txHash}` };
    }
    if (events.length < 100) return;
  }
  throw new Error("there are more events than the API gives");
}

/**
 * The payouts of `token` that wait in the multisig's other pending actions:
 * calls of the contract, asynchronous (6) or a transfer-execute (5), which hold
 * the same fields. The other kinds of its Action enum (none, board, quorum,
 * deploy, upgrade) call no endpoint. An action of a kind it does not have, or
 * one not read to its end, throws: skipped, it would read as "none".
 */
async function* proposedPayouts(token: Buffer, ownId?: number): AsyncGenerator<Payout> {
  const last = Number(await numberOf("getActionLastIndex"));
  for (let id = 1; id <= last; id++) {
    if (id === ownId) continue;
    const [data] = await query("getActionData", [u32(id).padStart(2, "0")]);
    const bytes = Buffer.from(data ?? "", "base64");
    if (bytes[0] > 8) throw new Error(`action #${id} is of a kind this tool does not know`);
    if (bytes[0] !== 5 && bytes[0] !== 6) continue;
    const { to, endpoint, args, end } = decodeCall(bytes);
    if (end !== bytes.length) throw new Error(`action #${id} holds bytes this tool does not understand`);
    if (to !== contractAddress().toBech32() || endpoint.toString("latin1") !== "recoverSurplus" || !args[0] || !tokenOf(args[0]).equals(token)) continue;
    yield { amount: args[2] && bigOf(args[2]), to: args[1]?.length === 32 ? bech32Of(args[1]) : "?", where: `pending as action #${id}` };
  }
}

/**
 * Whether the payout recoverSurplus(...args) may have been sent or proposed
 * already (eighth audit, nr 32). The contract keeps one surplus per token and
 * no record of which bounced payout was sent on, so a second request for the
 * same one is paid out of another holder's. The amount gives it away whoever
 * receives it (the second request can name another address), the recipient
 * whatever the amount (a payout can go out in parts). Two payouts can also be
 * alike by right, so the signer decides, with `again`. A failed read stops
 * what makes the payout, unless the signer says `unread`; a signature alone
 * sends nothing, so `sign` only warns.
 */
async function earlierPayouts(args: Buffer[], ownId?: number): Promise<{ lines: string[]; problems: string[] }> {
  const token = tokenOf(args[0]);
  const shown = printable(token);
  const to = bech32Of(args[1]);
  const amount = args[2] && bigOf(args[2]);
  const lines: string[] = [];
  const problems: string[] = [];
  const alike: string[] = [];
  const look = async (payouts: AsyncGenerator<Payout>, none: string, failed: string) => {
    let found = false;
    try {
      for await (const payout of payouts) {
        found = true;
        lines.push(`  earlier payout: ${payout.amount === undefined ? "the whole surplus" : `${payout.amount} units`} of ${shown} to ${payout.to}, ${payout.where}`);
        const why = [
          ...(amount === undefined || payout.amount === undefined ? ["one of them names no amount"] : payout.amount === amount ? ["the same amount"] : []),
          ...(payout.to === to ? ["the same recipient"] : []),
        ];
        if (why.length) alike.push(`${payout.where} (${why.join(", ")})`);
      }
      if (!found) lines.push(`  ${none}`);
    } catch (failure) {
      const what = `${failed} (${(failure as Error).message})`;
      if (!unread && (command === "propose" || command === "perform")) {
        problems.push(`${what}. Try again; a signer who has read them there adds the word "unread" at the end of the command ("again" does not cover this)`);
      } else lines.push(`  WARNING: ${what}${command === "sign" ? '; perform refuses until they are read, or with the word "unread"' : ""}`);
    }
  };
  await look(
    sentPayouts(token),
    `no earlier payout of ${shown} in the contract's events`,
    `the payouts of ${shown} already sent could not be read, so this one may have gone out: read the contract's surplusRecovered events on the explorer and docs/MAINNET.md`,
  );
  await look(
    proposedPayouts(token, ownId),
    `no other pending proposal pays out ${shown}`,
    "the multisig's pending proposals could not be read, so this payout may be waiting in one: read them in mvxsafe.io",
  );
  if (alike.length) {
    const what = `an earlier payout of ${shown} may be this same one: ${alike.join("; ")}`;
    if (again) lines.push(`  WARNING: ${what}. "again" says that this is a second one`);
    else {
      problems.push(
        `${what}. Sent twice, the second comes out of another holder's bounced payout. ` +
          "It is a second one only if the events of another transaction that bounced show it, or if the earlier one came back too: " +
          'each signer reads that alone and then adds the word "again" at the end of the command (propose, sign and perform)',
      );
    }
  }
  return { lines, problems };
}

/**
 * How much a recoverSurplus comes out of, and whether the contract would pay it
 * (ERR_NO_SURPLUS, ERR_ABOVE_SURPLUS in claim.rs): "all of it" can be dust or a
 * treasury, and a failed perform uses the action up (fifth audit, VSD-08). A
 * surplus of 0 answers an empty value; a read that fails answers none.
 */
async function surplusFacts(args: Buffer[], id: number): Promise<{ lines: string[]; problems: string[] }> {
  const token = printable(tokenOf(args[0]));
  const [surplus] = await queryOrNone("getSurplus", [args[0].toString("hex")], contractAddress());
  if (surplus === undefined || surplus === null) return { lines: [], problems: [`the surplus of ${token} could not be read; try again`] };
  const units = num(surplus);
  const lines = [
    `  the surplus of ${token} is ${units} units: this sends ${args[2] ? `${bigOf(args[2])} units` : "all of it"} to ${bech32Of(args[1])}`,
    "  a surplus belongs to whom the bounced payout was for; the events of the transaction that bounced show its amount",
    ...RECIPIENT_RULE,
  ];
  // "All of it" is every bounced payout of the token, whoever it was for, and
  // it is decided at the perform, not at the signature (sixth audit, A6-RED-03).
  if (!args[2]) {
    lines.push(
      `  WARNING: no amount: this sends the whole surplus of ${token}, every bounced payout of it whoever it was for, also one that bounces before the perform. ` +
        "Name the amount the events show instead: unsign and discard this proposal, then propose it again with that amount",
    );
  }
  if (units === 0n) return { lines, problems: [`no surplus of ${token}: the contract would refuse it and the action would be used up`] };
  if (args[2] && bigOf(args[2]) > units) {
    return { lines, problems: [`${bigOf(args[2])} units is above the surplus of ${units}: the contract would refuse it and the action would be used up`] };
  }
  const earlier = await earlierPayouts(args, id);
  return { lines: [...lines, ...earlier.lines], problems: earlier.problems };
}

/**
 * The nonces of a vesting's two keys, from its VestingView: after the id, the
 * creator and the beneficiary come the token, the total and the schedule, whose
 * curve has a length of its own (Curve in contracts/vesting/src/schedule.rs).
 * Throws on a view too short to hold them.
 */
function keyNoncesOf(view: Buffer): { claim: bigint; cancel: bigint } {
  let at = readNested(view, 72).next; // the token
  at = readNested(view, at).next; // the total
  at = readNested(view, at + 16).next; // start and cliff, then the cliff amount
  at += 8; // end
  const curve = view.readUInt8(at);
  at += 1;
  if (curve === 1) at += 8; // Stepped { interval }
  else if (curve === 2) {
    const count = view.readUInt32BE(at);
    at += 4;
    for (let i = 0; i < count; i++) at = readNested(view, at + 8).next; // Tranche { time, amount }
  } else if (curve !== 0) throw new Error(`curve ${curve}`);
  at += 9; // cancelable and created_at
  return { claim: view.readBigUInt64BE(at), cancel: view.readBigUInt64BE(at + 8) };
}

/**
 * Whether the contract holds this key, what recoverBouncedKey requires
 * (holds_key, ERR_NO_HELD_KEY): a failed perform uses the action up (fifth
 * audit, OPS-3). Any answer that does not say so refuses.
 */
async function heldKeyProblems(claim: boolean, nonce: bigint, id: bigint): Promise<string[]> {
  const name = claim ? "claim" : "cancel";
  if (nonce === 0n) return [`vesting ${id} has no ${name} key: the contract would refuse it and the action would be used up`];
  const unread = `what the contract holds could not be read, so vesting ${id}'s ${name} key cannot be checked; try again`;
  const [answer] = await queryOrNone(claim ? "getClaimKeyCollection" : "getCancelKeyCollection", [], contractAddress());
  const collection = Buffer.from(answer ?? "", "base64").toString("latin1");
  if (!TOKEN_IDENTIFIER.test(collection)) return [unread];
  const nonceHex = nonce.toString(16);
  const identifier = `${collection}-${nonceHex.padStart(nonceHex.length + (nonceHex.length % 2), "0")}`;
  const response = await fetch(`${api()}/accounts/${contractAddress().toBech32()}/nfts?identifiers=${identifier}`);
  const held: unknown = response.ok ? await response.json() : undefined;
  if (!Array.isArray(held)) return [unread];
  if (!held.some((key: { identifier?: string }) => key.identifier === identifier)) {
    return [`the contract does not hold ${identifier}: it would refuse this and the action would be used up`];
  }
  return [];
}

/**
 * Whom a bounced key was made for, read from its vesting: the beneficiary
 * for a claim key, the creator for a cancel key. A second signer sees when
 * the proposed recipient is someone else (fourth audit, OPS-1); a later
 * holder can own the key too, and the transaction that bounced it says so.
 */
async function bouncedKeyOwner(args: Buffer[]): Promise<{ lines: string[]; problems: string[] }> {
  const id = bigOf(args[0]);
  const [view] = await queryOrNone("getVesting", [args[0].toString("hex")], contractAddress());
  // VestingView: id (u64), then the vesting's creator and beneficiary.
  const bytes = Buffer.from(view ?? "", "base64");
  if (bytes.length < 72) return { lines: [], problems: [`vesting ${id} could not be read (the contract refuses an unknown vesting); try again`] };
  const claim = bigOf(args[1]) === 0n;
  let nonces: { claim: bigint; cancel: bigint };
  try {
    nonces = keyNoncesOf(bytes);
  } catch {
    return { lines: [], problems: [`vesting ${id} could not be read: its view is not what this tool knows; try again`] };
  }
  const role = claim ? "beneficiary" : "creator";
  const owner = bech32Of(claim ? bytes.subarray(40, 72) : bytes.subarray(8, 40));
  const to = bech32Of(args[2]);
  const lines = [`  the ${claim ? "claim" : "cancel"} key of vesting ${id} was made for its ${role} ${owner}`];
  if (to !== owner) {
    lines.push(
      `  WARNING: the recipient ${to} is not that ${role}: sign only if the events of the transaction that bounced the key name ${to} or the address they name asked for ${to} in a transaction of its own (below)`,
    );
  }
  lines.push(...RECIPIENT_RULE);
  return { lines, problems: await heldKeyProblems(claim, claim ? nonces.claim : nonces.cancel, id) };
}

interface SourceFacts {
  address: string;
  /** blake2b-256 of the code the API returned: what the source holds. */
  hash: string;
  /** The code hash the API states for the account. */
  label: string;
  bytes: number;
  shard?: number;
  /** Undefined when the API's answer does not say. */
  upgradeable?: boolean;
}
async function sourceFacts(address: string): Promise<SourceFacts> {
  const account = (await (await fetch(`${api()}/accounts/${address}`)).json()) as {
    code?: string;
    codeHash?: string;
    shard?: number;
    isUpgradeable?: boolean;
  };
  // The code is hashed here, not taken from the API's label: a wrong or
  // tampered answer could label any code as the release (fourth audit, RT2).
  const code = Buffer.from(account.code ?? "", "hex");
  return {
    address,
    hash: code.length ? Buffer.from(blake2b(code, { dkLen: 32 })).toString("hex") : "",
    label: account.codeHash ? Buffer.from(account.codeHash, "base64").toString("hex") : "",
    bytes: code.length,
    shard: account.shard,
    // A missing field is not "frozen" (fourth audit, OPS-3).
    upgradeable: typeof account.isUpgradeable === "boolean" ? account.isUpgradeable : undefined,
  };
}
const describeSource = (f: SourceFacts) =>
  `  source ${f.address}: code hash ${f.hash || "(none)"}, ${f.bytes} bytes, shard ${f.shard ?? "?"}, ${f.upgradeable === undefined ? "upgradeable or not: unknown" : f.upgradeable ? "UPGRADEABLE" : "not upgradeable"}`;

/**
 * What must hold of an upgrade's source: the release's code (MVXVEST_EXPECT_HASH,
 * from the reproducible build), not upgradeable (nobody can change it before
 * the perform), and in the multisig's shard (performAction reads it there).
 */
async function sourceProblems(f: SourceFacts): Promise<string[]> {
  const problems: string[] = [];
  const expected = (process.env.MVXVEST_EXPECT_HASH ?? "").toLowerCase();
  if (!f.label && !f.hash) problems.push(`the source ${f.address} holds no code`);
  // The upgrade's gas is budgeted from the code's size: without the code the
  // budget would silently fall to about 15.7M and the perform could fail,
  // using the action up (third audit, C3).
  else if (!f.hash) problems.push(`the API did not return the source's code, so its hash and size (and the upgrade's gas) are unknown; try again`);
  else if (f.label !== f.hash) {
    problems.push(`the API states code hash ${f.label || "(none)"} for the source, but the code it returned hashes to ${f.hash}: do not trust this answer`);
  }
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    problems.push("MVXVEST_EXPECT_HASH is not set to the release's code hash (64 hex characters), so the source cannot be checked");
  } else if (f.hash !== expected) {
    problems.push(`the source's code hash ${f.hash} is not the release's ${expected}`);
  }
  if (f.upgradeable === undefined) {
    problems.push("the API did not say whether the source is upgradeable, so its code could change before the upgrade is carried out; try again");
  } else if (f.upgradeable) problems.push("the source is upgradeable: its code could change before the upgrade is carried out");
  const multisigShard = ((await (await fetch(`${api()}/accounts/${multisig.toBech32()}`)).json()) as { shard?: number }).shard;
  if (f.shard === undefined || f.shard !== multisigShard) {
    problems.push(`the source is in shard ${f.shard ?? "?"}, not the multisig's shard ${multisigShard ?? "?"}: the upgrade would fail and use the action up`);
  }
  return problems;
}

interface Inspection {
  /** What the action does, in words. */
  lines: string[];
  /** Why it must not be signed or performed; empty when it may. */
  problems: string[];
  /** What the call it makes needs, for the perform's gas. */
  need: bigint;
  /** The bytes of data of the call it makes: the multisig pays for those past 256 (callDataCharge). */
  dataBytes: number;
  kind: string;
}

/** SendAsyncCall(CallActionData { to, egld_amount, endpoint_name, arguments }); `end` is where the reading stopped. */
function decodeCall(bytes: Buffer): { to: string; egld: Buffer; endpoint: Buffer; args: Buffer[]; end: number } {
  const to = bech32Of(bytes.subarray(1, 33));
  const egld = readNested(bytes, 33);
  const endpoint = readNested(bytes, egld.next);
  const count = bytes.readUInt32BE(endpoint.next);
  let at = endpoint.next + 4;
  const args: Buffer[] = [];
  for (let i = 0; i < count; i++) {
    const arg = readNested(bytes, at);
    args.push(arg.value);
    at = arg.next;
  }
  return { to, egld: egld.value, endpoint: endpoint.value, args, end: at };
}

/**
 * Pending action `id`, decoded from the legacy multisig's Action enum
 * (5 SendTransferExecute, 6 SendAsyncCall, 7 SCDeployFromSource,
 * 8 SCUpgradeFromSource) and checked against what this tool is for: one of
 * mvxvest's owner calls, or an upgrade of mvxvest from the release's source.
 * Anything else is refused; mvxsafe.io handles the multisig's other actions.
 */
async function inspectAction(id: number): Promise<Inspection> {
  const [raw] = await query("getActionData", [u32(id).padStart(2, "0")]);
  const bytes = Buffer.from(raw ?? "", "base64");
  if (bytes.length === 0) throw new Error(`No pending action ${id}`);
  const problems: string[] = [];
  // A mainnet state file that disagrees is a refusal, with the action still said in words.
  let mvxvest = MAINNET_CONTRACT;
  try {
    mvxvest = contractAddress().toBech32();
  } catch (failure) {
    if (network() !== "mainnet") throw failure;
    problems.push((failure as Error).message);
  }
  try {
    if (bytes[0] === 6) {
      const { to, egld, endpoint, args, end } = decodeCall(bytes);
      const name = endpoint.toString("latin1");
      const shown = printable(endpoint);
      const known = Object.hasOwn(INNER_GAS, name);
      if (to !== mvxvest) problems.push(`it calls ${to}, not the vesting contract ${mvxvest}`);
      if (bigOf(egld) !== 0n) problems.push(`it sends ${egldText(bigOf(egld))} with the call`);
      if (!known) {
        problems.push(
          `"${shown}" is not one of mvxvest's owner calls (${Object.keys(INNER_GAS).join(", ")}): an upgrade or an owner change must never come as a plain call`,
        );
      }
      if (end !== bytes.length) problems.push("the action holds bytes this tool does not understand");
      problems.push(...argumentProblems(name, args, mvxvest));
      const lines = [`action #${id}: call ${shown}(${describeArgs(name, args)}) on ${to}`];
      if (name === "recoverBouncedKey" && !problems.length) {
        const owner = await bouncedKeyOwner(args);
        lines.push(...owner.lines);
        problems.push(...owner.problems);
      }
      if (name === "recoverSurplus" && !problems.length) {
        const facts = await surplusFacts(args, id);
        lines.push(...facts.lines);
        problems.push(...facts.problems);
      }
      return {
        lines,
        problems,
        need: known ? INNER_GAS[name] : 0n,
        dataBytes: callDataBytes(endpoint, args),
        kind: shown,
      };
    }
    if (bytes[0] === 8) {
      // SCUpgradeFromSource { sc_address, amount, source, code_metadata, arguments }
      const target = bech32Of(bytes.subarray(1, 33));
      let at = 33;
      const amount = readNested(bytes, at);
      at = amount.next;
      const source = bech32Of(bytes.subarray(at, at + 32));
      at += 32;
      const metadata = bytes.subarray(at, at + 2).toString("hex");
      at += 2;
      const count = bytes.readUInt32BE(at);
      if (target !== mvxvest) problems.push(`it upgrades ${target}, not the vesting contract ${mvxvest}`);
      if (metadata !== CODE_METADATA) {
        problems.push(`the new code metadata is ${metadata}, not ${CODE_METADATA} (upgradeable, readable, not payable)`);
      }
      if (bigOf(amount.value) !== 0n) problems.push(`it sends ${egldText(bigOf(amount.value))} with the upgrade`);
      if (count !== 0) problems.push(`it passes ${count} argument(s); mvxvest's upgrade takes none`);
      const facts = await sourceFacts(source);
      problems.push(...(await sourceProblems(facts)));
      return {
        lines: [`action #${id}: upgrade ${target} with the code of ${source}, metadata ${metadata}`, describeSource(facts)],
        problems,
        need: upgradeNeed(facts.bytes),
        dataBytes: upgradeDataBytes(facts.bytes),
        kind: `upgrade from ${source}`,
      };
    }
  } catch (failure) {
    return {
      lines: [`action #${id}: kind ${bytes[0]}, unreadable`],
      problems: [`it could not be decoded (${(failure as Error).message})`],
      need: 0n,
      dataBytes: 0,
      kind: "unreadable",
    };
  }
  return {
    lines: [`action #${id}: kind ${bytes[0]}, not a call or an upgrade of mvxvest`],
    problems: [`kind ${bytes[0]} is not what this tool signs; use mvxsafe.io for the multisig's other actions`],
    need: 0n,
    dataBytes: 0,
    kind: `kind ${bytes[0]}`,
  };
}

async function status() {
  // The owner as the chain states it, never assumed (sixth audit, A6-FRK-04).
  const contract = vestingContract();
  for (const problem of contract.problems) console.log(`WARNING: ${problem}`);
  const owner = await ownerOf(contract.address);
  if (owner === multisig.toBech32()) console.log(`multisig ${multisig.toBech32()} (${network()}), owner of ${contract.address}`);
  else {
    console.log(`multisig ${multisig.toBech32()} (${network()})`);
    console.log(
      `WARNING: it does not own the vesting contract ${contract.address}, whose owner is ${owner ?? "(could not be read)"}: this tool refuses to propose, sign or perform through it`,
    );
  }
  console.log(`quorum ${await numberOf("getQuorum")}`);
  for (const member of await query("getAllBoardMembers")) {
    console.log(`  board: ${Address.newFromHex(Buffer.from(member, "base64").toString("hex")).toBech32()}`);
  }
  const last = Number(await numberOf("getActionLastIndex"));
  console.log(`actions so far: ${last}`);
  // Every pending action, however old: a proposal never lapses and one more
  // signature carries it out (sixth audit, A6-FND-04). A read that fails stops
  // the list: skipped, a pending action would look finished (eighth audit, nr 31).
  try {
    for (let id = 1; id <= last; id++) {
      const [data] = await query("getActionData", [u32(id).padStart(2, "0")]);
      if (!data) continue;
      const signers = await numberOf("getActionValidSignerCount", [u32(id).padStart(2, "0")]);
      const inspection = await inspectAction(id);
      console.log(`  pending #${id}, ${signers} valid signature(s)${signers > 0n ? "; to withdraw it, each signer runs unsign, then discard" : ""}:`);
      for (const line of inspection.lines) console.log(`    ${line}`);
      for (const problem of inspection.problems) console.log(`    WARNING: ${problem}`);
    }
  } catch (failure) {
    throw new Error(`The list above is not complete, more actions may be pending: ${(failure as Error).message}`);
  }
}

/**
 * Deploys the reproducible build as the source of an upgrade, from a wallet in
 * the multisig's shard (devnet keys only), and checks its code hash on chain
 * against the build's.
 */
async function stage() {
  if (network() !== "devnet") throw new Error("On mainnet the source is deployed by a wallet in the multisig's shard; see docs/DEPLOY.md.");
  const dir = join(ROOT, "output-docker/mvxvest");
  const bytecode = readFileSync(join(dir, "mvxvest.wasm"));
  const codeHash = readFileSync(join(dir, "mvxvest.codehash.txt"), "utf8").trim();
  const key = await signer(process.env.MVXVEST_SEND ?? "holder");
  const shardOf = async (a: string) => ((await (await fetch(`${api()}/accounts/${a}`)).json()) as { shard: number }).shard;
  if ((await shardOf(key.address.toBech32())) !== (await shardOf(multisig.toBech32()))) {
    throw new Error("The source must be deployed from a wallet in the multisig's shard.");
  }
  const tx = await entrypoint().createSmartContractTransactionsFactory(abi()).createTransactionForDeploy(key.address, {
    bytecode,
    arguments: [],
    isUpgradeable: false,
    isReadable: true,
    isPayable: false,
    isPayableBySmartContract: false,
  });
  tx.nonce = key.getNonceThenIncrement();
  tx.signature = await key.signTransaction(tx);
  const result = await send("deploy the upgrade source", tx);
  const source = entrypoint().createSmartContractController().parseDeploy(await onNetwork(result.hash)).contracts[0].address;
  const info = (await (await fetch(`${api()}/accounts/${source.toBech32()}`)).json()) as { codeHash: string; shard: number };
  const onChain = Buffer.from(info.codeHash, "base64").toString("hex");
  if (onChain !== codeHash) throw new Error(`Source code hash ${onChain} is not the build's ${codeHash}`);
  console.log(`source ${source.toBech32()} (shard ${info.shard}), code hash ${onChain} = the reproducible build`);
}

async function run() {
  if (command === "status") return status();
  if (command === "stage") return stage();
  // A key that may not sign here stops the tool before anything is read.
  const from = process.env.MVXVEST_SEND
    ? (await signer(process.env.MVXVEST_SEND)).address
    : process.env.MVXVEST_FROM
      ? Address.newFromBech32(process.env.MVXVEST_FROM)
      : undefined;
  const { data, perform } = await proposal();
  const tx = new Transaction({
    sender: from ?? multisig,
    receiver: multisig,
    value: 0n,
    gasLimit: 0n,
    chainID,
    data: new TextEncoder().encode(data),
  });
  let gasLimit: bigint | undefined;
  if (from) {
    const account = (await (await fetch(`${api()}/accounts/${from.toBech32()}?withGuardianInfo=true`)).json()) as {
      nonce: number;
      isGuarded?: boolean;
      activeGuardianAddress?: string;
    };
    tx.nonce = BigInt(account.nonce);
    if (account.isGuarded && account.activeGuardianAddress) {
      new TransactionComputer().applyGuardian(tx, Address.newFromBech32(account.activeGuardianAddress));
    }
    if (command === "perform") {
      // The network cannot simulate a performAction whose call goes to another
      // shard ("no async context found", devnet rehearsal): a measured budget
      // for the multisig's own part, plus what the call it makes needs (it is
      // forwarded whatever is left).
      // Since VM hardening v1 the multisig also pays for the call's data before it leaves
      // (sixth audit, A6-PRO-01): an upgrade's code in hex, 58.7M gas for version 4.
      const dataCharge = callDataCharge(perform!.dataBytes);
      gasLimit = PERFORM_OWN_GAS + dataCharge + perform!.need + CALLBACK_GAS;
      console.log(
        `gas: ${PERFORM_OWN_GAS} performAction + ${perform!.need} for ${perform!.kind} + ` +
          `${dataCharge} for the call's ${perform!.dataBytes} bytes of data + ${CALLBACK_GAS} held for the callback`,
      );
    } else {
      const simulated = BigInt((await entrypoint().createNetworkProvider().estimateTransactionCost(tx)).gasLimit);
      gasLimit = (simulated * 12n) / 10n;
      console.log(`gas: simulated ${simulated}`);
    }
    if (account.isGuarded) gasLimit += 50_000n;
  }
  console.log(`\nSend from a board member's wallet:\n  to:     ${multisig.toBech32()}\n  amount: 0 EGLD\n  data:   ${data}\n  gas:    ${gasLimit ?? "(set MVXVEST_FROM to simulate)"}`);

  if (!process.env.MVXVEST_SEND) return;
  if (network() !== "devnet") throw new Error("Only devnet transactions are signed here.");
  const key = await signer(process.env.MVXVEST_SEND);
  tx.gasLimit = gasLimit!;
  tx.nonce = key.getNonceThenIncrement();
  tx.signature = await key.signTransaction(tx);
  await send(`${command} ${rest.join(" ")}`.trim(), tx);
}

await run();
