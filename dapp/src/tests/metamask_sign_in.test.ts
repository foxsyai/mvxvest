/**
 * @jest-environment node
 */
// MetaMask's MultiversX Snap logs in only with a signed login token: without one
// it cancels before MetaMask is asked (mvxsafe, devnet, 5 Nov 2026). So every
// wallet is asked to sign one when connecting (sdk-dapp's native auth), and the
// app proves that signature itself before it acts as the address
// (chain/provenSignIn.ts; mvxsafe's audit of 6 Nov 2026, SIN-01, and of 5 Dec
// 2026, FIN-WEB-01).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '..');

/** The app's own source files, without the tests. */
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === 'tests' ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

describe('Signing in', () => {
  it('asks every wallet to sign a login token', () => {
    expect(read('initConfig.ts')).toMatch(/nativeAuth:\s*true/);
    expect(read('initConfig.ts')).not.toMatch(/nativeAuth:\s*false/);
    expect(read('config/sharedConfig.ts')).not.toMatch(
      /nativeAuth\s*=\s*false/
    );
  });

  it('never hands that token to the network', () => {
    // It proves the sign-in to whoever holds it, for 24 hours: no code may be
    // set to put it on requests.
    const handing = sources(SRC).filter((file) =>
      /setAxiosInterceptors|nativeAuthToken|bearerToken/.test(
        readFileSync(file, 'utf8')
      )
    );
    expect(handing.map((file) => file.slice(SRC.length + 1))).toEqual([]);
  });

  it('proves a session restored from storage before the app is drawn', () => {
    const entry = read('index.tsx');
    const watch = entry.search(/await watchSignIn\(\)/);
    const draw = entry.search(/createRoot\(/);
    expect(watch).toBeGreaterThan(-1);
    expect(draw).toBeGreaterThan(watch);
  });
});
