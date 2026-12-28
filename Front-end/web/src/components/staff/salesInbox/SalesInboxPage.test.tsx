/**
 * The sales inbox screen: tab badges show new work waiting on OTHER tabs too, a tab
 * changes the list the server is asked for, search is sent to the server, a WhatsApp row
 * opens the real chat view, another lead opens its card with a link to the full record,
 * and the back arrow returns to the list.
 */
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import SalesInboxPage from './SalesInboxPage';
import { badgeText, initialsOf, rowTime, type InboxRow } from './inboxTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
let search = new URLSearchParams();
const replace = jest.fn((url: string) => { search = new URLSearchParams(url.split('?')[1] ?? ''); });
jest.mock('next/navigation', () => ({
  usePathname: () => '/team/sales-inbox',
  useRouter: () => ({ replace }),
  useSearchParams: () => search,
}));
jest.mock('@/components/staff/whatsapp/useLiveWhatsApp', () => ({ useLiveWhatsApp: jest.fn() }));
jest.mock('@/components/staff/instagram/useLiveInstagram', () => ({ useLiveInstagram: jest.fn() }));
jest.mock('@/components/staff/whatsapp/WhatsAppChatsPage', () => ({
  ChatView: ({ phone, onBack }: { phone: string; onBack: () => void }) => (
    <div>
      <p>Chat with {phone}</p>
      <button type="button" onClick={onBack}>Back</button>
    </div>
  ),
}));

jest.mock('@/components/staff/instagram/InstagramChatView', () => ({
  __esModule: true,
  default: ({ id, onBack }: { id: string; onBack: () => void }) => <div><p>Instagram chat {id}</p><button type="button" onClick={onBack}>Back</button></div>,
}));

jest.mock('@/components/staff/leads/TeamLeadsList', () => ({
  LeadCard: ({ lead, you }: { lead: { name: string }; you: { canFollowUp: boolean } }) => <li>Lead card: {lead.name}{you.canFollowUp ? ' (can follow up)' : ''}</li>,
}));
jest.mock('@/components/staff/leads/MetaLeadCard', () => ({ __esModule: true, default: ({ lead }: { lead: { name: string } }) => <li>Meta card: {lead.name}</li> }));
jest.mock('@/components/staff/leads/MetaLeadPanel', () => ({ __esModule: true, default: () => null }));

const get = apiClient.get as jest.Mock;
const row = (over: Partial<InboxRow>): InboxRow => ({
  key: 'wa:+919800000001', kind: 'whatsapp', id: '+919800000001', name: 'Herald Winston', phone: '+919800000001',
  preview: 'Can I pay by UPI?', at: new Date().toISOString(), status: 'needs_reply', owner: null, waiting: true, followUp: null, ...over,
});

const counts = { reviews: 4 };

beforeEach(() => {
  counts.reviews = 4;
  search = new URLSearchParams();
  replace.mockClear();
  get.mockReset();
  get.mockImplementation((path: string) => {
    if (path === '/staff/sales-inbox/counts') return Promise.resolve({ tabs: { all: 6, whatsapp: 2, meta: 0, calls: 1, website: 3, partners: 0, reviews: counts.reviews }, cap: 100, newDays: 7 });
    if (path === '/staff/leads?id=L1') return Promise.resolve({ leads: [{ id: 'L1', name: 'Anjali Nair' }], nextCursor: null, you: { canFollowUp: true, canReassign: false, repId: null } });
    if (path === '/staff/leads/people') return Promise.resolve({ people: [] });
    if (path === '/staff/calls/summary') return Promise.resolve({});
    if (path === '/staff/sales-inbox/reviews') {
      return Promise.resolve({
        rows: [{ key: 'review:O1', kind: 'review', id: 'O1', orderRef: 'AB-0000O001', name: 'Meera Pillai', phone: '9876500001', deliveredAt: '2026-12-01T06:00:00Z', at: '2026-12-01T06:00:00Z', lastAsk: null }],
        nextCursor: null, maxAsks: 2,
      });
    }
    if (path === '/staff/whatsapp-chats/summary') return Promise.resolve({ mode: 'off', style: 'every_message', assistantName: 'Rexa' });
    return Promise.resolve({
      rows: [
        row({}),
        row({ key: 'lead:L1', kind: 'website', id: 'L1', name: 'Anjali Nair', phone: null, preview: 'Left at checkout · ₹18,490', status: 'new', waiting: false }),
      ],
      nextCursor: null, tab: 'all', view: 'all', sources: [], searchSkipsCalls: false,
    });
  });
});

const renderPage = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <SalesInboxPage />
  </QueryClientProvider>,
);

it('shows a red count on every tab with new work, while another tab is open', async () => {
  renderPage();
  const tabs = screen.getByRole('tablist', { name: 'Lead source' });
  expect(await within(tabs).findByLabelText('3 new')).toBeInTheDocument();
  expect(within(screen.getByRole('tab', { name: /Website/ })).getByText('3')).toBeInTheDocument();
  expect(within(screen.getByRole('tab', { name: /WhatsApp/ })).getByText('2')).toBeInTheDocument();
  // No badge where nothing is waiting.
  expect(screen.getByRole('tab', { name: 'Meta ads' })).toBeInTheDocument();
});

it('a tab and a search change what the server is asked for', async () => {
  renderPage();
  await screen.findByText('Anjali Nair');
  fireEvent.click(screen.getByRole('tab', { name: /Website/ }));
  expect(replace).toHaveBeenCalledWith('/team/sales-inbox?tab=website', { scroll: false });
  fireEvent.change(screen.getByLabelText('Search leads'), { target: { value: 'AB-6C78' } });
  await waitFor(() => expect(get).toHaveBeenCalledWith('/staff/sales-inbox?tab=website&q=AB-6C78'));
});

it('a WhatsApp row opens the chat; a website lead opens the Website leads card for it', async () => {
  renderPage();
  fireEvent.click(await screen.findByText('Herald Winston'));
  expect(screen.getByText('Chat with +919800000001')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Back'));
  fireEvent.click(screen.getByText('Anjali Nair'));
  // The same card as Website leads, fetched by id, with the server's "you".
  expect(await screen.findByText('Lead card: Anjali Nair (can follow up)')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/staff/leads?id=L1');
  expect(screen.getByText('Nobody has it yet', { exact: false })).toBeInTheDocument();
});

it('pressing Call on a missed-call row counts it, so "No response" can count too', async () => {
  const post = apiClient.post as jest.Mock;
  post.mockReset();
  post.mockResolvedValue({ counted: true });
  const answer = get.getMockImplementation()!;
  get.mockImplementation((path: string) => (path.startsWith('/staff/sales-inbox?')
    ? Promise.resolve({ rows: [row({ key: 'call:C1', kind: 'call', id: 'C1', name: 'Missed Caller' })], nextCursor: null, tab: 'all', view: 'all', sources: [], searchSkipsCalls: false })
    : answer(path)));
  renderPage();
  fireEvent.click(await screen.findByText('Missed Caller'));
  fireEvent.click(await screen.findByRole('link', { name: 'Call' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales-activity/calls', { source: 'whatsapp', id: '+919800000001' }));
});

describe('helpers', () => {
  it('badge text, initials and WhatsApp-style times', () => {
    expect(badgeText(0, 100)).toBe('');
    expect(badgeText(7, 100)).toBe('7');
    expect(badgeText(100, 100)).toBe('99+');
    expect(initialsOf('Herald Winston Pottipati')).toBe('HW');
    expect(initialsOf('+91 98950 50257')).toBe('#');
    const now = new Date('2026-12-18T12:30:00Z'); // 6:00 PM IST
    expect(rowTime('2026-12-18T12:30:00Z', now)).toBe('6:00 PM');
    expect(rowTime('2026-12-17T10:00:00Z', now)).toBe('Yesterday');
    expect(rowTime('2026-12-16T10:00:00Z', now)).toBe('16/12/26');
  });
});

it('the Reviews tab lists delivered customers; Call records the ask and shows who asked', async () => {
  const post = apiClient.post as jest.Mock;
  post.mockReset();
  post.mockResolvedValue({ counted: true, lastAsk: { byName: 'Anu', at: '2026-12-18T06:00:00Z', via: 'call', count: 1 } });
  search = new URLSearchParams('tab=reviews');
  renderPage();
  // the red number: customers still to ask
  expect(await screen.findByLabelText('4 new')).toBeInTheDocument();
  fireEvent.click(await screen.findByText('Meera Pillai'));
  // no lead search, no Everyone/My leads on this tab; the lead list was never asked for
  expect(screen.queryByLabelText('Search leads')).not.toBeInTheDocument();
  expect(get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/staff\/sales-inbox\?/));
  const call = screen.getByRole('link', { name: /Call/ });
  expect(call).toHaveAttribute('href', 'tel:+919876500001');
  counts.reviews = 0; // that was the last customer to ask
  fireEvent.click(call);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales-inbox/reviews/O1/asked', { via: 'call' }));
  expect(await screen.findByText(/Called by Anu/)).toBeInTheDocument();
  // the ask refreshes the badge from the server; 0 left means no red number at all
  await waitFor(() => expect(screen.queryByLabelText('4 new')).not.toBeInTheDocument());
  expect(screen.queryByLabelText(/^0/)).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Upload the review screenshot/ })).toHaveAttribute('href', '/team/google-reviews');
});

it('marks late follow-ups: an amber count on the Website and Meta tabs, "Late" on the row', async () => {
  const base = get.getMockImplementation()!;
  get.mockImplementation((path: string) => {
    if (path === '/staff/sales-inbox/counts') return Promise.resolve({ tabs: { website: 3 }, cap: 100, newDays: 7, overdue: { website: 2, meta: 0 } });
    if (path.startsWith('/staff/sales-inbox?')) {
      return Promise.resolve({
        rows: [row({ key: 'lead:L1', kind: 'website', id: 'L1', name: 'Anjali Nair', status: 'follow_up', waiting: false, overdue: true })],
        nextCursor: null, tab: 'all', view: 'all', sources: [], searchSkipsCalls: false,
      });
    }
    return base(path);
  });
  renderPage();
  expect(await within(screen.getByRole('tab', { name: /Website/ })).findByLabelText('2 follow-ups late')).toHaveTextContent('2 late');
  // Nothing late on Meta: no amber count.
  expect(within(screen.getByRole('tab', { name: /Meta/ })).queryByText(/late/)).toBeNull();
  expect(await screen.findByText('Late')).toBeInTheDocument();
});

it('the Instagram tab shows only when the server counts it', async () => {
  const { unmount } = renderPage();
  await screen.findByText('Anjali Nair');
  expect(screen.queryByRole('tab', { name: /Instagram/ })).not.toBeInTheDocument();
  unmount();
  const before = get.getMockImplementation()!;
  get.mockImplementation((path: string) => (path === '/staff/sales-inbox/counts'
    ? Promise.resolve({ tabs: { all: 3, instagram: 3 }, cap: 100, newDays: 7 }) : before(path)));
  renderPage();
  expect(within(await screen.findByRole('tab', { name: /Instagram/ })).getByText('3')).toBeInTheDocument();
});

it('a link opens one Instagram chat, and going back forgets it', async () => {
  search = new URLSearchParams('tab=instagram&chat=9000001');
  renderPage();
  expect(await screen.findByText('Instagram chat 9000001')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.queryByText('Instagram chat 9000001')).not.toBeInTheDocument();
  expect(replace).toHaveBeenLastCalledWith('/team/sales-inbox?tab=instagram', { scroll: false });
});

it('ignores a chat id that is not one', async () => {
  search = new URLSearchParams('tab=instagram&chat=../x');
  renderPage();
  expect(await screen.findByText('Herald Winston')).toBeInTheDocument();
  expect(screen.queryByText(/^Instagram chat/)).not.toBeInTheDocument();
});
