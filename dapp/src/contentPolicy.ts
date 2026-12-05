// The content policy written into the page at build time (sixth audit,
// A6-FRK-07). Runs in vite.config.ts only, never in the browser.
//
// nginx sends the policy as a header on mvxvest.io and devnet.mvxvest.io. A
// build served by anything else (a static host, a bucket, a copy's pages
// service) had none at all. The page now carries the same policy, read from
// scripts/server/nginx-mvxvest.io.conf at build time, so the two cannot drift
// apart: on the real host the browser applies both, and a page policy
// narrower than the header would break the site.
//
// A policy in the page cannot carry frame-ancestors, the reporting directives
// or sandbox (browsers ignore them there), so those stay header only. The
// refusal to be framed is the entry script's job off the real host
// (src/frameGuard.ts).

import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/** The host each network's site is served from, as nginx names it. */
const HOSTS: Record<string, string> = {
  mainnet: 'mvxvest.io',
  devnet: 'devnet.mvxvest.io'
};

/** Directives a policy in a meta element cannot carry. */
const HEADER_ONLY = ['frame-ancestors', 'report-uri', 'report-to', 'sandbox'];

/** The policy nginx sends for a host, without what a page cannot carry. */
export const pagePolicy = (nginx: string, host: string): string => {
  const block = nginx
    .split(/^server \{$/m)
    .find(
      (text) =>
        text.includes(`server_name ${host};`) && /^\s*root \//m.test(text)
    );
  const header = block?.match(
    /^\s*add_header\s+Content-Security-Policy\s+"([^"]+)"/m
  )?.[1];
  if (!header)
    throw new Error(
      `The nginx file sends no Content-Security-Policy for ${host}.`
    );
  return header
    .split(';')
    .map((directive) => directive.trim().replace(/\s+/g, ' '))
    .filter(
      (directive) =>
        directive &&
        !HEADER_ONLY.includes(directive.split(' ')[0].toLowerCase())
    )
    .join('; ');
};

const CHARSET = '<meta charset="utf-8" />';

/**
 * Writes the policy of the network's host into index.html, right after the
 * character set and before anything the page loads: a policy in the page
 * binds only what comes after it. A build with no policy is refused.
 */
export const contentPolicy = (network: string, nginxFile: string): Plugin => ({
  name: 'mvxvest-content-policy',
  apply: 'build',
  transformIndexHtml(html) {
    const host = HOSTS[network];
    if (!host)
      throw new Error(
        `No content policy for the ${network} network: ${nginxFile} serves no host for it. Add a server block with its policy and name the host in src/contentPolicy.ts.`
      );
    if (!html.includes(CHARSET))
      throw new Error(
        `index.html has no ${CHARSET} to place the content policy after.`
      );
    const policy = pagePolicy(readFileSync(nginxFile, 'utf8'), host)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;');
    return html.replace(
      CHARSET,
      `${CHARSET}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`
    );
  }
});
