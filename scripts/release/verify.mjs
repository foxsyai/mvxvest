// Checks that mvxvest.io and devnet.mvxvest.io serve a release the maintainers
// signed and that the contract they name is the one the release describes.
// Needs Node 22 or later and a clone of this repository, nothing installed:
//
//   node scripts/release/verify.mjs                     # what the two sites serve, against the newest release
//   node scripts/release/verify.mjs v1.0.0              # one release by its tag, from GitHub
//   node scripts/release/verify.mjs --dir <folder>      # release.json and its .sig from a folder
//   node scripts/release/verify.mjs --network mainnet   # one of the two sites only
//   node scripts/release/verify.mjs --site <url> --network devnet   # another copy of a site
//   node scripts/release/verify.mjs --key <file>        # trust the keys in another file
//   node scripts/release/verify.mjs --latest <folder>   # the newest release from a folder, not GitHub
//   node scripts/release/verify.mjs --no-freshness      # do not ask whether a newer release exists
//   node scripts/release/verify.mjs --timeout <seconds> # for a slow connection: a request may take this long (60)
//                                                       # and the whole check ten times that
//   node scripts/release/verify.mjs --dir <folder> --files <network> [--commit <sha>]
//       no network at all: the folder's site/<network>/ is exactly the release (deploy.sh)
//
// Exit 0: the same as the release. Exit 1: something is different. Exit 2:
// something could not be checked (a site, the chain or GitHub did not answer).
//
// It checks the signature of release.json with the keys in release-key.pub; every
// file of both sites byte for byte and the headers sent with each; / and a deep
// route against the release's index.html; that the page names and runs nothing
// else; the redirects to each site; the contract on chain from the API and the
// gateway (code hash, owner, code metadata and blake2b-256 of the code itself);
// both key collections and the pictures one key of each shows; the owners' note
// that anchors the key on chain; and that no newer signed release exists.
//
// What it cannot see: files the server holds beyond the list, what another
// visitor was served and what a browser kept from before. Run it from your own
// connection, with a copy of this script you trust.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REQUEST_SECONDS, Report, bodyOf, checkFolder, checkRelease, plain, readFolderRelease, readServedRelease, verifyLive, withinTime } from './check.js';
import { MAX_MANIFEST_BYTES, NETWORKS, REPOSITORY, keyFingerprint, readPublicKeys } from './manifest.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const VALUED = ['--dir', '--site', '--key', '--network', '--latest', '--files', '--commit', '--pause', '--timeout'];

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const tag = args.find((arg, at) => /^v\d+\.\d+\.\d+$/.test(arg) && !VALUED.includes(args[at - 1]));
const pauseMs = Number(option('--pause') ?? 120);
const seconds = Number(option('--timeout') ?? REQUEST_SECONDS);
if (!(seconds > 0 && seconds <= 3600)) {
  console.error('COULD NOT CHECK: --timeout is a number of seconds, 3600 at most');
  process.exit(2);
}
const { fetcher, pause } = withinTime({ fetcher: fetch, pause: () => new Promise((done) => setTimeout(done, pauseMs)), seconds });
const log = (text) => console.log(text);

/** A release's two files from GitHub; null when GitHub has none there. */
const download = async (base) => {
  const files = [];
  for (const name of ['release.json', 'release.json.sig']) {
    const response = await fetcher(`${base}/${name}`, { redirect: 'follow' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`${base}/${name} answered ${response.status}`);
    files.push(await bodyOf(response, MAX_MANIFEST_BYTES));
  }
  return { bytes: files[0], sig: files[1].toString('utf8'), from: base };
};
const fromGitHub = (which) =>
  download(
    which === 'latest'
      ? `https://github.com/${REPOSITORY}/releases/latest/download`
      : `https://github.com/${REPOSITORY}/releases/download/${which}`
  );

const finish = (report, what) => {
  const { status } = report;
  const differ = report.findings.filter((f) => f.kind === 'different').length;
  const unknown = report.findings.filter((f) => f.kind === 'unknown').length;
  console.log('');
  if (status === 0) console.log(`OK: ${what}.`);
  else if (status === 1) console.log(`FAILED: ${differ} difference${differ === 1 ? '' : 's'} from the signed release${unknown ? ` and ${unknown} thing${unknown === 1 ? '' : 's'} not checked` : ''}. Do not trust what differs.`);
  else console.log(`COULD NOT CHECK: ${unknown} thing${unknown === 1 ? '' : 's'} could not be checked (above); nothing checked was different.`);
  process.exit(status);
};

const main = async () => {
  const report = new Report(log);
  const keyFile = option('--key') ?? join(REPO, 'release-key.pub');
  let keys;
  try {
    keys = readPublicKeys(readFileSync(keyFile, 'utf8'));
  } catch (error) {
    console.log(`COULD NOT CHECK: no release key in ${keyFile} (${error.message}): pull the newest main or pass --key.`);
    process.exit(2);
  }
  console.log(`Release key${keys.length > 1 ? 's' : ''}: ${keys.map(keyFingerprint).join(', ')}`);
  console.log(`Compare with SECURITY.md and README.md of github.com/${REPOSITORY} and with the owners' note on chain.\n`);

  const networks = option('--network') ? [option('--network')] : Object.keys(NETWORKS);
  if (!networks.every((n) => n in NETWORKS)) throw new Error(`--network is one of ${Object.keys(NETWORKS).join(', ')}`);
  if (option('--site') && networks.length !== 1) throw new Error('--site needs --network: a copy is of one site');

  // Which release: a folder, a tag or the one the sites name (else the newest published).
  let release;
  const dir = option('--dir');
  try {
    if (dir) release = readFolderRelease(dir);
    else if (tag) release = await fromGitHub(tag);
    else {
      for (const network of networks) {
        release = await readServedRelease(fetcher, option('--site') ?? NETWORKS[network].site);
        if (release) break;
        console.log(`${option('--site') ?? NETWORKS[network].site} names no signed release (no /release.json).`);
      }
      if (!release) {
        console.log('Comparing with the newest published release instead.');
        release = await fromGitHub('latest');
      }
    }
  } catch (error) {
    report.cannot('release', `the release could not be read: ${error?.message ?? error}`);
    return finish(report, '');
  }
  if (!release) {
    report.cannot('release', `no signed release found: ${tag ? `no release ${tag}` : `the sites name none and github.com/${REPOSITORY} has published none`}`);
    return finish(report, '');
  }
  const commit = option('--commit');
  const files = option('--files');
  if (files) {
    if (!dir || !(files in NETWORKS)) throw new Error('--files <network> needs --dir <folder>');
    console.log(`Release from ${release.from}:`);
    const checked = checkRelease(report, release, keys);
    if (!checked) return finish(report, '');
    const { manifest } = checked;
    console.log(`  ${manifest.tag}, release ${manifest.sequence}, commit ${manifest.commit}`);
    if (commit && manifest.commit !== commit) report.differ('release', `the release is commit ${manifest.commit}, not ${commit}`);
    checkFolder(report, manifest, files, join(dir, 'site', files), release);
    return finish(report, `${dir}/site/${files} is exactly ${manifest.tag}'s ${files} site, signed`);
  }

  const anchorsFile = join(HERE, 'anchors.json');
  const anchors = existsSync(anchorsFile) ? JSON.parse(readFileSync(anchorsFile, 'utf8')).mainnet ?? [] : [];
  const { report: live, manifest } = await verifyLive({
    release,
    keys,
    networks,
    site: option('--site'),
    anchors,
    latest: args.includes('--no-freshness') ? undefined : () => (option('--latest') ? readFolderRelease(option('--latest')) : fromGitHub('latest')),
    fetcher,
    pause,
    log,
    heading: (text) => console.log(text)
  });
  if (manifest && tag && manifest.tag !== tag) live.differ('release', `the release under ${tag} says it is ${manifest.tag}`);
  if (manifest && commit && manifest.commit !== commit) live.differ('release', `the release is commit ${manifest.commit}, not ${commit}`);
  if (!manifest) return finish(live, '');
  finish(live, `${networks.map((n) => option('--site') ?? NETWORKS[n].site).join(' and ')} serve exactly ${manifest.tag} (release ${manifest.sequence}, ${manifest.commit.slice(0, 7)}) and the chain is what it says`);
};

main().catch((error) => {
  console.error(`COULD NOT CHECK: ${plain(error?.message ?? error)}`);
  process.exit(2);
});
