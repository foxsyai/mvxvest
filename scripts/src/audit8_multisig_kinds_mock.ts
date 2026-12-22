// audit8_multisig_mock.ts with pending actions given whole: AUDIT8_ACTIONS (JSON) is { "<id>": "<the action's bytes in
// hex>" }, answered before what AUDIT7_CHAIN holds.

import "./audit8_multisig_mock.ts";

const actions = JSON.parse(process.env.AUDIT8_ACTIONS ?? "{}") as Record<string, string>;
const chain = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (new URL(String(input)).pathname === "/query") {
    const { funcName, args = [] } = JSON.parse(String(init?.body)) as { funcName: string; args?: string[] };
    const bytes = funcName === "getActionData" && actions[String(Number.parseInt(args[0] || "0", 16))];
    if (bytes) return new Response(JSON.stringify({ returnData: [Buffer.from(bytes, "hex").toString("base64")], returnCode: "ok" }), { status: 200 });
  }
  return chain(input, init);
}) as typeof fetch;
