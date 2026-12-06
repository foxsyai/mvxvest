import { ProviderTypeEnum } from '@multiversx/sdk-dapp/out/providers/types/providerFactory.types';

export {
  ACCOUNTS_ENDPOINT,
  TRANSACTIONS_ENDPOINT
} from '@multiversx/sdk-dapp/out/apiCalls/endpoints';
export {
  GAS_PRICE,
  VERSION
} from '@multiversx/sdk-dapp/out/constants/mvx.constants';

/**
 * The wallets the connect panel offers, in this order: xPortal (WalletConnect),
 * the MultiversX browser extension, a Ledger, the web wallet and MetaMask with
 * the MultiversX Snap. The Snap runs in a frame from the network's
 * iframeWalletAddress (https://snap.multiversx.com on mainnet,
 * https://devnet-snap.multiversx.com on devnet), and each site's content policy
 * admits exactly its own one in frame-src. Like the web wallet's, the Snap's
 * answers count only from that origin. sdk-dapp-ui shows no MetaMask button on
 * a phone. Passkeys and the in-memory key (a private key typed into the page)
 * are not offered. As on mvxsafe.io since 5 Nov 2026.
 */
export const ALLOWED_WALLETS = [
  ProviderTypeEnum.walletConnect,
  ProviderTypeEnum.extension,
  ProviderTypeEnum.ledger,
  ProviderTypeEnum.crossWindow,
  ProviderTypeEnum.metamask
];
