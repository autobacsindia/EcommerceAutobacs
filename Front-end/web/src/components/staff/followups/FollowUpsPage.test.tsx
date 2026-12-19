/**
 * GTM Follow-ups: each tab is an existing list with the right filter, sub-tabs pick
 * the source, a new tab drops the old tab's filters, and Project enquiries on Meta
 * opens the sheet tab named for them.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import FollowUpsPage from './FollowUpsPage';
import { addressBar } from '@/test-utils/addressBarMock';

jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('@/components/staff/whatsapp/WhatsAppChatsPage', () => ({ __esModule: true, default: () => <div>CHATS</div> }));
jest.mock('@/components/staff/salesActivity/DailyTargetCard', () => ({ __esModule: true, default: () => <div>TARGET</div> }));
const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn() } }));

const YOU = { canFollowUp: true, canReassign: false, repId: 'r1' };
const META_YOU = { canFollowUp: true, canReview: false, canEdit: false, userId: 'u1' };
let metaTabs = [{ name: 'Fortuner leads', rows: 3 }, { name: 'Project Enquiry', rows: 2 }];

beforeEach(() => {
  addressBar.reset('/team/follow-ups');
  get.mockReset();
  metaTabs = [{ name: 'Fortuner leads', rows: 3 }, { name: 'Project Enquiry', rows: 2 }];
  get.mockImplementation((url: string) => {
    if (url.startsWith('/staff/leads/people') || url.startsWith('/staff/meta-leads/people')) return Promise.resolve({ people: [] });
    if (url.startsWith('/staff/checkout-rescue')) return Promise.resolve({ rows: [], nextCursor: null, templateReady: true, canSend: true, lookbackDays: 30, gapDays: 3 });
    if (url.startsWith('/staff/meta-leads')) return Promise.resolve({ leads: [], nextCursor: null, tabs: metaTabs, sync: null, you: META_YOU });
    return Promise.resolve({ leads: [], nextCursor: null, you: YOU });
  });
});

const renderPage = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FollowUpsPage /></QueryClientProvider>,
);
const lastCall = (prefix: string) => {
  const urls = get.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith(prefix));
  return new URLSearchParams((urls.at(-1) ?? '').split('?')[1]);
};
const tab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));

it('opens on Waplify: the WhatsApp chats', () => {
  renderPage();
  expect(screen.getByText('CHATS')).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Waplify' })).toHaveAttribute('aria-selected', 'true');
});

it('Rexa lists the AI hand-overs (whatsapp_chat leads)', async () => {
  renderPage();
  tab(/^Rexa$/);
  await waitFor(() => expect(lastCall('/staff/leads?').get('source')).toBe('whatsapp_chat'));
  expect(addressBar.search).toBe('src=rexa');
});

it('Website: each sub-tab asks for its own sources; Cancelled orders says it is not the refunds list', async () => {
  renderPage();
  tab(/^Website$/);
  // Opens on the rescue list (unpaid checkouts, biggest first).
  await waitFor(() => expect(get.mock.calls.some((c) => String(c[0]).startsWith('/staff/checkout-rescue'))).toBe(true));
  tab(/Failed at checkout/);
  await waitFor(() => expect(lastCall('/staff/leads?').get('source')).toBe('payment_failed,payment_cancelled'));
  tab(/Stuck at payment/);
  await waitFor(() => expect(lastCall('/staff/leads?').get('source')).toBe('payment_pending'));
  tab(/Abandoned cart/);
  await waitFor(() => expect(lastCall('/staff/leads?').get('source')).toBe('cart_abandoned'));
  tab(/Cancelled orders/);
  await waitFor(() => expect(lastCall('/staff/leads?').get('source')).toBe('order_cancelled'));
  expect(screen.getByText(/not the refunds list/)).toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: /Refunds/ })).not.toBeInTheDocument();
});

it('Project enquiries: website consultations, and on Meta the sheet tab named for projects', async () => {
  renderPage();
  tab(/Project enquiries/);
  await waitFor(() => expect(lastCall('/staff/leads?').get('source')).toBe('consultation'));
  tab(/From Meta ads/);
  await waitFor(() => expect(lastCall('/staff/meta-leads?').get('tab')).toBe('Project Enquiry'));
});

it('Project enquiries on Meta with no such sheet tab: says so and shows every Meta lead', async () => {
  metaTabs = [{ name: 'Fortuner leads', rows: 3 }];
  addressBar.search = 'src=projects&sub=meta';
  renderPage();
  expect(await screen.findByText(/No sheet tab is named for project enquiries/)).toBeInTheDocument();
  expect(lastCall('/staff/meta-leads?').get('tab')).toBeNull();
});

it('a new tab drops the old tab\'s filters', async () => {
  addressBar.search = 'src=meta&q=ravi&followUp=no_response';
  renderPage();
  await waitFor(() => expect(lastCall('/staff/meta-leads?').get('q')).toBe('ravi'));
  tab(/^Rexa$/);
  expect(addressBar.search).toBe('src=rexa');
  await waitFor(() => expect(lastCall('/staff/leads?').get('q')).toBeNull());
});
