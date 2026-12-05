// Sixth audit (funds, A6-FND-04 and A6-FND-05): a stand-in for mainnet, loaded
// before src/multisig.ts or src/mainnet.ts with
// `node --import tsx --import ./src/audit6_funds_mock.ts`. Nothing here reaches
// a real network, signs anything or reads a key: `fetch` and the SDK's HTTP
// client are both replaced, a transaction or a cost estimate has no answer,
// and the file refuses to load next to MVXVEST_MAINNET_GO.
//
// The chain it plays: the vesting contract that scripts/src/lib.ts names
// (MAINNET_CONTRACT) and MULTISIG, a 2-of-3 multisig that has had 12
// proposals, two of them still pending:
//   #1  pauseCreation, proposed long ago, never carried out, never discarded;
//   #12 unpauseCreation, the last one proposed.
// The answers have the layout the legacy multisig gives
// (getPendingActionFullInfo was read from its code on the Go VM). Every
// address but the contract's is made up (0x66, 0x11, 0x22, 0x33, 0x77 and
// 0x88 repeated).
//
// AUDIT6_FUNDS_SIGNATURES: how many valid signatures each pending proposal
// carries (1 unless set: a proposal counts as its proposer's signature).
// AUDIT6_FUNDS_BEFORE_HANDOVER=1: the contract is still owned by DEPLOYER, the
// wallet that deployed it; otherwise by MULTISIG.
// AUDIT6_FUNDS_MULTISIG_OWNER=wallet: the multisig is upgradeable and still
// owned by SAFE_DEPLOYER, the wallet that deployed it; otherwise it is its own
// owner.

import { createRequire } from "node:module";
import { Address } from "@multiversx/sdk-core";
import { MAINNET_CONTRACT } from "./lib.js";

if (process.env.MVXVEST_MAINNET_GO) throw new Error("audit6_funds_mock: never loaded next to MVXVEST_MAINNET_GO");

/** A made-up contract address (0x66 repeated, the contract prefix kept). */
const MULTISIG = Address.newFromHex(`00000000000000000500${"66".repeat(22)}`).toBech32();
/** Three made-up board members. */
const BOARD = ["11", "22", "33"].map((byte) => Address.newFromHex(byte.repeat(32)).toBech32());
/** The wallet that deployed the vesting contract. */
const DEPLOYER = Address.newFromHex("77".repeat(32)).toBech32();
/** The wallet that deployed the multisig. */
const SAFE_DEPLOYER = Address.newFromHex("88".repeat(32)).toBech32();
const OLD = 1;
const LAST = 12;

const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const nested = (bytes: Buffer): Buffer => Buffer.concat([u32(bytes.length), bytes]);
const addr = (bech32: string): Buffer => Buffer.from(Address.newFromBech32(bech32).toHex(), "hex");
/** Action::SendAsyncCall(CallActionData { to, egld_amount, endpoint_name, arguments }) with no arguments. */
const call = (endpoint: string): Buffer =>
  Buffer.concat([Buffer.from([6]), addr(MAINNET_CONTRACT), nested(Buffer.alloc(0)), nested(Buffer.from(endpoint)), u32(0)]);

const PENDING: Record<number, Buffer> = { [OLD]: call("pauseCreation"), [LAST]: call("unpauseCreation") };
const signatures = Number(process.env.AUDIT6_FUNDS_SIGNATURES ?? "1");
const signers = BOARD.slice(0, signatures).map(addr);
const b64 = (bytes: Buffer | string) => Buffer.from(bytes).toString("base64");
const count = (n: number) => b64(n ? Buffer.from([n]) : Buffer.alloc(0));
const idOf = (args: string[]) => Number.parseInt(args.at(-1) || "0", 16);

const answer = (scAddress: string, funcName: string, args: string[]): string[] => {
  if (scAddress === MAINNET_CONTRACT) {
    switch (funcName) {
      case "getClaimKeyCollection":
        return [b64("VESTKEY-a1b2c3")];
      case "getCancelKeyCollection":
        return [b64("VESTCANCEL-a1b2c3")];
      case "isCreationPaused":
      case "getFee":
        return [""];
      default:
        return [];
    }
  }
  if (scAddress !== MULTISIG) return [];
  const pending = PENDING[idOf(args)];
  switch (funcName) {
    case "getQuorum":
      return [count(2)];
    case "getNumBoardMembers":
      return [count(BOARD.length)];
    case "getNumProposers":
      return [count(0)];
    case "getAllBoardMembers":
      return BOARD.map((member) => b64(addr(member)));
    case "getActionLastIndex":
      return [count(LAST)];
    case "getActionData":
      return pending ? [b64(pending)] : [];
    case "getActionValidSignerCount":
    case "getActionSignerCount":
      return [count(pending ? signatures : 0)];
    case "getActionSigners":
      return pending ? [b64(Buffer.concat(signers))] : [""];
    case "quorumReached":
      return [count(pending && signatures >= 2 ? 1 : 0)];
    case "signed":
      return [count(pending && signers.some((signer) => signer.toString("hex") === args[0]) ? 1 : 0)];
    case "userRole":
      return [count(BOARD.some((member) => addr(member).toString("hex") === args[0]) ? 2 : 0)];
    case "getPendingActionFullInfo":
      // ActionFullInfo { action_id, action_data, signers }, one entry for each pending action.
      return Object.entries(PENDING).map(([id, action]) => b64(Buffer.concat([u32(Number(id)), action, u32(signers.length), ...signers])));
    default:
      return [];
  }
};

/** What the API says of an account: who owns a contract and whether its code can be replaced. */
const accountOf = (address: string): Record<string, unknown> => {
  const base = { address, nonce: 0, balance: "0" };
  if (address === MULTISIG) {
    return {
      ...base,
      shard: 1,
      codeHash: b64(Buffer.from("a6".repeat(32), "hex")),
      ownerAddress: process.env.AUDIT6_FUNDS_MULTISIG_OWNER === "wallet" ? SAFE_DEPLOYER : MULTISIG,
      isUpgradeable: true,
      isReadable: true,
      isPayable: true,
      isPayableBySmartContract: true,
    };
  }
  if (address === MAINNET_CONTRACT) {
    return {
      ...base,
      shard: 0,
      codeHash: b64(Buffer.from("f6".repeat(32), "hex")),
      ownerAddress: process.env.AUDIT6_FUNDS_BEFORE_HANDOVER ? DEPLOYER : MULTISIG,
      isUpgradeable: true,
      isReadable: true,
      isPayable: false,
      isPayableBySmartContract: false,
    };
  }
  return { ...base, shard: 0 };
};

const read = (method: string, url: string, body: unknown): unknown => {
  const path = new URL(url).pathname;
  if (method === "POST" && /\/query$/.test(path)) {
    const query = body as { scAddress: string; funcName: string; args?: string[] };
    const result = { returnData: answer(query.scAddress, query.funcName, query.args ?? []), returnCode: "ok", returnMessage: "" };
    return path.endsWith("/vm-values/query") ? { data: { data: result }, code: "successful" } : result;
  }
  // A transaction or a cost estimate has no answer here: this stand-in never takes one.
  if (method !== "GET") throw new Error(`audit6_funds_mock: no answer for ${method} ${url}`);
  const account = /^\/accounts\/(erd1[0-9a-z]{58})$/.exec(path);
  if (account) return accountOf(account[1]);
  if (/^\/accounts\/erd1[0-9a-z]{58}\/nfts$/.test(path)) return [];
  return {};
};

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  return new Response(JSON.stringify(read(init?.method ?? "GET", String(input), body)), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;

// The SDK's own reads (a controller's query) go through axios: the same
// stand-in answers them, and nothing else gets out.
const require = createRequire(import.meta.url);
const axios = createRequire(require.resolve("@multiversx/sdk-core"))("axios");
const adapter = async (config: { method?: string; url?: string; baseURL?: string; data?: unknown }) => {
  const url = /^https?:/.test(config.url ?? "") ? String(config.url) : `${config.baseURL ?? ""}${config.url ?? ""}`;
  const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
  // As text: the SDK parses the body itself.
  const data = JSON.stringify(read((config.method ?? "get").toUpperCase(), url, body));
  return { data, status: 200, statusText: "OK", headers: {}, config, request: {} };
};
axios.defaults.adapter = adapter;
if (axios.default?.defaults) axios.default.defaults.adapter = adapter;
