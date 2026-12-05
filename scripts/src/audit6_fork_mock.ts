// Audit 6 (fork): a stand-in for mainnet and for the files git ignores, loaded
// before src/mainnet.ts or src/multisig.ts with
// `node --import tsx --import ./src/audit6_fork_mock.ts`. Nothing here reaches
// a real network, signs anything or reads a key: `fetch` and the SDK's HTTP
// client are both replaced, the state file and the reproducible build are
// served from memory, and a write to the state file is only logged
// ("AUDIT6_WRITE ..."). Every read is logged to stderr as "AUDIT6_READ ...".
//
// The chain it plays: the vesting contract that scripts/src/lib.ts names
// (MAINNET_CONTRACT) runs the release and is owned by OWNER, a multisig.
// OTHER_MULTISIG is another multisig, as whoever runs their own copy has: it
// answers the same views and owns nothing here. Every address below is made up
// (0x33, 0x22, 0x11 and 0x77 repeated).
//
// AUDIT6_STATE: the content of scripts/state/mainnet.json, or unset for a
// clone that has none.
// AUDIT6_BEFORE_HANDOVER=1: the contract is still owned by DEPLOYER, the wallet
// that deployed it, as every deployment is until its hand-over.
// AUDIT6_PAUSED=1: the creation of new vestings is paused.

import fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { Address } from "@multiversx/sdk-core";
import { MAINNET_CONTRACT } from "./lib.js";

const contractOf = (byte: string) => Address.newFromHex(`00000000000000000500${byte.repeat(22)}`).toBech32();
/** The multisig that owns the contract on this stand-in chain. */
export const OWNER = contractOf("33");
/** A multisig that does not: the one a copy's operator set up for their own contract. */
export const OTHER_MULTISIG = contractOf("22");
/** The contract a copy's operator deployed, as their state file names it. */
export const OWN_CONTRACT = contractOf("11");
/** The release's code hash (config.mainnet.ts). */
export const RELEASE_HASH = "0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246";
/** The wallet that deploys: it owns a contract until the hand-over (made up, 0x77 repeated). */
export const DEPLOYER = Address.newFromHex("77".repeat(32)).toBech32();
const BOARD = ["44", "55", "66"].map((byte) => Buffer.from(byte.repeat(32), "hex"));
const beforeHandover = process.env.AUDIT6_BEFORE_HANDOVER === "1";
const paused = process.env.AUDIT6_PAUSED === "1";

const log = (line: string) => process.stderr.write(`AUDIT6_READ ${line}\n`);

// ------------------------------------------------- the files git ignores
const state = process.env.AUDIT6_STATE;
const isState = (p: unknown) => String(p).endsWith("/scripts/state/mainnet.json");
const isStateDir = (p: unknown) => String(p).endsWith("/scripts/state");
const isWasm = (p: unknown) => String(p).endsWith("/output-docker/mvxvest/mvxvest.wasm");
const isHash = (p: unknown) => String(p).endsWith("/output-docker/mvxvest/mvxvest.codehash.txt");
const real = { exists: fs.existsSync, read: fs.readFileSync, write: fs.writeFileSync, mkdir: fs.mkdirSync };
fs.existsSync = ((p: fs.PathLike) => (isState(p) ? state !== undefined : isWasm(p) || isHash(p) ? true : real.exists(p))) as typeof fs.existsSync;
fs.readFileSync = ((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
  if (isState(p)) return state ?? "{}";
  // A stand-in for the build: the wasm magic and version, nothing more.
  if (isWasm(p)) return Buffer.from("0061736d01000000", "hex");
  if (isHash(p)) return `${RELEASE_HASH}\n`;
  return (real.read as (...a: unknown[]) => unknown)(p, ...rest);
}) as typeof fs.readFileSync;
fs.writeFileSync = ((p: fs.PathOrFileDescriptor, data: unknown, ...rest: unknown[]) => {
  if (isState(p)) {
    process.stderr.write(`AUDIT6_WRITE ${String(data).replace(/\s+/g, " ")}\n`);
    return;
  }
  return (real.write as (...a: unknown[]) => unknown)(p, data, ...rest);
}) as typeof fs.writeFileSync;
fs.mkdirSync = ((p: fs.PathLike, ...rest: unknown[]) =>
  isStateDir(p) ? undefined : (real.mkdir as (...a: unknown[]) => unknown)(p, ...rest)) as typeof fs.mkdirSync;
syncBuiltinESMExports();

// ------------------------------------------------------------- the chain
const base64 = (bytes: Buffer | string) => Buffer.from(bytes).toString("base64");
const isMultisig = (address: string) => address === OWNER || address === OTHER_MULTISIG;

const accountOf = (address: string): Record<string, unknown> => {
  if (address === MAINNET_CONTRACT || address === OWN_CONTRACT) {
    return {
      address,
      balance: "0",
      shard: 0,
      code: "0061736d01000000",
      codeHash: base64(Buffer.from(RELEASE_HASH, "hex")),
      // The copy's own contract is still owned by the wallet that deployed it.
      ownerAddress: address === MAINNET_CONTRACT && !beforeHandover ? OWNER : DEPLOYER,
      isUpgradeable: true,
      isReadable: true,
      isPayable: false,
      isPayableBySmartContract: false,
    };
  }
  // Each multisig is upgradeable and its own owner, as mainnet's (metadata 0506): the API states both for
  // every contract, and the hand-over reads them (sixth audit, A6-FND-05).
  if (isMultisig(address)) return { address, balance: "0", shard: 1, code: "0061736d01000000", nonce: 0, ownerAddress: address, isUpgradeable: true };
  return { address, balance: "0", shard: 1, nonce: 0 };
};

const answerOf = (scAddress: string, funcName: string): string[] => {
  if (scAddress === MAINNET_CONTRACT || scAddress === OWN_CONTRACT) {
    if (funcName === "getClaimKeyCollection") return [base64("VESTKEY-f56bea")];
    if (funcName === "getCancelKeyCollection") return [base64("VESTCANCEL-ae94f5")];
    if (funcName === "isCreationPaused") return [paused ? base64(Buffer.from([1])) : ""];
    if (funcName === "getFee") return [base64(Buffer.from("016345785d8a0000", "hex"))];
    return [];
  }
  if (isMultisig(scAddress)) {
    if (funcName === "getQuorum") return [base64(Buffer.from([2]))];
    if (funcName === "getNumBoardMembers") return [base64(Buffer.from([3]))];
    if (funcName === "getAllBoardMembers") return BOARD.map(base64);
    // No action yet: getActionLastIndex is 0.
    return [""];
  }
  return [];
};

const read = (method: string, url: string, body: unknown): unknown => {
  const path = new URL(url).pathname;
  if (method === "POST" && /\/query$/.test(path)) {
    const query = body as { scAddress: string; funcName: string };
    log(`query ${query.scAddress} ${query.funcName}`);
    const result = { returnData: answerOf(query.scAddress, query.funcName), returnCode: "ok", returnMessage: "" };
    return path.endsWith("/vm-values/query") ? { data: { data: result }, code: "successful" } : result;
  }
  log(`${method} ${url}`);
  const account = /^\/accounts\/(erd1[0-9a-z]{58})$/.exec(path);
  if (method === "GET" && account) return accountOf(account[1]);
  // Anything else (a transaction, a cost estimate) has no answer here: this
  // stand-in never takes a transaction.
  throw new Error(`audit6_fork_mock: no answer for ${method} ${url}`);
};

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  // A HEAD of a picture (the display step) is answered without a body.
  if (method === "HEAD") return new Response(null, { status: 200 });
  return new Response(JSON.stringify(read(method, String(input), body)), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

// The SDK's own reads (a controller's query, an account's nonce) go through
// axios: the same stand-in answers them, and nothing else gets out.
const require = createRequire(import.meta.url);
const axios = createRequire(require.resolve("@multiversx/sdk-core"))("axios");
const adapter = async (config: { method?: string; url?: string; baseURL?: string; data?: unknown }) => {
  const url = /^https?:/.test(config.url ?? "") ? String(config.url) : `${config.baseURL ?? ""}${config.url ?? ""}`;
  const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
  // As text: the SDK parses the body itself (large numbers kept exact).
  const data = JSON.stringify(read((config.method ?? "get").toUpperCase(), url, body));
  return { data, status: 200, statusText: "OK", headers: {}, config, request: {} };
};
axios.defaults.adapter = adapter;
if (axios.default?.defaults) axios.default.defaults.adapter = adapter;
