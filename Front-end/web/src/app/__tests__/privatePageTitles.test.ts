/**
 * Signed-in pages showed the home page's title in the browser tab ("Autobacs
 * India | Premium Automotive Accessories") — on checkout, account, orders and
 * wishlist a customer with several tabs open could not tell them apart, and the
 * browser history listed them all under the same name. Each now names itself
 * (the root template adds " | Autobacs India") and stays out of search results.
 */
import { metadata as checkout } from '../checkout/layout';
import { metadata as profile } from '../profile/layout';
import { metadata as orders } from '../orders/layout';
import { metadata as wishlist } from '../wishlist/layout';

jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('next/script', () => ({ __esModule: true, default: () => null }));

describe.each([
  ['checkout', checkout, 'Checkout'],
  ['profile', profile, 'My account'],
  ['orders', orders, 'My orders'],
  ['wishlist', wishlist, 'Wishlist'],
])('%s layout metadata', (_name, metadata, title) => {
  it(`titles the tab "${title}"`, () => {
    expect(metadata.title).toBe(title);
  });

  it('keeps the private page out of search results', () => {
    expect(metadata.robots).toEqual(expect.objectContaining({ index: false }));
  });
});
