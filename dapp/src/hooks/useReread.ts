import { useEffect, useRef } from 'react';

/** How often a page that stays open reads again while it is in front. */
export const REREAD_MS = 60_000;

/** Focus and visibility arrive together when the reader comes back: one read. */
const AT_MOST_EVERY_MS = 5_000;

/**
 * Reads again while the page stays open: every minute while the tab is in
 * front, and when the reader comes back to it. A buyer told to read the page
 * right before paying then never acts on the figures of the moment it was
 * opened (sixth audit, A6-RED-05). `stale` names parts of the cached reads to
 * drop first (chain/network forgets them), so the read asks the network and
 * not the cache. Nothing is read while `paused`, such as while a signing
 * panel shows what it is about to sign.
 */
export const useReread = (
  reread: () => unknown,
  stale: string[],
  paused = false
) => {
  const latest = useRef({ reread, stale });
  useEffect(() => {
    latest.current = { reread, stale };
  });
  useEffect(() => {
    if (paused) return;
    let last = Date.now();
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - last < AT_MOST_EVERY_MS) return;
      last = Date.now();
      window.dispatchEvent(
        new CustomEvent('mvxvest:stale', { detail: latest.current.stale })
      );
      latest.current.reread();
    };
    const timer = setInterval(again, REREAD_MS);
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
    };
  }, [paused]);
};
