/** Old addresses that moved for good answer 308, so Google passes their ranking on. */
const permanentRedirect = jest.fn();
const redirect = jest.fn();
jest.mock('next/navigation', () => ({
  permanentRedirect: (to: string) => permanentRedirect(to),
  redirect: (to: string) => redirect(to),
}));

import About from './about/page';
import Shop from './shop/page';

it.each([
  ['/about', About, '/about-us'],
  ['/shop', Shop, '/products'],
])('%s moved permanently', (_from, Page, to) => {
  permanentRedirect.mockClear();
  Page();
  expect(permanentRedirect).toHaveBeenCalledWith(to);
  expect(redirect).not.toHaveBeenCalled();
});
