/**
 * The staff order page's "WhatsApp updates" card: one line per customer update —
 * "Sent · delivered", "Failed – reason", "Not sent – reason" — and a headline that
 * says when nothing goes to the customer at all (test mode, STOP, no consent).
 */

import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import OrderWhatsAppStatus, { statusLine, type OrderWhatsAppStatusData, type WhatsAppMessageRow } from './OrderWhatsAppStatus';

jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

const get = apiClient.get as jest.Mock;

const row = (over: Partial<WhatsAppMessageRow> = {}): WhatsAppMessageRow => ({
  id: 'r1', event: 'order_shipped', label: 'Shipped', state: 'sent', delivery: 'accepted',
  reason: null, to: '…3210', template: 'order_shipped', at: '2026-12-04T10:00:00.000Z', ...over,
});

const renderCard = (data: OrderWhatsAppStatusData) => {
  get.mockResolvedValue(data);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OrderWhatsAppStatus orderId="o1" />
    </QueryClientProvider>,
  );
};

describe('statusLine', () => {
  it.each([
    [row(), 'Sent'],
    [row({ delivery: 'delivered' }), 'Sent · delivered'],
    [row({ delivery: 'read' }), 'Sent · read'],
    [row({ state: 'failed', reason: 'Template not approved' }), 'Failed – Template not approved'],
    [row({ state: 'skipped', reason: 'Customer replied STOP on WhatsApp' }), 'Not sent – Customer replied STOP on WhatsApp'],
    [row({ state: 'shadow' }), 'Test only (not sent)'],
    [row({ state: 'retrying', reason: 'HTTP 503' }), 'Retrying – HTTP 503'],
  ])('%#: %s', (r, text) => expect(statusLine(r)).toBe(text));
});

describe('OrderWhatsAppStatus', () => {
  it('lists each update with its status', async () => {
    renderCard({
      mode: 'live', provider: 'waplify', consent: true, optedOut: false,
      messages: [row({ delivery: 'delivered' }), row({ id: 'r2', label: 'Order confirmed', state: 'failed', reason: 'Daily WhatsApp limit reached' })],
    });
    expect(await screen.findByText('Sent · delivered')).toBeInTheDocument();
    expect(screen.getByText('Failed – Daily WhatsApp limit reached')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/whatsapp/orders/o1/messages');
  });

  it('says so in test mode', async () => {
    renderCard({ mode: 'shadow', provider: 'waplify', consent: true, optedOut: false, messages: [] });
    expect(await screen.findByText(/Test mode/)).toBeInTheDocument();
    expect(screen.getByText('No WhatsApp messages for this order yet.')).toBeInTheDocument();
  });

  it('says so when the customer replied STOP', async () => {
    renderCard({ mode: 'live', provider: 'waplify', consent: true, optedOut: true, messages: [] });
    expect(await screen.findByText(/replied STOP/)).toBeInTheDocument();
  });
});
