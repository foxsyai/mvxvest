// The contract facts a network's config (dapp/src/config/config.<network>.ts) names.
//
// A release signs them and compares them with the chain, deploy.sh and CI compare them too, and the bundle is
// built from the same file. Searching its text let a line that only reads like a fact stand in for the real one:
// in a comment (eighth audit, open point 9), in a string, in a function's scope or in a regular expression. So the
// file is read whole, as the plain list it is: imports, `export * from`, and names given a plain value. Whatever
// else TypeScript allows is refused, not skipped: write the config plainly, or teach this reader first.

const NAMES = {
  contractAddress: 'the contract address',
  contractCodeHashes: 'the code hashes',
  keyCollections: 'the key collections',
  ownerMultisig: 'the owner'
};

/** Words, strings, numbers and signs; comments are left out. Anything else is refused. */
const tokensOf = (text, refuse) => {
  const tokens = [];
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    const rest = text.slice(i, i + 2);
    if (/\s/.test(c)) i += 1;
    else if (rest === '//') {
      // The line ends TypeScript knows, not only \n: past any of them the text is code again.
      while (i < text.length && !/[\n\r\u2028\u2029]/.test(text[i])) i += 1;
    } else if (rest === '/*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) refuse('a comment that never ends');
      i = end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      const end = text.indexOf(c, i + 1);
      const value = end < 0 ? '' : text.slice(i + 1, end);
      if (end < 0 || value.includes('\\') || (c === '`' ? value.includes('${') : /[\n\r]/.test(value))) refuse('a string that is not plain');
      tokens.push({ kind: 'string', value });
      i = end + 1;
    } else {
      const [found] = /^(?:[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|[;:,.=*|{}[\]-])/.exec(text.slice(i, i + 200)) ?? [];
      if (!found) refuse(`"${c}" outside a string`);
      tokens.push({ kind: /^[A-Za-z_$]/.test(found) ? 'word' : /^\d/.test(found) ? 'number' : found, value: found });
      i += found.length;
    }
  }
  return tokens;
};

/** The names given a value, { name, exported, value }, and whether the file names another one (import, export *). */
const statementsOf = (text, refuse) => {
  const tokens = tokensOf(text, refuse);
  let at = 0;
  const is = (value, ahead = 0) => tokens[at + ahead]?.value === value && tokens[at + ahead].kind !== 'string';
  const take = (kind) => {
    const token = tokens[at];
    if (token?.kind !== kind) refuse(token ? `"${token.value}" where ${kind} should be` : 'a statement that never ends');
    at += 1;
    return token.value;
  };
  const listOf = (end, item) => {
    const list = [];
    at += 1;
    while (!is(end)) {
      list.push(item());
      if (!is(end)) take(',');
    }
    at += 1;
    return list;
  };
  const value = () => {
    if (is('[')) return { list: listOf(']', value) };
    if (is('{'))
      return {
        fields: listOf('}', () => {
          const key = take(tokens[at]?.kind === 'string' ? 'string' : 'word');
          take(':');
          return [key, value()];
        })
      };
    if (tokens[at]?.kind === 'string') return { text: take('string') };
    if (is('-')) at += 1;
    if (tokens[at]?.kind === 'number') return { other: take('number') };
    take('word');
    while (is('.')) {
      at += 1;
      take('word');
    }
    return { other: true };
  };
  const found = [];
  let elsewhere = false;
  while (at < tokens.length) {
    if (is('import')) {
      // Only `import { A, B } from '...'`: a looser reading ran on into the next statement.
      at += 1;
      if (!is('{')) refuse('an import that is not import { ... } from');
      listOf('}', () => take('word'));
      if (!is('from')) refuse('an import that is not import { ... } from');
      at += 1;
      take('string');
      elsewhere = true;
    } else if (is('export') && is('*', 1)) {
      at += 2;
      if (!is('from')) refuse('exports under another name');
      at += 1;
      take('string');
      elsewhere = true;
    } else {
      const exported = is('export');
      if (exported) at += 1;
      if (exported && is('{')) refuse('a list of exports: write export const');
      const constant = is('const');
      if (constant) at += 1;
      if (exported && !constant) refuse('an export that is no export const');
      const name = take('word');
      if (is(':')) {
        at += 1;
        while (!is('=')) {
          if (!(is('[') || is(']') || is('|') || is('.') || tokens[at]?.kind === 'word')) refuse('a type that is not plain');
          at += 1;
        }
      }
      take('=');
      found.push({ name, exported, value: value() });
    }
    take(';');
  }
  return { found, elsewhere };
};

/** The contract's address, its code hashes, both key collections and the owner, as the bundle gets them. */
export const configFacts = (text, network) => {
  const refuse = (what) => {
    throw new Error(`config.${network}.ts has ${what}, which this tool does not read: not supported`);
  };
  const { found: statements, elsewhere } = statementsOf(String(text), refuse);
  const once = (list, what) => {
    if (list.length > 1) throw new Error(`config.${network}.ts gives ${what} twice`);
    return list[0];
  };
  const fact = (name) => {
    const statement = once(statements.filter((s) => s.name === name), NAMES[name]);
    // Kept from the exports, the site would take the name from another file (`export * from`).
    if (statement && !statement.exported && (elsewhere || statements.some((s) => s.exported))) refuse(`${name} without export`);
    return statement?.value;
  };
  const matching = (value, pattern) => (value?.text !== undefined && pattern.test(value.text) ? value.text : undefined);
  const ADDRESS = /^erd1[02-9ac-hj-np-z]{58}$/;
  const address = matching(fact('contractAddress'), ADDRESS);
  const owner = matching(fact('ownerMultisig'), ADDRESS);
  const codeHashes = (fact('contractCodeHashes')?.list ?? []).map((value) => matching(value, /^[0-9a-f]{64}$/));
  const fields = fact('keyCollections')?.fields ?? [];
  const collection = (kind) => matching(once(fields.filter(([key]) => key === kind), `the ${kind} key collection`)?.[1], /^[A-Z0-9]{3,10}-[0-9a-f]{6}$/);
  const claim = collection('claim');
  const cancel = collection('cancel');
  if (!address || !codeHashes.length || codeHashes.includes(undefined) || !claim || !cancel || !owner) {
    throw new Error(`config.${network}.ts does not name the contract, its code hashes, both key collections and the owner`);
  }
  return { address, codeHashes, collections: { claim, cancel }, owner };
};
