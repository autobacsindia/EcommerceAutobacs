/**
 * "Make a quote" from a lead: the button (sellers only), the lead's quotations
 * (status + ₹ total), and the new-quotation form starting from the lead — its
 * details filled in, no prices, and the quotation linked to the lead on save.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AuthContext from '@/context/AuthContext';
import NewSalesOrderForm from '@/components/staff/sales/NewSalesOrderForm';
import { leadHref } from '@/components/staff/sales/types';
import { LeadQuotesList, MakeQuoteButton, makeQuoteHref } from './LeadQuotes';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
let canSell = true;

const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={{ user: { staff: { canSell } } } as unknown as React.ContextType<typeof AuthContext>}>{ui}</AuthContext.Provider>
  </QueryClientProvider>,
);

const PREFILL = {
  lead: { kind: 'meta', id: 'm1', name: 'Anjali' },
  prefill: { customer: { name: 'Anjali', phone: '9995551234', email: '' }, city: 'Thrissur', vehicle: 'Maruti Baleno', notes: 'Vehicle: Maruti Baleno\nAsked about: Seat covers', missing: [] },
};

beforeEach(() => {
  canSell = true;
  get.mockReset();
  post.mockReset().mockResolvedValue({ quotation: { id: 'q1' } });
});

describe('links', () => {
  it('carries only ids, never the customer', () => {
    expect(makeQuoteHref('lead', 'abc')).toBe('/team/sales/new?leadKind=lead&lead=abc');
    expect(leadHref('meta', 'm1')).toBe('/team/meta-leads?open=m1');
    expect(leadHref('lead', 'l1')).toBe('/team/leads?status=all&open=l1');
  });
});

describe('Make a quote button', () => {
  it('shows for a seller', () => {
    wrap(<MakeQuoteButton kind="lead" leadId="l1" />);
    expect(screen.getByRole('link', { name: /Make a quote/ })).toHaveAttribute('href', '/team/sales/new?leadKind=lead&lead=l1');
  });
  it('is hidden for GTM support, who cannot make quotations', () => {
    canSell = false;
    wrap(<MakeQuoteButton kind="lead" leadId="l1" />);
    expect(screen.queryByRole('link', { name: /Make a quote/ })).toBeNull();
  });
});

describe("a lead's quotations", () => {
  it('lists number, status and the ₹ total', async () => {
    get.mockResolvedValue({ quotations: [{ id: 'q9', number: 'QT-ABCD1234-v2', status: 'accepted', totalAmount: 12400, salesPerson: 'Asha', createdAt: '2026-12-20T05:00:00Z' }] });
    wrap(<LeadQuotesList kind="meta" leadId="m1" />);
    expect(await screen.findByRole('link', { name: 'QT-ABCD1234-v2' })).toHaveAttribute('href', '/team/sales/quotations/q9');
    expect(screen.getByText(/Accepted — order created/)).toBeInTheDocument();
    expect(screen.getByText('₹12,400')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/staff/sales/leads/meta/m1/quotations');
  });
  it('shows nothing when the lead has none', async () => {
    get.mockResolvedValue({ quotations: [] });
    const { container } = wrap(<LeadQuotesList kind="lead" leadId="l1" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await waitFor(() => expect(container.textContent).toBe(''));
  });
});

describe('the new-quotation form from a lead', () => {
  const fill = (re: RegExp, value: string) => fireEvent.change(screen.getByLabelText(re), { target: { value } });

  it('fills what the lead holds, adds no items, and links the quotation on save', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.includes('quote-prefill') ? PREFILL : { products: [] }));
    wrap(<NewSalesOrderForm fromLead={{ kind: 'meta', id: 'm1' }} />);
    expect(await screen.findByText(/From lead:/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/staff/sales/leads/meta/m1/quote-prefill');
    expect(screen.getByDisplayValue('Anjali')).toBeInTheDocument();
    expect(screen.getByDisplayValue('9995551234')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Thrissur')).toBeInTheDocument();
    expect(screen.getByLabelText(/Note for the team/)).toHaveValue('Vehicle: Maruti Baleno\nAsked about: Seat covers');
    // No product lines: the seller adds them, the server prices them.
    expect(screen.getByText(/Search above and add the products/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /B2C — retail/ }));
    fill(/House name \/ flat/, '12'); fill(/Street \/ Area/, 'MG Road'); fill(/^Landmark/, 'Near temple');
    fill(/^State$/, 'Kerala'); fill(/PIN code/, '680001');
    fireEvent.click(screen.getByRole('button', { name: /Custom item \(not in the catalogue\)/ }));
    fill(/Custom item name/, 'Fitting');
    fill(/Price for Fitting/, '1500');
    fireEvent.click(screen.getByRole('button', { name: /Create quotation/ }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [url, body] = post.mock.calls[0];
    expect(url).toBe('/staff/sales/quotations');
    expect(body.lead).toEqual({ kind: 'meta', id: 'm1' });
    expect(body.customer).toMatchObject({ name: 'Anjali', phone: '9995551234' });
  });

  it('says what the lead is missing', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.includes('quote-prefill')
      ? { ...PREFILL, prefill: { ...PREFILL.prefill, customer: { name: 'Anjali', phone: '', email: '' }, city: '', missing: ['phone', 'city'] } }
      : { products: [] }));
    wrap(<NewSalesOrderForm fromLead={{ kind: 'meta', id: 'm1' }} />);
    expect(await screen.findByText(/The lead has no mobile number, city/)).toBeInTheDocument();
  });

  it("refused (someone else's lead): says why, and the quotation is not linked", async () => {
    get.mockImplementation((url: string) => (url.includes('quote-prefill')
      ? Promise.reject(Object.assign(new Error('Someone else is following up on this lead.'), { message: 'Someone else is following up on this lead.' }))
      : Promise.resolve({ products: [] })));
    wrap(<NewSalesOrderForm fromLead={{ kind: 'lead', id: 'l1' }} />);
    expect(await screen.findByText(/You can still make a quotation without it/)).toBeInTheDocument();
    expect(screen.queryByText(/From lead:/)).toBeNull();
  });

  it('a quotation without a lead sends no lead', async () => {
    get.mockResolvedValue({ products: [] });
    wrap(<NewSalesOrderForm />);
    expect(get).not.toHaveBeenCalledWith(expect.stringContaining('quote-prefill'));
    expect(screen.queryByText(/From lead:/)).toBeNull();
  });
});
