// Version 5's devnet rehearsal (docs/DEPLOY.md): the new check of `create` on
// a real network, then a first small creation and its claim.
//
//   pnpm tsx src/v5-rehearsal.ts token
//   pnpm tsx src/v5-rehearsal.ts simulate
//   pnpm tsx src/v5-rehearsal.ts refuse
//   pnpm tsx src/v5-rehearsal.ts first
//
// `token` makes, once, a test token with more than 2^800 units in the devnet
// "owner" wallet: the most one issue and one mint can carry, together.
// `simulate` asks the network what `create` answers to a total of 2^800 - 1
// units (100 bytes, the largest one transfer pays out) and to one of 2^800:
// version 4 takes both, version 5 only the first. It sends nothing.
// `refuse` sends the second one and wants it refused by the contract. It
// simulates first and sends nothing when the contract would take the total:
// on version 4 that vesting could never be paid out.
// `first` creates a small vesting that has fully vested, as the "owner" (the
// contract's shard), and claims it as the "holder" (another shard).
// Devnet only: signer() refuses mainnet and so does the line below.

import { Address, Token, TokenTransfer } from "@multiversx/sdk-core";
import { tokenFeeOf } from "../../dapp/src/vesting/fees.ts";
import { abi, amount, api, contractAddress, createdIds, entrypoint, loadState, network, onNetwork, saveState, send, signer } from "./lib.js";

if (network() !== "devnet") throw new Error("The rehearsal runs on devnet only (MVXVEST_NETWORK=devnet).");

type RehearsalState = ReturnType<typeof loadState> & { v5Big?: string };
const LARGEST = 2n ** 800n - 1n;
const REFUSAL = "total too large for one transfer";
const DAY = 86_400n;
const state = loadState() as RehearsalState;
const contract = contractAddress();
const controller = entrypoint().createSmartContractController(abi());
const management = entrypoint().createTokenManagementController();

const big = (value: { toFixed?: () => string; toString(): string }) =>
  BigInt(value.toFixed ? value.toFixed() : value.toString());
const query = (name: string, args: unknown[] = []) => controller.query({ contract, function: name, arguments: args });

async function codeHash(): Promise<string> {
  const response = await fetch(`${api()}/accounts/${contract.toBech32()}?fields=codeHash`);
  if (!response.ok) throw new Error(`The API answered ${response.status} for the contract.`);
  return Buffer.from(((await response.json()) as { codeHash: string }).codeHash, "base64").toString("hex");
}

async function tokenBalance(address: Address, token: string): Promise<bigint> {
  const response = await fetch(`${api()}/accounts/${address.toBech32()}/tokens/${token}`);
  if (response.status === 404) return 0n;
  if (!response.ok) throw new Error(`The API answered ${response.status} for ${token}.`);
  return BigInt(((await response.json()) as { balance: string }).balance);
}

/** Whether the chain lets this wallet mint the token: a role set twice is refused, so a rerun asks first. */
async function mayMint(address: Address, token: string): Promise<boolean> {
  const response = await fetch(`${api()}/accounts/${address.toBech32()}/roles/tokens/${token}`);
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`The API answered ${response.status} for the roles of ${token}.`);
  return ((await response.json()) as { role?: { canLocalMint?: boolean } }).role?.canLocalMint === true;
}

/** A creation that has fully vested. What one transfer cannot carry goes in as two entries of the token. */
async function creation(options: { beneficiary: Address; total: bigint; token: string; label: string; gasLimit?: bigint }) {
  const [fee] = await query("getFee");
  const [bps] = await query("getTokenFee");
  const due = options.total + tokenFeeOf(options.total, Number(big(bps)));
  const parts = due > LARGEST ? [LARGEST, due - LARGEST] : [due];
  const end = BigInt(Math.floor(Date.now() / 1000)) - DAY;
  return {
    contract,
    function: "create",
    arguments: [
      options.beneficiary,
      options.total,
      { start: end - DAY, cliff: end - DAY, cliff_amount: 0n, end, curve: "Linear" },
      false,
      options.label,
    ],
    tokenTransfers: [
      ...parts.map((part) => new TokenTransfer({ token: new Token({ identifier: options.token }), amount: part })),
      ...(big(fee) > 0n ? [TokenTransfer.newFromNativeAmount(big(fee))] : []),
    ],
    ...(options.gasLimit ? { gasLimit: options.gasLimit } : {}),
  };
}

function bigToken(): string {
  if (!state.v5Big) throw new Error("No test token yet: run `token` first.");
  return state.v5Big;
}

/** What the network answers to a creation of `total` units, without sending it. */
async function answer(total: bigint): Promise<string> {
  const from = await signer("owner");
  const options = await creation({ beneficiary: from.address, total, token: bigToken(), label: "v5 limit", gasLimit: 1n });
  // A simulation uses up no nonce and the gas limit here is only a placeholder.
  const tx = await controller.createTransactionForExecute(from, from.nonce, options);
  try {
    const cost = await entrypoint().createNetworkProvider().estimateTransactionCost(tx);
    return `accepted, ${cost.gasLimit} gas`;
  } catch (error) {
    const text = (error as Error).message;
    // Only the contract's own refusal counts as one: a network error does not.
    if (text.includes(REFUSAL)) return `refused: ${REFUSAL}`;
    throw error;
  }
}

async function token() {
  const owner = await signer("owner");
  if (!state.v5Big) {
    const tx = await management.createTransactionForIssuingFungible(owner, owner.getNonceThenIncrement(), {
      tokenName: "V5Large",
      tokenTicker: "VLARGE",
      initialSupply: LARGEST,
      numDecimals: 0n,
      canFreeze: false,
      canWipe: false,
      canPause: false,
      canChangeOwner: false,
      canUpgrade: false,
      canAddSpecialRoles: true,
      gasLimit: 60_000_000n,
    });
    const result = await send("issue the large test token", tx);
    const [issued] = management.parseIssueFungible(await onNetwork(result.hash));
    state.v5Big = issued.tokenIdentifier;
    saveState({ ...loadState(), v5Big: state.v5Big } as RehearsalState);
  }
  console.log(`test token ${bigToken()}`);
  if ((await tokenBalance(owner.address, bigToken())) <= LARGEST) {
    if (await mayMint(owner.address, bigToken())) {
      console.log("the owner may mint it already");
    } else {
      await send(
        "allow the owner to mint it",
        await management.createTransactionForSettingSpecialRoleOnFungibleToken(owner, owner.getNonceThenIncrement(), {
          user: owner.address,
          tokenIdentifier: bigToken(),
          addRoleLocalMint: true,
          addRoleLocalBurn: false,
          addRoleESDTTransferRole: false,
          gasLimit: 60_000_000n,
        }),
      );
    }
    await send(
      "mint as much again",
      await management.createTransactionForLocalMinting(owner, owner.getNonceThenIncrement(), {
        tokenIdentifier: bigToken(),
        supplyToMint: LARGEST,
      }),
    );
  }
}

async function simulate() {
  console.log(`contract code ${await codeHash()}`);
  console.log(`2^800 - 1 units: ${await answer(LARGEST)}`);
  console.log(`2^800 units:     ${await answer(LARGEST + 1n)}`);
}

async function refuse() {
  const expected = await answer(LARGEST + 1n);
  if (!expected.startsWith("refused")) throw new Error(`Nothing sent: the contract would answer "${expected}".`);
  const owner = await signer("owner");
  const count = big((await query("getVestingCount"))[0]);
  const options = await creation({
    beneficiary: owner.address,
    total: LARGEST + 1n,
    token: bigToken(),
    label: "v5 limit",
    gasLimit: 15_000_000n,
  });
  const tx = await controller.createTransactionForExecute(owner, owner.getNonceThenIncrement(), options);
  const { hash } = await send("create a total of 2^800 units", tx, { expectFailure: true });
  const seen = JSON.stringify(await onNetwork(hash), (_, v) => (typeof v === "bigint" ? v.toString() : v));
  const encoded = [REFUSAL, Buffer.from(REFUSAL).toString("hex"), Buffer.from(REFUSAL).toString("base64")];
  if (!encoded.some((text) => seen.includes(text))) throw new Error(`Failed, but not with "${REFUSAL}": see ${hash}`);
  const after = big((await query("getVestingCount"))[0]);
  if (after !== count) throw new Error(`The vesting count went from ${count} to ${after}.`);
  console.log(`refused by the contract with "${REFUSAL}"; still ${count} vestings`);
}

async function first() {
  const owner = await signer("owner");
  const holder = await signer("holder");
  const TFOX = state.tokens!.TFOX!;
  const total = amount(25n, 18);
  const options = await creation({ beneficiary: holder.address, total, token: TFOX, label: "v5 first" });
  const created = await send("first creation", await controller.createTransactionForExecute(owner, owner.getNonceThenIncrement(), options));
  const [id] = await createdIds(created.hash);
  if (id === undefined) throw new Error(`No vestingCreated event in ${created.hash}`);
  const [before] = await query("getVesting", [id]);
  const held = await tokenBalance(holder.address, TFOX);
  const claim = await controller.createTransactionForExecute(holder, holder.getNonceThenIncrement(), {
    contract,
    function: "claim",
    arguments: [],
    tokenTransfers: [
      new TokenTransfer({ token: new Token({ identifier: state.claimKey!, nonce: big(before.vesting.claim_nonce) }), amount: 1n }),
    ],
  });
  const claimed = await send(`claim vesting ${id}`, claim);
  // The API's balances follow the transaction by a few seconds.
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  const [after] = await query("getVesting", [id]);
  const gained = (await tokenBalance(holder.address, TFOX)) - held;
  console.log(`vesting ${id}: total ${total}, claimed ${big(after.claimed)}, the holder got ${gained} (${claimed.hash})`);
  if (big(after.claimed) !== total || gained !== total) throw new Error("The claim did not pay the whole total.");
}

const commands: Record<string, () => Promise<void>> = { token, simulate, refuse, first };
const command = commands[process.argv[2] ?? ""];
if (!command) throw new Error(`Commands: ${Object.keys(commands).join(", ")}`);
await command();
