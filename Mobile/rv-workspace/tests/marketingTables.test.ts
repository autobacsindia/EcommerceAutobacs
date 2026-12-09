import { createMarketingApi, marketingPaths } from '../src/api/marketing';
import { createMockMarketingApi } from '../src/api/marketingMock';
import { leadScore, leadSources, orderAmount, orderSource } from '../src/lib/marketingTables';
import { MARKETING_AREAS } from '../src/lib/marketing';
import type { Http } from '../src/api/http';

const http = (answer: unknown) => ({ get: async () => answer }) as unknown as Http;

describe('marketing leads and orders (read only)', () => {
  test('RV web’s own list reads, one bounded page at a time', () => {
    expect(marketingPaths.leads(1, 'unassigned', 'active', '')).toBe('/leads?assignment=unassigned&bucket=active&sort=newest&page=1');
    expect(marketingPaths.leads(3, 'all', 'nurture', ' 98000 ')).toBe('/leads?assignment=all&bucket=nurture&sort=newest&search=98000&page=3');
    expect(marketingPaths.orders(1, '')).toBe('/orders/admin/all?page=1&limit=20&sortBy=listDate&sortOrder=desc');
    expect(marketingPaths.orders(2, 'AB-1 0')).toBe('/orders/admin/all?search=AB-1%200&page=2&limit=20&sortBy=listDate&sortOrder=desc');
  });
  test('the server’s page numbers are read; a missing list is an empty page', async () => {
    await expect(createMarketingApi(http({ leads: [{ _id: 'a' }], pagination: { page: 2, pages: 5, total: 93 } })).leads({ page: 2, assignment: 'all', bucket: 'all', search: '' }))
      .resolves.toEqual({ leads: [{ _id: 'a' }], page: 2, pages: 5, total: 93 });
    await expect(createMarketingApi(http({ orders: [{ _id: 'o' }], pagination: { currentPage: 3, pages: 4, total: 61 } })).orders({ page: 3, search: '' }))
      .resolves.toEqual({ orders: [{ _id: 'o' }], page: 3, pages: 4, total: 61 });
    await expect(createMarketingApi(http({})).orders({ page: 1, search: '' })).resolves.toEqual({ orders: [], page: 1, pages: 1, total: 0 });
    await expect(createMarketingApi(http({})).leads({ page: 1, assignment: 'all', bucket: 'all', search: '' })).resolves.toEqual({ leads: [], page: 1, pages: 1, total: 0 });
  });
  test('an order row prints the server’s figures, as RV web does', () => {
    expect(orderAmount({ totalAmount: 18400 })).toEqual({ amount: '₹18,400', notes: [] });
    expect(orderAmount({ totalAmount: 52000, gatewayOffer: { discount: 1000, amountPaid: 51000 }, extras: { added: 1500, totalToCollect: 53500, balanceDue: 1500 } }))
      .toEqual({ amount: '₹53,500', notes: ['paid ₹51,000 (offer −₹1,000)', '+ ₹1,500 extra = ₹53,500 · ₹1,500 due'] });
    expect(orderAmount({ totalAmount: 900, extras: { added: 0, totalToCollect: 900, balanceDue: 0 } })).toEqual({ amount: '₹900', notes: [] });
    expect(orderSource({ source: 'web' })).toBe('Website');
    expect(orderSource({ source: 'offline', salesUser: { _id: 'r', name: 'Anoop' } })).toBe('Sold by Anoop');
    expect(orderSource({ source: 'woocommerce' })).toBe('Old shop');
  });
  test('a lead row: its sources once each, and the server’s score', () => {
    expect(leadSources({ sources: [{ type: 'cart_abandoned' }, { type: 'payment_failed' }, { type: 'cart_abandoned' }] })).toEqual(['Abandoned cart', 'Payment failed']);
    expect(leadSources({ sources: [], primarySource: 'consultation' })).toEqual(['Consultancy']);
    expect(leadScore(72)).toEqual({ label: 'Score 72', tone: 'bad' });
    expect(leadScore(30).tone).toBe('warn');
    expect(leadScore(undefined)).toEqual({ label: 'Score 0', tone: 'grey' });
  });
  test('demo data and the hub', async () => {
    const api = createMockMarketingApi();
    expect((await api.leads({ page: 1, assignment: 'unassigned', bucket: 'active', search: '' })).leads.map((l) => l._id)).toEqual(['ld1']);
    expect((await api.orders({ page: 1, search: 'fathima' })).orders.map((o) => o.orderNumber)).toEqual(['AB-10230']);
    expect(MARKETING_AREAS.find((a) => a.key === 'leads')?.href).toBe('/marketing/leads');
    expect(MARKETING_AREAS.find((a) => a.key === 'orders')?.href).toBe('/marketing/orders');
  });
});
