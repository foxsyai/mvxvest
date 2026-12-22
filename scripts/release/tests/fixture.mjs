// A small release of two made-up sites, signed with throwaway keys and a fake
// network that serves it: the sites as nginx would (headers from the real
// nginx file), the API and the gateway as MultiversX answers. Each test tampers
// with one thing. The contract's code is a real one, version 3 of this
// contract, kept in the repository: its blake2b-256 is its mainnet code hash.

import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blake2b256Hex } from '../blake2b.js';
import { BESIDE, FORMAT, NETWORKS, RELEASE_NAME, formatSignatures, manifestBytes, sha256, signatureLine } from '../manifest.js';
import { describeSite } from '../release.mjs';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const NGINX = readFileSync(join(REPO, 'scripts', 'server', 'nginx-mvxvest.io.conf'), 'utf8');
export const CODE = readFileSync(join(REPO, 'contracts', 'vesting', 'scenarios', 'v3', 'mvxvest-v3.wasm'));
export const CODE_HASH = blake2b256Hex(CODE);
export const OTHER_CODE = readFileSync(join(REPO, 'contracts', 'vesting', 'scenarios', 'v1', 'mvxvest-v1.wasm'));
export const COMMIT = 'a'.repeat(40);
export const ACCOUNTS = {
  mainnet: {
    contract: 'erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu',
    owner: 'erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3',
    collections: { claim: 'VESTKEY-f56bea', cancel: 'VESTCANCEL-ae94f5' }
  },
  devnet: {
    contract: 'erd1qqqqqqqqqqqqqpgqak3uxq7z93x0rgjq5e47xvcmeuauukytf6cq26xfrp',
    owner: 'erd1qqqqqqqqqqqqqpgqyhjacmc59pem8ywgu9e5met6l49mst7lerksrtaq6e',
    collections: { claim: 'VESTKEY-8f217c', cancel: 'VESTCANCEL-bd731d' }
  }
};
/** Any other address, for a wrong owner. */
export const STRANGER = 'erd1u05m7s9u4dthgzzgxd0795kaxpadhj93yv24nydjczw832a66qlsgw5esx';

/** Folders made by the tests, removed when the process ends, however it ends. */
const folders = new Set();
export const tempFolder = (prefix = 'mvxvest-release-test-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  folders.add(dir);
  return dir;
};
export const removeFolder = (dir) => {
  rmSync(dir, { recursive: true, force: true });
  folders.delete(dir);
};
process.on('exit', () => [...folders].forEach((dir) => rmSync(dir, { recursive: true, force: true })));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

export const newKey = () => generateKeyPairSync('ed25519');

/** The bytes of each site, as a build would make them. */
export const siteFiles = (network, commit = COMMIT) => ({
  'index.html': Buffer.from(
    '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <script src="/theme.js"></script>\n' +
      '    <link rel="icon" href="/favicon.ico" />\n    <!-- <script src="/a-comment.js"></script> -->\n' +
      '    <script type="module" crossorigin src="/assets/index-abc.js"></script>\n  </head>\n  <body><div id="root"></div></body>\n</html>\n'
  ),
  'theme.js': Buffer.from('document.documentElement.dataset.theme = "dark";\n'),
  'version.txt': Buffer.from(`${commit} ${network}\n`),
  'favicon.ico': Buffer.from([0, 0, 1, 0, 1, 0]),
  // What deploy.sh looks for in a bundle: the network compiled in and a production React.
  'assets/index-abc.js': Buffer.from(`var e={};var environment=e.${network};console.log("Minified React error #1");\n`),
  'nft/claim-key-2.png': Buffer.from(`a claim key picture for ${network}`),
  'nft/cancel-key.png': Buffer.from(`a cancel key picture for ${network}`),
  '.well-known/security.txt': Buffer.from('Contact: https://github.com/foxsyai/mvxvest/security/advisories/new\n'),
  'mvxvest-for-beneficiaries.pdf': Buffer.from('%PDF-1.4 a fixture\n')
});

/** Writes files into a folder: { path: bytes }. */
export const writeTree = (dir, files) => {
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), bytes);
  }
};

/** The manifest of the fixture sites, as release.mjs describes a build. */
export const fixtureManifest = ({ sequence = 1, previous = null, version = '1.0.0', commit = COMMIT } = {}) => {
  const dir = tempFolder();
  try {
    const sites = {};
    for (const network of ['devnet', 'mainnet']) {
      writeTree(join(dir, network), siteFiles(network, commit));
      sites[network] = describeSite(network, join(dir, network), NGINX);
    }
    const contract = { source: { tag: 'contract-v3', commit: 'b'.repeat(40), builderImage: `multiversx/sdk-rust-contract-builder@sha256:${'c'.repeat(64)}` } };
    for (const network of ['devnet', 'mainnet']) {
      const account = ACCOUNTS[network];
      contract[network] = {
        address: account.contract,
        codeHashes: [CODE_HASH],
        codeMetadata: '0500',
        owner: account.owner,
        collections: { ...account.collections },
        code: { codeHash: CODE_HASH, sha256: sha256(CODE), size: CODE.length, from: 'chain' }
      };
    }
    return { format: FORMAT, name: RELEASE_NAME, version, sequence, previous, commit, tag: `v${version}`, published: '2026-12-05T12:00:00Z', notes: 'A test release.', beside: { ...BESIDE }, sites, contract };
  } finally {
    removeFolder(dir);
  }
};

/** A signed release: { bytes, sig, from }. `bytes` may be handed in to sign something else. */
export const signRelease = (manifestOrBytes, keys) => {
  const bytes = manifestOrBytes instanceof Uint8Array ? manifestOrBytes : manifestBytes(manifestOrBytes);
  const lines = keys.map((key) => {
    const [, id, signature] = signatureLine(bytes, key.privateKey ?? key).split(' ');
    return { keyId: id, signature };
  });
  return { bytes, sig: formatSignatures(lines), from: 'the fixture' };
};

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

/**
 * A fake network for one release. Change `world` to tamper: world.files,
 * world.headers, world.cache, world.page, world.served, world.redirects,
 * world.chain, world.collections, world.nfts, world.txs, world.down, world.oldNginx.
 */
export const fakeWorld = (manifest, release) => {
  const world = { files: {}, headers: {}, cache: {}, served: {}, redirects: {}, chain: {}, collections: {}, nfts: {}, txs: {}, down: [], asked: [] };
  for (const network of ['devnet', 'mainnet']) {
    const site = manifest.sites[network];
    world.files[network] = siteFiles(network, manifest.commit);
    world.headers[network] = { ...site.headers };
    world.cache[network] = Object.fromEntries(Object.entries(site.files).map(([path, file]) => [path, file.cache]));
    world.served[network] = { bytes: release.bytes, sig: release.sig };
    for (const redirect of site.redirects) world.redirects[redirect.from] = { ...redirect, headers: { ...redirect.headers } };
    const account = ACCOUNTS[network];
    const code = CODE.toString('hex');
    world.chain[network] = {
      api: { address: account.contract, codeHash: Buffer.from(CODE_HASH, 'hex').toString('base64'), ownerAddress: account.owner, isUpgradeable: true, isReadable: true, isPayable: false, isPayableBySmartContract: false, isGuarded: false, code },
      gateway: { address: account.contract, codeHash: Buffer.from(CODE_HASH, 'hex').toString('base64'), ownerAddress: account.owner, codeMetadata: Buffer.from('0500', 'hex').toString('base64'), code }
    };
    for (const [kind, ticker] of Object.entries(account.collections)) {
      world.collections[ticker] = { collection: ticker, owner: account.contract };
      const picture = kind === 'claim' ? 'claim-key-2.png' : 'cancel-key.png';
      world.nfts[ticker] = [{ identifier: `${ticker}-01`, uris: [Buffer.from(`${NETWORKS[network].site}/nft/${picture}`).toString('base64')] }];
    }
  }
  const fetcher = async (url) => {
    world.asked.push(url);
    if (world.down.some((prefix) => url.startsWith(prefix))) throw new Error('connect ECONNREFUSED (the fixture)');
    if (world.redirects[url]) {
      const r = world.redirects[url];
      return new Response(null, { status: r.status, headers: { location: r.location, ...r.headers } });
    }
    for (const network of ['devnet', 'mainnet']) {
      const { site, api, gateway } = NETWORKS[network];
      const chain = world.chain[network];
      if (url.startsWith(`${site}/`)) {
        const path = decodeURIComponent(new URL(url).pathname.slice(1));
        const headers = { ...world.headers[network] };
        const document = () => {
          const cache = world.cache[network]['index.html'];
          return new Response(world.files[network]['index.html'], { status: 200, headers: { ...headers, ...(cache ? { 'cache-control': cache } : {}) } });
        };
        if (path in BESIDE) {
          const served = world.served[network];
          if (!served) return document();
          return new Response(path === 'release.json' ? served.bytes : served.sig, { status: 200, headers });
        }
        if (path in world.files[network]) {
          const cache = world.cache[network][path];
          return new Response(world.files[network][path], { status: 200, headers: { ...headers, ...(cache ? { 'cache-control': cache } : {}) } });
        }
        // The nginx file answers 404 for a page or an SVG it does not name; the one before it sent the document
        // (world.oldNginx).
        if (!world.oldNginx && /\.(?:html?|svgz?)$/i.test(path)) return new Response('not found', { status: 404, headers });
        return document();
      }
      if (url === `${api}/accounts/${chain.api.address}`) return json(chain.api);
      if (url === `${gateway}/address/${chain.gateway.address}`) return json({ data: { account: chain.gateway }, code: 'successful' });
      const collection = new RegExp(`^${api.replace(/\./g, '\\.')}/collections/([A-Za-z0-9-]+)(/nfts\\?.*)?$`).exec(url);
      if (collection) {
        if (collection[2]) return json(world.nfts[collection[1]] ?? []);
        return world.collections[collection[1]] ? json(world.collections[collection[1]]) : json({ message: 'not found' }, 404);
      }
      const tx = new RegExp(`^(${api.replace(/\./g, '\\.')}/transactions|${gateway.replace(/\./g, '\\.')}/transaction)/([0-9a-f]{64})\\?`).exec(url);
      if (tx) {
        const found = world.txs[tx[2]];
        if (!found) return json({ message: 'not found' }, 404);
        return tx[1].startsWith(api) ? json(found.api) : json({ data: { transaction: found.gateway }, code: 'successful' });
      }
    }
    return json({ message: `the fixture does not know ${url}` }, 404);
  };
  return { world, fetcher };
};

/** A performAction of the owners' multisig whose result carries `note`, as the API and the gateway answer it. */
export const anchorTx = ({ owner = ACCOUNTS.mainnet.owner, sender = owner, note, time = 1800000000 }) => ({
  api: {
    sender: STRANGER,
    receiver: owner,
    status: 'success',
    function: 'performAction',
    timestamp: time,
    results: [{ sender, receiver: STRANGER, value: '0', data: Buffer.from(note).toString('base64') }]
  },
  gateway: {
    sender: STRANGER,
    receiver: owner,
    status: 'success',
    timestamp: time,
    smartContractResults: [{ sender, receiver: STRANGER, value: 0, data: note }]
  }
});
