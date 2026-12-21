// Seventh audit, nr 13: two different setKeyDisplay calls read the same.
//
// The arguments are shown between quotes and joined with a comma, and a quote
// inside one was shown as it is. So a single argument (metadata that holds
// `", "https://...png", "https://...svg`, and no image at all) read exactly
// like the honest metadata and two images: the second signer approved a call
// other than the one on the screen.
//
//   cd scripts && node --import tsx --test src/audit7_nr13_quoted_arguments.test.ts
//
// The control passes on 66785bc; the test marked FAILS fails there.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

// As in audit7_multisig_mock.ts (not imported: the mock replaces `fetch` in whatever process loads it).
const MULTISIG = "erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3";
const PNG = "https://mvxvest.io/nft/claim-key-2.png";
const SVG = "https://mvxvest.io/nft/claim-key-2.svg";

/** What `sign 7` says of a setKeyDisplay(Claim, ...texts). */
const said = (...texts: string[]) => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("MVXVEST_")) delete env[name];
  const pending = { 7: ["setKeyDisplay", "", ...texts.map((text) => Buffer.from(text).toString("hex"))] };
  Object.assign(env, { MVXVEST_NETWORK: "devnet", MVXVEST_MULTISIG: MULTISIG, AUDIT7_CHAIN: JSON.stringify({ pending }) });
  const result = spawnSync(process.execPath, ["--import", "tsx", "--import", "./src/audit7_multisig_mock.ts", "src/multisig.ts", "sign", "7"], {
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return /call (setKeyDisplay\(.*\)) on/.exec(result.stdout)?.[1];
};

test("control: the honest call names the kind, the metadata and both images", () => {
  assert.equal(said("", PNG, SVG), `setKeyDisplay(Claim, "", "${PNG}", "${SVG}")`);
});

test("FAILS: a quote inside an argument is escaped, so another split of the arguments reads differently", () => {
  const honest = said("", PNG, SVG);
  const forged = said(`", "${PNG}", "${SVG}`);
  assert.notEqual(forged, honest);
  assert.equal(forged, `setKeyDisplay(Claim, "\\x22, \\x22${PNG}\\x22, \\x22${SVG}")`);
  assert.notEqual(said("", `${PNG}", "${SVG}`), honest);
});
