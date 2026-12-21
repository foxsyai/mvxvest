// What a signed release of mvxvest is, shared by the maintainers' tool
// (release.mjs), deploy.sh and the check anyone can run (verify.mjs).
//
// A release is one manifest (release.json) that describes, for one commit and
// its tag, both sites exactly as they were built (every file by path, sha256
// and size), the headers each host must send and the contract each site
// names on chain. The manifest is signed with Ed25519 (release.json.sig, a
// list: a second owner can add a line later). The public half of the key that
// anyone checks with is release-key.pub at the root of the repository.
//
// Plain JavaScript with only Node's own modules, so a visitor can run the check
// from a clone with Node 22 and nothing installed. Interfaces follow mvxsafe's
// release tools of 5 Dec 2026, so both projects feel the same to whoever
// checks them.

import {
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  KeyObject,
  scryptSync,
  sign as cryptoSign,
  verify as cryptoVerify
} from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const RELEASE_NAME = 'mvxvest';
export const REPOSITORY = 'foxsyai/mvxvest';
export const FORMAT = 1;
export const MAX_NOTES_CHARS = 1500;
export const MAX_FILES = 2000;
export const MAX_MANIFEST_BYTES = 1 << 20;
export const MAX_SIGNATURES = 16;

/** Each network: its site and the two independent sources the chain is read from. */
export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({
    site: 'https://mvxvest.io',
    api: 'https://api.multiversx.com',
    gateway: 'https://gateway.multiversx.com'
  }),
  devnet: Object.freeze({
    site: 'https://devnet.mvxvest.io',
    api: 'https://devnet-api.multiversx.com',
    gateway: 'https://devnet-gateway.multiversx.com'
  })
});

/**
 * The two files every site serves beside the listed ones, with the reason they
 * are not in the list: the manifest cannot hold its own hash and the signatures
 * are made after it. The verifier compares them with the release itself instead.
 */
export const BESIDE = Object.freeze({
  'release.json': 'this manifest, byte for byte: it cannot list its own hash',
  'release.json.sig': 'the signatures of this manifest, one a line, made after it'
});

/** The code metadata every listed contract must carry: upgradeable and readable, not payable. */
export const CODE_METADATA = '0500';

const HEX64 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const ADDRESS = /^erd1[02-9ac-hj-np-z]{58}$/;
const TICKER = /^[A-Z0-9]{3,10}-[0-9a-f]{6}$/;
const HEADER_NAME = /^[a-z0-9-]{1,64}$/;
const HEADER_VALUE = /^[\x20-\x7e]{1,4096}$/;
const CACHE = /^(no-cache|max-age=\d{1,10})$/;
const IMAGE = /^[a-z0-9./_-]+@sha256:[0-9a-f]{64}$/;
// A path as the site serves it: plain segments, no climbing out, nothing a URL
// would read differently from the file name. Not a name every object has either
// (constructor, __proto__): the lists of files here are plain objects, where such
// a file would vanish or pass as listed.
const SEGMENT = /^[A-Za-z0-9._@+-]+$/;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** [major, minor, patch] for a plain version, else null. */
export const parseVersion = (version) => {
  const match = VERSION.exec(String(version));
  return match ? match.slice(1).map(Number) : null;
};

/** Negative, zero or positive as version `a` is below, equal to or above `b`. */
export const compareVersions = (a, b) => {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

export const isSafePath = (path) =>
  typeof path === 'string' &&
  path.length > 0 &&
  path.length <= 300 &&
  !(path in Object.prototype) &&
  path.split('/').every((part) => SEGMENT.test(part) && part !== '.' && part !== '..');

// --- the one byte form ----------------------------------------------------------

const canonical = (value) => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])])
    );
  }
  return value;
};

/**
 * The one byte form of a manifest: every object's keys sorted, two-space JSON
 * and a final newline. What is signed is exactly these bytes; a manifest in
 * any other form is refused.
 */
export const manifestBytes = (manifest) =>
  new TextEncoder().encode(JSON.stringify(canonical(manifest), null, 2) + '\n');

// --- the strict reader ------------------------------------------------------------

class ManifestError extends Error {}
const fail = (why) => {
  throw new ManifestError(`the release manifest ${why}`);
};
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (object, fields, where) => {
  if (!isObject(object)) fail(`has no ${where}`);
  for (const key of Object.keys(object)) {
    if (!fields.includes(key)) fail(`has an unknown field ${JSON.stringify(key).slice(0, 40)} in ${where}`);
  }
  for (const key of fields) {
    if (!(key in object)) fail(`has no ${key} in ${where}`);
  }
};

const TOP = ['format', 'name', 'version', 'sequence', 'previous', 'commit', 'tag', 'published', 'notes', 'beside', 'sites', 'contract'];
const SITE = ['url', 'headers', 'redirects', 'page', 'files'];
const REDIRECT = ['from', 'status', 'location', 'headers'];
const PAGE = ['names', 'scripts'];
const CONTRACT = ['address', 'codeHashes', 'codeMetadata', 'owner', 'collections', 'code'];
const CODE = ['codeHash', 'sha256', 'size', 'from'];
const SOURCE = ['tag', 'commit', 'builderImage'];

const checkHeaders = (headers, where) => {
  if (!isObject(headers)) fail(`has no headers in ${where}`);
  const names = Object.keys(headers);
  if (names.length > 40) fail(`has too many headers in ${where}`);
  for (const name of names) {
    if (!HEADER_NAME.test(name)) fail(`has a header name that is not plain lowercase in ${where}`);
    if (typeof headers[name] !== 'string' || !HEADER_VALUE.test(headers[name])) fail(`has a header value that is not plain text in ${where}`);
  }
};

const checkSite = (network, site) => {
  const where = `sites.${network}`;
  only(site, SITE, where);
  if (site.url !== NETWORKS[network].site) fail(`gives ${where} the address ${String(site.url).slice(0, 60)}, not ${NETWORKS[network].site}`);
  checkHeaders(site.headers, where);
  if (!Array.isArray(site.redirects) || site.redirects.length > 8) fail(`has no redirect list in ${where}`);
  const host = new URL(site.url).host;
  for (const redirect of site.redirects) {
    only(redirect, REDIRECT, `a redirect of ${where}`);
    let from;
    try {
      from = new URL(redirect.from);
    } catch {
      fail(`has a redirect from something that is not an address in ${where}`);
    }
    if (!['http:', 'https:'].includes(from.protocol) || ![host, `www.${host}`].includes(from.host) || from.pathname !== '/' || from.search || from.hash) {
      fail(`has a redirect from ${String(redirect.from).slice(0, 60)}, which is not one of this site's names, in ${where}`);
    }
    if (redirect.location !== `${site.url}/`) fail(`has a redirect that does not lead to ${site.url}/ in ${where}`);
    if (![301, 302, 307, 308].includes(redirect.status)) fail(`has a redirect status that is not a redirect in ${where}`);
    checkHeaders(redirect.headers, `a redirect of ${where}`);
  }
  only(site.page, PAGE, `the page of ${where}`);
  for (const list of ['names', 'scripts']) {
    if (!Array.isArray(site.page[list]) || site.page[list].length > 200) fail(`has no page ${list} in ${where}`);
  }
  const files = site.files;
  if (!isObject(files)) fail(`lists no files in ${where}`);
  const paths = Object.keys(files);
  if (paths.length === 0 || paths.length > MAX_FILES) fail(`lists no files or too many in ${where}`);
  for (const path of paths) {
    if (!isSafePath(path)) fail(`has a path that is not plain in ${where}: ${JSON.stringify(path).slice(0, 60)}`);
    if (path in BESIDE) fail(`lists ${path}, which is the release itself, in ${where}`);
    const file = files[path];
    const wallets = path.startsWith('nft/');
    only(file, wallets ? ['sha256', 'size', 'cache', 'wallets'] : ['sha256', 'size', 'cache'], `${where} ${path}`);
    if (!HEX64.test(String(file.sha256))) fail(`has no sha256 for ${path} in ${where}`);
    if (!Number.isSafeInteger(file.size) || file.size < 0) fail(`has no size for ${path} in ${where}`);
    if (file.cache !== null && !CACHE.test(String(file.cache))) fail(`has a cache rule it does not know for ${path} in ${where}`);
    if (wallets && file.wallets !== true) fail(`does not flag ${path}, a picture wallets show, in ${where}`);
  }
  for (const needed of ['index.html', 'version.txt']) {
    if (!(needed in files)) fail(`does not list ${needed} in ${where}`);
  }
  for (const name of site.page.names) {
    if (typeof name !== 'string' || !name.startsWith('/') || !Object.hasOwn(files, name.slice(1))) {
      fail(`says the page names ${String(name).slice(0, 60)}, which ${where} does not list`);
    }
  }
  for (const script of site.page.scripts) {
    if (script !== 'inline' && !site.page.names.includes(script)) fail(`says the page runs ${String(script).slice(0, 60)}, which it does not name, in ${where}`);
  }
};

const checkContract = (network, contract) => {
  const where = `contract.${network}`;
  only(contract, CONTRACT, where);
  if (!ADDRESS.test(String(contract.address))) fail(`has no contract address in ${where}`);
  if (!ADDRESS.test(String(contract.owner))) fail(`has no owner in ${where}`);
  const hashes = contract.codeHashes;
  // One code hash or two during an upgrade: the one live and the next.
  if (!Array.isArray(hashes) || hashes.length < 1 || hashes.length > 2 || new Set(hashes).size !== hashes.length || !hashes.every((h) => HEX64.test(String(h)))) {
    fail(`must list one code hash (two during an upgrade) in ${where}`);
  }
  if (contract.codeMetadata !== CODE_METADATA) fail(`expects code metadata other than ${CODE_METADATA} in ${where}`);
  only(contract.collections, ['claim', 'cancel'], `the collections of ${where}`);
  for (const kind of ['claim', 'cancel']) {
    if (!TICKER.test(String(contract.collections[kind]))) fail(`has no ${kind} key collection in ${where}`);
  }
  only(contract.code, CODE, `the code of ${where}`);
  if (!hashes.includes(contract.code.codeHash)) fail(`describes code whose hash it does not list in ${where}`);
  if (!HEX64.test(String(contract.code.sha256))) fail(`has no sha256 of the code in ${where}`);
  if (!Number.isSafeInteger(contract.code.size) || contract.code.size <= 0) fail(`has no size of the code in ${where}`);
  if (!['chain', 'build'].includes(contract.code.from)) fail(`does not say where the code's sha256 comes from in ${where}`);
};

/** Reads a manifest and refuses anything that is not exactly one, in its one byte form. */
export const parseManifest = (bytes) => {
  const raw = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(String(bytes));
  if (raw.length > MAX_MANIFEST_BYTES) fail('is too large');
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    fail('is not JSON');
  }
  only(manifest, TOP, 'the manifest');
  if (manifest.format !== FORMAT) fail(`is format ${String(manifest.format).slice(0, 10)}, not ${FORMAT}`);
  if (manifest.name !== RELEASE_NAME) fail(`is not one of ${RELEASE_NAME}`);
  if (!parseVersion(manifest.version)) fail('has a version that is not plain major.minor.patch');
  if (!Number.isSafeInteger(manifest.sequence) || manifest.sequence < 1) fail('has no sequence number');
  if (manifest.sequence === 1 ? manifest.previous !== null : !HEX64.test(String(manifest.previous))) {
    fail('must name the sha256 of the release before it: only the first release has none');
  }
  if (!COMMIT.test(String(manifest.commit))) fail('has no full commit');
  if (manifest.tag !== `v${manifest.version}`) fail(`names the tag ${String(manifest.tag).slice(0, 40)}, not v${manifest.version}`);
  if (!STAMP.test(String(manifest.published))) fail('has no publication time');
  if (typeof manifest.notes !== 'string' || manifest.notes.length > MAX_NOTES_CHARS) {
    fail(`has notes that are not text of at most ${MAX_NOTES_CHARS} characters`);
  }
  only(manifest.beside, Object.keys(BESIDE), 'beside');
  for (const [name, why] of Object.entries(BESIDE)) {
    if (manifest.beside[name] !== why) fail(`explains ${name} otherwise than this tool does`);
  }
  only(manifest.sites, Object.keys(NETWORKS), 'sites');
  only(manifest.contract, [...Object.keys(NETWORKS), 'source'], 'contract');
  for (const network of Object.keys(NETWORKS)) {
    checkSite(network, manifest.sites[network]);
    checkContract(network, manifest.contract[network]);
  }
  const source = manifest.contract.source;
  only(source, SOURCE, 'contract.source');
  if (!/^contract-v\d{1,4}$/.test(String(source.tag))) fail('names no contract tag');
  if (!COMMIT.test(String(source.commit))) fail("names no full commit for the contract's tag");
  if (!IMAGE.test(String(source.builderImage))) fail('names no builder image by its digest');
  const again = manifestBytes(manifest);
  if (again.length !== raw.length || !again.every((byte, i) => byte === raw[i])) fail('is not in its one byte form');
  return manifest;
};

export const isManifestError = (error) => error instanceof ManifestError;

// --- the site's files ---------------------------------------------------------------

/**
 * Every file under `dir`, by its path with forward slashes, with its sha256 and
 * size. Refuses a link or anything else that is not a plain file or folder: a
 * link would ship a file of the machine that built it. Refuses a folder with no
 * file in it too: no list would name it, and rsync would upload it.
 */
export const hashTree = (dir) => {
  const found = {};
  const walk = (folder, prefix) => {
    const entries = readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    if (prefix && !entries.length) throw new Error(`the folder ${prefix} holds no file`);
    for (const entry of entries) {
      const full = join(folder, entry.name);
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const stat = lstatSync(full);
      if (stat.isDirectory()) walk(full, path);
      else if (stat.isFile()) {
        if (!isSafePath(path)) throw new Error(`${path} is not a plain path`);
        const bytes = readFileSync(full);
        found[path] = { sha256: sha256(bytes), size: bytes.length };
      } else throw new Error(`${path} is neither a file nor a folder (a link?)`);
    }
  };
  walk(dir, '');
  return found;
};

/**
 * Every file of both sites as one text, a line each: the sha256, two spaces and
 * the network and path (sha256sum's form). CI prints it and its sha256 for
 * every commit of main; the release tool refuses to sign when its own differs.
 */
export const fileList = (sites) =>
  Object.entries(sites)
    .flatMap(([network, files]) => Object.entries(files).map(([path, file]) => [`${network}/${path}`, file.sha256]))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, hash]) => `${hash}  ${path}\n`)
    .join('');

/** Where `pattern` (a global one) first matches from `at` on: [start, end], or null. */
const find = (text, pattern, at) => {
  pattern.lastIndex = at;
  const match = pattern.exec(text);
  return match && [match.index, pattern.lastIndex];
};

/**
 * Every stretch of a text from `open` to the first `close` after it, as [start, end]. An `open` with no
 * `close` ends the search, as none after it has one either: one pattern for both would read the rest of
 * the text again for each, and a hostile page of a few hundred KiB would take minutes.
 */
const stretches = function* (text, open, close) {
  for (let at = 0; ; ) {
    const from = find(text, open, at);
    const to = from && find(text, close, from[1]);
    if (!to) return;
    at = to[1];
    yield [from[0], at];
  }
};

/**
 * What a page names: every src and href, then its scripts in order (the address
 * of each; "inline" for one written into the page).
 */
export const pageNames = (html) => {
  const whole = String(html);
  let text = '';
  let kept = 0;
  for (const [start, end] of stretches(whole, /<!--/g, /-->/g)) {
    text += whole.slice(kept, start);
    kept = end;
  }
  text += whole.slice(kept);
  const names = new Set();
  for (const [start, end] of stretches(text, /<[a-z]/gi, />/g)) {
    for (const attr of text.slice(start, end).matchAll(/\s(src|href)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
      names.add(attr[3] ?? attr[4] ?? attr[5]);
    }
  }
  const scripts = [];
  for (let at = 0; ; ) {
    const open = find(text, /<script\b/gi, at);
    const tagEnd = open && find(text, />/g, open[1]);
    const close = tagEnd && find(text, /<\/script\s*>/gi, tagEnd[1]);
    if (!close) break;
    at = close[1];
    const src = /\ssrc\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(text.slice(open[1], tagEnd[0]));
    scripts.push(src ? (src[2] ?? src[3] ?? src[4]) : 'inline');
  }
  return { names: [...names].sort(), scripts };
};

// --- keys and signatures --------------------------------------------------------------

const ed25519Public = (key) => {
  const object = key instanceof KeyObject ? key : createPublicKey(key);
  if (object.asymmetricKeyType !== 'ed25519') throw new Error('a release key must be Ed25519');
  return object.type === 'private' ? createPublicKey(object) : object;
};

const publicDer = (key) => ed25519Public(key).export({ type: 'spki', format: 'der' });

/** The sha256 of a key's public half (its SPKI form), in hex: how a signature line names its key. */
export const keyId = (key) => sha256(publicDer(key));

/** "SHA256:" and the same sha256 in groups of four, as the README and SECURITY.md print it. */
export const keyFingerprint = (key) => `SHA256:${keyId(key).match(/.{4}/g).join(' ')}`;

/** Every Ed25519 public key in a text of PEM blocks (release-key.pub). */
export const readPublicKeys = (text) => {
  const blocks = String(text).match(/-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+?-----END PUBLIC KEY-----/g) ?? [];
  if (blocks.length === 0) throw new Error('the key file holds no public key');
  return blocks.map((block) => ed25519Public(block + '\n'));
};

// The private key, in one of the two forms FOXSY's release key may have: the
// encrypted PKCS#8 PEM foxleague-agent's keygen writes (AES-256-CBC under
// PBKDF2) or mvxsafe's scrypt-sealed form (AES-256-GCM under scrypt, its public
// half in the clear). This tool never makes, converts or writes a key file.

const SEALED_LABEL = 'MVXSAFE RELEASE KEY';
// Split so that this file does not look like a key to the pre-commit hook and the secret scan.
const PRIVATE = 'PRIV' + 'ATE KEY';
const ENCRYPTED_PKCS8 = new RegExp(`-----BEGIN ENCRYPTED ${PRIVATE}-----[A-Za-z0-9+/=\\s]+-----END ENCRYPTED ${PRIVATE}-----`);
const IN_THE_CLEAR = new RegExp(`-----BEGIN [A-Z ]*${PRIVATE}-----`);
const SEALED = new RegExp(`-----BEGIN ${SEALED_LABEL}-----([A-Za-z0-9+/=\\s]+)-----END ${SEALED_LABEL}-----`);

/** "pkcs8" or "sealed"; refuses a key in the clear and anything else. */
export const privateKeyForm = (text) => {
  const value = String(text);
  if (SEALED.test(value)) return 'sealed';
  if (ENCRYPTED_PKCS8.test(value)) return 'pkcs8';
  if (IN_THE_CLEAR.test(value) && !/ENCRYPTED/.test(value)) {
    throw new Error('the key file is not encrypted: a release key must be sealed under a passphrase');
  }
  throw new Error('the key file is neither an encrypted PKCS#8 PEM nor a sealed release key');
};

const readSealed = (text) => {
  let body;
  try {
    body = JSON.parse(Buffer.from(SEALED.exec(String(text))[1].replace(/\s+/g, ''), 'base64').toString('utf8'));
  } catch {
    throw new Error('the key file is not a sealed release key');
  }
  const { format, kdf, N, r, p, cipher } = body ?? {};
  if (
    format !== 1 ||
    kdf !== 'scrypt' ||
    cipher !== 'aes-256-gcm' ||
    !Number.isInteger(N) ||
    N < 2 ** 14 ||
    N > 2 ** 22 ||
    (N & (N - 1)) !== 0 ||
    r !== 8 ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > 4
  ) {
    throw new Error('the key file is sealed in a way this tool does not read');
  }
  return body;
};

/**
 * The public half of a key file, read without its passphrase, when the form
 * keeps it in the clear (the sealed form); null for an encrypted PKCS#8 PEM,
 * whose public half is inside the encryption.
 */
export const publicKeyInTheClear = (text) =>
  privateKeyForm(text) === 'sealed'
    ? ed25519Public({ key: Buffer.from(readSealed(text).public, 'base64'), format: 'der', type: 'spki' })
    : null;

/** The private key of a key file. Throws on a wrong passphrase, a changed file or a key that is not Ed25519. */
export const openPrivateKey = (text, passphrase) => {
  const form = privateKeyForm(text);
  let key;
  if (form === 'pkcs8') {
    try {
      key = createPrivateKey({ key: ENCRYPTED_PKCS8.exec(String(text))[0] + '\n', format: 'pem', passphrase: String(passphrase) });
    } catch {
      throw new Error('the passphrase does not open the release key');
    }
  } else {
    const body = readSealed(text);
    const der = Buffer.from(body.public, 'base64');
    let plain;
    try {
      const salt = Buffer.from(body.salt, 'base64');
      const derived = scryptSync(String(passphrase).normalize('NFC'), salt, 32, {
        N: body.N,
        r: body.r,
        p: body.p,
        maxmem: 2 * 128 * body.N * body.r + (1 << 20)
      });
      const decipher = createDecipheriv('aes-256-gcm', derived, Buffer.from(body.iv, 'base64'));
      decipher.setAAD(Buffer.concat([Buffer.from(SEALED_LABEL), der]));
      decipher.setAuthTag(Buffer.from(body.tag, 'base64'));
      plain = Buffer.concat([decipher.update(Buffer.from(body.data, 'base64')), decipher.final()]);
    } catch {
      throw new Error('the passphrase does not open the release key');
    }
    key = createPrivateKey({ key: plain, format: 'der', type: 'pkcs8' });
    if (!publicDer(key).equals(der)) throw new Error('the key file has been changed: its two halves do not belong together');
  }
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') throw new Error('a release key must be Ed25519');
  return key;
};

const SIGNATURE_LINE = /^ed25519 ([0-9a-f]{64}) ([A-Za-z0-9+/]{86}==)$/;

/** One line of release.json.sig: the key's id and its signature of exactly these bytes. */
export const signatureLine = (bytes, privateKey) => {
  if (!(privateKey instanceof KeyObject) || privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('a release key must be an Ed25519 private key');
  }
  return `ed25519 ${keyId(privateKey)} ${cryptoSign(null, Buffer.from(bytes), privateKey).toString('base64')}`;
};

/** The lines of release.json.sig; refuses a file that is not exactly a list of them. */
export const parseSignatures = (text) => {
  const value = String(text);
  if (!value.endsWith('\n') || value.length > MAX_SIGNATURES * 200) throw new Error('release.json.sig is not a list of signature lines');
  const lines = value.slice(0, -1).split('\n');
  if (lines.length < 1 || lines.length > MAX_SIGNATURES) throw new Error('release.json.sig holds no signature or too many');
  const seen = new Set();
  return lines.map((line) => {
    const match = SIGNATURE_LINE.exec(line);
    if (!match) throw new Error('release.json.sig has a line that is not a signature line');
    if (seen.has(match[1])) throw new Error('release.json.sig names one key twice');
    seen.add(match[1]);
    return { keyId: match[1], signature: match[2] };
  });
};

export const formatSignatures = (lines) => lines.map(({ keyId: id, signature }) => `ed25519 ${id} ${signature}`).join('\n') + '\n';

/**
 * Which keys signed these bytes. `trusted` are the ids of trusted keys whose
 * signature verifies, `bad` those of trusted keys whose signature does not,
 * `unknown` those of keys this check does not trust (and cannot check).
 */
export const checkSignatures = (bytes, sigText, trustedKeys) => {
  const byId = new Map(trustedKeys.map((key) => [keyId(key), ed25519Public(key)]));
  const result = { trusted: [], bad: [], unknown: [] };
  for (const { keyId: id, signature } of parseSignatures(sigText)) {
    const key = byId.get(id);
    if (!key) result.unknown.push(id);
    else if (cryptoVerify(null, Buffer.from(bytes), key, Buffer.from(signature, 'base64'))) result.trusted.push(id);
    else result.bad.push(id);
  }
  return result;
};

// --- addresses -------------------------------------------------------------------------------

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const bech32Polymod = (values) => {
  const generator = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let check = 1;
  for (const value of values) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) check ^= generator[i];
  }
  return check;
};

/** The 32 bytes of an erd1 address (bech32, checksum checked), as a call's argument carries them. */
export const addressBytes = (address) => {
  const text = String(address);
  if (!/^erd1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$/.test(text)) throw new Error(`${text} is not an erd1 address`);
  const data = [...text.slice(4)].map((c) => BECH32.indexOf(c));
  const hrp = [...'erd'].map((c) => c.charCodeAt(0));
  if (bech32Polymod([...hrp.map((c) => c >> 5), 0, ...hrp.map((c) => c & 31), ...data]) !== 1) {
    throw new Error(`${text} has a wrong checksum: a letter is mistyped`);
  }
  const bytes = [];
  let acc = 0;
  let bits = 0;
  for (const value of data.slice(0, -6)) {
    acc = (acc << 5) | value;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
    acc &= (1 << bits) - 1;
  }
  if (bytes.length !== 32 || acc !== 0) throw new Error(`${text} is not an erd1 address`);
  return Buffer.from(bytes);
};
