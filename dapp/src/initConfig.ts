import './styles/tailwind.css';
import './styles/style.css';

import { environment, walletConnectV2ProjectId } from 'config';
import { InitAppType } from './lib';

// No "In Memory Provider" (it asks for a private key in the browser). sdk-dapp's
// own panels take the theme public/theme.js set before the page painted.

const startTheme =
  document.documentElement.getAttribute('data-mvx-theme') === 'mvx:dark-theme'
    ? 'mvx:dark-theme'
    : 'mvx:light-theme';

export const config: InitAppType = {
  storage: { getStorageCallback: () => sessionStorage },
  dAppConfig: {
    // Every wallet signs a sign-in message when connecting: a message for this
    // site, not a transaction. MetaMask's MultiversX Snap logs in with nothing
    // less (it cancels before MetaMask is asked; mvxsafe, devnet, 5 Nov 2026).
    // sdk-dapp does not check that signature: chain/provenSignIn does, after
    // every sign-in, and ends a session whose address it does not prove. The
    // token names this site's origin and lasts 24 hours (sdk-dapp's defaults).
    // It stays in the browser: there is no backend, and nothing here sends it.
    nativeAuth: true,
    environment,
    theme: startTheme,
    providers: {
      walletConnect: {
        walletConnectV2ProjectId
      }
    }
  }
};
