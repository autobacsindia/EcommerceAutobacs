import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GstInvoicesPending, { emailLine } from './GstInvoicesPending';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'staff', staff: { team: 'accounts', active: true } } }) }));

const row = {
  orderId: 'o1', orderRef: 'AB-1234ABCD', status: 'shipped', customer: 'Ravi', total: 2000,
  placedAt: '2026-12-01T06:00:00Z', dispatchedAt: '2026-12-02T06:00:00Z', number: 'INV-1',
  sendCount: 1, sentCount: 0, sending: false, lastSendFailed: true,
  sendError: 'Our email account (ZeptoMail) has run out of sending credits.', hasEmail: true,
};
const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
beforeEach(() => { get.mockReset(); post.mockReset(); });

describe('GstInvoicesPending — uploaded, email not sent', () => {
  it('shows "Invoice uploaded · email not sent (reason)" and Send again sends with the count it saw', async () => {
    get.mockResolvedValue({ orders: [row], nextCursor: null, summary: { count: 1, capped: false } });
    post.mockResolvedValue({ invoice: { sending: true, lastSendFailed: false } });
    wrap(<GstInvoicesPending initialShow="unsent" />);
    expect(await screen.findByText(/Invoice uploaded · email not sent \(Our email account \(ZeptoMail\) has run out/)).toBeInTheDocument();
    expect(get.mock.calls[0][0]).toContain('show=unsent');
    fireEvent.click(screen.getByRole('button', { name: /Send again/ }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/gst-invoices/orders/o1/send', { expectedSends: 1, confirmResend: false });
    expect(await screen.findByText(/Sending now/)).toBeInTheDocument();
  });

  it('a refused send shows the server reason', async () => {
    get.mockResolvedValue({ orders: [row], nextCursor: null });
    post.mockRejectedValue({ rawData: { message: 'This invoice is being sent right now. Wait a minute and refresh.', code: 'sending' } });
    wrap(<GstInvoicesPending initialShow="unsent" />);
    fireEvent.click(await screen.findByRole('button', { name: /Send again/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/being sent right now/);
  });

  it('no button while sending, or when the order has no email', async () => {
    get.mockResolvedValue({ orders: [{ ...row, orderId: 'o2', sending: true, lastSendFailed: false }, { ...row, orderId: 'o3', hasEmail: false, lastSendFailed: false }], nextCursor: null });
    wrap(<GstInvoicesPending initialShow="unsent" />);
    expect(await screen.findByText(/sending the email/)).toBeInTheDocument();
    expect(screen.getByText(/no customer email/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send/ })).not.toBeInTheDocument();
  });

  it('uploaded but never asked to send: a plain grey line', () => {
    expect(emailLine({ ...row, lastSendFailed: false, sendCount: 0 }).text).toBe('Invoice uploaded · not emailed to the customer yet');
  });
});
