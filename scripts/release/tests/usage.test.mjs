// The usage release.mjs prints names every command it runs (the review of the eighth audit's follow-up: site and
// facts were missing).
//
//   node --test scripts/release/tests/usage.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { REPO } from './fixture.mjs';

const TOOL = join(REPO, 'scripts', 'release', 'release.mjs');

it('names every command release.mjs runs', () => {
  const commands = [...new Set([...readFileSync(TOOL, 'utf8').matchAll(/command === '([a-z]+)'/g)].map((m) => m[1]))];
  assert.ok(commands.length >= 6, commands.join());
  const run = spawnSync('node', [TOOL], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  for (const command of commands) assert.match(run.stdout + run.stderr, new RegExp(`release\\.mjs ${command} `), command);
});
