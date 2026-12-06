import axios from 'axios';
import ReactDOM from 'react-dom/client';
import { watchSignIn } from 'chain/provenSignIn';
import { initApp } from 'lib';
import { App } from './App';
import { isFramed, showFramedNotice } from './frameGuard';
import { config } from './initConfig';

// sdk-dapp reads through axios with no time limit: a sign-in's block hash for
// its login token, read before the wallet is asked, and the gas-price advice a
// signed-in start waits for before anything is shown (seventh audit,
// A7-WEB-01; mvxsafe's FIN-WEB-06). Set before initApp, whose reads it covers.
// A request with its own limit keeps it: posting a signed transaction keeps
// sdk-dapp's 4 s, and chain/send.ts reads a POST that timed out as maybe sent.
axios.defaults.timeout = 15000;

// Inside another site's frame nothing of the app starts (sixth audit, A6-FRK-07).
if (isFramed()) {
  showFramedNotice(document.getElementById('root')!);
} else {
  initApp(config).then(async () => {
    // A session restored from storage is proven before anything is shown, and
    // every later one as soon as it is in the store (chain/provenSignIn).
    await watchSignIn();
    ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
  });
}
