import { act, render, screen } from '@testing-library/react';
import { setLiveCounts, NO_COUNTS } from '@/lib/live/liveCounts';
import { startLivePresence } from '@/lib/live/livePresence';
import LiveVisitors from './LiveVisitors';
import LiveVisitorsLoader from './LiveVisitorsLoader';
import SiteLiveCount from './SiteLiveCount';
import ProductLiveViewers from './ProductLiveViewers';
import { isCountedPath, showsSitePill } from './liveRoutes';

let path = '/';
let flag = true;
let auth: { user: { role: string } | null; isLoading: boolean } = { user: null, isLoading: false };
jest.mock('next/navigation', () => ({ usePathname: () => path }));
jest.mock('@/lib/features/useFeature', () => ({ useFeature: (_a: string, _k: string, fallback: boolean) => flag ?? fallback }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => auth }));
jest.mock('@/lib/live/livePresence', () => ({ startLivePresence: jest.fn(() => () => {}) }));
jest.mock('@/lib/whenIdleOrInteract', () => ({ whenIdleOrInteract: (fn: () => void) => { fn(); return () => {}; } }));
jest.mock('next/dynamic', () => () => function Loaded() { return <div data-testid="engine" />; });

beforeEach(() => {
  path = '/'; flag = true; auth = { user: null, isLoading: false };
  act(() => setLiveCounts(NO_COUNTS));
});

describe('wording matches what is measured', () => {
  test('product page', () => {
    render(<ProductLiveViewers productId="A" />);
    expect(screen.queryByTestId('live-product')).toBeNull();
    act(() => setLiveCounts({ site: 9, product: 4, productId: 'A', week: null, viewers: null }));
    expect(screen.getByTestId('live-product')).toHaveTextContent('4 people viewing this now');
    act(() => setLiveCounts({ site: 9, product: 1, productId: 'A', week: null, viewers: null }));
    expect(screen.getByTestId('live-product')).toHaveTextContent('1 person viewing this now');
    act(() => setLiveCounts({ site: 9, product: null, productId: 'A', week: null, viewers: null }));
    expect(screen.queryByTestId('live-product')).toBeNull();
  });

  test('site, and no live region interrupting screen readers', () => {
    const { container } = render(<LiveVisitors />);
    expect(startLivePresence).toHaveBeenCalled();
    expect(screen.queryByTestId('live-site')).toBeNull();
    act(() => setLiveCounts({ site: 12, product: null, productId: null, week: null, viewers: null }));
    expect(screen.getByTestId('live-site')).toHaveTextContent('12 people on the site now');
    render(<SiteLiveCount place="header" />);
    expect(screen.getByTestId('live-site-header')).toHaveTextContent('12 people on the site now');
    expect(container.querySelector('[aria-live],[role="status"]')).toBeNull();
  });
});

test('product page: the 28-day figure is shown instead of the live count, and only for its own product', () => {
  render(<ProductLiveViewers productId="A" />);
  act(() => setLiveCounts({ site: null, product: 14, productId: 'A', week: null, viewers: 1268 }));
  expect(screen.getByTestId('live-product')).toHaveTextContent('1,268 people viewed this in the last 28 days');
  act(() => setLiveCounts({ site: null, product: null, productId: 'B', week: null, viewers: 300 }));
  expect(screen.queryByTestId('live-product')).toBeNull();
  act(() => setLiveCounts({ site: null, product: 14, productId: 'A', week: null, viewers: null }));
  expect(screen.getByTestId('live-product')).toHaveTextContent('14 people viewing this now');
});

test('the weekly figure is shown instead of the live count; without one, the live count', () => {
  render(<SiteLiveCount place="header" />);
  act(() => setLiveCounts({ site: null, product: null, productId: null, week: 12912, viewers: null }));
  expect(screen.getByTestId('live-site-header')).toHaveTextContent('12,912 people visited in the last 7 days');
  act(() => setLiveCounts({ site: 32, product: null, productId: null, week: 12912, viewers: null }));
  expect(screen.getByTestId('live-site-header')).not.toHaveTextContent('on the site now');
  act(() => setLiveCounts({ site: 32, product: null, productId: null, week: null, viewers: null }));
  expect(screen.getByTestId('live-site-header')).toHaveTextContent('32 people on the site now');
});

test('the pill stays off the cart, checkout, product and staff pages; those shoppers still count', () => {
  for (const p of ['/', '/products', '/products/search', '/categories/lights', '/blog/x']) expect(showsSitePill(p)).toBe(true);
  for (const p of ['/cart', '/checkout', '/checkout/pay', '/products/led-kit', '/team', '/admin/orders']) expect(showsSitePill(p)).toBe(false);
  for (const p of ['/cart', '/checkout', '/products/led-kit', '/teamwear']) expect(isCountedPath(p)).toBe(true);
  for (const p of ['/admin', '/team/tasks', '/hr/leave']) expect(isCountedPath(p)).toBe(false);
});

describe('who takes part', () => {
  const engine = () => { render(<LiveVisitorsLoader />); return screen.queryByTestId('engine'); };
  test('a guest', () => expect(engine()).not.toBeNull());
  test('a signed-in customer', () => { auth.user = { role: 'customer' }; expect(engine()).not.toBeNull(); });
  test.each(['staff', 'admin'])('not our own %s', (role) => { auth.user = { role }; expect(engine()).toBeNull(); });
  test('not before we know who it is', () => { auth.isLoading = true; expect(engine()).toBeNull(); });
  test('not with the switch off', () => { flag = false; expect(engine()).toBeNull(); });
  test('not on staff pages', () => { path = '/team'; expect(engine()).toBeNull(); });
});
