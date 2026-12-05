// Sixth audit (5 Dec 2026), proto, A6-PRO-01: a stand-in for the network,
// loaded before src/multisig.ts with
// `node --import tsx --import ./src/audit6_proto_A6-PRO-01_mock.ts`, like the
// earlier audits' mocks. It holds one pending action #7: an upgrade of the
// vesting contract from a source whose code the API returns in full and
// labels truthfully, in the multisig's shard, not upgradeable.
// A6_PRO_01_SOURCE_BYTES sets the source's size (default: the 29,464 bytes of
// version 4). Every address here is made up. Nothing touches a real network.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Address } from "@multiversx/sdk-core";
import { blake2b } from "@noble/hashes/blake2b";

/** A contract address that nobody deployed: eight zero bytes, the VM's two, then a filler. */
const contract = (filler: number) =>
  new Address(Buffer.concat([Buffer.alloc(8), Buffer.from([5, 0]), Buffer.alloc(22, filler)])).toBech32();

export const MULTISIG = contract(0x11);
export const SOURCE = contract(0x22);
/** The board member who would send the perform: a made-up wallet. */
export const BOARD = new Address(Buffer.alloc(32, 7)).toBech32();

/** The vesting contract the tool reads from its state file (CI writes one before the tests). */
const MVXVEST = ((): string => {
  try {
    return (JSON.parse(readFileSync(join(process.cwd(), "state", "devnet.json"), "utf8")) as { contract?: string }).contract ?? contract(0x33);
  } catch {
    return contract(0x33);
  }
})();

/** A source's code of `bytes` bytes: a pattern that is not all zeros. */
const codeOf = (bytes: number) => {
  const code = Buffer.alloc(bytes);
  for (let i = 0; i < code.length; i++) code[i] = (i * 7 + 3) & 0xff;
  return code;
};
/** What a signer who reproduced the build would set MVXVEST_EXPECT_HASH to. */
export const sourceHash = (bytes: number) => Buffer.from(blake2b(codeOf(bytes), { dkLen: 32 })).toString("hex");

const SOURCE_BYTES = Number(process.env.A6_PRO_01_SOURCE_BYTES ?? "29464");
const code = codeOf(SOURCE_BYTES);

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const nested = (bytes: Buffer) => Buffer.concat([u32(bytes.length), bytes]);
const addr = (bech32: string) => Buffer.from(Address.newFromBech32(bech32).toHex(), "hex");
/** Action::SCUpgradeFromSource { sc_address, amount, source, code_metadata, arguments }. */
const action = Buffer.concat([Buffer.from([8]), addr(MVXVEST), nested(Buffer.alloc(0)), addr(SOURCE), Buffer.from([0x05, 0x00]), u32(0)]);

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/query") || url.endsWith("/vm-values/query")) {
    const body = JSON.parse(String(init?.body ?? "{}")) as { funcName: string };
    const returnData = body.funcName === "getActionData" ? [action.toString("base64")] : [];
    if (url.endsWith("/vm-values/query")) return json({ data: { data: { returnData, returnCode: "ok" } }, code: "successful" });
    return json({ returnData, returnCode: "ok" });
  }
  if (url.includes(`/accounts/${SOURCE}`)) {
    return json({
      code: code.toString("hex"),
      codeHash: Buffer.from(sourceHash(SOURCE_BYTES), "hex").toString("base64"),
      shard: 1,
      isUpgradeable: false,
    });
  }
  // The multisig owns the vesting contract, as on both networks: the tool reads it (sixth audit, A6-FRK-04).
  if (url.endsWith(`/accounts/${MVXVEST}`)) return json({ shard: 0, ownerAddress: MULTISIG });
  if (url.includes(`/accounts/${MULTISIG}`)) return json({ shard: 1 });
  if (url.includes("withGuardianInfo")) return json({ nonce: 7, isGuarded: false });
  return json({});
}) as typeof fetch;
