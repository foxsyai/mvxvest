// Seventh audit (multisig.ts): a stand-in for devnet, loaded before
// src/multisig.ts with `node --import tsx --import ./src/audit7_multisig_mock.ts`.
// Built like audit5_multisig_mock.ts; every read goes through `fetch` and
// nothing here touches a real network. AUDIT7_CHAIN (JSON) says what the
// chain holds, so each test writes down the state it is about:
//
//   pending    { "<id>": [endpoint, ...arguments in hex] }: the multisig's pending calls on the vesting contract
//   last       getActionLastIndex (the highest pending id unless set)
//   events     the vesting contract's events, in the shape /events gives the site (dapp/src/chain/reads.ts:
//              topics and data in hex)
//   unfiltered the events come whatever topic was asked for
//   surplus    getSurplus (2,000,000 units unless set)
//   signatures the valid signatures of each pending action (1 unless set)
//   fails      { "<view>" or "<view> <first argument>" or "events": how }: the reads that fail, one of
//              "http" (429 with a JSON body), "code" (the VM's answer is not ok), "body" (200 without returnData) or
//              "empty" (ok, but no value)

import { Address } from "@multiversx/sdk-core";

export const MULTISIG = "erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3";
/** The devnet contract, as scripts/state/devnet.json names it (CI writes that file). */
export const MVXVEST = "erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp";

interface Chain {
  pending?: Record<string, string[]>;
  last?: number;
  events?: Record<string, unknown>[];
  unfiltered?: boolean;
  surplus?: number;
  signatures?: number;
  fails?: Record<string, "http" | "code" | "body" | "empty">;
}
const chain = JSON.parse(process.env.AUDIT7_CHAIN ?? "{}") as Chain;

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const nested = (bytes: Buffer) => Buffer.concat([u32(bytes.length), bytes]);
const big = (n: number) => (n ? Buffer.from(n.toString(16).padStart(n.toString(16).length + (n.toString(16).length % 2), "0"), "hex") : Buffer.alloc(0));
/** Action::SendAsyncCall(CallActionData { to, egld_amount, endpoint_name, arguments }). */
const action = ([endpoint, ...args]: string[]) =>
  Buffer.concat([
    Buffer.from([6]),
    Buffer.from(Address.newFromBech32(MVXVEST).toHex(), "hex"),
    nested(Buffer.alloc(0)),
    nested(Buffer.from(endpoint)),
    u32(args.length),
    ...args.map((arg) => nested(Buffer.from(arg, "hex"))),
  ]);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const failure = (how: "http" | "code" | "body" | "empty") => {
  if (how === "http") return json({ statusCode: 429, message: "Too Many Requests" }, 429);
  if (how === "code") return json({ returnData: null, returnCode: "execution failed", returnMessage: "stand-in failure" });
  if (how === "empty") return json({ returnData: [], returnCode: "ok" });
  return json({});
};

const answer = (funcName: string, args: string[]): string[] => {
  const pending = chain.pending ?? {};
  const mine = pending[Number.parseInt(args[0] || "0", 16)];
  switch (funcName) {
    case "getActionLastIndex":
      return [big(chain.last ?? Math.max(0, ...Object.keys(pending).map(Number))).toString("base64")];
    case "getActionData":
      return mine ? [action(mine).toString("base64")] : [""];
    case "getActionValidSignerCount":
      return [big(mine ? (chain.signatures ?? 1) : 0).toString("base64")];
    case "getSurplus":
      return [big(chain.surplus ?? 2_000_000).toString("base64")];
    case "getQuorum":
      return [big(2).toString("base64")];
    case "getAllBoardMembers":
      return ["11", "22", "33"].map((byte) => Buffer.from(byte.repeat(32), "hex").toString("base64"));
    default:
      return [];
  }
};

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.pathname === "/query") {
    const { funcName, args = [] } = JSON.parse(String(init?.body)) as { funcName: string; args?: string[] };
    const how = chain.fails?.[funcName] ?? chain.fails?.[`${funcName} ${args[0]}`];
    return how ? failure(how) : json({ returnData: answer(funcName, args), returnCode: "ok" });
  }
  if (url.pathname === "/events") {
    if (chain.fails?.events) return failure(chain.fails.events);
    // The API's filters, as the site uses them: the address and one topic, in any position.
    const topic = url.searchParams.get("topics");
    const from = Number(url.searchParams.get("from") ?? 0);
    const size = Number(url.searchParams.get("size") ?? 25);
    const events = url.searchParams.get("address") === MVXVEST ? (chain.events ?? []) : [];
    return json(events.filter((event) => chain.unfiltered || !topic || (event.topics as string[]).includes(topic)).slice(from, from + size));
  }
  if (url.pathname === `/accounts/${MVXVEST}`) return json({ shard: 0, ownerAddress: MULTISIG });
  return json({});
}) as typeof fetch;
