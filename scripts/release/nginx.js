// What each host must send, read from scripts/server/nginx-mvxvest.io.conf as the
// release's commit holds it. The release tool writes the result into the
// manifest, so the verifier never reads nginx's syntax: it compares answers.
//
// Only what this file uses is understood: server blocks, server_name, listen,
// root, add_header, return, location (=, ^~, ~, ~* and plain prefixes),
// try_files, expires and the one form of disable_symlinks that refuses every
// link below the root. Anything else that would change an answer's headers
// (a location with its own add_header, an expires this reader does not know) is
// refused rather than guessed.

/** The directives of an nginx file, as a tree: { name, args, block? }. */
export const parseNginx = (text) => {
  const tokens = [];
  const s = String(text);
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) i++;
    else if (c === '#') while (i < s.length && s[i] !== '\n') i++;
    else if (c === '{' || c === '}' || c === ';') tokens.push({ t: c, i: i++ });
    else if (c === '"' || c === "'") {
      let j = i + 1;
      let word = '';
      while (j < s.length && s[j] !== c) {
        if (s[j] === '\\' && j + 1 < s.length) {
          word += s[j + 1];
          j += 2;
        } else word += s[j++];
      }
      if (j >= s.length) throw new Error('the nginx file has a quote that is never closed');
      tokens.push({ t: 'w', v: word });
      i = j + 1;
    } else {
      let j = i;
      while (j < s.length && !/[\s;{}]/.test(s[j])) j++;
      tokens.push({ t: 'w', v: s.slice(i, j) });
      i = j;
    }
  }
  let at = 0;
  const block = (nested) => {
    const list = [];
    while (at < tokens.length) {
      const token = tokens[at];
      if (token.t === '}') {
        if (!nested) throw new Error('the nginx file closes a block it never opened');
        at++;
        return list;
      }
      if (token.t !== 'w') throw new Error('the nginx file has a directive with no name');
      const name = token.v;
      at++;
      const args = [];
      while (at < tokens.length && tokens[at].t === 'w') args.push(tokens[at++].v);
      const end = tokens[at++];
      if (!end) throw new Error(`the nginx file ends inside ${name}`);
      if (end.t === ';') list.push({ name, args });
      else if (end.t === '{') list.push({ name, args, block: block(true) });
      else throw new Error(`the nginx file closes a block inside ${name}`);
    }
    if (nested) throw new Error('the nginx file leaves a block open');
    return list;
  };
  return block(false);
};

const directives = (list, name) => list.filter((d) => d.name === name);
const one = (list, name) => {
  const found = directives(list, name);
  if (found.length > 1) throw new Error(`the nginx file gives ${name} twice in one block`);
  return found[0];
};

/** The Cache-Control header nginx's `expires` sends; null for none. */
export const cacheOfExpires = (value) => {
  if (value === undefined || value === 'off') return null;
  if (value === 'epoch') return 'no-cache';
  if (value === 'max') return 'max-age=315360000';
  const match = /^(-?)(\d+)(ms|s|m|h|d|w|M|y)?$/.exec(value);
  if (!match) throw new Error(`the nginx file has an expires this tool does not read: ${value}`);
  if (match[1]) return 'no-cache';
  const unit = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400, w: 604800, M: 2592000, y: 31536000 }[match[3] ?? 's'];
  return `max-age=${Math.floor(Number(match[2]) * unit)}`;
};

// Every directive this tool reads, or knows changes no answer of a site's files, by the block it
// sits in. Anything else (an if block, an include, a rewrite, error_page, alias, a proxy) could
// change what a host answers without the release saying so: refused (eighth audit, open point 8).
const KNOWN = {
  file: ['server'],
  server: ['listen', 'server_name', 'root', 'index', 'add_header', 'return', 'location', 'disable_symlinks', 'types', 'default_type', 'ssl_certificate', 'ssl_certificate_key', 'ssl_dhparam', 'include'],
  location: ['expires', 'try_files', 'access_log', 'root', 'return', 'types', 'default_type']
};
// The certificate tool's TLS settings: no header, no path.
const INCLUDES = ['/etc/letsencrypt/options-ssl-nginx.conf'];
// What each kind of file is sent as. A file sent as a page or as an SVG can run scripts on the site's address,
// so another pair here is refused, and a file of no type is a download.
const TYPES = {
  html: 'text/html', css: 'text/css', js: 'application/javascript', json: 'application/json', webmanifest: 'application/manifest+json',
  pdf: 'application/pdf', txt: 'text/plain', woff: 'font/woff', woff2: 'font/woff2', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', svg: 'image/svg+xml'
};
export const DEFAULT_TYPE = 'application/octet-stream';
/** A types block as nginx reads it: each extension, lowercased, to its type; null where the block has none. */
const typesOf = (list) => {
  const block = one(list, 'types')?.block;
  if (!block) return null;
  const map = new Map();
  for (const { name, args } of block) for (const extension of args) map.set(extension.toLowerCase(), name);
  return map;
};
/** The extension nginx reads from an address: after the last dot of its last part, none for a name that starts with a dot. */
const extensionOf = (uri) => {
  for (let i = uri.length - 1; i > 1; i--) {
    if (uri[i] === '/') return '';
    if (uri[i] === '.' && uri[i - 1] !== '/') return uri.slice(i + 1).toLowerCase();
  }
  return '';
};
const typesAreKnown = (list) => {
  for (const { name, args, block } of one(list, 'types')?.block ?? []) {
    const odd = block || !args.length ? name : args.find((extension) => !Object.hasOwn(TYPES, extension) || TYPES[extension] !== name);
    if (odd !== undefined) throw new Error(`the nginx file sends ${odd} as ${name}, which this tool does not know: not supported`);
  }
  const fallback = one(list, 'default_type')?.args.join(' ');
  if (fallback !== undefined && fallback !== DEFAULT_TYPE) throw new Error(`the nginx file has default_type ${fallback}: not supported`);
};
const onlyKnown = (list, where) => {
  typesAreKnown(list);
  for (const d of list) {
    if (!KNOWN[where].includes(d.name)) throw new Error(`the nginx file has ${d.name} in a ${where === 'file' ? 'top level' : where} block, which this tool does not read: not supported`);
    if (d.name === 'include' && (d.args.length !== 1 || !INCLUDES.includes(d.args[0]))) {
      throw new Error(`the nginx file includes ${d.args.join(' ')}, which this tool does not read: not supported`);
    }
  }
};

const serversOf = (tree) => {
  onlyKnown(tree, 'file');
  return directives(tree, 'server').map((server) => {
    const list = server.block;
    onlyKnown(list, 'server');
    const listens = directives(list, 'listen').map((d) => d.args);
    const https = listens.some((args) => args.includes('ssl') || /(^|:)443$/.test(args[0]));
    // No header depends on it, but another form would serve files from outside the root.
    const links = [list, ...directives(list, 'location').map((d) => d.block)].flatMap((block) => directives(block, 'disable_symlinks'));
    for (const { args } of links) {
      if (args.join(' ') !== 'on from=$document_root') throw new Error(`the nginx file has a disable_symlinks this tool does not read: ${args.join(' ')}`);
    }
    const headers = {};
    for (const d of directives(list, 'add_header')) headers[d.args[0].toLowerCase()] = d.args[1];
    const locations = directives(list, 'location').map((d) => {
      const [first, second] = d.args;
      const location = second === undefined ? { modifier: '', pattern: first } : { modifier: first, pattern: second };
      if (!['', '=', '^~', '~', '~*'].includes(location.modifier)) throw new Error(`the nginx file has a location this tool does not read: ${d.args.join(' ')}`);
      if (directives(d.block, 'add_header').length) {
        throw new Error(`the location ${d.args.join(' ')} has its own add_header, which drops the server's headers there: not supported`);
      }
      if (directives(d.block, 'location').length) throw new Error('the nginx file nests a location: not supported');
      onlyKnown(d.block, 'location');
      return { ...location, block: d.block };
    });
    return {
      names: one(list, 'server_name')?.args ?? [],
      https,
      root: one(list, 'root')?.args[0] ?? null,
      typed: Boolean(one(list, 'types')?.block && one(list, 'default_type')),
      types: typesOf(list),
      headers,
      ret: one(list, 'return')?.args ?? null,
      locations
    };
  });
};

/** The location nginx picks for a path, by its rules: exact, then the longest prefix (^~ stops there), then regexes in order. */
const pickLocation = (locations, uri) => {
  const exact = locations.find((l) => l.modifier === '=' && l.pattern === uri);
  if (exact) return exact;
  const prefix = locations
    .filter((l) => (l.modifier === '' || l.modifier === '^~') && uri.startsWith(l.pattern))
    .sort((a, b) => b.pattern.length - a.pattern.length)[0];
  if (prefix?.modifier === '^~') return prefix;
  const regex = locations.find((l) => (l.modifier === '~' || l.modifier === '~*') && new RegExp(l.pattern, l.modifier === '~*' ? 'i' : '').test(uri));
  return regex ?? prefix ?? null;
};

const locationCache = (location) => cacheOfExpires(location ? one(location.block, 'expires')?.args[0] : undefined);

/**
 * What one host must send: the headers of every answer, the cache rule of each
 * path and the redirects that lead to it. Throws when the file serves no
 * such host from a folder.
 */
export const hostRules = (text, host) => {
  const servers = serversOf(parseNginx(text));
  const site = servers.filter((s) => s.https && s.root && s.names.includes(host));
  if (site.length !== 1) throw new Error(`the nginx file serves ${host} from a folder in ${site.length} server blocks, not exactly one`);
  const [server] = site;
  const cacheOf = (path) => {
    const location = pickLocation(server.locations, `/${path}`);
    const answer = location ? one(location.block, 'return')?.args.join(' ') : undefined;
    if (answer === '404') throw new Error(`/${path} is answered with 404 by the nginx file: the server would not send it`);
    if (answer !== undefined) throw new Error(`/${path} is a redirect in the nginx file, not a file`);
    return locationCache(location);
  };
  // What nginx sends a file as: by the types of the location that answers it, which replace the server's, and
  // DEFAULT_TYPE (a download) for an extension none of them names.
  const typeOf = (path) => {
    const uri = `/${path}`;
    const location = pickLocation(server.locations, uri);
    const types = (location && typesOf(location.block)) ?? server.types ?? new Map();
    return types.get(extensionOf(uri)) ?? DEFAULT_TYPE;
  };
  // A route of the single page app is no file: try_files ends in the document,
  // which nginx then serves under its own location's rules.
  const root = pickLocation(server.locations, '/');
  const fallback = root ? one(root.block, 'try_files')?.args.at(-1) : undefined;
  if (fallback !== '/index.html') throw new Error(`the nginx file does not answer routes of ${host} with /index.html`);
  // Known directives, for the hosts that only redirect: in a site they would answer some addresses with something
  // that is no file of it, and nothing here would say so; a 404 is no such answer (eighth audit, open point 8).
  if (!server.typed) throw new Error(`the nginx file gives ${host} no types and default_type of its own, so an added file could open as a page: not supported`);
  if (server.ret) throw new Error(`the nginx file answers ${host} with a return beside its folder: not supported`);
  for (const { modifier, pattern, block } of server.locations) {
    const files = one(block, 'try_files')?.args.join(' ');
    // Alone in its location: nginx returns before it looks for a file.
    const gone = one(block, 'return')?.args.join(' ') === '404' && block.length === 1;
    if ((one(block, 'return') && !gone) || one(block, 'root') || (files !== undefined && files !== '$uri /index.html')) {
      throw new Error(`the location ${`${modifier} ${pattern}`.trim()} of ${host} does not answer with the files of its folder: not supported`);
    }
  }
  const target = `https://${host}/`;
  const redirects = [];
  for (const other of servers) {
    let rule = other.ret;
    if (!rule && !other.root) {
      const slash = other.locations.find((l) => l.modifier === '' && l.pattern === '/');
      rule = slash ? one(slash.block, 'return')?.args ?? null : null;
    }
    if (!rule || rule[1] !== `https://${host}$request_uri`) continue;
    for (const name of other.names) {
      redirects.push({ from: `${other.https ? 'https' : 'http'}://${name}/`, status: Number(rule[0]), location: target, headers: other.headers });
    }
  }
  redirects.sort((a, b) => (a.from < b.from ? -1 : 1));
  return { headers: server.headers, cacheOf, typeOf, documentCache: cacheOf('index.html'), redirects };
};
