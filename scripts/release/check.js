// The checks behind verify.mjs and deploy.sh, with the network handed in (a
// fetch function), so the tests can serve tampered sites and chains without
// touching the real ones.
//
// Every finding has a code (what was compared) and a kind: "different" (the
// check ran and something is not what the release says: exit 1), "unknown" (it
// could not run: exit 2) or "note". Exit 0 needs no finding of either kind.

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blake2b256Hex } from './blake2b.js';
import {
  BESIDE,
  CODE_METADATA,
  MAX_MANIFEST_BYTES,
  NETWORKS,
  REPOSITORY,
  checkSignatures,
  compareVersions,
  hashTree,
  isManifestError,
  keyFingerprint,
  keyId,
  pageNames,
  parseManifest,
  parseSignatures,
  sha256
} from './manifest.js';

/**
 * How much of an answer is read where the release's own file is smaller: enough to name a changed file by
 * its hash, little enough for whatever a site sends in its place.
 */
const SPARE_BYTES = 512 << 10;
/** How long one request may take, to the last byte of its answer, and how many times that the whole check may. */
export const REQUEST_SECONDS = 60;
const WHOLE_CHECK = 10;
/** How many names from outside the release are reported one by one: a changed page can hold any number. */
const NAMES_TOLD = 20;
/**
 * The routes compared with the document: the root, one deep path that is no
 * route, and the first part of every route of the app
 * (dapp/src/localConstants/routes/routeNames.enums.ts). A server that answers
 * routes from folders (`$uri/` in try_files) redirects the bare name of one, so
 * a page added at any depth under a route shows here.
 */
export const ROUTES = ['/', '/vesting/1', '/create', '/mine', '/created', '/guide', '/v', '/t', '/a', '/k'];
// A page no release holds: the nginx file of 0.2.4 and later releases answers it with 404, where the one before it
// sent the app. The address says what it is to whoever reads the server's log.
export const NOT_A_PAGE = '/mvxvest-verifier-no-such-page.html';
export const NOT_A_PAGE_SINCE = '0.2.4';
/** The note the owners' multisig sends to anchor the release keys (docs/RELEASING.md). */
export const ANCHOR_NOTE = 'mvxvest-release-keys';

/** The longest text of a finding: a site may put a MiB where a number belongs. */
const MOST_CHARS = 4000;

/**
 * A text as one line that only shows: a site, an API or an error that quotes them may hold escape codes that
 * rewrite a terminal, new lines, marks that turn the reading order, or "##[", which GitHub Actions reads as a
 * command anywhere in a line ("::" only at its start, where every line here has the tool's own words).
 */
export const plain = (text) =>
  String(text)
    .slice(0, MOST_CHARS)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`)
    .replaceAll('##[', '##\\[');

export class Report {
  constructor(log = () => {}) {
    this.findings = [];
    this.log = log;
  }
  add(kind, code, said) {
    const text = plain(said);
    this.findings.push({ kind, code, text });
    const mark = { ok: 'ok  ', note: 'note', different: 'DIFFERENT', unknown: 'COULD NOT CHECK' }[kind];
    this.log(`  ${mark}  ${text}`);
  }
  ok(code, text) {
    this.add('ok', code, text);
  }
  note(code, text) {
    this.add('note', code, text);
  }
  differ(code, text) {
    this.add('different', code, text);
  }
  cannot(code, text) {
    this.add('unknown', code, text);
  }
  has(kind, code) {
    return this.findings.some((f) => f.kind === kind && (code === undefined || f.code === code));
  }
  get status() {
    return this.has('different') ? 1 : this.has('unknown') ? 2 : 0;
  }
}

const short = (hex) => `${String(hex).slice(0, 12)}...`;
const urlOf = (base, path) => `${base}/${path.split('/').map(encodeURIComponent).join('/')}`;

class TooLarge extends Error {}

/** The bytes of an answer, counted as they come: past `limit` the rest is not read. */
export const bodyOf = async (response, limit) => {
  const parts = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > limit) throw new TooLarge(`the answer is larger than ${limit} bytes`);
    parts.push(part);
  }
  return Buffer.concat(parts);
};

/**
 * The same fetcher and pause, held to a time: `seconds` for a request with its whole answer and ten times
 * that for the check. After that every request fails at once, so what is left is reported as not checked
 * and a site that answers slowly on purpose cannot keep the check from its summary.
 */
export const withinTime = ({ fetcher, pause, seconds = REQUEST_SECONDS }) => {
  const whole = seconds * WHOLE_CHECK;
  const end = performance.now() + whole * 1000;
  const left = () => end - performance.now();
  return {
    fetcher: async (url, init) => {
      if (left() <= 0) throw new Error(`the check ran out of its ${whole} seconds`);
      return fetcher(url, { ...init, signal: AbortSignal.timeout(Math.ceil(Math.min(seconds * 1000, left()))) });
    },
    pause: async () => {
      if (left() > 0) await pause();
    }
  };
};

/** A site's answer for one path, from the site itself: no redirect followed, no compression, no cache. */
const ask = (fetcher, url) =>
  fetcher(url, { redirect: 'manual', cache: 'no-store', headers: { 'accept-encoding': 'identity' } });

const getJson = async (fetcher, url) => {
  const response = await fetcher(url, { redirect: 'manual', headers: { accept: 'application/json' } });
  if (response.status !== 200) throw new Error(`${url} answered ${response.status}`);
  return JSON.parse((await bodyOf(response, 4 << 20)).toString('utf8'));
};

// --- the signature and the manifest ---------------------------------------------------

/**
 * The signature first, then the strict reader. Returns the manifest or null
 * after reporting why it cannot be trusted.
 */
export const checkRelease = (report, { bytes, sig }, keys) => {
  let signed;
  try {
    signed = checkSignatures(bytes, sig, keys);
  } catch (error) {
    report.differ('signature', `${error.message}. Do not trust this release.`);
    return null;
  }
  if (signed.bad.length) {
    report.differ('signature', `the signature of key ${short(signed.bad[0])} does not verify: the manifest was changed after it was signed. Do not trust it.`);
    return null;
  }
  if (!signed.trusted.length) {
    report.differ('signature', 'release.json is not signed by a key in release-key.pub. Do not trust it.');
    return null;
  }
  for (const id of signed.unknown) report.note('signature', `also signed by key ${short(id)}, which release-key.pub does not hold (not checked)`);
  const names = keys.filter((key) => signed.trusted.includes(keyId(key))).map(keyFingerprint);
  report.ok('signature', `signed by ${names.join(' and ')}`);
  try {
    return { manifest: parseManifest(bytes), signedBy: signed.trusted };
  } catch (error) {
    if (!isManifestError(error)) throw error;
    report.differ('manifest', `${error.message}. Do not trust it.`);
    return null;
  }
};

// --- a release folder on this machine (deploy.sh) ------------------------------------------

/**
 * The files deploy.sh is about to upload are exactly the release's: every
 * listed file with its sha256 and size, nothing more, no link. The release
 * itself may sit beside them (release.json and its signatures), byte for byte.
 */
export const checkFolder = (report, manifest, network, dir, release) => {
  const listed = manifest.sites[network].files;
  let found;
  try {
    found = hashTree(dir);
  } catch (error) {
    report.differ('folder', `${dir}: ${error.message}`);
    return;
  }
  let bad = 0;
  for (const name of Object.keys(BESIDE)) {
    if (!(name in found)) continue;
    const own = name === 'release.json' ? release?.bytes : release?.sig;
    if (own === undefined || found[name].sha256 !== sha256(own)) {
      bad++;
      report.differ('folder', `${network}/${name} is not this release's ${name}`);
    }
    delete found[name];
  }
  for (const [path, file] of Object.entries(listed)) {
    const here = found[path];
    if (!here) {
      bad++;
      report.differ('folder', `${network}/${path} is missing from ${dir}`);
    } else if (here.sha256 !== file.sha256 || here.size !== file.size) {
      bad++;
      report.differ('folder', `${network}/${path} is ${short(here.sha256)} (${here.size} bytes), not ${short(file.sha256)} (${file.size} bytes)`);
    }
  }
  for (const path of Object.keys(found)) {
    if (!(path in listed)) {
      bad++;
      report.differ('folder', `${network}/${path} is in ${dir} but not in the release`);
    }
  }
  if (!bad) report.ok('folder', `${dir} holds exactly the ${Object.keys(listed).length} files of ${network}`);
};

/** release.json and release.json.sig from a folder. */
export const readFolderRelease = (dir) => {
  for (const name of Object.keys(BESIDE)) {
    const path = join(dir, name);
    if (!existsSync(path) || !lstatSync(path).isFile()) throw new Error(`${path} is not a file`);
  }
  return { bytes: readFileSync(join(dir, 'release.json')), sig: readFileSync(join(dir, 'release.json.sig'), 'utf8'), from: dir };
};

// --- a live site ------------------------------------------------------------------------------

/** How much of an answer to read for a file of the release. */
const roomFor = (file) => Math.max(file.size, SPARE_BYTES);

/** An answer that failed while it was read is still different when its status or its size already is. */
const isDifferent = (error, response) => error instanceof TooLarge || (response !== undefined && response.status !== 200);

const compareHeaders = (expected, response) => {
  const wrong = [];
  for (const [name, value] of Object.entries(expected)) {
    const got = response.headers.get(name);
    if (got !== value) wrong.push({ name, got, value });
  }
  return wrong;
};

/** One of the release's two files as a site serves it; null when it serves none or something too large to be it. */
const servedFile = async (fetcher, url, limit) => {
  const response = await ask(fetcher, url);
  if (response.status !== 200) return null;
  try {
    return await bodyOf(response, limit);
  } catch (error) {
    if (error instanceof TooLarge) return null;
    throw error;
  }
};

/**
 * The release and its signatures as a site serves them beside its files, or
 * null when it serves none (nginx answers an unknown path with the page).
 */
export const readServedRelease = async (fetcher, base) => {
  const bytes = await servedFile(fetcher, `${base}/release.json`, MAX_MANIFEST_BYTES);
  if (!bytes) return null;
  try {
    JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  const sig = await servedFile(fetcher, `${base}/release.json.sig`, 1 << 16);
  return { bytes, sig: sig?.toString('utf8') ?? '', from: base };
};

/**
 * Every file of one site, its headers, the document's routes, what the page
 * names and the redirects to it, compared with the release.
 */
export const checkSite = async (report, { manifest, network, base, fetcher, pause, release }) => {
  const site = manifest.sites[network];
  const files = site.files;
  const headerTrouble = new Map();
  const noteHeaders = (path, wrong) => {
    for (const { name, got, value } of wrong) {
      const key = `${name}\u0000${got}`;
      if (!headerTrouble.has(key)) headerTrouble.set(key, { name, got, value, paths: [] });
      headerTrouble.get(key).paths.push(path);
    }
  };
  let same = 0;
  let unread = 0;
  for (const [path, file] of Object.entries(files)) {
    await pause();
    let response;
    let bytes;
    try {
      response = await ask(fetcher, urlOf(base, path));
      bytes = await bodyOf(response, roomFor(file));
    } catch (error) {
      if (isDifferent(error, response)) {
        report.differ('file', `${network} /${path} answered ${response.status}: ${error.message}, not ${short(file.sha256)} (${file.size} bytes)`);
        continue;
      }
      unread++;
      report.cannot('file', `${network} /${path} could not be read: ${error?.message ?? error}`);
      continue;
    }
    if (response.status !== 200) {
      report.differ('file', `${network} /${path} answered ${response.status}, not 200`);
      continue;
    }
    const got = sha256(bytes);
    if (got !== file.sha256 || bytes.length !== file.size) {
      report.differ('file', `${network} /${path} is ${short(got)} (${bytes.length} bytes), not ${short(file.sha256)} (${file.size} bytes)`);
    } else same++;
    noteHeaders(`/${path}`, compareHeaders(site.headers, response));
    const cache = response.headers.get('cache-control');
    if (cache !== file.cache) {
      report.differ('cache', `${network} /${path} is sent with Cache-Control ${cache === null ? '(none)' : JSON.stringify(cache)}, not ${file.cache === null ? '(none)' : JSON.stringify(file.cache)}`);
    }
  }
  const count = Object.keys(files).length;
  if (same === count) report.ok('file', `${network}: all ${count} files are byte for byte the release's`);
  else if (!unread) report.note('file', `${network}: ${same} of ${count} files are the release's`);

  // The document under its routes; what the page it is names and runs.
  let page;
  for (const route of ROUTES) {
    await pause();
    let response;
    try {
      response = await ask(fetcher, `${base}${route}`);
      const bytes = await bodyOf(response, roomFor(files['index.html']));
      if (response.status !== 200 || sha256(bytes) !== files['index.html'].sha256) {
        report.differ('route', `${network} ${route} answers ${response.status} with ${short(sha256(bytes))}, not the release's index.html`);
      }
      noteHeaders(route, compareHeaders(site.headers, response));
      const cache = response.headers.get('cache-control');
      if (cache !== files['index.html'].cache) {
        report.differ('cache', `${network} ${route} is sent with Cache-Control ${cache === null ? '(none)' : JSON.stringify(cache)}, not ${JSON.stringify(files['index.html'].cache)}`);
      }
      if (route === '/') page = bytes.toString('utf8');
    } catch (error) {
      if (isDifferent(error, response)) report.differ('route', `${network} ${route} answers ${response.status}: ${error.message}, not the release's index.html`);
      else report.cannot('route', `${network} ${route} could not be read: ${error?.message ?? error}`);
    }
  }
  if (page !== undefined) {
    const { names, scripts } = pageNames(page);
    const origin = new URL(base).origin;
    const outside = names.filter((name) => {
      try {
        const url = new URL(name, `${origin}/`);
        return url.origin !== origin || !Object.hasOwn(files, decodeURIComponent(url.pathname.slice(1)));
      } catch {
        // No address, or one whose percent signs are broken: no file has that name.
        return true;
      }
    });
    for (const name of outside.slice(0, NAMES_TOLD)) report.differ('page-name', `${network}: the page names ${name.slice(0, 100)}, which is not a file of the release`);
    if (outside.length > NAMES_TOLD) report.differ('page-name', `${network}: the page names ${outside.length - NAMES_TOLD} more that are not files of the release`);
    const extra = scripts.filter((script, i) => script !== site.page.scripts[i]);
    if (scripts.length !== site.page.scripts.length || extra.length) {
      report.differ('page-script', `${network}: the page runs ${JSON.stringify(scripts).slice(0, 2000)}, not the release's ${JSON.stringify(site.page.scripts)}`);
    }
    if (!outside.length && !extra.length && scripts.length === site.page.scripts.length) {
      report.ok('page', `${network}: the page names only files of the release and runs only its ${scripts.length} scripts`);
    }
  }

  // The release is put on the server with its nginx file by hand. From 0.2.4 on that file answers a page it does not
  // name with 404: whether the server does, by a page no release holds. Its status decides; the body is only drained.
  if (compareVersions(manifest.version, NOT_A_PAGE_SINCE) >= 0) {
    await pause();
    let response;
    try {
      response = await ask(fetcher, `${base}${NOT_A_PAGE}`);
    } catch (error) {
      report.cannot('not-found', `${network} ${NOT_A_PAGE} could not be read: ${error?.message ?? error}`);
    }
    if (response) {
      await bodyOf(response, SPARE_BYTES).catch(() => {});
      if (response.status === 404) report.ok('not-found', `${network}: ${NOT_A_PAGE}, which is no file of the release, is answered with 404`);
      else report.differ('not-found', `${network} ${NOT_A_PAGE}, which is no file of the release, answers ${response.status}, not 404 as the release's nginx file answers it`);
    }
  }

  for (const redirect of site.redirects) {
    await pause();
    try {
      const response = await ask(fetcher, redirect.from);
      const location = response.headers.get('location');
      const wrong = compareHeaders(redirect.headers, response);
      if (response.status !== redirect.status || location !== redirect.location) {
        report.differ('redirect', `${redirect.from} answers ${response.status} to ${location}, not ${redirect.status} to ${redirect.location}`);
      } else if (wrong.length) {
        for (const { name, got, value } of wrong) report.differ('header', `${redirect.from}: ${name} is ${got === null ? '(none)' : JSON.stringify(got.slice(0, 80))}, not ${JSON.stringify(value.slice(0, 80))}`);
      } else report.ok('redirect', `${redirect.from} leads to ${redirect.location}`);
    } catch (error) {
      report.cannot('redirect', `${redirect.from} could not be read: ${error?.message ?? error}`);
    }
  }

  for (const { name, got, value, paths } of headerTrouble.values()) {
    const where = paths.length > 3 ? `${paths.length} answers, ${paths.slice(0, 3).join(', ')} among them` : paths.join(', ');
    report.differ('header', `${network}: ${name} is ${got === null ? '(none)' : JSON.stringify(got)} on ${where}, not ${JSON.stringify(value)}`);
  }
  if (!headerTrouble.size) report.ok('header', `${network}: every answer carries the ${Object.keys(site.headers).length} headers of the release`);

  // The release itself, beside the files.
  await pause();
  try {
    const served = await readServedRelease(fetcher, base);
    if (!served) report.differ('served-release', `${network} serves no release.json: it does not name a signed release`);
    else if (!Buffer.from(served.bytes).equals(Buffer.from(release.bytes))) {
      let other = 'another manifest';
      try {
        other = `release ${JSON.parse(Buffer.from(served.bytes).toString('utf8')).sequence}`;
      } catch {
        // Named as another manifest.
      }
      report.differ('served-release', `${network} serves ${other} as release.json, not release ${manifest.sequence}`);
    } else {
      try {
        parseSignatures(served.sig);
        report.ok('served-release', `${network} names this release in release.json`);
      } catch (error) {
        report.differ('served-release', `${network} serves release.json.sig that is not a signature list: ${error.message}`);
      }
    }
  } catch (error) {
    report.cannot('served-release', `${network}: release.json could not be read: ${error?.message ?? error}`);
  }
};

// --- the chain ---------------------------------------------------------------------------------

const metadataOfApi = (account) =>
  Buffer.from([
    (account.isUpgradeable ? 1 : 0) | (account.isReadable ? 4 : 0) | (account.isGuarded ? 8 : 0),
    (account.isPayable ? 2 : 0) | (account.isPayableBySmartContract ? 4 : 0)
  ]).toString('hex');
const hexOfBase64 = (value) => Buffer.from(String(value ?? ''), 'base64').toString('hex');

/**
 * The contract a site names, read from the API and from the gateway: code
 * hash, owner, code metadata and the code itself, hashed here; both key
 * collections; and where one key of each shows its picture.
 */
export const checkChain = async (report, { manifest, network, fetcher, pause }) => {
  const contract = manifest.contract[network];
  const { api, gateway, site } = NETWORKS[network];
  let fromApi;
  let fromGateway;
  try {
    await pause();
    fromApi = await getJson(fetcher, `${api}/accounts/${contract.address}`);
    await pause();
    const answer = await getJson(fetcher, `${gateway}/address/${contract.address}`);
    fromGateway = answer?.data?.account;
    if (!fromGateway) throw new Error(`${gateway} gave no account`);
  } catch (error) {
    report.cannot('chain', `${network}: the contract could not be read from both sources: ${error?.message ?? error}`);
    return;
  }
  const read = {
    api: { hash: hexOfBase64(fromApi.codeHash), owner: fromApi.ownerAddress, metadata: metadataOfApi(fromApi), code: String(fromApi.code ?? '') },
    gateway: { hash: hexOfBase64(fromGateway.codeHash), owner: fromGateway.ownerAddress, metadata: hexOfBase64(fromGateway.codeMetadata), code: String(fromGateway.code ?? '') }
  };
  for (const field of ['hash', 'owner', 'metadata', 'code']) {
    if (read.api[field] !== read.gateway[field]) {
      report.differ('chain-sources', `${network}: the API and the gateway disagree on the contract's ${field === 'hash' ? 'code hash' : field}`);
      return;
    }
  }
  const { hash, owner, metadata } = read.api;
  const before = report.findings.length;
  if (!contract.codeHashes.includes(hash)) report.differ('chain-hash', `${network}: the contract runs code ${hash}, which the release does not list`);
  if (owner !== contract.owner) report.differ('chain-owner', `${network}: the contract's owner is ${owner}, not ${contract.owner}`);
  if (metadata !== CODE_METADATA) report.differ('chain-metadata', `${network}: the contract's code metadata is ${metadata}, not ${CODE_METADATA}`);
  const code = Buffer.from(read.api.code, 'hex');
  if (!code.length || code.toString('hex') !== read.api.code.toLowerCase()) {
    report.cannot('chain-code', `${network}: the chain gave no code to hash`);
  } else if (blake2b256Hex(code) !== hash) {
    report.differ('chain-code', `${network}: the code the chain returns hashes to ${blake2b256Hex(code)}, not its code hash ${hash}`);
  } else if (hash === contract.code.codeHash && (sha256(code) !== contract.code.sha256 || code.length !== contract.code.size)) {
    report.differ('chain-code', `${network}: the code is ${short(sha256(code))} (${code.length} bytes), not the release's ${short(contract.code.sha256)}`);
  } else if (hash !== contract.code.codeHash) {
    report.note('chain-code', `${network}: the chain runs ${short(hash)}, the release's other listed hash (an upgrade under way)`);
  }
  if (!report.findings.slice(before).some((f) => f.kind === 'different' || f.kind === 'unknown')) {
    report.ok('chain', `${network}: API and gateway agree: code ${short(hash)} (blake2b-256 of the code checked here), owner ${owner.slice(0, 12)}..., metadata ${metadata}`);
  }

  for (const [kind, ticker] of Object.entries(contract.collections)) {
    try {
      await pause();
      const collection = await getJson(fetcher, `${api}/collections/${ticker}`);
      if (collection.owner !== contract.address) {
        report.differ('collection', `${network}: ${ticker} is owned by ${collection.owner}, not the contract`);
        continue;
      }
      await pause();
      const [key] = await getJson(fetcher, `${api}/collections/${ticker}/nfts?size=1&fields=identifier,uris`);
      if (!key) {
        report.note('key-picture', `${network}: ${ticker} has no key yet`);
        continue;
      }
      const uris = (key.uris ?? []).map((uri) => Buffer.from(uri, 'base64').toString('utf8'));
      const outside = uris.filter((uri) => {
        if (!uri.startsWith(`${site}/nft/`)) return true;
        const file = manifest.sites[network].files[uri.slice(site.length + 1)];
        return !file?.wallets;
      });
      if (!uris.length || outside.length) {
        report.differ('key-picture', `${network}: ${key.identifier} (a ${kind} key) shows ${outside[0] ?? 'no picture'}, which is not one of the release's /nft/ files`);
      } else report.ok('key-picture', `${network}: ${key.identifier} shows ${uris.map((u) => u.slice(site.length)).join(' and ')}, files of the release`);
    } catch (error) {
      report.cannot('collection', `${network}: ${ticker} could not be read: ${error?.message ?? error}`);
    }
  }
};

// --- the trust root: a note from the owners' multisig ------------------------------------------

/** The key ids a note names; null when the text is not such a note. */
export const parseAnchorNote = (text) => {
  const parts = String(text).split('@');
  if (parts[0] !== ANCHOR_NOTE || parts.length < 2 || parts.length > 5) return null;
  const ids = parts.slice(1);
  return ids.every((id) => /^[0-9a-f]{64}$/.test(id)) && new Set(ids).size === ids.length ? ids : null;
};

/**
 * The keys the owners' multisig anchored, from its newest note, read from the
 * API and the gateway. The owner is the contract's owner on chain, so whoever
 * can write the repository cannot name another multisig.
 */
export const checkAnchors = async (report, { manifest, anchors, signedBy, fetcher, pause }) => {
  const owner = manifest.contract.mainnet.owner;
  const { api, gateway } = NETWORKS.mainnet;
  if (!anchors.length) {
    report.note('anchor', 'the release key is not anchored on chain yet: the owners have sent no note (docs/RELEASING.md). Compare its fingerprint with SECURITY.md.');
    return;
  }
  const notes = [];
  for (const tx of anchors) {
    try {
      await pause();
      const a = await getJson(fetcher, `${api}/transactions/${tx}?withScResults=true`);
      await pause();
      const g = (await getJson(fetcher, `${gateway}/transaction/${tx}?withResults=true`))?.data?.transaction;
      const fromApi = (a.results ?? []).filter((r) => r.sender === owner).map((r) => Buffer.from(String(r.data ?? ''), 'base64').toString('utf8'));
      const fromGateway = (g?.smartContractResults ?? []).filter((r) => r.sender === owner).map((r) => String(r.data ?? ''));
      const idsApi = fromApi.map(parseAnchorNote).find(Boolean);
      const idsGateway = fromGateway.map(parseAnchorNote).find(Boolean);
      if (a.status !== 'success' || g?.status !== 'success' || a.receiver !== owner || g?.receiver !== owner || !idsApi || !idsGateway || idsApi.join() !== idsGateway.join()) {
        report.differ('anchor', `transaction ${short(tx)} is not a note from the owners' multisig ${owner.slice(0, 12)}... naming release keys, as both sources read it`);
        continue;
      }
      notes.push({ tx, time: Number(a.timestamp), ids: idsApi });
    } catch (error) {
      report.cannot('anchor', `the owners' note ${short(tx)} could not be read: ${error?.message ?? error}`);
    }
  }
  if (!notes.length) return;
  const newest = notes.sort((x, y) => y.time - x.time)[0];
  const anchored = signedBy.filter((id) => newest.ids.includes(id));
  if (!anchored.length) report.differ('anchor', `the owners' newest note (${short(newest.tx)}) names other release keys than the ones that signed this release`);
  else report.ok('anchor', `the key is anchored by the owners' multisig in ${short(newest.tx)}`);
};

// --- freshness ---------------------------------------------------------------------------------

/** Fails when a newer signed release exists than the one checked. `latest` is null when none is published. */
export const checkFreshness = (report, manifest, release, latest, keys) => {
  if (!latest) {
    report.cannot('fresh', `no published release could be read from github.com/${REPOSITORY}: whether a newer one exists is not known`);
    return;
  }
  const quiet = new Report();
  const checked = checkRelease(quiet, latest, keys);
  if (!checked) {
    report.differ('fresh', `the newest published release is not a valid signed release: ${quiet.findings.find((f) => f.kind === 'different')?.text}`);
    return;
  }
  const newest = checked.manifest;
  if (newest.sequence > manifest.sequence) {
    report.differ('fresh', `a newer signed release exists: ${newest.tag} (release ${newest.sequence}, ${newest.commit.slice(0, 7)}), not ${manifest.tag} (release ${manifest.sequence})`);
  } else if (newest.sequence === manifest.sequence && !Buffer.from(latest.bytes).equals(Buffer.from(release.bytes))) {
    report.differ('fresh', `two different signed manifests carry release number ${manifest.sequence}`);
  } else if (newest.sequence < manifest.sequence) {
    report.note('fresh', `release ${manifest.sequence} is newer than the newest published one (${newest.sequence}): publish it once the live check is OK`);
  } else report.ok('fresh', `no newer signed release exists than ${manifest.tag}`);
};

// --- all of it ----------------------------------------------------------------------------------

/**
 * Everything verify.mjs checks for one release: the signature and the manifest,
 * then each site and its contract, the owners' note and freshness. `latest` is
 * a function that returns the newest published release (null when there is
 * none); undefined skips freshness.
 */
export const verifyLive = async ({ release, keys, networks = Object.keys(NETWORKS), site, anchors = [], latest, fetcher, pause = async () => {}, log = () => {}, heading = log }) => {
  const report = new Report(log);
  heading(`Release from ${release.from}:`);
  const checked = checkRelease(report, release, keys);
  if (!checked) return { report, manifest: null };
  const { manifest, signedBy } = checked;
  heading(`  ${manifest.tag}, release ${manifest.sequence}, commit ${manifest.commit}, published ${manifest.published}`);
  for (const network of networks) {
    const base = site ?? NETWORKS[network].site;
    heading(`\n${base} (${network}), ${Object.keys(manifest.sites[network].files).length} files:`);
    await checkSite(report, { manifest, network, base, fetcher, pause, release });
    heading(`\nThe contract on ${network}, ${manifest.contract[network].address}:`);
    await checkChain(report, { manifest, network, fetcher, pause });
  }
  heading('\nThe trust root:');
  await checkAnchors(report, { manifest, anchors, signedBy, fetcher, pause });
  heading('\nFreshness:');
  if (!latest) report.note('fresh', 'not checked (--no-freshness)');
  else {
    try {
      checkFreshness(report, manifest, release, await latest(), keys);
    } catch (error) {
      report.cannot('fresh', `the newest published release could not be read: ${error?.message ?? error}`);
    }
  }
  return { report, manifest };
};
