/**
 * The GTM leads sheet: who-is-following-up on each row, the Follow up button,
 * losing the race (409 with the lead → the card shows who has it, no error page),
 * view-only members, phone numbers only where the server sends them, and paging.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TeamLeadsList, { type TeamLead } from './TeamLeadsList';
import { addressBar } from '@/test-utils/addressBarMock';

// jsdom cannot type into the real editor: a textarea with the same props stands in.
jest.mock('@/components/ui/RichTextBox', () => require('@/test-utils/richTextBoxMock'));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));

const LEAD = (over: Partial<TeamLead> = {}): TeamLead => ({
  id: 'l1', name: 'Ravi Kumar', status: 'new', score: 82, source: 'payment_failed',
  detail: { total: 18400, itemCount: 2, productName: null, makeModel: null, city: null, orderNumber: null },
  hasPurchased: false, returning: false, createdAt: '2026-11-05T10:00:00.000Z', lastUpdateAt: null,
  followingUp: null, quietDays: 0, contact: null, ...over,
});
const YOU = { canFollowUp: true, canReassign: false, repId: 'r1' };
const PEOPLE = { people: [{ repId: 'r1', name: 'Priya' }, { repId: 'r2', name: 'Arjun' }] };

type You = { canFollowUp: boolean; canReassign: boolean; repId: string | null };
/** The list the "server" holds; a write test swaps in the server's new state, as the real one would. */
let pagesNow: { leads: TeamLead[]; nextCursor: string | null }[] = [];
function serve(pages: { leads: TeamLead[]; nextCursor: string | null }[], you: You = YOU) {
  pagesNow = pages;
  get.mockImplementation((url: string) => {
    if (url === '/staff/leads/people') return Promise.resolve(PEOPLE);
    const cursor = new URLSearchParams(url.split('?')[1]).get('cursor');
    const i = cursor ? Number(cursor) : 0;
    return Promise.resolve({ ...pagesNow[i], you });
  });
}
const listCalls = () => get.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith('/staff/leads?'));
const renderList = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TeamLeadsList /></QueryClientProvider>,
);

beforeEach(() => {
  addressBar.reset('/team/leads');
  get.mockReset();
  post.mockReset();
});

it('shows every lead, who is following up, and a Follow up button on free ones', async () => {
  serve([{ leads: [LEAD(), LEAD({ id: 'l2', name: 'Sita Mehta', followingUp: { repId: 'r2', name: 'Arjun', at: '2026-11-06T09:42:00.000Z', mine: false } })], nextCursor: null }]);
  renderList();
  const cards = await screen.findAllByTestId('lead-card');
  expect(within(cards[0]).getByRole('button', { name: /Take lead/ })).toBeInTheDocument();
  expect(within(cards[0]).getByText(/₹18,400 · 2 items/)).toBeInTheDocument();
  expect(within(cards[1]).getByText('Following up: Arjun')).toBeInTheDocument();
  expect(within(cards[1]).queryByRole('button', { name: /Take lead/ })).not.toBeInTheDocument();
  expect(new URLSearchParams(listCalls()[0].split('?')[1]).get('view')).toBe('all');
});

it('Follow up: the card changes only to what the server confirms', async () => {
  serve([{ leads: [LEAD()], nextCursor: null }]);
  const mine = LEAD({ followingUp: { repId: 'r1', name: 'Priya', at: '2026-11-06T10:00:00.000Z', mine: true }, contact: { phone: '9876543210', email: null } });
  post.mockImplementation(() => { pagesNow = [{ leads: [mine], nextCursor: null }]; return Promise.resolve({ success: true, outcome: 'claimed', lead: mine }); });
  renderList();
  fireEvent.click(await screen.findByRole('button', { name: /Take lead/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/leads/l1/follow-up', {}));
  expect(await screen.findByText('Following up: You')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /9876543210/ })).toHaveAttribute('href', 'tel:9876543210');
  expect(screen.getByRole('button', { name: /Stop following up/ })).toBeInTheDocument();
});

it('losing the race shows who got it — not an error', async () => {
  serve([{ leads: [LEAD()], nextCursor: null }]);
  const arjuns = LEAD({ followingUp: { repId: 'r2', name: 'Arjun', at: '2026-11-06T10:00:00.000Z', mine: false } });
  post.mockImplementation(() => {
    pagesNow = [{ leads: [arjuns], nextCursor: null }];
    return Promise.reject({ status: 409, rawData: { success: false, outcome: 'taken', message: 'Arjun is already following up on this lead.', lead: arjuns } });
  });
  renderList();
  fireEvent.click(await screen.findByRole('button', { name: /Take lead/ }));
  expect(await screen.findByRole('status')).toHaveTextContent('Arjun is already following up on this lead.');
  expect(screen.getByText('Following up: Arjun')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Take lead/ })).not.toBeInTheDocument();
});

it('members who cannot take leads see the sheet without the button', async () => {
  serve([{ leads: [LEAD()], nextCursor: null }], { canFollowUp: false, canReassign: false, repId: null });
  renderList();
  expect(await screen.findByText('Free — nobody yet')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Take lead/ })).not.toBeInTheDocument();
  expect(screen.getByText(/Everyone in the GTM team can take a free lead/)).toBeInTheDocument();
});

it('flags a lead with no update for a week', async () => {
  serve([{ leads: [LEAD({ followingUp: { repId: 'r2', name: 'Arjun', at: '2026-10-20T10:00:00.000Z', mine: false }, quietDays: 9 })], nextCursor: null }]);
  renderList();
  expect(await screen.findByText(/No update for 9 days/)).toBeInTheDocument();
});

it('"Mine", "Free" and a person ask the server for that view', async () => {
  serve([{ leads: [LEAD()], nextCursor: null }]);
  renderList();
  await screen.findAllByTestId('lead-card');
  fireEvent.click(screen.getByRole('tab', { name: 'Mine' }));
  await waitFor(() => expect(addressBar.replace).toHaveBeenLastCalledWith('/team/leads?view=mine', { scroll: false }));
  await waitFor(() => expect(new URLSearchParams(listCalls().at(-1)!.split('?')[1]).get('view')).toBe('mine'));
  fireEvent.change(await screen.findByLabelText('Person'), { target: { value: 'r2' } });
  await waitFor(() => {
    const p = new URLSearchParams(listCalls().at(-1)!.split('?')[1]);
    expect([p.get('view'), p.get('rep')]).toEqual(['person', 'r2']);
  });
});

it('"Show more" loads the next page by cursor', async () => {
  serve([{ leads: [LEAD()], nextCursor: '1' }, { leads: [LEAD({ id: 'l2', name: 'Sita Mehta' })], nextCursor: null }]);
  renderList();
  fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
  expect(await screen.findByText('Sita Mehta')).toBeInTheDocument();
  expect(new URLSearchParams(listCalls().at(-1)!.split('?')[1]).get('cursor')).toBe('1');
  expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
});

describe('which product', () => {
  it('names each product with variant and qty; a deleted one reads "Product removed"', async () => {
    serve([{ leads: [LEAD({ detail: {
      total: 15980, itemCount: 2, productName: null, makeModel: null, city: null, orderNumber: null,
      items: [
        { name: 'Pioneer SPH-10BT', variantLabel: 'Black', quantity: 1, removed: false },
        { name: null, variantLabel: null, quantity: 2, removed: true },
      ],
    } })], nextCursor: null }]);
    renderList();
    const products = await screen.findByRole('list', { name: 'Products' });
    expect(within(products).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Pioneer SPH-10BT — Black × 1', 'Product removed × 2',
    ]);
    expect(screen.getByText(/₹15,980 · 2 items/)).toBeInTheDocument();
  });

  it('a product name opens its website page in a new tab; no id or a removed product stays plain text', async () => {
    const PID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const VID = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    const MATS = 'cccccccccccccccccccccccc';
    serve([{ leads: [LEAD({ detail: {
      total: 30000, itemCount: 3, productName: null, makeModel: null, city: null, orderNumber: null,
      items: [
        { name: 'Tithum Body Kit for Fortuner Legender', variantLabel: null, quantity: 1, removed: false, productId: PID, variantId: null },
        { name: 'Pioneer SPH-10BT', variantLabel: 'Black', quantity: 1, removed: false, productId: MATS, variantId: VID },
        { name: 'Seat covers', variantLabel: null, quantity: 1, removed: false },
        { name: null, variantLabel: null, quantity: 2, removed: true, productId: PID },
      ],
    } })], nextCursor: null }]);
    renderList();
    const products = await screen.findByRole('list', { name: 'Products' });
    const kit = within(products).getByRole('link', { name: /Tithum Body Kit for Fortuner Legender × 1/ });
    expect(kit).toHaveAttribute('href', `/team/product/${PID}`);
    expect(kit).toHaveAttribute('target', '_blank');
    expect(kit).toHaveAttribute('rel', 'noopener noreferrer');
    // The exact variant opens.
    expect(within(products).getByRole('link', { name: /Pioneer SPH-10BT — Black/ }))
      .toHaveAttribute('href', `/team/product/${MATS}?variant=${VID}`);
    // No id (older server / snapshot) and a removed product: plain text, never a dead link.
    expect(within(products).getAllByRole('link')).toHaveLength(2);
    expect(within(products).getByText('Seat covers × 1').closest('a')).toBeNull();
    expect(within(products).getByText('Product removed × 2').closest('a')).toBeNull();
  });

  it('a card from an older server (no items) still shows its one-line summary', async () => {
    serve([{ leads: [LEAD()], nextCursor: null }]);
    renderList();
    expect(await screen.findByText(/₹18,400 · 2 items/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Products' })).not.toBeInTheDocument();
  });
});

describe('follow-up status', () => {
  const MINE = { repId: 'r1', name: 'Nevin', at: '2026-11-06T10:00:00.000Z', mine: true };

  it('taking a lead opens "How did it go?" straight away', async () => {
    serve([{ leads: [LEAD()], nextCursor: null }]);
    const mine = LEAD({ followingUp: MINE });
    post.mockImplementation(() => { pagesNow = [{ leads: [mine], nextCursor: null }]; return Promise.resolve({ success: true, outcome: 'claimed', lead: mine }); });
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /Take lead/ }));
    expect(await screen.findByRole('radiogroup', { name: 'Follow-up status' })).toBeInTheDocument();
    expect(within(screen.getByRole('radiogroup')).getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Responded', 'WhatsApp', 'Converted', 'No response', 'Not interested', 'Others',
    ]);
  });

  it('"Others" cannot be saved without text; with text it posts status + note and shows the badge', async () => {
    serve([{ leads: [LEAD({ followingUp: MINE })], nextCursor: null }]);
    const saved = LEAD({ followingUp: MINE, followUpStatus: { status: 'other', label: 'Others', at: '2026-11-07T10:00:00.000Z' } });
    post.mockImplementation(() => { pagesNow = [{ leads: [saved], nextCursor: null }]; return Promise.resolve({ success: true, outcome: 'saved', lead: saved }); });
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /Update follow-up/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Others' }));
    const save = screen.getByRole('button', { name: /Save follow-up/ });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/What happened\? \(required\)/), { target: { value: '   ' } });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/What happened\? \(required\)/), { target: { value: ' Call after Diwali ' } });
    // The lead stays open, so it also needs when to try again.
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'In 15 days' }));
    fireEvent.click(save);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/leads/l1/follow-ups', { status: 'other', note: 'Call after Diwali', nextAt: expect.any(String) }));
    expect(await screen.findByText('Others', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });

  it('a note is optional; Responded asks when to try again, as Meta leads do', async () => {
    serve([{ leads: [LEAD({ followingUp: MINE })], nextCursor: null }]);
    const saved = LEAD({ followingUp: MINE, followUpStatus: { status: 'responded', label: 'Responded', at: null } });
    post.mockResolvedValue({ success: true, outcome: 'saved', lead: saved });
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /Update follow-up/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Responded' }));
    expect(screen.getByRole('button', { name: /Save follow-up/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'In 3 days' }));
    fireEvent.click(screen.getByRole('button', { name: /Save follow-up/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/leads/l1/follow-ups', { status: 'responded', note: '', nextAt: expect.any(String) }));
  });

  it('Converted closes the follow-ups: no next time asked', async () => {
    serve([{ leads: [LEAD({ followingUp: MINE })], nextCursor: null }]);
    const saved = LEAD({ followingUp: MINE, followUpStatus: { status: 'converted', label: 'Converted', at: null } });
    post.mockResolvedValue({ success: true, outcome: 'saved', lead: saved });
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /Update follow-up/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Converted' }));
    expect(screen.queryByRole('radio', { name: 'In 3 days' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Save follow-up/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/leads/l1/follow-ups', { status: 'converted', note: '' }));
  });

  it('shows the next follow-up, in red once it is overdue', async () => {
    serve([{ leads: [
      LEAD({ id: 'a', name: 'Early Bird', followingUp: MINE, nextFollowUp: { at: '2026-12-20T05:30:00.000Z', overdue: false } }),
      LEAD({ id: 'b', name: 'Late One', followingUp: MINE, nextFollowUp: { at: '2026-12-10T05:30:00.000Z', overdue: true } }),
    ], nextCursor: null }]);
    renderList();
    expect(await screen.findByText(/^Next follow-up by/)).toBeInTheDocument();
    expect(screen.getByText(/^Follow-up overdue since/)).toHaveClass('text-red-700');
  });

  it('No response asks when to try again, and sends it', async () => {
    serve([{ leads: [LEAD({ followingUp: MINE })], nextCursor: null }]);
    const saved = LEAD({ followingUp: MINE, followUpStatus: { status: 'no_response', label: 'No response', at: null } });
    post.mockResolvedValue({ success: true, outcome: 'saved', lead: saved });
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /Update follow-up/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'No response' }));
    expect(screen.getByRole('button', { name: /Save follow-up/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow 11 am' }));
    fireEvent.click(screen.getByRole('button', { name: /Save follow-up/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/leads/l1/follow-ups', { status: 'no_response', note: '', nextAt: expect.any(String) }));
  });

  it('a server refusal is shown, and nothing changes on the card', async () => {
    serve([{ leads: [LEAD({ followingUp: MINE })], nextCursor: null }]);
    post.mockRejectedValue({ status: 403, message: 'Only the person following up, the GTM head or admin can update this lead.' });
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: /Update follow-up/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Responded' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Tomorrow 11 am' }));
    fireEvent.click(screen.getByRole('button', { name: /Save follow-up/ }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Follow-up status' })).toBeInTheDocument();
  });

  it('no "Update follow-up" for someone else\'s lead, or for viewers', async () => {
    serve([{ leads: [LEAD({ followingUp: { ...MINE, name: 'Arjun', mine: false } })], nextCursor: null }]);
    renderList();
    await screen.findByText('Following up: Arjun');
    expect(screen.queryByRole('button', { name: /Update follow-up/ })).not.toBeInTheDocument();
  });

  it('the Follow-up filter asks the server for that status', async () => {
    serve([{ leads: [LEAD()], nextCursor: null }]);
    renderList();
    fireEvent.change(await screen.findByLabelText('Follow-up'), { target: { value: 'no_response' } });
    await waitFor(() => expect(new URLSearchParams(listCalls().at(-1)!.split('?')[1]).get('followUp')).toBe('no_response'));
  });
});

it('does not show the lead score number to sales staff (it only drives the "Hottest first" sort)', async () => {
  serve([{ leads: [LEAD({ score: 51 })], nextCursor: null }]);
  renderList();
  const [card] = await screen.findAllByTestId('lead-card');
  expect(within(card).queryByText('51')).not.toBeInTheDocument();
  expect(within(card).queryByTitle(/Lead score/)).not.toBeInTheDocument();
});

describe('date filter and WhatsApp leads (2026-12-12)', () => {
  const lastQuery = () => new URLSearchParams(listCalls()[listCalls().length - 1].split('?')[1]);

  it('picking one day asks the SERVER for that India day (from = to), through the same paged query', async () => {
    serve([{ leads: [LEAD()], nextCursor: null }]);
    renderList();
    await screen.findAllByTestId('lead-card');
    fireEvent.change(screen.getByLabelText('Came in on: from'), { target: { value: '2026-12-06' } });
    await waitFor(() => {
      const qs = lastQuery();
      expect(qs.get('from')).toBe('2026-12-06');
      expect(qs.get('to')).toBe('2026-12-06');
    });
    // Picking an end day turns it into a range.
    fireEvent.change(screen.getByLabelText('Came in on: to'), { target: { value: '2026-12-08' } });
    await waitFor(() => expect(lastQuery().get('to')).toBe('2026-12-08'));
    expect(lastQuery().get('from')).toBe('2026-12-06');
  });

  it('Website leads never asks for WhatsApp leads; ?channel=whatsapp (from a chat) does, with a way back', async () => {
    serve([{ leads: [LEAD()], nextCursor: null }]);
    renderList();
    await screen.findAllByTestId('lead-card');
    expect(lastQuery().get('channel')).toBeNull();
    expect(screen.queryByText(/WhatsApp leads/)).not.toBeInTheDocument();
  });

  it('opened from a hot-soup link: lists just that lead, and Show all leads goes back', async () => {
    addressBar.reset('/team/leads', 'open=65a0000000000000000000aa');
    serve([{ leads: [LEAD()], nextCursor: null }]);
    renderList();
    await screen.findAllByTestId('lead-card');
    expect(lastQuery().get('id')).toBe('65a0000000000000000000aa');
    fireEvent.click(screen.getByRole('button', { name: 'Show all leads' }));
    await waitFor(() => expect(lastQuery().get('id')).toBeNull());
  });

  it('opened from a WhatsApp chat: shows the WhatsApp-only leads', async () => {
    addressBar.reset('/team/leads', 'channel=whatsapp&q=9876543210&status=all');
    serve([{ leads: [LEAD({ source: 'whatsapp_chat' })], nextCursor: null }]);
    renderList();
    await screen.findAllByTestId('lead-card');
    expect(lastQuery().get('channel')).toBe('whatsapp');
    expect(screen.getByText('WhatsApp leads')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Website leads' }));
    await waitFor(() => expect(lastQuery().get('channel')).toBeNull());
  });
});

describe('Resolved', () => {
  const RESOLVED = { at: '2026-12-27T06:00:00.000Z', by: 'Priya', reason: 'wrong_number', label: 'Wrong number', note: '' };

  it('the Resolved pill asks for its own list, keeping a picked person and no status or sort', async () => {
    addressBar.reset('/team/leads', 'rep=r2&status=contacted&sort=newest&view=resolved');
    serve([{ leads: [LEAD({ status: 'lost', resolved: RESOLVED, canResolve: true })], nextCursor: null }]);
    renderList();
    const card = await screen.findByTestId('lead-card');
    const asked = Object.fromEntries(new URLSearchParams(listCalls()[0].split('?')[1]));
    expect(asked).toEqual({ view: 'resolved', rep: 'r2' });
    expect(within(card).getByText(/by Priya/)).toHaveTextContent('Wrong number');
    expect(within(card).getByRole('button', { name: 'Open again' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Take lead|Update follow-up|Stop following up/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Status')).not.toBeInTheDocument();
  });

  it('Resolve shows only where the server allows it', async () => {
    serve([{ leads: [LEAD({ canResolve: true, resolved: null }), LEAD({ id: 'l2', canResolve: false }), LEAD({ id: 'l3' })], nextCursor: null }]);
    renderList();
    const cards = await screen.findAllByTestId('lead-card');
    expect(cards.map((c) => !!within(c).queryByRole('button', { name: 'Resolve' }))).toEqual([true, false, false]);
  });
});

describe('Instagram leads', () => {
  const IG = (chatId: string | null) => LEAD({ detail: { total: null, itemCount: null, productName: null, makeModel: null, city: null, orderNumber: null, instagram: { username: 'ravi.cars', keywords: [], chatId } } });

  it('a customer who messaged us has a button that opens their chat', async () => {
    serve([{ leads: [IG('9000001')], nextCursor: null }]);
    renderList();
    expect(await screen.findByRole('link', { name: 'Open Instagram chat' })).toHaveAttribute('href', '/team/sales-inbox?tab=instagram&chat=9000001');
  });

  it('someone who only commented has no chat to open', async () => {
    serve([{ leads: [IG(null)], nextCursor: null }]);
    renderList();
    await screen.findByTestId('lead-card');
    expect(screen.queryByRole('link', { name: 'Open Instagram chat' })).not.toBeInTheDocument();
  });
});
