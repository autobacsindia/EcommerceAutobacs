import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GstInvoiceCard, { type GstInvoiceState } from './GstInvoiceCard';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));
const postForm = jest.fn();
jest.mock('@/lib/postForm', () => ({ postForm: (...a: unknown[]) => postForm(...a) }));

const base: GstInvoiceState = {
  orderId: 'o1', orderRef: 'AB-1234ABCD', status: 'shipped', dispatched: true, customerEmail: 'ravi@example.com',
  uploaded: false, number: '', date: '', fileName: '', version: 0, uploadedByName: '', uploadedAt: null,
  sendCount: 0, sentCount: 0, sending: false, lastSendFailed: false, lastSentAt: null, lastSentTo: '', sentFileIsOld: false, history: [],
};
const uploaded: GstInvoiceState = {
  ...base, uploaded: true, number: 'INV-123', date: '2026-12-02', fileName: 'GST-invoice-INV-123.pdf', version: 1,
  uploadedByName: 'Anu', uploadedAt: '2026-12-02T06:00:00Z',
};

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const pdf = () => new File(['%PDF-1.4'], 'zoho.pdf', { type: 'application/pdf' });

beforeEach(() => { get.mockReset(); post.mockReset(); postForm.mockReset(); jest.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => jest.restoreAllMocks());

describe('GstInvoiceCard', () => {
  it('not dispatched yet: no upload button', async () => {
    get.mockResolvedValue({ invoice: { ...base, dispatched: false, status: 'processing' } });
    wrap(<GstInvoiceCard orderId="o1" />);
    expect(await screen.findByText(/once this order is dispatched/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Upload invoice/ })).not.toBeInTheDocument();
  });

  it('uploads the PDF with the number and date', async () => {
    get.mockResolvedValue({ invoice: base });
    postForm.mockResolvedValue({ invoice: uploaded });
    wrap(<GstInvoiceCard orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Upload invoice/ }));
    fireEvent.change(screen.getByLabelText(/Invoice number/), { target: { value: ' INV-123 ' } });
    fireEvent.change(screen.getByLabelText(/Invoice date/), { target: { value: '2026-12-02' } });
    const submit = screen.getAllByRole('button', { name: /Upload invoice/ }).at(-1)!;
    expect(submit).toBeDisabled(); // no file yet
    fireEvent.change(screen.getByLabelText(/Invoice PDF/), { target: { files: [pdf()] } });
    fireEvent.click(submit);
    await waitFor(() => expect(postForm).toHaveBeenCalledTimes(1));
    const [url, form] = postForm.mock.calls[0] as [string, FormData];
    expect(url).toBe('/gst-invoices/orders/o1');
    expect(form.get('number')).toBe('INV-123');
    expect(form.get('date')).toBe('2026-12-02');
    expect(form.get('replace')).toBeNull();
    expect((form.get('invoice') as File).name).toBe('zoho.pdf');
    expect(await screen.findByText(/Not sent to the customer yet/)).toBeInTheDocument();
  });

  it('refuses a non-PDF before it is sent', async () => {
    get.mockResolvedValue({ invoice: base });
    wrap(<GstInvoiceCard orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Upload invoice/ }));
    fireEvent.change(screen.getByLabelText(/Invoice PDF/), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/Only a PDF/);
  });

  it('first send carries the count it saw and no confirmation flag', async () => {
    get.mockResolvedValue({ invoice: uploaded });
    post.mockResolvedValue({ invoice: { ...uploaded, sendCount: 1, sentCount: 1, lastSentTo: 'ravi@example.com', lastSentAt: '2026-12-03T05:00:00Z' } });
    wrap(<GstInvoiceCard orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Send to customer/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/gst-invoices/orders/o1/send', { expectedSends: 0, confirmResend: false }));
    expect(await screen.findByRole('button', { name: /Send again/ })).toBeInTheDocument();
  });

  it('send again asks first, then sends with confirmResend; cancelling sends nothing', async () => {
    get.mockResolvedValue({ invoice: { ...uploaded, sendCount: 1, sentCount: 1, lastSentAt: '2026-12-03T05:00:00Z', lastSentTo: 'ravi@example.com' } });
    post.mockResolvedValue({ invoice: { ...uploaded, sendCount: 2, sentCount: 2 } });
    wrap(<GstInvoiceCard orderId="o1" />);
    (window.confirm as jest.Mock).mockReturnValueOnce(false);
    fireEvent.click(await screen.findByRole('button', { name: /Send again/ }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Send again/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/gst-invoices/orders/o1/send', { expectedSends: 1, confirmResend: true }));
  });

  it('replacing sends replace + the version it showed', async () => {
    get.mockResolvedValue({ invoice: uploaded });
    postForm.mockResolvedValue({ invoice: { ...uploaded, version: 2 } });
    wrap(<GstInvoiceCard orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Replace/ }));
    fireEvent.change(screen.getByLabelText(/New PDF/), { target: { files: [pdf()] } });
    fireEvent.change(screen.getByLabelText(/Why are you changing it/), { target: { value: 'wrong file' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(postForm).toHaveBeenCalledTimes(1));
    const form = postForm.mock.calls[0][1] as FormData;
    expect(form.get('replace')).toBe('true');
    expect(form.get('version')).toBe('1');
    expect(form.get('note')).toBe('wrong file');
  });

  it('while sending, the send button is disabled', async () => {
    get.mockResolvedValue({ invoice: { ...uploaded, sendCount: 1, sending: true } });
    wrap(<GstInvoiceCard orderId="o1" />);
    expect(await screen.findByText(/Sending to ravi@example.com/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send to customer/ })).toBeDisabled();
  });

  it('a failed send shows the reason and can be sent again (prod 2026-12-03: ZeptoMail out of credits)', async () => {
    const reason = 'Our email account (ZeptoMail) has run out of sending credits. Ask the admin to top up ZeptoMail, then send again.';
    get.mockResolvedValue({ invoice: { ...uploaded, sendCount: 1, sending: false, lastSendFailed: true, sendError: reason } });
    wrap(<GstInvoiceCard orderId="o1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(reason);
    expect(screen.queryByText(/Sending to/)).not.toBeInTheDocument();
    const again = screen.getByRole('button', { name: /Try sending again/ });
    expect(again).toBeEnabled();
    fireEvent.click(again);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/gst-invoices/orders/o1/send', expect.objectContaining({ expectedSends: 1 })));
  });

  it('after a queued send finishes, no stale "Sending…" note is left behind', async () => {
    get.mockResolvedValue({ invoice: uploaded });
    post.mockResolvedValue({ queued: true, invoice: { ...uploaded, sendCount: 1, sending: true } });
    wrap(<GstInvoiceCard orderId="o1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Send to customer/ }));
    expect(await screen.findByText(/Sending to ravi@example.com/)).toBeInTheDocument();
    expect(screen.queryByText('Sending to the customer…')).not.toBeInTheDocument();
  });
});
