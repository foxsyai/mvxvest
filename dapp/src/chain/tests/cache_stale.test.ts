// A page that stays open reads again (sixth audit, A6-RED-05): what it names
// is asked from the network anew, not answered from the two minute cache, and
// nothing else it did not name is dropped.

import { cached } from '../network';

it('reads a named entry again after "mvxvest:stale", and only that one', async () => {
  let vesting = 0;
  let other = 0;
  const readVesting = () =>
    cached('query:erd1contract:getVesting:[7]', async () => ++vesting);
  const readOther = () =>
    cached('query:erd1contract:getVesting:[70]', async () => ++other);
  expect(await readVesting()).toBe(1);
  expect(await readOther()).toBe(1);
  expect(await readVesting()).toBe(1);
  window.dispatchEvent(
    new CustomEvent('mvxvest:stale', { detail: ['getVesting:[7]', ''] })
  );
  expect(await readVesting()).toBe(2);
  expect(await readOther()).toBe(1);
});

it('ignores an event without a list', async () => {
  let reads = 0;
  const read = () => cached('test:stale-no-list', async () => ++reads);
  expect(await read()).toBe(1);
  window.dispatchEvent(new CustomEvent('mvxvest:stale', { detail: 'test' }));
  window.dispatchEvent(new CustomEvent('mvxvest:stale'));
  expect(await read()).toBe(1);
});
