import React from 'react';
import fs from 'fs';
import path from 'path';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import QrCampaigns from './QrCampaigns';
import { istDay, slugOf } from './QrCampaignForm';
import apiClient from '@/lib/api-client';

jest.mock('qrcode.react', () => {
  const { forwardRef } = jest.requireActual<typeof import('react')>('react');
  return {
    QRCodeCanvas: forwardRef<HTMLCanvasElement, { value: string }>(function C({ value }, ref) { return <canvas ref={ref} data-value={value} />; }),
    QRCodeSVG: forwardRef<SVGSVGElement, { value: string }>(function S({ value }, ref) { return <svg ref={ref} data-testid="qr" data-value={value} />; }),
  };
});
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

const get = apiClient.get as jest.Mock;
const patch = apiClient.patch as jest.Mock;
const post = apiClient.post as jest.Mock;
const C = { id: 'c1', slug: 'new-year', name: 'New Year 2027', headline: '', status: 'draft', startsAt: null, endsAt: '2027-01-10T18:29:59.000Z', maxCoupons: 1000, destination: '', createdAt: '2026-12-22T10:00:00Z' };
const RULES = { minOrder: 25000, topOrder: 500000, highestDiscount: 4200, phoneRule: 'ever', defaultMaxCoupons: 1000, bands: [{ id: 'b1', from: 25000, below: 50000, percent: 7 }, { id: 'b2', from: 50000, below: null, percent: 6 }] };
const SOURCES = [{ key: 'instagram', label: 'Instagram' }, { key: 'poster', label: 'Poster / print' }];
const PERSON = {
  id: 'r1', name: 'Vyshnav K', phone: '9847012314', email: 'v@example.com', code: 'VYSH14128', createdAt: '2026-12-22T10:00:00Z', expiresAt: '2026-12-23T10:00:00Z',
  promoOptIn: true, source: 'instagram', sourceLabel: 'Instagram', campaign: 'New Year 2027', status: 'used',
  order: { id: 'o1', number: '#ABC', total: 28500, discount: 1500, createdAt: '2026-12-22T12:00:00Z' },
};
const COUNTS = { scans: 40, coupons: 12, purchases: 1, revenue: 28500, discount: 1500 };

const serve = (campaigns: object[] = [C], people: object[] = [PERSON]) => get.mockImplementation(async (url: string) => {
  if (url.endsWith('/summary')) return { campaign: C, total: COUNTS, sources: [{ key: 'instagram', label: 'Instagram', ...COUNTS }, { key: 'poster', label: 'Poster / print', scans: 0, coupons: 0, purchases: 0, revenue: 0, discount: 0 }] };
  if (url.includes('/registrations')) return { registrations: people, nextCursor: null };
  return { campaigns, sources: SOURCES, rules: RULES };
});
const show = (canEdit = true) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <QrCampaigns canEdit={canEdit} orderHref={(id) => `/orders/${id}`} />
  </QueryClientProvider>,
);

describe('QrCampaigns', () => {
  beforeEach(() => { jest.clearAllMocks(); serve(); });

  it('shows the counts and everything about each person', async () => {
    show();
    const people = within(await screen.findByRole('region', { name: 'People' }));
    expect(await people.findByText('VYSH14128')).toBeInTheDocument();
    expect(people.getByText('9847012314')).toHaveAttribute('href', 'tel:+919847012314');
    expect(people.getByText('v@example.com')).toBeInTheDocument();
    expect(people.getByText(/New Year 2027 · Instagram · wants offers/)).toBeInTheDocument();
    expect(people.getByText('Used, order paid')).toBeInTheDocument();
    expect(people.getByRole('link', { name: '#ABC' })).toHaveAttribute('href', '/orders/o1');
    expect(people.getByText(/₹1,500 off/)).toBeInTheDocument();
    const results = within(screen.getByRole('region', { name: 'Results' }));
    expect(results.getAllByText('40')).toHaveLength(2);
    expect(results.queryByText('Poster / print')).toBeNull();
  });

  it('sales can look but has nothing to change', async () => {
    show(false);
    await screen.findByText('VYSH14128');
    for (const name of ['New campaign', 'Change', 'Go live']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.getByRole('button', { name: 'PNG' })).toBeInTheDocument();
  });

  it('asks before going live, and shows why it could not', async () => {
    const ask = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    patch.mockRejectedValue({ rawData: { message: 'The database is not prepared' } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Go live' }));
    expect(patch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
    expect(await screen.findByText('The database is not prepared')).toBeInTheDocument();
    expect(patch).toHaveBeenCalledWith('/staff/qr-campaigns/c1', { status: 'live' });
    ask.mockRestore();
  });

  it('each place gets its own QR, and the link holds no personal data', async () => {
    show();
    const qr = await screen.findByTestId('qr');
    expect(qr.dataset.value).toMatch(/\/q\/new-year\?s=instagram$/);
    fireEvent.change(screen.getByLabelText('Where will you post it?'), { target: { value: 'poster' } });
    expect(screen.getByTestId('qr').dataset.value).toMatch(/\/q\/new-year\?s=poster$/);
  });

  it('makes a draft with India dates and a link name from the title', async () => {
    serve([]);
    post.mockResolvedValue({ campaign: { ...C, id: 'c2' } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'New campaign' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Onam Sale! 2027' } });
    fireEvent.change(screen.getByLabelText(/^Last day/), { target: { value: '2027-01-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/qr-campaigns', expect.objectContaining({
      slug: 'onam-sale-2027', startsAt: null, endsAt: '2027-01-10T23:59:59+05:30', maxCoupons: 1000,
    })));
  });

  it('marketing can take the button off the home page', async () => {
    patch.mockResolvedValue({ campaign: C });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    const box = screen.getByRole('checkbox', { name: /home page banner/ });
    expect(box).toBeChecked();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/qr-campaigns/c1', expect.objectContaining({ showOnHome: false })));
  });

  it('searches on the server', async () => {
    show();
    await screen.findByText('VYSH14128');
    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: '98470 12314' } });
    fireEvent.submit(screen.getByRole('search'));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/staff/qr-campaigns/c1/registrations?search=98470+12314'));
  });

  it('reads the discount table from the server; no rate is written in browser code', async () => {
    show();
    expect(await screen.findByText(/7% of the order/)).toBeInTheDocument();
    expect(screen.getByText(/6% of the order, but never less than ₹3,500/)).toBeInTheDocument();
    expect(screen.getByText(/No order gets more than ₹4,200/)).toBeInTheDocument();
    expect(screen.getByText(/One coupon per email, ever.*One per phone number, ever\./)).toBeInTheDocument();
    for (const f of fs.readdirSync(__dirname).filter((x) => !x.includes('.test.'))) {
      expect(fs.readFileSync(path.join(__dirname, f), 'utf8')).not.toMatch(/\d\s?%/);
    }
  });

  it('helpers', () => {
    expect(slugOf('  New Year — 2027! ')).toBe('new-year-2027');
    expect(istDay('2027-01-10T18:29:59Z')).toBe('2027-01-10');
    expect(istDay(null)).toBe('');
  });
});
