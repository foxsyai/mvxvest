import { Navigate, useParams } from 'react-router-dom';
import { vesting as client } from 'chain/vesting';
import { Notice, PageTitle, ReadFailed, Spinner } from 'components/ui';
import { keyCollections } from 'config';
import { useAsync } from 'hooks';
import { keyId, parseKeyId } from 'vesting/identifiers';

/**
 * A key's NFT identifier, pasted from a wallet or a marketplace
 * (VESTKEY-f56bea-07), leads to its vesting, where what was claimed and who
 * holds the cancel key are read live; a key of any other collection is said
 * not to be mvxvest's, whatever its name or picture (fourth audit, RT1).
 * mvxvest's collections are the ones the contract says it mints from, as on
 * the vesting page, not the build's constants (sixth audit, A6-FRK-03). A
 * cancel key lands on its vesting with ?key=cancel, so the page says that
 * this key cannot claim (A6-KEY-05).
 */
export const KeyPage = () => {
  const raw = useParams().key ?? '';
  const key = parseKeyId(raw);
  const found = useAsync(async () => {
    if (!key) return null;
    const collections = await client.collections();
    const kind =
      key.collection === collections.claim
        ? ('claim' as const)
        : key.collection === collections.cancel
          ? ('cancel' as const)
          : null;
    if (!kind) return { kind, collections, id: 0 };
    const id = await (kind === 'claim'
      ? client.vestingByClaimNonce(key.nonce)
      : client.vestingByCancelNonce(key.nonce));
    return { kind, collections, id };
  }, [raw]);
  const answer = found.data;

  if (answer?.kind && answer.id)
    return (
      <Navigate
        to={`/v/${answer.id}${answer.kind === 'cancel' ? '?key=cancel' : ''}`}
        replace
      />
    );

  let body;
  if (!key)
    body = (
      <Notice tone='warn'>
        Not a key identifier. One looks like {keyId(keyCollections.claim, 7)}:
        the collection and the key&apos;s number.
      </Notice>
    );
  else if (found.error && !answer)
    body = (
      <ReadFailed what='this key' retry={found.reload} busy={found.loading} />
    );
  else if (answer && !answer.kind)
    body = (
      <Notice tone='warn'>
        Not an mvxvest key. mvxvest&apos;s claim keys are{' '}
        {answer.collections.claim} and its cancel keys{' '}
        {answer.collections.cancel}: a key from any other collection is not from
        mvxvest, whatever its name or picture.
      </Notice>
    );
  else if (answer?.kind)
    body = (
      <Notice tone='warn'>
        No {answer.kind} key with this number was ever made on this network.
      </Notice>
    );
  else body = <Spinner />;

  return (
    <div className='space-y-4'>
      <PageTitle back title='Key' />
      {body}
    </div>
  );
};
