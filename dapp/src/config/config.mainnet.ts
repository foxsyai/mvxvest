import { EnvironmentsEnum } from 'lib/sdkDapp/sdkDapp.types';

export * from './sharedConfig';

export const environment = EnvironmentsEnum.mainnet;
/**
 * The address this build is served from. On any other address that is not a
 * local preview, every page says at the top that it is a copy (sixth audit,
 * A6-FRK-05). Whoever runs their own copy names their own address here.
 */
export const siteHost: string = 'mvxvest.io';
/**
 * The vesting contract on mainnet: deployed 12 Oct 2026 from the reproducible
 * build (code hash fd32f4e161653fe2f5c5b673dc8f2786d718a21f4ec25b663c365afcf5a67d32),
 * keys VESTKEY-f56bea and VESTCANCEL-ae94f5, owned by the mvxsafe multisig
 * erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3 after the hand-over.
 */
export const contractAddress =
  'erd1qqqqqqqqqqqqqpgqlzpdsymdk7zxekm9pvtpxja4gfx6trwluc2qgmllsu';

/**
 * What a reader can check the contract against, shown in the guide and
 * compared with the chain on every page (red team RT5, RT8).
 *
 * contractCodeHashes: every code hash this build accepts. Before an upgrade,
 * add the new build's hash and deploy the site; after it, remove the old one.
 */
export const contractCodeHashes = [
  // Version 4, live since 1 Nov 2026 (MAINNET.md). The hashes of versions 1 to 3
  // were removed after their upgrades.
  '0e9ebff7c674c9fa4fb7c950a6edfb239a63ba688e88663b2f606ab45db04246',
  // Version 5, built 23 Dec 2026 and waiting for the owners' vote (CHANGELOG.md):
  // listed before the upgrade so the site shows no banner after it. Remove
  // version 4's hash once version 5 is live.
  '4271ff128e5657a4d4065d3add7aebe9386b5cfd95aa44248bca85bcc4bc6a70'
];
export const keyCollections = {
  claim: 'VESTKEY-f56bea',
  cancel: 'VESTCANCEL-ae94f5'
};
export const ownerMultisig: string =
  'erd1qqqqqqqqqqqqqpgqe7jmywfkh74cam8uqnt762c54zuqgp6r6qlsul78u3';
export const ownerQuorum = { signatures: 2, signers: 3 };
/** The board: three different people (confirmed by Sebastian, 13 Oct 2026). */
export const ownerSigners = [
  'erd1u05m7s9u4dthgzzgxd0795kaxpadhj93yv24nydjczw832a66qlsgw5esx',
  'erd1cn8w9h2gfks6fglhxcmfka5w98hym47s0w8r9y4nqq9syh3ddfvsr0ljwe',
  'erd1q83m7yeunpjctjzyk6u30qfwphwvrg6ez0glcnar50s55dykcnqqr3s7j4'
];
/** The site may say the signers are different people. */
export const ownerSignersDistinct: boolean = true;
