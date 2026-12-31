import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DownloadSummaryButton, { filenameFrom } from './DownloadSummaryButton';

jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { getHeaders: () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer t' }) },
}));

const pdfResponse = () => ({
  ok: true,
  headers: { get: (h: string) => (h === 'Content-Disposition' ? 'attachment; filename="order-summary-AB-C969B00F.pdf"' : null) },
  blob: async () => new Blob(['%PDF-1.3'], { type: 'application/pdf' }),
});

const fetchMock = jest.fn();
let clicked: string[] = [];
let phone = false;

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  clicked = [];
  phone = false;
  window.matchMedia = ((q: string) => ({ matches: phone && q === '(pointer: coarse)' })) as unknown as typeof window.matchMedia;
  // jsdom has no object URLs and no file sharing.
  URL.createObjectURL = jest.fn(() => 'blob:summary');
  URL.revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
  Object.assign(navigator, { canShare: undefined, share: undefined });
});

afterEach(() => jest.restoreAllMocks());

it('asks the staff endpoint for this order, with the auth header and cookies', async () => {
  fetchMock.mockResolvedValue(pdfResponse());
  render(<DownloadSummaryButton orderId="o 1" orderNumber="AB-1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Download summary' }));
  await waitFor(() => expect(clicked).toEqual(['order-summary-AB-C969B00F.pdf']));
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('/api/v1/staff/orders/o%201/order-summary');
  expect(init).toMatchObject({ credentials: 'include', headers: { Authorization: 'Bearer t' } });
  expect(init.headers['Content-Type']).toBeUndefined();
});

it('opens the share sheet on a phone (WhatsApp is one tap) instead of downloading', async () => {
  phone = true;
  fetchMock.mockResolvedValue(pdfResponse());
  const share = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { canShare: () => true, share });
  render(<DownloadSummaryButton orderId="o1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Download summary' }));
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  const file = share.mock.calls[0][0].files[0] as File;
  expect(file.name).toBe('order-summary-AB-C969B00F.pdf');
  expect(file.type).toBe('application/pdf');
  expect(clicked).toEqual([]);
});

it('saves the file on a computer even when the browser can share files (Chrome on Windows)', async () => {
  fetchMock.mockResolvedValue(pdfResponse());
  const share = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { canShare: () => true, share });
  render(<DownloadSummaryButton orderId="o1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Download summary' }));
  await waitFor(() => expect(clicked).toEqual(['order-summary-AB-C969B00F.pdf']));
  expect(share).not.toHaveBeenCalled();
});

it('does nothing more when the share sheet is closed', async () => {
  phone = true;
  fetchMock.mockResolvedValue(pdfResponse());
  Object.assign(navigator, { canShare: () => true, share: jest.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' })) });
  render(<DownloadSummaryButton orderId="o1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Download summary' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Download summary' })).toBeEnabled());
  expect(clicked).toEqual([]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shows the server\'s message when it refuses (e.g. an unpaid order)', async () => {
  fetchMock.mockResolvedValue({ ok: false, json: async () => ({ message: 'The order summary is available once payment is confirmed' }) });
  render(<DownloadSummaryButton orderId="o1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Download summary' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The order summary is available once payment is confirmed');
  expect(clicked).toEqual([]);
});

it('falls back to a plain message on a network error', async () => {
  fetchMock.mockRejectedValue(new TypeError(''));
  render(<DownloadSummaryButton orderId="o1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Download summary' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not download the order summary.');
});

it('reads the filename from the header, with a fallback', () => {
  expect(filenameFrom('attachment; filename="order-summary-AB-1.pdf"', 'x.pdf')).toBe('order-summary-AB-1.pdf');
  expect(filenameFrom(null, 'x.pdf')).toBe('x.pdf');
});
