// A page knows one thing for certain about itself: the address it is served
// from. A copy of the built site (a mirror of the files, a proxy, a copy of
// the repository nobody adapted) reads exactly like the real one, the guide's
// box "Check that it is the real mvxvest" included. So on any address other
// than the one this build was made for, every page says at the top that it is
// a copy (sixth audit, A6-FRK-05). Someone who edits the code removes this,
// which no code can stop; an unchanged copy says it.

import { siteHost } from 'config';

/** A preview on this computer (the test runner too): never a copy anyone visits. */
const isLocal = (host: string) =>
  host === '' ||
  host === 'localhost' ||
  host.endsWith('.localhost') ||
  host === '[::1]' ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);

export const HostCheck = () => {
  const host = window.location.hostname.toLowerCase();
  if (isLocal(host) || host === siteHost) return null;
  return (
    <div
      role='alert'
      className='bg-danger-soft px-4 py-2 text-center text-sm font-semibold break-words text-danger'
    >
      This page is at {host},{' '}
      {siteHost
        ? `not at ${siteHost}`
        : 'an address this build was not made for'}
      . It is a copy and not the site it speaks of: do not connect a wallet here
      unless you trust whoever runs {host}.
    </div>
  );
};
