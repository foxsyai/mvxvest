import { memo } from 'react';
import { Amount } from 'components/ui';

export interface BeneficiaryRow {
  /** The line of the list it was read from. */
  line: number;
  address: string;
  amount: bigint;
}

/**
 * What a creation makes, line by line: the address and the exact amount each
 * line of the list became. The count and the sum alone let a list that shows
 * other lines than it holds go unseen (sixth audit, A6-SGN-02). It is data,
 * so it is always shown, never behind a click; a long list scrolls inside
 * the box. On a phone the amount goes under the address. Memoised: a page
 * that defers `rows` keeps typing in a box of 5,000 lines quick.
 */
export const BeneficiaryTable = memo(function BeneficiaryTable({
  rows,
  decimals,
  ticker,
  title
}: {
  rows: BeneficiaryRow[];
  decimals: number;
  ticker: string;
  /** Above the table; the count is added to it. */
  title?: string;
}) {
  const count = `${rows.length.toLocaleString('en-US')} vesting${rows.length === 1 ? '' : 's'}`;
  return (
    <div className='overflow-hidden rounded-xl border border-line'>
      {title && (
        <p className='border-b border-line px-3 py-2 text-sm font-semibold'>
          {title} <span className='font-normal text-muted'>({count})</span>
        </p>
      )}
      <div
        className='max-h-72 overflow-y-auto'
        role='region'
        aria-label={title ? `${title} (${count})` : count}
        tabIndex={0}
      >
        <table className='block w-full text-xs sm:table'>
          <thead className='sticky top-0 block bg-raised text-left text-muted sm:table-header-group'>
            <tr className='grid grid-cols-[3rem_1fr] sm:table-row'>
              <th className='row-span-2 px-3 py-1.5 font-semibold'>Line</th>
              <th className='px-3 pt-1.5 font-semibold sm:py-1.5'>Address</th>
              <th className='px-3 pb-1.5 font-semibold sm:py-1.5 sm:text-right'>
                Amount
              </th>
            </tr>
          </thead>
          <tbody className='block sm:table-row-group'>
            {rows.map((row) => (
              <tr
                key={row.line}
                className='grid grid-cols-[3rem_1fr] border-t border-line/60 sm:table-row'
              >
                <td className='row-span-2 px-3 py-1.5 align-top tabular text-faint'>
                  {row.line}
                </td>
                <td className='px-3 pt-1.5 align-top font-mono break-all sm:py-1.5'>
                  {row.address}
                </td>
                <td className='px-3 pb-1.5 align-top sm:py-1.5 sm:text-right'>
                  <Amount
                    units={row.amount}
                    decimals={decimals}
                    digits={decimals}
                    ticker={ticker}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
});
