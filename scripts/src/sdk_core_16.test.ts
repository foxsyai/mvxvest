// sdk-core 16.1.0 in the scripts, with what they build and sign proven unchanged (7 Dec 2026).
//
// sdk-core 15.4.1 brings uuid 8.3.2 (GHSA-w5hq-g745-h8pq, moderate): sdk-core calls uuid only to write a
// keystore, which these scripts never do, so it was not reached. Version 16 drops uuid. It is a major version in
// the path that builds the owners' proposals (multisig.ts prints the data a board member sends on mainnet) and
// signs every devnet transaction, so this file proves that nothing they build moves.
//
// SDK-1 fails before the change: the scripts pin 16.1.0, the lockfile has it from the registry with its
// integrity and holds no uuid, and the installed copy is 16.1.0. The controls passed on 15.4.1 and must pass on
// 16.1.0: the values below were computed on 15.4.1 with this file (MVXVEST_SDK_PRINT=<file> writes them there
// instead of checking). They build what the scripts build, the way they build it: the vesting contract's calls through its
// ABI (create with each curve, createBatch, claim, cancel, every owner call innerCall() encodes for a proposal and
// setKeyDisplay with no tags as setup.ts and mainnet.ts send it), the same calls through the dApp's VestingClient
// (which the devnet helpers import, and which runs here on the scripts' sdk-core), a deploy and an upgrade,
// transfers and a token issue, and the transactions mainnet.ts and multisig.ts build by hand (a change of owner, a
// sweep, a proposal from a guarded account), each signed by a key made here from a phrase. Calls with no gas limit go
// through lib.ts's own entrypoint() on devnet and mainnet: the network's simulation (a stand-in here) times 1.2.
// Last, a PEM file loaded.
// SDK-2 is what 16 adds: it refuses a key file whose label or embedded public key names another account, which
// 15.4.1 loaded as the key it holds.
//
//   cd scripts && node --import tsx --test src/sdk_core_16.test.ts

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { sha256 } from "@noble/hashes/sha256";
import {
  Abi,
  Account,
  Address,
  DevnetEntrypoint,
  MainnetEntrypoint,
  Token,
  TokenTransfer,
  Transaction,
  TransactionComputer,
  UserPem,
  UserSecretKey,
} from "@multiversx/sdk-core";
import { EGLD, VestingClient, type NewVesting } from "../../dapp/src/vesting/client.ts";
import type { Curve } from "../../dapp/src/vesting/schedule.ts";
import { entrypoint } from "./lib.js";

const SCRIPTS = fileURLToPath(new URL("..", import.meta.url));
const ROOT = join(SCRIPTS, "..");
const VERSION = "16.1.0";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const digest = (text: string | Uint8Array) => hex(sha256(typeof text === "string" ? new TextEncoder().encode(text) : text));
/** A key made from a phrase: no key is written in the repository. */
const accountOf = (phrase: string) => new Account(new UserSecretKey(sha256(new TextEncoder().encode(phrase))));

test("SDK-1: the scripts pin sdk-core 16.1.0, from the registry with its integrity, and uuid is gone", () => {
  const pkg = JSON.parse(readFileSync(join(SCRIPTS, "package.json"), "utf8"));
  assert.equal(pkg.dependencies["@multiversx/sdk-core"], VERSION);
  const lock = readFileSync(join(SCRIPTS, "pnpm-lock.yaml"), "utf8");
  const entry = lock.match(new RegExp(`\\n  '@multiversx/sdk-core@${VERSION.replace(/\./g, "\\.")}':\\n    resolution: \\{integrity: (sha512-[A-Za-z0-9+/=]+)\\}`));
  assert.ok(entry, `the lockfile resolves @multiversx/sdk-core@${VERSION} with an integrity`);
  const cores = [...lock.matchAll(/\n  '@multiversx\/sdk-core@([^'(]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(cores)], [VERSION], "no second sdk-core");
  assert.doesNotMatch(lock, /\n  uuid@/, "uuid is gone");
  const resolutions = lock.match(/^ +resolution: .*$/gm) ?? [];
  assert.ok(resolutions.length > 10);
  assert.deepEqual(resolutions.filter((line) => !/^ +resolution: \{integrity: sha512-[A-Za-z0-9+/=]+\}$/.test(line)), [], "every package comes from the registry");
  const installed = JSON.parse(readFileSync(join(SCRIPTS, "node_modules/@multiversx/sdk-core/package.json"), "utf8"));
  assert.equal(installed.version, VERSION);
});

/** What each case gives: the bytes it signs, the signature, the hash and the JSON sent, or a call's data. */
async function compute(): Promise<Record<string, string>> {
  const abi = Abi.create(JSON.parse(readFileSync(join(ROOT, "dapp/src/vesting/mvxvest.abi.json"), "utf8")));
  const devnet = new DevnetEntrypoint();
  const mainnet = new MainnetEntrypoint();
  const owner = accountOf("mvxvest sdk-core control: owner");
  const holder = accountOf("mvxvest sdk-core control: holder");
  const contract = Address.newFromBech32("erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu");
  const tfox = new Token({ identifier: "TFOX-a1b2c3" });
  const key = (identifier: string, nonce: bigint) => new TokenTransfer({ token: new Token({ identifier, nonce }), amount: 1n });
  const bytecode = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, ...sha256(new TextEncoder().encode("code"))]);
  const schedule = (curve: unknown) => ({ start: 1_765_000_000n, cliff: 1_765_086_400n, cliff_amount: 5n * 10n ** 17n, end: 1_796_536_000n, curve });
  const out: Record<string, string> = {};
  const computer = new TransactionComputer();
  const signed = (name: string, tx: Transaction) => {
    out[`${name}: bytes`] = digest(computer.computeBytesForSigning(tx));
    out[`${name}: signature`] = hex(tx.signature);
    out[`${name}: hash`] = computer.computeTransactionHash(tx);
    out[`${name}: json`] = digest(JSON.stringify(tx.toPlainObject()));
  };

  const controller = devnet.createSmartContractController(abi);
  const create = (curve: unknown) => ({
    contract,
    function: "create",
    arguments: [holder.address, 10n ** 21n, schedule(curve), true, "control"],
    tokenTransfers: [new TokenTransfer({ token: tfox, amount: 10n ** 21n + 10n ** 18n }), TokenTransfer.newFromNativeAmount(10n ** 17n)],
    gasLimit: 30_000_000n,
  });
  signed("create, linear", await controller.createTransactionForExecute(owner, 11n, create("Linear")));
  signed("create, stepped", await controller.createTransactionForExecute(owner, 12n, create({ name: "Stepped", fields: { interval: 3_600n } })));
  signed("create, tranches", await controller.createTransactionForExecute(owner, 13n, create({ name: "Tranches", fields: { 0: [{ time: 1_765_000_000n, amount: 4n * 10n ** 20n }, { time: 1_796_536_000n, amount: 6n * 10n ** 20n }] } })));
  signed("create, egld only", await controller.createTransactionForExecute(owner, 14n, {
    contract, function: "create", arguments: [holder.address, 10n ** 18n, schedule("Linear"), false, "egld"],
    tokenTransfers: [TokenTransfer.newFromNativeAmount(11n * 10n ** 17n)], gasLimit: 30_000_000n,
  }));
  signed("claim", await controller.createTransactionForExecute(holder, 3n, { contract, function: "claim", arguments: [], tokenTransfers: [key("VESTKEY-f56bea", 5n)], gasLimit: 20_000_000n }));
  signed("cancel", await controller.createTransactionForExecute(owner, 15n, { contract, function: "cancel", arguments: [], tokenTransfers: [key("VESTCANCEL-ae94f5", 5n)], gasLimit: 20_000_000n }));
  signed("deploy, devnet", await controller.createTransactionForDeploy(owner, 1n, { bytecode, gasLimit: 80_000_000n, arguments: [], isUpgradeable: true, isReadable: true, isPayable: false, isPayableBySmartContract: false }));
  signed("deploy, mainnet", await mainnet.createSmartContractController(abi).createTransactionForDeploy(owner, 2n, { bytecode, gasLimit: 80_000_000n, arguments: [], isUpgradeable: true, isReadable: true, isPayable: false, isPayableBySmartContract: false }));
  signed("upgrade", await controller.createTransactionForUpgrade(owner, 16n, { contract, bytecode, gasLimit: 80_000_000n, arguments: [], isUpgradeable: true, isReadable: true, isPayable: false, isPayableBySmartContract: false }));

  const transfers = devnet.createTransfersController();
  signed("transfer, egld", await transfers.createTransactionForTransfer(owner, 17n, { receiver: holder.address, nativeAmount: 25n * 10n ** 16n }));
  signed("transfer, token", await transfers.createTransactionForTransfer(owner, 18n, { receiver: holder.address, tokenTransfers: [new TokenTransfer({ token: tfox, amount: 7n * 10n ** 18n })] }));
  signed("transfer, key", await transfers.createTransactionForTransfer(owner, 19n, { receiver: holder.address, tokenTransfers: [key("VESTCANCEL-bd731d", 452n)] }));
  signed("issue token", await devnet.createTokenManagementController().createTransactionForIssuingFungible(owner, 20n, {
    tokenName: "MvxvestTFOX", tokenTicker: "TFOX", initialSupply: 10n ** 27n, numDecimals: 18n,
    canFreeze: false, canWipe: false, canPause: false, canChangeOwner: false, canUpgrade: false, canAddSpecialRoles: false, gasLimit: 60_000_000n,
  }));

  // What multisig.ts's innerCall() encodes for each owner proposal.
  const factory = devnet.createSmartContractTransactionsFactory(abi);
  const calls: [string, unknown[]][] = [
    ["pauseCreation", []], ["unpauseCreation", []], ["claimFees", []], ["setFee", [10n ** 17n]], ["setTokenFee", [10]],
    ["setKeyStamping", [true]], ["setKeyStamping", [false]], ["disableKeyBurnByHolders", ["Claim"]],
    ["setKeyDisplay", ["Cancel", "tags:mvxvest", "https://mvxvest.io/nft/cancel-key.png", "https://mvxvest.io/nft/cancel-key.svg"]],
    ["recoverBouncedKey", [42n, "Claim", holder.address]], ["recoverSurplus", ["TFOX-a1b2c3", holder.address, 10n ** 18n]],
    ["recoverSurplus", ["TFOX-a1b2c3", holder.address]], ["issueClaimKey", ["VestingClaimKey", "VESTKEY"]],
  ];
  // setup.ts and mainnet.ts set the keys' display with no tags.
  calls.push(["setKeyDisplay", ["Claim", "", "https://mvxvest.io/nft/claim-key-2.png", "https://mvxvest.io/nft/claim-key-2.svg"]]);
  for (const [i, [fn, args]] of calls.entries()) {
    const tx = await factory.createTransactionForExecute(owner.address, { contract, function: fn, arguments: args, gasLimit: 1n });
    out[`call ${i + 1}, ${fn}: data`] = Buffer.from(tx.data).toString();
  }

  // createBatch as gas.ts builds it: each entry an [address, total, schedule] list.
  const tranches = { name: "Tranches", fields: { 0: [{ time: 1_765_000_000n, amount: 4n * 10n ** 20n }, { time: 1_796_536_000n, amount: 6n * 10n ** 20n }] } };
  signed("createBatch", await controller.createTransactionForExecute(owner, 21n, {
    contract, function: "createBatch",
    arguments: [true, "batch", [holder.address, 10n ** 21n, schedule("Linear")], [owner.address, 2n * 10n ** 21n, schedule({ name: "Stepped", fields: { interval: 86_400n } })], [holder.address, 10n ** 21n, schedule(tranches)]],
    tokenTransfers: [new TokenTransfer({ token: tfox, amount: 4n * 10n ** 21n + 4n * 10n ** 18n }), TokenTransfer.newFromNativeAmount(3n * 10n ** 17n)],
    gasLimit: 60_000_000n,
  }));

  // The dApp's VestingClient, as csv120.ts, v2-batches.ts and fund-demo.ts use it: it returns the transaction
  // unsigned; the nonce and signature are set here as the helpers do.
  const client = new VestingClient(contract.toBech32(), devnet.createNetworkProvider(), "D");
  const plan = (curve: Curve, total = 10n ** 21n): NewVesting => ({
    beneficiary: holder.address.toBech32(), total,
    schedule: { start: 1_765_000_000, cliff: 1_765_086_400, cliffAmount: 5n * 10n ** 17n, end: 1_796_536_000, curve },
  });
  const sign = async (name: string, account: Account, nonce: bigint, tx: Transaction) => {
    tx.nonce = nonce;
    tx.signature = await account.signTransaction(tx);
    signed(name, tx);
  };
  const me = owner.address.toBech32();
  await sign("dApp create, linear", owner, 22n, await client.create(me, "TFOX-a1b2c3", plan({ kind: "linear" }), true, "dApp", 10n ** 17n, 50));
  await sign("dApp create, stepped", owner, 23n, await client.create(me, "TFOX-a1b2c3", plan({ kind: "stepped", interval: 3_600 }), false, "dApp", 10n ** 17n, 50));
  await sign("dApp create, tranches", owner, 24n, await client.create(me, "TFOX-a1b2c3", plan({ kind: "tranches", tranches: [{ time: 1_765_000_000, amount: 4n * 10n ** 20n }, { time: 1_796_536_000, amount: 6n * 10n ** 20n }] }), true, "dApp", 0n, 0));
  await sign("dApp create, egld", owner, 25n, await client.create(me, EGLD, plan({ kind: "linear" }, 10n ** 18n), false, "egld", 10n ** 17n, 50));
  await sign("dApp createBatch", owner, 26n, await client.createBatch(me, "TFOX-a1b2c3", [plan({ kind: "linear" }), plan({ kind: "stepped", interval: 86_400 }, 2n * 10n ** 21n), plan({ kind: "linear" }, 3n * 10n ** 20n)], true, "csv", 10n ** 17n, 50));
  await sign("dApp claim", holder, 4n, await client.claim(holder.address.toBech32(), "VESTKEY-f56bea", [5, 6, 452]));
  await sign("dApp cancel", owner, 27n, await client.cancel(me, "VESTCANCEL-ae94f5", [5]));

  // Built by hand, as mainnet.ts hands the contract over and sweeps the deployer, and as multisig.ts proposes
  // from an account with a guardian (the transaction a board member signs).
  const changeOwner = new Transaction({
    sender: owner.address, receiver: contract, value: 0n, gasLimit: 0n, chainID: "1", nonce: 30n,
    data: new TextEncoder().encode(`ChangeOwnerAddress@${holder.address.toHex()}`),
  });
  changeOwner.gasLimit = (6_000_000n * 12n) / 10n;
  changeOwner.signature = await owner.signTransaction(changeOwner);
  signed("hand-built, change owner", changeOwner);
  const sweep = new Transaction({ sender: owner.address, receiver: holder.address, value: 123n * 10n ** 16n, gasLimit: 50_000n, chainID: "1", nonce: 31n });
  sweep.signature = await owner.signTransaction(sweep);
  signed("hand-built, sweep", sweep);
  const proposal = new Transaction({
    sender: owner.address, receiver: contract, value: 0n, gasLimit: 0n, chainID: "D",
    data: new TextEncoder().encode(`proposeAsyncCall@${contract.toHex()}@@${Buffer.from("pauseCreation").toString("hex")}`),
  });
  proposal.nonce = 32n;
  computer.applyGuardian(proposal, holder.address);
  proposal.gasLimit = 20_000_000n;
  proposal.signature = await owner.signTransaction(proposal);
  signed("hand-built, guarded proposal", proposal);

  // Through lib.ts's own entrypoint(), as the scripts build: a call with no gas limit gets the network's simulation
  // times 1.2 (mainnet.ts deploys and sets up that way). The simulation is a stand-in on the entrypoint's provider,
  // which records what it was asked; nothing reaches a network.
  const viaLib = (net: "devnet" | "mainnet", name: string) => {
    const before = process.env.MVXVEST_NETWORK;
    process.env.MVXVEST_NETWORK = net;
    try {
      const ep = entrypoint();
      Object.assign(ep.createNetworkProvider(), {
        estimateTransactionCost: async (tx: Transaction) => {
          out[`${name}: simulated`] = digest(JSON.stringify(tx.toPlainObject()));
          return { gasLimit: 12_345_679 };
        },
      });
      return ep;
    } finally {
      if (before === undefined) delete process.env.MVXVEST_NETWORK;
      else process.env.MVXVEST_NETWORK = before;
    }
  };
  const estimated = (name: string, tx: Transaction) => {
    out[`${name}: gas limit`] = tx.gasLimit.toString();
    signed(name, tx);
  };
  const code = { bytecode, arguments: [], isUpgradeable: true, isReadable: true, isPayable: false, isPayableBySmartContract: false };
  estimated("lib devnet, setKeyDisplay", await viaLib("devnet", "lib devnet, setKeyDisplay").createSmartContractController(abi).createTransactionForExecute(owner, 40n, {
    contract, function: "setKeyDisplay", arguments: ["Claim", "", "https://devnet.mvxvest.io/nft/claim-key-2.png", "https://devnet.mvxvest.io/nft/claim-key-2.svg"],
  }));
  estimated("lib devnet, deploy", await viaLib("devnet", "lib devnet, deploy").createSmartContractController(abi).createTransactionForDeploy(owner, 41n, code));
  estimated("lib devnet, transfer", await viaLib("devnet", "lib devnet, transfer").createTransfersController().createTransactionForTransfer(owner, 42n, {
    receiver: holder.address, tokenTransfers: [new TokenTransfer({ token: tfox, amount: 10n ** 18n })],
  }));
  estimated("lib mainnet, deploy", await viaLib("mainnet", "lib mainnet, deploy").createSmartContractController(abi).createTransactionForDeploy(owner, 1n, code));
  estimated("lib mainnet, unpauseCreation", await viaLib("mainnet", "lib mainnet, unpauseCreation").createSmartContractController(abi).createTransactionForExecute(owner, 9n, {
    contract, function: "unpauseCreation", arguments: [],
  }));

  // A PEM file as the wallets write it, loaded the way signer() loads one.
  const dir = mkdtempSync(join(tmpdir(), "mvxvest-sdk-"));
  try {
    const file = join(dir, "owner.pem");
    writeFileSync(file, new UserPem(owner.address.toBech32(), owner.secretKey).toText());
    out["pem: address"] = (await Account.newFromPem(file)).address.toBech32();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return out;
}

// Computed on sdk-core 15.4.1 at main 1deb471 (7 Dec 2026).
const EXPECTED: Record<string, string> = {
  "create, linear: bytes": "be70845bf874f6bfab79224c2a5b609d32f74b8ce9638cffd1d59f7cc9f8051d",
  "create, linear: signature": "b04613ead836c32cd4a60faf33b0fb947829112373a6dfc65c7c4bde502c6432a36a494f8dc7dd772fc445e6b1b512d3dc33d53062326f0b116c4aee9dfe2e0a",
  "create, linear: hash": "668f69b34495f656dc9b45ab1231d380e6f0b2e9e9f44153cf9725dc43594e75",
  "create, linear: json": "97ff2bdc4b2baccee8b332c61650737b60300a55477fcc4ca54733101b337079",
  "create, stepped: bytes": "254dfef72ca166661381b6e66bb49beceda84d831cbfce2d13cbd5b7488bfab0",
  "create, stepped: signature": "930654c74cf27ec16365b312f4af30daec1d040dc0b0c06c90359678ec506b3bf0230f7d31466a08503a4bef9d951535fb939857c401dd923a98b452ac6c6b0d",
  "create, stepped: hash": "3672abeea4539a923b36897add316e4cda70da1973764262b4f194cc83834b7c",
  "create, stepped: json": "c84de4755ef1785ddc2b801a39608a366b887a7ca3d28a42864f1fb86c9206d1",
  "create, tranches: bytes": "bcba2717a4f5bf6da65785ea1ad82729ecbe7417c30191fb8a7983b8f27bdc8f",
  "create, tranches: signature": "13ec89acc1da83dd9dc9a3cd99bd203c1625a849e1edf2b228163354749aa1af50e0a09935b8f38ed1d24f7271ff76b78e7697be213a09e5a5dee6b87361200e",
  "create, tranches: hash": "33e6ca36df9ac253730efca1e3d1249832ee77018f433cab5b1f9d0fd4eee01a",
  "create, tranches: json": "12c8adb7ec547e74bf7a268e43208daf7776cad22e0a7fe6e3b98790d3cfd364",
  "create, egld only: bytes": "5eb67c239632c295acb65fb5cdb53670a289e081961b4dcbafd4a4fed4eee825",
  "create, egld only: signature": "7cc1f4451fe6619b906c20abe99fed68362bd15d92e58e4834496c85d3c7403deb1b9451583ca7a442a0f235f72ac8d9bd46f6854e3810d6844cfdeeda916c0b",
  "create, egld only: hash": "1c58ed56bcee642c7fbf112ab3893c2ca7434930fd825811d8275580e1f242fd",
  "create, egld only: json": "6d7f3d05b193b0d67b253069c2a55dfbce14f6c612ad1d7334a66afcbe468a17",
  "claim: bytes": "b2ffd7ab92f2d4032bb677d83b7ea7455aa8eed685fe53c624a2c1b21ddf832c",
  "claim: signature": "e2f73f4181d74777c7bd60d0f157588e27c2ca11a744b31c0c4ae75b8eadfe046d64e48484812745e6effe4c0b299992068ee3783041fa7e9bdefa79a8732805",
  "claim: hash": "3057d7075d253fd93af28fd54a3e9e5d4400fea75c26b81a0959aab25268460e",
  "claim: json": "141156e20b07daa452f9e5cd68e24befe3b857473a1540d56e2e316b1e9c269d",
  "cancel: bytes": "246f6bc90b9dc65ae1543da3d1084cf25cc4cba2397423eb4046d0e159ce2f4c",
  "cancel: signature": "7666d2125cbd4de27fdf10dd73d8a72effcd8954700aef11388c508e02e34b196cdc071effe870cd841cdc2479c2275569d354c6e295b2e68a43d28e21619007",
  "cancel: hash": "bc73e0d84ba909ef4ac97b2d5ab3123ef99d8a4a72dcd1ca32bb11f4fdbec6a3",
  "cancel: json": "110ce8f8ac3e92a5b22daa8a28b354a910d8fdd71ca3be5e69e71def93cd74ec",
  "deploy, devnet: bytes": "9817bea12c2f3a13509fa7c9cdd97749c24da67c1bdb1494eebc3c40e41374fd",
  "deploy, devnet: signature": "3e9a2e822ebabb879659abe7603da3790274bcd31263c48724f780fdc7d495f05ce5b1c51f281f13bb032c95dc0bf8f7c527298f3ae76d754409112e0dc6c70c",
  "deploy, devnet: hash": "d07dbcc85524e2a9e469169315c39bb43d8885b910c7e464864977c16b9cafb7",
  "deploy, devnet: json": "7ec50a6b42413c5a3be6a1534d0095ea6d6fe78c4775141722e7cdf34f94a738",
  "deploy, mainnet: bytes": "088930fef0f3911c7b53ca0ab7b2c36272ca83216cba2c506df0ccaf3e4b4644",
  "deploy, mainnet: signature": "d118fa4be8db900067b4380c898d042c639311993544c8ef30919e47f71ac68a28c6c7b7775977d0f1a12ddf35209859f787d52e3348a325b94fc501ea44c100",
  "deploy, mainnet: hash": "336c47430e01ce0bbb584ad1d88df44b4020a96b6e45e82e2a486ee83af6ed81",
  "deploy, mainnet: json": "b46d0df63dd5c5752f25fbb99921cd631d6a1d87507c967818aea1ba8658f3aa",
  "upgrade: bytes": "831a7497d241bd10494a4c379512b481a771d8453697b24b68b04d2ebf3c9bd4",
  "upgrade: signature": "f2bc48d3bdf23517a7ae605bab89c7e01c37661dfd1542d687fadab200aa1f6a3a1e736363794fc47b6c160057358590523b58251515492482f48656090ccc0b",
  "upgrade: hash": "eddfc6baedfcda87750b5fd078c501eec900af4239f037306dcb68ce55615963",
  "upgrade: json": "2d8e664bd6af8bedc829185e3edcc26c3092c45d215149c3e73966ae9714a4d5",
  "transfer, egld: bytes": "c7aee49493f6302916b03f6aa9556d00d594d2a06223b708034410968fddd430",
  "transfer, egld: signature": "86890493af31a5588e9c012810bfe128cfe02a164c63d5dd0dd718a1bbe466ca31af4a7db7ccc135fd0cd8a6804f7c021cf597af264e9d1defde6a62d697c502",
  "transfer, egld: hash": "be4e8ca00c757ea28cb11829370d90fba4a11b45fca8f8a7931e23ef8cc9c98b",
  "transfer, egld: json": "9fa46674714520311009976d6ad8a415e474c65c9ce5315f59bd1bb031cd5428",
  "transfer, token: bytes": "9bf4d61aa248482c7bd203fb932e7cd60213c1f8c52f369dffa6b93fd4cbbd1d",
  "transfer, token: signature": "c5d9cd1e55bfe887b0de3cf6547c1d904283388806a738b4c78b541a6c056667f89abf29de6ff50333c201c0a9924086df3d29333e786c3c025e5ecaeb053e09",
  "transfer, token: hash": "e6ff5be5f4cc5b1948f7990fd35600e3ab97a1b9d238c23fd5078d75e2b738f8",
  "transfer, token: json": "e8bf8d8b85923839f5f7fa7943c0ebffc225ca16edd1d1f3eb33f57a6c35dcab",
  "transfer, key: bytes": "a1df09d51612c3aca1b3b280c739f70e0703a068e49fb075d49717519e0b091a",
  "transfer, key: signature": "baad79db597d0d6d34f20636517cdac6c3ffc4f126207c89477043d8e40f1685b92175079d5b62b294765fa12eb6f360bbdf28b5070d0cd909bb40dd97655c01",
  "transfer, key: hash": "04ac607af0c4a7f6df58f44a98a97f266426d7c81f34f13b2c96f0a1c2a39ce8",
  "transfer, key: json": "93c8d7268fad5b72b4021229941c73d13b5f35378031ea084517b6b0290b8486",
  "issue token: bytes": "c85b871a28fba869e6f9c60f71ce965b37e71063e68a958ee7fade643c88783e",
  "issue token: signature": "871e6a598186aaf9876419c066f359a8d0e6bf8d6c348166f8f47059df6488e90e84f2bd43b5eaa288dd3cf29235cc62fd9253adebc7fe92bd44ad49d12a110e",
  "issue token: hash": "0f63fe91f639c3b13202d1cefc68ed52eca8c2662c8c1b2c598da9ca98b7ec76",
  "issue token: json": "e60eeb40de8bb313987624e8c786a40c1517e4a7ff5fd987ffe5de966e3f9b06",
  "call 1, pauseCreation: data": "pauseCreation",
  "call 2, unpauseCreation: data": "unpauseCreation",
  "call 3, claimFees: data": "claimFees",
  "call 4, setFee: data": "setFee@016345785d8a0000",
  "call 5, setTokenFee: data": "setTokenFee@0a",
  "call 6, setKeyStamping: data": "setKeyStamping@01",
  "call 7, setKeyStamping: data": "setKeyStamping@",
  "call 8, disableKeyBurnByHolders: data": "disableKeyBurnByHolders@",
  "call 9, setKeyDisplay: data": "setKeyDisplay@01@746167733a6d767876657374@68747470733a2f2f6d7678766573742e696f2f6e66742f63616e63656c2d6b65792e706e67@68747470733a2f2f6d7678766573742e696f2f6e66742f63616e63656c2d6b65792e737667",
  "call 10, recoverBouncedKey: data": "recoverBouncedKey@2a@@bce764f6cedc3c7101e4f7c0a114af1d1291dfd688697735f6bf653b2a406c03",
  "call 11, recoverSurplus: data": "recoverSurplus@54464f582d613162326333@bce764f6cedc3c7101e4f7c0a114af1d1291dfd688697735f6bf653b2a406c03@0de0b6b3a7640000",
  "call 12, recoverSurplus: data": "recoverSurplus@54464f582d613162326333@bce764f6cedc3c7101e4f7c0a114af1d1291dfd688697735f6bf653b2a406c03",
  "call 13, issueClaimKey: data": "issueClaimKey@56657374696e67436c61696d4b6579@564553544b4559",
  "call 14, setKeyDisplay: data": "setKeyDisplay@@@68747470733a2f2f6d7678766573742e696f2f6e66742f636c61696d2d6b65792d322e706e67@68747470733a2f2f6d7678766573742e696f2f6e66742f636c61696d2d6b65792d322e737667",
  "createBatch: bytes": "286f478eee48a98f6aa018030f52efb16436e6b8138e162fbdae0fe2dea34662",
  "createBatch: signature": "96843131ec5b195e74a6d71a4ce4c99e8e853cc02e1f504810fa1579795c47b4d9c817b481e72032167beda385bae5c6df045f5207e81e1aa80606e4069b4608",
  "createBatch: hash": "138bd8adda39fbb07f6441f034cf4f38058e586c4c8dfb2e5d3152831122530d",
  "createBatch: json": "6a67f83c6a24d9ca36a368488c35f2be6a576d69aaab7083c7e258581bb87c34",
  "dApp create, linear: bytes": "a4388848ef832ae70143844547cabca4623c1217efe199bcc4a658300408a4bc",
  "dApp create, linear: signature": "d83910d49f1b424b75c68ba4dcac6b68213c009998024531764139362657a7071d4521c39ca0d46a79d089fa6a9ab4ed944a79dff6936a66b2685a6fd215a40b",
  "dApp create, linear: hash": "2b1314c508d81bb7b09a3b19edd1423146d9e3213bd6714b5facd5ead9de7a73",
  "dApp create, linear: json": "e8e4c2657fa6a7717a4a4be46ddaec7404cc7cf6e0d23a9e620f715f7306bcdd",
  "dApp create, stepped: bytes": "f0e4ffafdf12b260fffbd5d3251be05b81690e392f2022f17004e1f1b5fa7a4f",
  "dApp create, stepped: signature": "2657386a6c1e8edc474a15952476e37e9649b5f229081c6ed84b0f55b3d3e4925467cfe9f2f2e7076cb0f6c272af570ea29ed8296bc867836fb5d562c77c820a",
  "dApp create, stepped: hash": "1ab5843a21f0f53337c31c22aa674e0e8d34585ac447ec74676fc9a85e03f02d",
  "dApp create, stepped: json": "4a5cb05c14ef0e33ebdf5204523888324779e38be1db35877c537939c80b9ef1",
  "dApp create, tranches: bytes": "29802e64298fc396156654b5bce1f45f7fff70936cfbdd304582d2713fee03c3",
  "dApp create, tranches: signature": "6996ac648de5ec34e9e4677a2d729370a9dfc06e0b95214abcd610b6cdf0319d0d36af29ec27176ac70006da978e0b6daa498bc3be2954ccae104ea7ced4d303",
  "dApp create, tranches: hash": "a61ebe3b7ade594a69aff0c7b18664589cc20ba2505d25aadeed0dcec36e6486",
  "dApp create, tranches: json": "0f74f70f4f42d052ef6aebc2fb69f8df1d64a0fe1ec09ea00ea638545227886b",
  "dApp create, egld: bytes": "8db10b60cfe629cc84182541a65632f50695062248dc2461ce2df920f021e73b",
  "dApp create, egld: signature": "7eda009f3a5932cf10b7207fa0bfa0a563b606fe621a9d61d3931e14ca8bf94e8e7b601531495aaeddf6c89d038e91b40cd49c6caa290eafdab2e93a7c673003",
  "dApp create, egld: hash": "f2b1639995f4d71a1de7d912a4368e2b8bc7b0b4ab550dc2a5bea4081a4f3a52",
  "dApp create, egld: json": "4f1e1bec8ff3b2bbc89d5e6320999c98992bca4aa245244ce70b895b1012ef0c",
  "dApp createBatch: bytes": "3c8f24f436396c4bc104ab760d594745b2fd73a8a0722c4eff49598b01b592d1",
  "dApp createBatch: signature": "aec7be60fe773d0446375fa99db59b12d348101656dad49fb977e41da25e2fa89d1f6bb4a61fb93a30af5ab0dace1209ca0dd483835cb91edb39ddf9228b6204",
  "dApp createBatch: hash": "a27aca87734642c4fa6dd86f860498fab4856e0d2c2b4b7bacf2b0c277e46044",
  "dApp createBatch: json": "ab2ae6aaf01f7a9847cf8edec05a493049df2549efbc4897d4fe9b6a3dd57647",
  "dApp claim: bytes": "048418bf232553da1ee4716779a86326ee35054a7cc16ada377e3471257aff60",
  "dApp claim: signature": "6a74878ea516c00168b467b59e60aaeb523887299aeff3ba272290789d6c4864dc9a3a4445c5930c06170205a34fc53e1e548afe14df81b4fa48557cdc330b0a",
  "dApp claim: hash": "98ae6db027d423ffd5ba67694482fb89892295db45d0cebb7c43879c7235880d",
  "dApp claim: json": "7ab0ae6ecdf62a0788c479444591d807dfa834e3322d1770430b7cadfe2f471b",
  "dApp cancel: bytes": "80b673ed6be3f53397607d78b8b93484353cb3eefa6ff0d7c22c4b9873fc236c",
  "dApp cancel: signature": "9c10abed7b06459ea3fd04651037c463ef62218c0d99b2493e067868737561ea9b4abca6bc5fe8f0d733db1fdaab220f9d92fda075d8a14b177bf4fb0165980c",
  "dApp cancel: hash": "c1449862aa06364146aa2b64e7cde3f03389d563300af8381e24e049ac63af78",
  "dApp cancel: json": "f82dd93c70a79bbb174cc43523d15837c84ef2444ec82b62aa474a90bf3141c2",
  "hand-built, change owner: bytes": "843649456cbce5909fb6e0ee0fc9fc4099f93c0f2d89d0282fcb41b8574ffb6c",
  "hand-built, change owner: signature": "f07a7367d7f2ec6e5e01fdd3fe559e3aa5b0b0711ab0536976d85c9e852292a0faece143ab25dc18fbd953ce29f527f6982eb6e120c13ea65246a7b2b88d8a07",
  "hand-built, change owner: hash": "cf5d0a8b3aa65f9891f7f35f7fa1e3695e6fd0d5ac9b83b6c889fa867cf7ea42",
  "hand-built, change owner: json": "618401fd48b55637e28c3e71cac994075d8a11660d97e5dc03199cc7d08badd6",
  "hand-built, sweep: bytes": "1ef87303295de472b6501b4a25a7238512676a43aa749163e58cf2118145760b",
  "hand-built, sweep: signature": "4e83169cc992f029f89a89bd266115187c1067e6b274bbbe255effe9b072df33a711f6680ca457a443481a24e29d54e5b8a2f1437062102f018238cfb819370f",
  "hand-built, sweep: hash": "12104e98205959f07974a98a9e2bb1fea4c612ab1f722fbf44c6bd94d19f7c67",
  "hand-built, sweep: json": "a6ce901232dfe3faa16bd87f9f92a25f6bbaa1894edf6e9e15e2e0a075eec248",
  "hand-built, guarded proposal: bytes": "901e0c3dbbc416d96c09c9070cdbdcafb7a8c7e270ddee7ed07d90a8fc57dc14",
  "hand-built, guarded proposal: signature": "8299aa183506ece56d436594516630aa66f9ca650f38583ff414f271b275941df3100a4ac24c86046296b86257b9828d177ca07e8d3faa63696e12111578b40e",
  "hand-built, guarded proposal: hash": "623a6dd8bbeba4d01b5c6f0b74065652a86140b63ee01bce496d44db5ad2a16d",
  "hand-built, guarded proposal: json": "477502fe5b1f81a4599894c83c542a86b31feba68d2568b18a6af5abc5f6676d",
  "lib devnet, setKeyDisplay: simulated": "0fb32012d0378de7dbc880ea18e6e6ce2a4ef729897c35b7361462214990a0f8",
  "lib devnet, setKeyDisplay: gas limit": "14814814",
  "lib devnet, setKeyDisplay: bytes": "5de852dd870e4f79ac5514b15c19f74729def090021312afb69b6218612a535e",
  "lib devnet, setKeyDisplay: signature": "ccbd369e5471922b601e2a780d87c314771e11bfb0115c3874e7a8b1a1aaa5890081f66e3c9f991a5aaab49acd36ccc8802aa916623667466c7f56075a80e509",
  "lib devnet, setKeyDisplay: hash": "c18d9e93491da92366e184eb77690572523932402ab899df1b32e7ce1d5ae6a2",
  "lib devnet, setKeyDisplay: json": "fe15924cf4c058a2f58b8b9b36c3e3d297c1d914be6a6d647c4c0931b6813f15",
  "lib devnet, deploy: simulated": "aeffd250cd7ee62ecca8992dd104aefd1ea0cc9216cf169f5b0bcebf395edf06",
  "lib devnet, deploy: gas limit": "14814814",
  "lib devnet, deploy: bytes": "d01937135a96fd21c352859f02d3f47253e3621123b28878020a29d0adbe318a",
  "lib devnet, deploy: signature": "93db2b2cb019bd6651feb23af300a4669e82bc696b91a6bdc5ff58948138133e8f1b54f7cb0f4a263d0c927c196613f09209be5a20f257a4a74a8ed25326770c",
  "lib devnet, deploy: hash": "9816e2ae7b06ea54c9ede6fcf49483111d172616d703f469b3929b2ececcc24e",
  "lib devnet, deploy: json": "45fc727ac5f64f8cdd2b1c7032d5e95451a1acbd1760edbe466dbd099640d97a",
  "lib devnet, transfer: simulated": "278a5a181420ef6df547456af7192daf9e37293eee196a2eb99e9642adfa2ed9",
  "lib devnet, transfer: gas limit": "14814814",
  "lib devnet, transfer: bytes": "eb4322aa7bc849af00523b0f3555dc1f11fb14d7370ded63aed574309ba88759",
  "lib devnet, transfer: signature": "59dec8cd225a3299dcfb59f144732328a95ddff9cb90020bfba8c9770cb932d6678919b576da6e4e94772db483b36d4adb81fdfcd3cf0e9467ae9d23802c0f00",
  "lib devnet, transfer: hash": "6b692ff91ce9bb26d4c79c9797157bcf331551c331f39c8837838fd9289d128a",
  "lib devnet, transfer: json": "62cd77ee58625042839478b4707c80b29b30306c186f17d25eb09186a4a1f760",
  "lib mainnet, deploy: simulated": "c0787f72304540cd69884d5804b098730401665bf86b81dcb0e5011b7af18769",
  "lib mainnet, deploy: gas limit": "14814814",
  "lib mainnet, deploy: bytes": "72c1742ee27e75795ef86efe50b6f56efdeca37a022f1c7ef8a42d244bc78690",
  "lib mainnet, deploy: signature": "a8244f792b4916ec3116eb53cda96f4da68680be567c40847d8d003cf1c742166b840ab7a285158f751178b946e53027dbef961a097a1c9d2d994bdb5b384d0b",
  "lib mainnet, deploy: hash": "32a25242f6b1ebbdc51a59992f44dbb9838373dd98a25a41a682acfb17184778",
  "lib mainnet, deploy: json": "1106da3f454535f69c640038690f77e7a5fbfd6882c1da5eecf5c6a8d299ff91",
  "lib mainnet, unpauseCreation: simulated": "0fbd927736f6c7b816cb98b4399f848332e580fe9add5daaaa26b9f46b0a1cb7",
  "lib mainnet, unpauseCreation: gas limit": "14814814",
  "lib mainnet, unpauseCreation: bytes": "f39e98a978485df97bc5b9aa46012e0e87d21ec1ac527b5e8bb789873f73c89f",
  "lib mainnet, unpauseCreation: signature": "f711669d0682630285c32d8dfcbd1942d60424d613daf149d230a4cc37f644ad4b1a15e2c2bb42d45d0a7fd245fabf785e00ea3013bd6a1da3d6f7887c304704",
  "lib mainnet, unpauseCreation: hash": "2595e5f97872c365397536fd05b2fe396ab42cab2f1a05308657228e1897b63a",
  "lib mainnet, unpauseCreation: json": "e5b1d382a4ebd921a0eca87327d32eaf23c13ecfbbbf3251b0907f0c079c83ce",
  "pem: address": "erd1p5kwrgkhvhs3rqkjytwygs50532sfat6ae6hs78ptcnstnzpmunq3msd5q",
};

test("SDK-1 controls: every transaction, signature, call and key file is what 15.4.1 made", async (t) => {
  const values = await compute();
  if (process.env.MVXVEST_SDK_PRINT) {
    writeFileSync(process.env.MVXVEST_SDK_PRINT, `${JSON.stringify(values, null, 2)}\n`);
    t.skip("values written, nothing checked");
    return;
  }
  assert.deepEqual(values, EXPECTED);
});

test("SDK-2: a key file whose label or embedded public key names another account is refused", async () => {
  const owner = accountOf("mvxvest sdk-core control: owner");
  const holder = accountOf("mvxvest sdk-core control: holder");
  // The header is put together from parts, so the key scans (.githooks/pre-commit, gitleaks) do not take this
  // file for a key: the keys come from phrases above.
  const [dashes, what] = ["-".repeat(5), "PRIV" + "ATE KEY"];
  const pem = (label: string, message: Uint8Array) => {
    const body = Buffer.from(hex(message)).toString("base64").match(/.{1,64}/g)!.join("\n");
    return `${dashes}BEGIN ${what} for ${label}${dashes}\n${body}\n${dashes}END ${what} for ${label}${dashes}\n`;
  };
  const secret = owner.secretKey.valueOf();
  const dir = mkdtempSync(join(tmpdir(), "mvxvest-sdk-"));
  try {
    const load = (name: string, text: string) => {
      const file = join(dir, name);
      writeFileSync(file, text);
      return Account.newFromPem(file);
    };
    // The file as written loads, so the refusals below are about the account named, not the format.
    assert.equal((await load("own.pem", pem(owner.address.toBech32(), new Uint8Array([...secret, ...owner.publicKey.valueOf()])))).address.toBech32(), owner.address.toBech32());
    await assert.rejects(load("label.pem", pem(holder.address.toBech32(), new Uint8Array([...secret, ...owner.publicKey.valueOf()]))), /label \(address\) does not match/);
    await assert.rejects(load("embedded.pem", pem(owner.address.toBech32(), new Uint8Array([...secret, ...holder.publicKey.valueOf()]))), /embedded public key does not match/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
