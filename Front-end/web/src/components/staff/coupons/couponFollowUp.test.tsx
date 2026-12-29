/**
 * Coupon follow-ups on the staff panel: the list starts on people who did not buy, picking
 * waits for the server, losing the race names the winner, marketing gets no button, and the
 * lead asks why they did not buy and never offers WhatsApp after a STOP.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QrPeople } from '../qr/QrResults';
import { LeadCard, type TeamLead } from '../leads/TeamLeadsList';
import type { CouponFollowUpState, LeadCoupon } from './couponLead';

jest.mock('@/components/ui/RichTextBox', () => require('@/test-utils/richTextBoxMock'));
const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));

const FREE: CouponFollowUpState = { state: 'free', kind: 'lead', mine: false, leadId: 'l1', name: null, result: null, noBuyReason: null, nextAt: null, overdue: false, closedReason: null };
const MINE: CouponFollowUpState = { ...FREE, state: 'held', mine: true, name: 'Asha', nextAt: '2026-12-30T05:30:00Z' };
const BINUS: CouponFollowUpState = { ...FREE, state: 'held', name: 'Binu' };
const person = (over = {}) => ({
  id: 'r1', name: 'Vyshnav K', phone: '9847012314', email: 'v@example.com', code: 'VYSH14128', createdAt: '2026-12-22T10:00:00Z', expiresAt: '2026-12-31T10:00:00Z',
  promoOptIn: false, source: 'instagram', sourceLabel: 'Instagram', campaign: 'New Year', status: 'unused', order: null,
  stage: { key: 'cart', at: '2026-12-23T10:00:00Z' }, followUp: FREE, noMessages: false, ...over,
});
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const people = (row: object, { canPick = true, followUps = true } = {}) => {
  get.mockResolvedValue({ registrations: [row], nextCursor: null, canPick });
  wrap(<QrPeople id="c1" orderHref={(id) => `/o/${id}`} followUps={followUps} />);
};
beforeEach(() => { get.mockReset(); post.mockReset(); });

describe('the coupon list', () => {
  it('starts on people nobody follows up, and picks only when the server says so', async () => {
    post.mockResolvedValue({ success: true, outcome: 'claimed', followUp: MINE });
    people(person());
    const button = await screen.findByRole('button', { name: 'Follow up Vyshnav K' });
    expect(get.mock.calls[0][0]).toBe('/staff/qr-campaigns/c1/registrations?show=to_follow_up');
    expect(screen.getByText('Coupon is in their cart now, no order yet')).toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByText(/You are following up/)).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/staff/qr-campaigns/registrations/r1/follow-up', {});
    expect(screen.getByRole('link', { name: 'Open follow-up' })).toHaveAttribute('href', '/team/leads?open=l1');
    expect(screen.queryByRole('button', { name: /Follow up Vyshnav/ })).toBeNull();
  });

  it('someone was quicker: shows who, with the number as plain text on the next load', async () => {
    post.mockRejectedValue({ rawData: { success: false, outcome: 'taken', message: 'Binu is already following up this customer.', followUp: BINUS } });
    people(person());
    fireEvent.click(await screen.findByRole('button', { name: 'Follow up Vyshnav K' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Binu is already following up this customer.');
    expect(screen.getByText('Binu is following up')).toBeInTheDocument();
  });

  it('held by someone else: no call link and no button', async () => {
    people(person({ followUp: BINUS }));
    expect(await screen.findByText('9847012314')).not.toHaveAttribute('href');
    expect(screen.queryByRole('button', { name: /Follow up Vyshnav/ })).toBeNull();
  });

  it('marketing starts on everyone and cannot pick; STOP is shown', async () => {
    people(person({ noMessages: true }), { canPick: false, followUps: false });
    expect(await screen.findByText('Nobody is following up yet')).toBeInTheDocument();
    expect(get.mock.calls[0][0]).toBe('/staff/qr-campaigns/c1/registrations');
    expect(screen.getByText(/replied STOP on WhatsApp/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bought' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/staff/qr-campaigns/c1/registrations?show=bought'));
  });
});

describe('the lead', () => {
  const coupon: LeadCoupon = {
    kind: 'qr', code: 'VYSH14128', status: 'expired', expiresAt: '2026-12-22T10:00:00Z', minOrder: 25000, stage: { key: 'took', at: null }, order: null, noBuyReason: null,
    reasons: [{ key: 'price', label: 'Price too high', needsNote: false }, { key: 'other', label: 'Other reason', needsNote: true }],
  };
  const lead = (over: Partial<TeamLead> = {}): TeamLead => ({
    id: 'l1', name: 'Vyshnav', status: 'contacted', score: 1, source: 'qr_coupon',
    detail: { total: null, itemCount: null, productName: null, makeModel: null, city: null, orderNumber: null },
    hasPurchased: false, returning: false, createdAt: '2026-12-22T10:00:00Z', lastUpdateAt: null, quietDays: 0,
    followingUp: { repId: 'r1', name: 'Asha', at: null, mine: true }, contact: { phone: '9847012314', email: null }, coupon, ...over,
  });
  const card = (l: TeamLead) => wrap(<ul><LeadCard lead={l} you={{ canFollowUp: true, canReassign: false, repId: 'r1' }} sellers={[]} /></ul>);

  it('shows the coupon, call and WhatsApp', () => {
    card(lead());
    const box = within(screen.getByRole('group', { name: 'Coupon' }));
    expect(box.getByText('VYSH14128')).toBeInTheDocument();
    expect(box.getByText(/Expired .*orders of ₹25,000 or more/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /9847012314/ })).toHaveAttribute('href', 'tel:9847012314');
    expect(screen.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', 'https://wa.me/919847012314');
  });

  it('after a STOP: call only', () => {
    card(lead({ noMessages: true }));
    expect(screen.queryByRole('link', { name: 'WhatsApp' })).toBeNull();
    expect(screen.getByText(/Do not message/)).toBeInTheDocument();
  });

  it('asks why they did not buy, only on a coupon lead', async () => {
    post.mockResolvedValue({ success: true, outcome: 'saved', lead: lead() });
    card(lead());
    fireEvent.click(screen.getByRole('button', { name: 'Update follow-up' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Not interested' }));
    const save = screen.getByRole('button', { name: 'Save follow-up' });
    expect(save).toBeDisabled();
    const why = screen.getByLabelText(/Why did they not buy/);
    fireEvent.change(why, { target: { value: 'other' } });
    expect(save).toBeDisabled(); // needs the reason typed
    fireEvent.change(why, { target: { value: 'price' } });
    fireEvent.click(save);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/leads/l1/follow-ups', { status: 'not_interested', note: '', noBuyReason: 'price' }));
  });

  it('an ordinary lead is unchanged', () => {
    card(lead({ coupon: null, source: 'consultation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Update follow-up' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Not interested' }));
    expect(screen.queryByLabelText(/Why did they not buy/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'WhatsApp' })).toBeNull();
  });
});
