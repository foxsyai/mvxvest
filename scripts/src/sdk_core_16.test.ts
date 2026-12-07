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
// ABI (create with each curve, claim, cancel, every owner call innerCall() encodes for a proposal), a deploy and
// an upgrade, transfers and a token issue, each signed by a key made here from a phrase; and a PEM file loaded.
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
  assert.doesNotMatch(lock, /\n  '@multiversx\/sdk-core@15\./, "no second sdk-core");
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
  for (const [i, [fn, args]] of calls.entries()) {
    const tx = await factory.createTransactionForExecute(owner.address, { contract, function: fn, arguments: args, gasLimit: 1n });
    out[`call ${i + 1}, ${fn}: data`] = Buffer.from(tx.data).toString();
  }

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

// Computed on sdk-core 15.4.1 at main 20edb29 (7 Dec 2026).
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
  "pem: address": "erd1p5kwrgkhvhs3rqkjytwygs50532sfat6ae6hs78ptcnstnzpmunq3msd5q",
};

test("SDK-1 controls: every transaction, signature, call and key file is what 15.4.1 made", async () => {
  const values = await compute();
  if (process.env.MVXVEST_SDK_PRINT) {
    writeFileSync(process.env.MVXVEST_SDK_PRINT, `${JSON.stringify(values, null, 2)}\n`);
    return;
  }
  assert.deepEqual(values, EXPECTED);
});
