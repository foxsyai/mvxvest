// A page that asks for signatures must never run inside another site's frame,
// where that site can dress it up and steer the clicks. On mvxvest.io nginx
// refuses framing with headers; a build served by anything else has only this,
// since a policy in the page cannot refuse framing (sixth audit, A6-FRK-07).
//
// The frames the site opens itself (WalletConnect's) are other documents:
// they never run this script, and this does not touch them.

/** True when this page is shown inside a frame of another page. */
export const isFramed = (): boolean => {
  try {
    return window.self !== window.top;
  } catch {
    // A browser that refuses even to compare the two is framed.
    return true;
  }
};

/** Puts a short notice with a link to the site's own address in place of the app. */
export const showFramedNotice = (root: HTMLElement) => {
  const address = new URL('/', window.location.href);
  const notice = document.createElement('p');
  notice.className = 'mx-auto max-w-xl px-6 py-16 text-center';
  notice.append(
    'mvxvest does not work inside another site. Open it at its own address: '
  );
  const link = document.createElement('a');
  link.href = address.href;
  link.textContent = address.origin;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'font-semibold underline';
  notice.append(link);
  root.replaceChildren(notice);
};
