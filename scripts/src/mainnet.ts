// The mainnet launch, one step per run, each checked on chain before the next.
// Signed by the single-purpose deployer wallet, which hands the contract to
// the multisig at the end and keeps no power. Nothing is sent without
// MVXVEST_MAINNET_GO=yes; without it a step only says what it would do.
//
//   MVXVEST_NETWORK=mainnet pnpm tsx src/mainnet.ts status
//   MVXVEST_NETWORK=mainnet MVXVEST_MAINNET_GO=yes pnpm tsx src/mainnet.ts <step>
//
// Steps, in order (see docs/DEPLOY.md):
//   deploy       the reproducible build; code hash and metadata checked
//   pause        no vesting can be created before the setup is complete
//   collections  the claim and cancel key collections (0.05 EGLD each)
//   noburn       holders cannot burn keys (ESDTUnSetBurnRoleForAll checked)
//   display      key images from mvxvest.io (green claim, red cancel)
//   handover     ownership to the multisig, creation still paused:
//                MVXVEST_MULTISIG=erd1... and MVXVEST_MULTISIG_CONFIRM=<its last
//                6 characters>. The multisig must be its own owner or not
//                upgradeable.
//   sweep        the deployer's leftover EGLD to the multisig
// Then the multisig votes the fees and opens creation (multisig.ts propose
// unpause). `unpause` here refuses: no vesting is created while one key owns
// an upgradeable contract (sixth audit, A6-FRK-12).
//
// Whether the contract is deployed is read from the chain, at MAINNET_CONTRACT
// in lib.ts, never from the state file. A copy of mvxvest empties
// MAINNET_CONTRACT before its deploy and then sets it to its own address
// (README.md, "Running your own copy"). A dry run writes nothing.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Transaction } from "@multiversx/sdk-core";
import {
  EGLD,
  MAINNET_CONTRACT,
  ROOT,
  abi,
  api,
  contractAddress,
  entrypoint,
  loadState,
  network,
  onNetwork,
  saveState,
  send,
  signer,
} from "./lib.js";

if (network() !== "mainnet") throw new Error("mainnet.ts is for mainnet: set MVXVEST_NETWORK=mainnet.");
const GO = process.env.MVXVEST_MAINNET_GO === "yes";
const SITE = "https://mvxvest.io";
const REPRODUCIBLE = join(ROOT, "output-docker/mvxvest");
const ISSUE_COST = EGLD / 20n;
// Calls that go on to the ESDT system contract (issue, unset burn role): the
// network's simulation cannot follow them, so a measured limit is used. On
// mainnet (12 Oct 2026) they needed ~5M here + the system contract's fixed
// 50M + the callback, ~60-65M; 60M failed on devnet. 75M is ~1.2x the need:
// a limit far above use is charged in full.
const SYSTEM_CALL_GAS = 75_000_000n;
const step = process.argv[2] ?? "status";
const controller = entrypoint().createSmartContractController(abi());

const account = async (address: string) => {
  const response = await fetch(`${api()}/accounts/${address}`);
  if (!response.ok) throw new Error(`${api()}/accounts/${address} answered ${response.status}`);
  return (await response.json()) as {
    balance: string;
    code?: string;
    codeHash?: string;
    ownerAddress?: string;
    isUpgradeable?: boolean;
    isPayable?: boolean;
    isPayableBySmartContract?: boolean;
  };
};
const view = async (fn: string, args: unknown[] = []) =>
  (await controller.query({ contract: contractAddress(), function: fn, arguments: args }))[0];
const announce = (what: string) => {
  console.log(`${GO ? "Running" : "Would run (dry run, nothing sent)"}: ${what}`);
  return GO;
};
const call = async (label: string, fn: string, args: unknown[], options: { gasLimit?: bigint; value?: bigint } = {}) => {
  const deployer = await signer("deployer");
  const tx = await controller.createTransactionForExecute(deployer, deployer.getNonceThenIncrement(), {
    contract: contractAddress(),
    function: fn,
    arguments: args,
    ...(options.gasLimit ? { gasLimit: options.gasLimit } : {}),
    ...(options.value ? { nativeTransferAmount: options.value } : {}),
  });
  return send(label, tx);
};

/** Whether an account holds code: a deployed contract, read from the chain. */
const deployed = (info: { code?: string; codeHash?: string }) => Boolean(info.codeHash || info.code);

async function status() {
  const state = loadState();
  // From lib.ts and the chain, not from the state file (sixth audit, A6-FRK-04).
  if (!MAINNET_CONTRACT) {
    console.log(`contract: none named yet (MAINNET_CONTRACT in scripts/src/lib.ts is empty)${state.contract ? `; the state file records ${state.contract}` : ""}`);
    return;
  }
  const contract = contractAddress().toBech32();
  const info = await account(contract);
  if (!deployed(info)) {
    console.log(`contract: ${contract} holds no code on mainnet`);
    return;
  }
  console.log(`contract: ${contract}`);
  console.log(`owner: ${info.ownerAddress}`);
  console.log(`code hash: ${Buffer.from(info.codeHash ?? "", "base64").toString("hex")}`);
  console.log(`upgradeable ${info.isUpgradeable}, payable ${info.isPayable}, payable by contracts ${info.isPayableBySmartContract}`);
  console.log(`claim keys: ${(await view("getClaimKeyCollection"))?.toString() || "-"}`);
  console.log(`cancel keys: ${(await view("getCancelKeyCollection"))?.toString() || "-"}`);
  console.log(`creation paused: ${await view("isCreationPaused")}, fee: ${(await view("getFee"))?.toString()}`);
  console.log(`burn disabled: ${JSON.stringify(state.burnDisabled ?? {})}`);
}

async function deploy() {
  // Deployed or not is read from the chain (sixth audit, A6-FRK-04).
  if (MAINNET_CONTRACT && deployed(await account(MAINNET_CONTRACT))) {
    throw new Error(
      `Already deployed: ${MAINNET_CONTRACT} (MAINNET_CONTRACT in scripts/src/lib.ts) runs on mainnet. ` +
        `For your own copy, empty MAINNET_CONTRACT before you deploy, then set it to your contract (README.md, "Running your own copy").`,
    );
  }
  const recorded = loadState().contract;
  if (recorded && recorded !== MAINNET_CONTRACT && deployed(await account(recorded))) {
    throw new Error(`Already deployed: the state file records ${recorded}, which runs on mainnet. Set MAINNET_CONTRACT in scripts/src/lib.ts to it.`);
  }
  if (!existsSync(join(REPRODUCIBLE, "mvxvest.wasm"))) throw new Error("No reproducible build in output-docker/: run sc-meta reproducible-build first.");
  const bytecode = readFileSync(join(REPRODUCIBLE, "mvxvest.wasm"));
  const codeHash = readFileSync(join(REPRODUCIBLE, "mvxvest.codehash.txt"), "utf8").trim();
  if (!announce(`deploy ${bytecode.length} bytes, code hash ${codeHash}, upgradeable, readable, not payable`)) return;
  const deployer = await signer("deployer");
  // No gasLimit: the deploy is simulated and gets 1.2x (lib.ts entrypoint).
  const tx = await controller.createTransactionForDeploy(deployer, deployer.getNonceThenIncrement(), {
    bytecode,
    arguments: [],
    isUpgradeable: true,
    isReadable: true,
    isPayable: false,
    isPayableBySmartContract: false,
  });
  const result = await send("deploy", tx, { note: `code hash ${codeHash}` });
  const address = controller.parseDeploy(await onNetwork(result.hash)).contracts[0].address.toBech32();
  saveState({ ...loadState(), contract: address });
  const info = await account(address);
  const onChain = Buffer.from(info.codeHash ?? "", "base64").toString("hex");
  if (onChain !== codeHash) throw new Error(`Code hash on chain ${onChain} is not the build's ${codeHash}`);
  if (!info.isUpgradeable || info.isPayable || info.isPayableBySmartContract) throw new Error(`Wrong code metadata: ${JSON.stringify(info)}`);
  console.log(`contract ${address}: code hash and metadata checked`);
  if (address !== MAINNET_CONTRACT) console.log(`Set MAINNET_CONTRACT in scripts/src/lib.ts to ${address} before the next step.`);
}

async function pause() {
  if (!announce("pauseCreation")) return;
  await call("pauseCreation", "pauseCreation", []);
  if ((await view("isCreationPaused")) !== true) throw new Error("Still not paused");
}

async function collections() {
  for (const [endpoint, getter, name, ticker, field] of [
    ["issueClaimKey", "getClaimKeyCollection", "MvxVestClaimKey", "VESTKEY", "claimKey"],
    ["issueCancelKey", "getCancelKeyCollection", "MvxVestCancelKey", "VESTCANCEL", "cancelKey"],
  ] as const) {
    let id = (await view(getter))?.toString() ?? "";
    if (!id) {
      if (!announce(`${endpoint}("${name}", "${ticker}") paying 0.05 EGLD`)) continue;
      await call(endpoint, endpoint, [name, ticker], { gasLimit: SYSTEM_CALL_GAS, value: ISSUE_COST });
      id = (await view(getter))?.toString() ?? "";
      if (!id) throw new Error(`${endpoint} completed but ${getter} is empty`);
    }
    // A dry run writes nothing (sixth audit, A6-FRK-04).
    if (GO) saveState({ ...loadState(), [field]: id });
    console.log(`${field}: ${id}`);
  }
}

async function noburn() {
  for (const [kind, field] of [
    ["Claim", "claimKey"],
    ["Cancel", "cancelKey"],
  ] as const) {
    const state = loadState();
    const collection = state[field];
    if (!collection) throw new Error("Run the collections step first.");
    if (state.burnDisabled?.[kind]) continue;
    if (!announce(`disableKeyBurnByHolders(${kind}) on ${collection}, 75M gas`)) continue;
    const result = await call(`disableKeyBurnByHolders ${kind}`, "disableKeyBurnByHolders", [kind], { gasLimit: SYSTEM_CALL_GAS });
    const body = (await (await fetch(`${api()}/transactions/${result.hash}?withLogs=true&withResults=true`)).json()) as {
      logs?: { events?: { identifier: string; topics?: string[] }[] };
      results?: { logs?: { events?: { identifier: string; topics?: string[] }[] } }[];
    };
    const events = [...(body.logs?.events ?? []), ...(body.results ?? []).flatMap((r) => r.logs?.events ?? [])];
    const seen = events.some(
      (e) => e.identifier === "ESDTUnSetBurnRoleForAll" && Buffer.from(e.topics?.[0] ?? "", "base64").toString() === collection,
    );
    if (!seen) throw new Error(`${collection}: no ESDTUnSetBurnRoleForAll event in ${result.hash}`);
    saveState({ ...loadState(), burnDisabled: { ...loadState().burnDisabled, [kind]: result.hash } });
  }
}

async function display() {
  for (const [kind, file] of [
    ["Claim", "claim-key-2"],
    ["Cancel", "cancel-key"],
  ] as const) {
    const uris = [`${SITE}/nft/${file}.png`, `${SITE}/nft/${file}.svg`];
    for (const uri of uris) {
      // Wallets and the explorer fetch these without any password.
      const response = await fetch(uri, { method: "HEAD" });
      if (!response.ok) throw new Error(`${uri} answered ${response.status}: publish the images first`);
    }
    if (!announce(`setKeyDisplay(${kind}, "", ${uris.join(", ")})`)) continue;
    // Simulated gas (x1.2): a fixed limit far above use is charged in full.
    await call(`setKeyDisplay ${kind}`, "setKeyDisplay", [kind, "", ...uris]);
  }
}

/**
 * Not a step any more: until the hand-over the deployer's one key owns an
 * upgradeable contract, so no vesting is created under it. The multisig opens
 * creation by a vote after the hand-over (sixth audit, A6-FRK-12).
 */
async function unpause() {
  throw new Error(
    "Not opened: hand the contract over first (handover), then the multisig opens creation by a vote (multisig.ts propose unpause). " +
      "Until the hand-over one key owns an upgradeable contract, so no vesting is created under it.",
  );
}

/**
 * The multisig, checked: a contract answering as a multisig, typed twice, and
 * its own owner unless its code cannot change. While a wallet owns an
 * upgradeable multisig, that one key can replace its code whatever its board
 * thinks; the vesting contract goes with it (sixth audit, A6-FND-05).
 */
async function multisig(): Promise<Address> {
  const address = process.env.MVXVEST_MULTISIG ?? "";
  if (!Address.isValid(address)) throw new Error("Set MVXVEST_MULTISIG to the multisig's erd1 address.");
  if (process.env.MVXVEST_MULTISIG_CONFIRM !== address.slice(-6)) {
    throw new Error("Set MVXVEST_MULTISIG_CONFIRM to the multisig address's last 6 characters.");
  }
  const target = Address.newFromBech32(address);
  if (!target.isSmartContract()) throw new Error(`${address} is not a contract`);
  const answer = async (funcName: string) => {
    const response = await fetch(`${api()}/query`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scAddress: address, funcName, args: [] }),
    });
    const body = (await response.json()) as { returnData?: string[] };
    const [value] = body.returnData ?? [];
    return value === undefined ? undefined : BigInt(`0x${Buffer.from(value, "base64").toString("hex") || "0"}`);
  };
  const quorum = await answer("getQuorum");
  const board = await answer("getNumBoardMembers");
  if (!quorum || !board) throw new Error(`${address} does not answer as a multisig (quorum ${quorum}, board ${board})`);
  const info = await account(address);
  if (typeof info.isUpgradeable !== "boolean" || (info.isUpgradeable && !info.ownerAddress)) {
    throw new Error(`Whether ${address} is upgradeable and who owns it could not be read; try again.`);
  }
  if (info.isUpgradeable && info.ownerAddress !== address) {
    throw new Error(
      `The multisig ${address} is upgradeable and owned by ${info.ownerAddress}, not by itself: that one key can replace its code ` +
        `and with it own the vesting contract alone. Hand the multisig to itself first (ChangeOwnerAddress to its own address, ` +
        `as scripts/src/devnet-multisig.ts does on devnet; a safe made on mvxsafe.io owns itself).`,
    );
  }
  console.log(`multisig ${address}: quorum ${quorum} of ${board} board members, ${info.isUpgradeable ? "its own owner" : "not upgradeable"}`);
  return target;
}

async function handover() {
  const target = await multisig();
  const contract = contractAddress();
  const before = await account(contract.toBech32());
  if (before.ownerAddress === target.toBech32()) {
    console.log("Already owned by the multisig.");
    return;
  }
  // A paused contract can be handed over: the multisig opens it by a vote, so no
  // vesting is ever created while one key owns the contract (sixth audit, A6-FRK-12).
  if ((await view("isCreationPaused")) === true) {
    console.log("Creation is paused: after the hand-over the multisig opens it by a vote (multisig.ts propose unpause).");
  }
  if (!announce(`ChangeOwnerAddress of ${contract.toBech32()} to ${target.toBech32()}`)) return;
  const deployer = await signer("deployer");
  const tx = new Transaction({
    sender: deployer.address,
    receiver: contract,
    value: 0n,
    gasLimit: 0n,
    chainID: "1",
    nonce: deployer.getNonceThenIncrement(),
    data: new TextEncoder().encode(`ChangeOwnerAddress@${target.toHex()}`),
  });
  // Simulated, then x1.2: never far above what it uses (a limit far above use
  // is charged in full).
  const cost = BigInt((await entrypoint().createNetworkProvider().estimateTransactionCost(tx)).gasLimit);
  tx.gasLimit = (cost * 12n) / 10n;
  console.log(`gas: simulated ${cost}, limit ${tx.gasLimit}`);
  tx.signature = await deployer.signTransaction(tx);
  await send("ChangeOwnerAddress", tx);
  const after = await account(contract.toBech32());
  if (after.ownerAddress !== target.toBech32()) throw new Error(`Owner is ${after.ownerAddress}, not the multisig`);
  console.log(`owner is now the multisig ${target.toBech32()}`);
}

async function sweep() {
  const target = await multisig();
  const deployer = await signer("deployer");
  const balance = BigInt((await account(deployer.address.toBech32())).balance);
  // A plain EGLD transfer costs exactly 50,000 gas: no more is set.
  const gasLimit = 50_000n;
  const fee = gasLimit * 1_000_000_000n;
  if (balance <= fee) {
    console.log("Nothing left to send.");
    return;
  }
  const amount = balance - fee;
  if (!announce(`send ${Number(amount) / 1e18} EGLD from the deployer to the multisig`)) return;
  const tx = new Transaction({
    sender: deployer.address,
    receiver: target,
    value: amount,
    gasLimit,
    chainID: "1",
    nonce: deployer.getNonceThenIncrement(),
  });
  tx.signature = await deployer.signTransaction(tx);
  await send("sweep to the multisig", tx);
}

const steps: Record<string, () => Promise<void>> = { status, deploy, pause, collections, noburn, display, unpause, handover, sweep };
const run = steps[step];
if (!run) throw new Error(`Unknown step ${step}: one of ${Object.keys(steps).join(", ")}`);
await run();
if (step !== "status") await status();
