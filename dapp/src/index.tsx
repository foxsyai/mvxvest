import ReactDOM from 'react-dom/client';
import { watchSignIn } from 'chain/provenSignIn';
import { initApp } from 'lib';
import { App } from './App';
import { isFramed, showFramedNotice } from './frameGuard';
import { config } from './initConfig';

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
