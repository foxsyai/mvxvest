import { Address } from '@multiversx/sdk-core';
import { fallbackNetworkConfigurations } from '@multiversx/sdk-dapp/out/constants/network.constants';
import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { vesting as client } from 'chain/vesting';
import { Card, ExplorerLink, Info, PageTitle } from 'components/ui';
import {
  contractAddress,
  contractCodeHashes,
  environment,
  GITHUB_REPO_URL,
  keyCollections,
  ownerMultisig,
  ownerSigners,
  ownerSignersDistinct
} from 'config';
import {
  sameMembers,
  useAsync,
  useKeyCollections,
  useKeyStamping,
  useOwnerFacts
} from 'hooks';
import { percentOf } from 'vesting/fees';
import { formatAmount } from 'vesting/format';
import { keyId } from 'vesting/identifiers';

// The public walkthrough: what a vesting is, then every screen in the order a
// creator and a beneficiary meet them, then what is worth knowing. The
// pictures are photographs of the live site taken by
// scripts/capture/guide.mjs on the test network, with test tokens; a person
// only connected the wallet and approved in it.

const Shot = ({ src, caption }: { src: string; caption: string }) => (
  <figure className='my-4'>
    <img
      src={`/shots/${src}.jpg`}
      alt={caption}
      loading='lazy'
      className='w-full rounded-xl border border-line'
    />
    <figcaption className='mt-2 text-xs text-muted'>{caption}</figcaption>
  </figure>
);

const Step = ({
  n,
  title,
  children
}: {
  n: number;
  title: string;
  children: ReactNode;
}) => (
  <section className='mt-10 flex gap-4'>
    <div className='flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-accent text-sm font-semibold text-accent'>
      {n}
    </div>
    <div className='min-w-0 flex-1'>
      <h3 className='text-lg font-semibold'>{title}</h3>
      <div className='mt-2 space-y-3 text-sm leading-relaxed text-muted'>
        {children}
      </div>
    </div>
  </section>
);

/**
 * What a claim key's name shows, as the contract does it now: since version
 * 3 a claim stamps it with what was claimed (version 3's audit, V3R-1).
 */
const KeyNameOnCancelable = () => {
  const stamping = useKeyStamping();
  if (stamping === null)
    return (
      <> (keys made since 14 October 2026 also say so in their attributes).</>
    );
  // A key minted since version 3 has the marker from its mint; an older one
  // gets it from a claim that pays, and only while the stamp is on.
  return (
    <>
      ; its claim key says so in its name too (a key made before this change,
      only from its next claim that pays
      {stamping === false &&
        ' once the owner turns the stamp back on: it is off now'}
      ).
    </>
  );
};

const KeyNameOnSale = () => {
  const stamping = useKeyStamping();
  if (stamping === null) return <>The key itself never changes either:</>;
  return (
    <>
      Its name shows what had been claimed at its last stamped claim, never a
      cancel; a name without “% claimed” tells nothing about what was paid
      {stamping === false &&
        ' (the owner has turned that stamp off for now, so a name may be out of date)'}
      :
    </>
  );
};

const OwnerStamp = () =>
  useKeyStamping() === null ? null : (
    <>
      , turn off the stamp of claim keys (it changes what a key shows, never
      what it pays)
    </>
  );

/** The fees as the contract has them now, read live. */
const Fees = () => {
  const { data } = useAsync(async () => {
    const [fee, bps] = await Promise.all([client.fee(), client.tokenFee()]);
    return { fee, bps };
  }, []);
  if (!data) return null;
  return (
    <>
      {' '}
      Today:{' '}
      <span className='font-semibold text-ink'>
        {data.bps > 0 ? `${percentOf(data.bps)} of each vesting` : 'no share'}{' '}
        and{' '}
        {data.fee > 0n
          ? `${formatAmount(data.fee, 18)} EGLD per vesting`
          : 'no EGLD fee'}
      </span>
      , read from the contract just now.
    </>
  );
};

const Fact = ({
  label,
  path,
  small = false,
  children
}: {
  label: string;
  /** On the explorer. */
  path?: string;
  /** A long value (the 64-digit code hash) fits one line a size smaller. */
  small?: boolean;
  children: ReactNode;
}) => (
  <div>
    <dt className='text-xs text-muted'>
      {label}
      {path && (
        <>
          {' '}
          <ExplorerLink path={path}>explorer</ExplorerLink>
        </>
      )}
    </dt>
    <dd
      className={`mt-0.5 font-mono break-all ${small ? 'text-xs' : 'text-sm'}`}
    >
      {children}
    </dd>
  </div>
);

/**
 * How every contract's address starts in hexadecimal: 8 zero bytes and the VM
 * type. A Ledger Flex shows at least 16 characters past it on a claim of one
 * key. A Nano S Plus or X shows 45 characters of the data by the MultiversX
 * app's source (64 in base64, "..." over the last four; not seen on a device):
 * one key ends before the contract, several keys and a token's vesting 4
 * characters past this (ledger_check_guide_device_view.test.tsx, sixth audit
 * A6-SGN-01).
 */
const CONTRACT_HEX_COMMON = '00000000000000000500';

/** What the chain says about the owner this build names (sixth audit, A6-FRK-01). */
const Owner = () => {
  const { facts, failed } = useOwnerFacts();
  const explorer = `/accounts/${ownerMultisig}`;
  if (!ownerMultisig)
    return (
      <Fact label='Owner'>
        <span className='font-sans text-muted'>
          not named in this build, so not checked
        </span>
      </Fact>
    );
  if (facts?.kind === 'wallet')
    return (
      <Fact
        label='Owner: one wallet, which can upgrade the contract alone'
        path={explorer}
      >
        {ownerMultisig}
      </Fact>
    );
  if (facts?.kind === 'contract')
    return (
      <Fact
        label='Owner: a contract that does not answer as a multisig'
        path={explorer}
      >
        {ownerMultisig}
      </Fact>
    );
  if (facts?.kind === 'multisig')
    return (
      <>
        <Fact label='Owner, a multisig' path={explorer}>
          {ownerMultisig}
        </Fact>
        <Fact label='Owner quorum'>
          {facts.quorum} of {facts.board.length} signatures
        </Fact>
        <div className='sm:col-span-2'>
          <dt className='text-xs text-muted'>
            The owner&apos;s signers
            {/* A statement of the build, made only of the signers the chain
                confirms. */}
            {ownerSignersDistinct &&
              sameMembers(facts.board, ownerSigners) &&
              `, ${facts.board.length} different people`}
          </dt>
          <dd className='mt-0.5 space-y-0.5 font-mono text-sm break-all'>
            {facts.board.map((signer) => (
              <div key={signer}>{signer}</div>
            ))}
          </dd>
        </div>
      </>
    );
  // Unread or unreadable: nothing about the owner is taken from the build.
  return (
    <>
      <Fact label='Owner' path={explorer}>
        {ownerMultisig}
      </Fact>
      <Fact label='Owner quorum and signers'>
        <span className='font-sans text-muted'>
          {failed
            ? 'could not be read from the chain right now'
            : 'reading the chain'}
        </span>
      </Fact>
    </>
  );
};

/**
 * The page MetaMask's sign-in window names: the MultiversX Snap's, which
 * sdk-dapp frames for this network (snap.multiversx.com on mainnet,
 * devnet-snap.multiversx.com on devnet), never mvxvest.io. sdk-dapp sets it
 * for every network (metamask_guide.test.tsx pins it per network).
 */
const SNAP_HOST = new URL(
  (
    fallbackNetworkConfigurations[
      String(environment) as keyof typeof fallbackNetworkConfigurations
    ] ?? fallbackNetworkConfigurations.mainnet
  ).iframeWalletAddress!
).host;

/**
 * The page that asks for a guarded account's code after MetaMask signs: the
 * MultiversX web wallet of this network (wallet.multiversx.com on mainnet,
 * devnet-wallet.multiversx.com on devnet), which sdk-dapp opens at the
 * network's walletAddress (metamask_guarded_account_guide.test.ts pins it).
 */
const WALLET_HOST = new URL(
  (
    fallbackNetworkConfigurations[
      String(environment) as keyof typeof fallbackNetworkConfigurations
    ] ?? fallbackNetworkConfigurations.mainnet
  ).walletAddress
).host;

/**
 * The identifiers to compare against: a clone of the site, or a key from a
 * look-alike collection, differs in at least one of them (red team RT8). The
 * collections and the owner's quorum and signers are the chain's (sixth
 * audit, A6-FRK-01 and A6-FRK-03).
 */
const Verify = () => {
  const collections = useKeyCollections().shown;
  if (!contractAddress) return null;
  return (
    <Card className='md:col-span-2'>
      <h2 className='font-bold'>
        Check that it is the real mvxvest{' '}
        <Info label='Where these come from'>
          The owner&apos;s kind, quorum and signers are what the chain says when
          this page opens. Every page compares them with what this site was
          built for. It does the same for the code, the owner and the key
          collections. It warns at the top if one differs.
        </Info>
      </h2>
      <dl className='mt-3 grid gap-4 sm:grid-cols-2'>
        <Fact label='Contract' path={`/accounts/${contractAddress}`}>
          {contractAddress}
        </Fact>
        <Fact label="Contract, as a transaction's data names it" small>
          {Address.newFromBech32(contractAddress).toHex()}
        </Fact>
        <Fact label='Code hash (reproducible build)' small>
          {contractCodeHashes.join(', ')}
        </Fact>
        <Fact label='Claim keys' path={`/collections/${collections.claim}`}>
          {collections.claim}
        </Fact>
        <Fact label='Cancel keys' path={`/collections/${collections.cancel}`}>
          {collections.cancel}
        </Fact>
        <Owner />
      </dl>
      <p className='mt-3 text-sm text-muted'>
        A key from any other collection is not from mvxvest, whatever its name
        or picture. Every page compares the contract&apos;s code and owner with
        these and warns at the top if they differ. The real site is only at
        mvxvest.io: a copy elsewhere can show the same pages, this box included.
        Open it from a bookmark or type the address. Look at the address bar
        before you connect. An EGLD vesting names the contract above as its
        receiver. A claim, a cancel and a vesting of a token that also pays the
        EGLD fee name your own address as the receiver: the key or the token
        goes to the contract through your own account and the transaction&apos;s
        data names it in the hexadecimal form above. xPortal (November 2026)
        shows your own address and the token but not the data: for these it
        cannot show where they go, so the site&apos;s address is the check that
        counts. A wallet or device that shows the data shows the contract there;
        another address in that place means it is not the real site.
      </p>
      <p className='mt-3 text-sm text-muted'>
        MetaMask shows the whole data of a claim or a cancel with one key, under
        To, Method and Send: press more to see the end of it. That data names
        the contract in full, in the hexadecimal form above: compare all of it.
        For several keys at once and for creating a vesting the data MetaMask
        shows does not hold the contract. MetaMask shows it only shortened, as
        To: there the site&apos;s address is the check that counts.
        MetaMask&apos;s Fee line prices all the gas at the full rate, so it
        reads many times what the network charges: the fee mvxvest shows before
        you sign is the one to go by.
      </p>
      <p className='mt-3 text-sm text-muted'>
        A Ledger shows only the start of the data. For one key it reads
        ESDTNFTTransfer@, the key&apos;s collection, @, the key&apos;s number,
        @01@ and then the contract. The key&apos;s number never starts with 00.
        For several keys and for a vesting of a token that pays the EGLD fee the
        contract comes right after MultiESDTNFTTransfer@. What the screen shows
        of the contract must match the start of the form above. By the
        MultiversX app&apos;s code, a Nano S Plus or a Nano X shows too little
        of the contract, for one key, several keys and a token&apos;s vesting
        alike: there the site&apos;s address is the check that counts. On any
        other Ledger a claim shows at least{' '}
        <span className='font-mono break-all text-ink'>
          {Address.newFromBech32(contractAddress)
            .toHex()
            .slice(0, CONTRACT_HEX_COMMON.length + 16)}
        </span>{' '}
        there; if it does not, do not sign. A cancel must show these characters
        too; if it shows fewer, do not sign.
      </p>
    </Card>
  );
};

export const Guide = () => (
  <div className='mx-auto max-w-3xl'>
    <PageTitle title='How it works' />
    <Card>
      <h2 className='font-bold'>If you only receive a vesting</h2>
      <p className='mt-2 text-sm text-muted'>
        Someone created it for you and you only claim. That is four steps, on
        two pages:{' '}
        <a
          href='/mvxvest-for-beneficiaries.pdf'
          target='_blank'
          rel='noreferrer'
          className='text-accent hover:underline'
        >
          download the guide for beneficiaries (PDF)
        </a>
        .
      </p>
    </Card>
    <p className='mt-6 text-muted'>
      A vesting locks tokens in the mvxvest contract and releases them to one
      beneficiary over time. One contract holds every vesting; each has a number
      and anyone can read it. The beneficiary receives an NFT, the{' '}
      <b className='text-ink'>claim key</b>: whoever holds it claims what has
      vested, so the right to claim can move to another wallet, a multisig or a
      buyer. A vesting the creator may stop also gives the creator a{' '}
      <b className='text-ink'>cancel key</b>: sending it back stops the vesting
      at that moment. What has vested stays the beneficiary&apos;s; the rest
      returns.
    </p>
    <p className='mt-3 text-sm text-muted'>
      The pictures come from the test network, with test tokens (which have no
      registered logo, so the site marks them unverified); the last one shows
      the real FOXSY token. The real site works the same.
    </p>

    <h2 className='mt-10 text-xl font-bold'>Step by step</h2>

    <Step n={1} title='Look anything up, no wallet needed'>
      <p>
        Every vesting is public. Type a vesting number, a token or an address on
        the start page.
      </p>
      <Shot src='01-home' caption='The start page: one box for anything.' />
      <Shot
        src='02-vesting'
        caption='A vesting: what has vested and been claimed, the next release and the whole schedule. Further down: who holds each key and the history.'
      />
      <Shot
        src='03-token'
        caption='A token: every vesting of it and when the locked tokens unlock, month by month. This is how a community checks a team.'
      />
      <Shot
        src='04-address'
        caption='An address: the claim keys it holds. The vestings it created follow further down.'
      />
    </Step>

    <Step n={2} title='Connect your wallet'>
      <p>
        Connecting proves which address you are: your wallet signs a sign-in
        message for this site. It is not a transaction and cannot move anything.
        Every action is a transaction that your wallet asks you to approve.
        xPortal, the browser extension, a Ledger and the web wallet all work,
        guarded accounts included. MetaMask with the MultiversX Snap works too,
        on a computer. MetaMask&apos;s sign-in window names the Snap&apos;s
        page, {SNAP_HOST}, not mvxvest.io: the address bar is what shows the
        real site. A guarded account works with MetaMask as well. MetaMask signs
        once; then the MultiversX web wallet opens in a new window at{' '}
        {WALLET_HOST}, shows the transaction and asks for the code from your
        authenticator app, without a sign-in of its own. Check that address in
        its address bar before you type the code. If the browser blocks that
        window, the page offers to continue to it.
      </p>
      <Shot
        src='05-connect'
        caption='The wallet chooser. xPortal shows a code to scan with the phone.'
      />
    </Step>

    <Step n={3} title='Choose the token'>
      <p>
        EGLD or any fungible token in your wallet. Check its identifier, not
        only its name: anyone can issue a token called like yours. If the
        token&apos;s issuer can still pause or freeze it, the page says so.
      </p>
      <Shot
        src='06-create-token'
        caption='Step 1 of Create: the token, with its identifier.'
      />
    </Step>

    <Step n={4} title='Add the beneficiaries'>
      <p>
        Type them one by one (an address and an amount per line) or load a CSV
        file of up to 5,000 lines. Each line becomes its own vesting. Check
        every address: a vesting cannot be redirected (with the one exception
        under Worth knowing). A line is checked when you leave it; a smart
        contract as beneficiary gets a warning.
      </p>
      <Shot
        src='07-create-rows'
        caption='Three beneficiaries typed one by one.'
      />
      <Shot
        src='15-csv'
        caption='Sixty lines from a CSV: the page splits them into transactions the network accepts.'
      />
    </Step>

    <Step n={5} title='Choose the schedule'>
      <p>
        An optional cliff (nothing before it or a share unlocked at it), then
        the rest released every second, every N days, on the same day every N
        months or on dates you choose. The start may be in the past: what has
        vested since is claimable at once. The last release absorbs any
        rounding, so the total vests exactly. The chart and the table show every
        release before anything is signed.
      </p>
      <Shot
        src='08-schedule-linear'
        caption='Linear: a little more every second, until the end date.'
      />
      <Shot
        src='10-schedule-months'
        caption='A cliff in three months that unlocks 10%, then twelve monthly releases.'
      />
      <Shot
        src='09-schedule-dates'
        caption='On dates you choose, with the share of each.'
      />
    </Step>

    <Step n={6} title='Cancelable or not'>
      <p>
        A vesting that cannot be cancelled is the strongest promise: no key can
        stop it. A cancelable one gives you a cancel key per vesting. Everyone
        can see on its page that it is cancelable
        <KeyNameOnCancelable /> A label helps you find it later.
      </p>
      <Shot src='11-options' caption='Cancelable, labelled Team 2027.' />
    </Step>

    <Step n={7} title='Review, check and sign'>
      <p>
        The review sums it all up, fees included. Check and sign asks the
        network to try every transaction first: a transaction it would refuse is
        never sent to your wallet. In xPortal several transactions are approved
        with one prompt; a Ledger confirms each one on the device. Before you
        approve, check where it goes: an EGLD vesting names the contract as its
        receiver; a vesting of a token that also pays the EGLD fee, a claim and
        a cancel name your own address as the receiver, with the contract in the
        data, which xPortal does not show (what each wallet shows and what to
        compare are under Check that it is the real mvxvest, below).
      </p>
      <Shot
        src='12-review'
        caption='The review: how many vestings, what is locked, the fees and what you pay in all.'
      />
      <Shot
        src='13-checked'
        caption='Checked with the network: it would go through, at most this network fee.'
      />
      <Shot
        src='16-csv-checked'
        caption='Sixty vestings in two transactions, one approval in xPortal.'
      />
      <Shot
        src='14-created'
        caption='Created, as #674 to #676: the claim keys went to the beneficiaries and the cancel keys to you.'
      />
    </Step>

    <Step n={8} title='Claim'>
      <p>
        My vestings lists every vesting whose claim key is in your wallet. A
        linear vesting grows every second. Claim takes what has vested; Claim
        all takes it from every key, with one transaction per token and leaves
        out a token that cannot reach your wallet. The key comes back to you or
        is burned once there is nothing left to pay.
      </p>
      <Shot
        src='17-mine'
        caption='My vestings: a filter by token, Claim all and Claim on each card.'
      />
      <Shot
        src='18-claimed'
        caption='After Claim all: the page says what reached the wallet, token by token.'
      />
    </Step>

    <Step n={9} title='Move a claim key'>
      <p>
        The claim key is an ordinary NFT: send it from your wallet to another
        address and the right to claim goes with it. Whoever holds it now
        claims; nothing else changes. <KeyNameOnSale /> before buying one, look
        its vesting up here right before paying, by the key&apos;s full
        identifier ({keyId(keyCollections.claim, 7)}
        ), for what was claimed, what is still claimable and who holds the
        cancel key. The vesting&apos;s number or the key&apos;s name alone
        proves nothing: a look-alike key from another collection carries the
        same name and number. Never leave an offer on a claim key or on the
        collection: an offer is paid when the holder accepts it, which can be
        right after they claimed. Whoever holds a cancel key can stop the
        vesting at any moment and keep what has not vested by then.
      </p>
    </Step>

    <Step n={10} title='Follow and cancel your vestings'>
      <p>
        Created by me lists every vesting you created and how far each
        beneficiary has got, with Export to CSV. Cancel appears wherever you
        hold the cancel key, also for one created elsewhere and sent to you.
        Cancelling stops the vesting at once and cannot be undone: what has
        vested stays the beneficiary&apos;s; the rest comes back to you.
      </p>
      <Shot
        src='19-created'
        caption='Created by me: how far every beneficiary has got. A cancelable vesting shows Cancel while you hold its cancel key.'
      />
      <Shot
        src='20-cancel'
        caption='Cancelling one vesting: what stays with the beneficiary and what comes back.'
      />
      <Shot
        src='21-cancelled'
        caption='The same vesting afterwards: what was returned and what the beneficiary keeps.'
      />
    </Step>

    <h2 className='mt-12 text-xl font-bold'>Worth knowing</h2>
    <ul className='mt-3 list-disc space-y-3 pl-5 text-sm leading-relaxed text-muted'>
      <li>
        <b className='text-ink'>Fees.</b> Every transaction pays the network fee
        in EGLD, small and shown before you sign. Creating also pays two fees
        set by the owner multisig, both shown before you sign and both paid on
        top, so every beneficiary receives the full amount. One is a share of
        each vesting in its own token (at most 2% in the code), sent to the
        multisig at once. The other is a flat amount of EGLD per vesting (at
        most 1 EGLD).
        <Fees /> Claiming and cancelling pay only the network fee.
      </li>
      <li>
        <b className='text-ink'>What the owner can and cannot do.</b> The owner,
        a multisig, can set the fees on new vestings, pause the creation of new
        vestings
        <OwnerStamp />, change how new keys look (their pictures and metadata,
        never what they pay) and return keys or tokens that bounced back from a
        wallet or a smart contract. In the code as it stands, it cannot pause
        claims or cancels and has no way to move locked tokens. It can upgrade
        the contract, so a serious bug can be fixed. An upgrade is a vote of the
        multisig and replaces the code: every promise on this page holds for the
        code as it is; beyond it, you trust the multisig and its signers (named
        below). Each version is a reproducible build whose code hash anyone can
        check (below). An upgrade keeps the same address and the same keys, so
        there is never anything to move: a message that asks you to send a key
        to a new contract is a scam.
      </li>
      <li>
        <b className='text-ink'>Smart contracts as beneficiaries.</b> A smart
        contract must accept tokens from other contracts and be able to send the
        key on. If it cannot, its key comes back to the vesting contract and the
        owner multisig sends it on: the one case in which a vesting can be
        redirected.
      </li>
      <li>
        <b className='text-ink'>The token&apos;s own issuer.</b> A token whose
        issuer can pause, freeze or wipe it can still be blocked by that issuer,
        whatever the vesting says. The vesting, token and create pages show what
        each issuer can do. A claim or a refund of a token paused or frozen for
        your wallet is refused at your wallet and what it paid can come back to
        the contract: the money is safe there, but only the owner multisig can
        send it on, by a vote. A key with more to pay stays in your wallet; the
        key of a last claim is burned. The page reads this before you sign and
        warns you.
        <Shot
          src='22-issuer'
          caption="The issuer's powers as the page says them, here for FOXSY. The page reads each token's own settings."
        />
      </li>
      <li>
        <b className='text-ink'>A transaction not found.</b> If the network does
        not confirm a transaction, the page keeps looking and signs nothing more
        behind it. Do not sign it again: it may still arrive. If it is not found
        for minutes, disconnect and connect your wallet again, then check the
        vesting before trying once more.
      </li>
      <li>
        <b className='text-ink'>Your keys never reach this site.</b> Every
        transaction is signed in your own wallet. Nobody from mvxvest will ever
        message you to ask for a key, your secret words or a signature. The
        source is{' '}
        <a
          href={GITHUB_REPO_URL}
          target='_blank'
          rel='noreferrer'
          className='text-accent hover:underline'
        >
          public
        </a>
        . The contract runs without this site:{' '}
        <Link to='/' className='text-accent hover:underline'>
          anyone can look it up
        </Link>
        .
      </li>
    </ul>

    <div className='mt-12'>
      <Verify />
    </div>
  </div>
);
