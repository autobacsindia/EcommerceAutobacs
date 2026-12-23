import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import OrderExportButton, { quickRange, rangeProblem, todayIST } from './OrderExportButton';

const realFetch = global.fetch;
const click = jest.fn();

beforeEach(() => {
  click.mockReset();
  // jsdom has no object URLs and does not download on click.
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = jest.fn(() => 'blob:x');
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    click(this.download, this.href);
  });
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const respond = (init: { ok: boolean; status: number; json?: unknown; disposition?: string }) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: init.ok,
    status: init.status,
    headers: { get: (h: string) => (h.toLowerCase() === 'content-disposition' ? init.disposition ?? null : null) },
    blob: () => Promise.resolve(new Blob(['PK'])),
    json: () => Promise.resolve(init.json ?? {}),
  }) as unknown as typeof fetch;
};

function openDialog() {
  render(<OrderExportButton />);
  fireEvent.click(screen.getByRole('button', { name: /export/i }));
  return screen.getByRole('dialog', { name: /export orders/i });
}
const setDates = (from: string, to: string) => {
  fireEvent.change(screen.getByLabelText('From'), { target: { value: from } });
  fireEvent.change(screen.getByLabelText('To'), { target: { value: to } });
};

describe('quick ranges (IST days)', () => {
  // 1 Dec 2026, 20:00 UTC = 2 Dec 01:30 IST: "today" is already 2 Dec in India.
  const lateUtc = new Date('2026-12-01T20:00:00Z');

  it('take today from India, not the computer clock', () => {
    expect(todayIST(lateUtc)).toBe('2026-12-02');
  });

  it('count back inclusively and know month ends', () => {
    expect(quickRange('last7', lateUtc)).toEqual({ from: '2026-11-26', to: '2026-12-02' });
    expect(quickRange('last30', lateUtc)).toEqual({ from: '2026-11-03', to: '2026-12-02' });
    expect(quickRange('thisMonth', lateUtc)).toEqual({ from: '2026-12-01', to: '2026-12-02' });
    expect(quickRange('lastMonth', lateUtc)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(quickRange('lastMonth', new Date('2026-01-15T06:00:00Z'))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('flag the same mistakes the server refuses', () => {
    expect(rangeProblem('2026-11-02', '2026-12-02')).toBeNull();
    expect(rangeProblem('', '2026-12-02')).toMatch(/From and a To/);
    expect(rangeProblem('2026-12-03', '2026-12-02')).toMatch(/after the To/);
    expect(rangeProblem('2025-12-12', '2026-12-12')).toBeNull(); // 366 days
    expect(rangeProblem('2025-12-11', '2026-12-12')).toMatch(/at most 366 days/);
  });
});

describe('OrderExportButton', () => {
  it('downloads the chosen range and format under the server’s file name', async () => {
    respond({ ok: true, status: 200, disposition: 'attachment; filename="autobacs-orders-2026-11-02-to-2026-12-02.csv"' });
    openDialog();
    setDates('2026-11-02', '2026-12-02');
    fireEvent.click(screen.getByLabelText('CSV'));
    fireEvent.click(screen.getByRole('button', { name: /download/i }));

    await waitFor(() => expect(click).toHaveBeenCalledWith('autobacs-orders-2026-11-02-to-2026-12-02.csv', 'blob:x'));
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/v1/staff/orders/export?from=2026-11-02&to=2026-12-02&format=csv',
      expect.objectContaining({ credentials: 'include' }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(/downloaded/i);
  });

  it('defaults to Excel and shows a spinner while the file builds', async () => {
    let finish: (v: unknown) => void = () => {};
    global.fetch = jest.fn(() => new Promise((r) => { finish = r; })) as unknown as typeof fetch;
    openDialog();
    setDates('2026-11-02', '2026-12-02');
    fireEvent.click(screen.getByRole('button', { name: /download/i }));

    expect(await screen.findByRole('button', { name: /preparing/i })).toBeDisabled();
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toMatch(/format=xlsx/);
    finish({ ok: true, status: 200, headers: { get: () => null }, blob: () => Promise.resolve(new Blob(['PK'])) });
    await waitFor(() => expect(click).toHaveBeenCalledWith('autobacs-orders-2026-11-02-to-2026-12-02.xlsx', 'blob:x'));
  });

  it('says plainly when the range has no orders', async () => {
    respond({ ok: false, status: 404, json: { code: 'NO_ORDERS', message: 'No orders in this date range.' } });
    openDialog();
    setDates('2026-06-01', '2026-06-30');
    fireEvent.click(screen.getByRole('button', { name: /download/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No orders between 1 Jun 2026 and 30 Jun 2026');
    expect(click).not.toHaveBeenCalled();
  });

  it('explains an expired session and shows any other server message', async () => {
    respond({ ok: false, status: 401, json: { message: 'Not authorized' } });
    openDialog();
    fireEvent.click(screen.getByRole('button', { name: /download/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/session has expired/i);

    respond({ ok: false, status: 429, json: { message: 'Too many exports in a short time.' } });
    fireEvent.click(screen.getByRole('button', { name: /download/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many exports in a short time.');
    expect(click).not.toHaveBeenCalled();
  });

  it('blocks a back-to-front range before asking the server', () => {
    global.fetch = jest.fn() as unknown as typeof fetch;
    openDialog();
    setDates('2026-12-05', '2026-12-01');
    expect(screen.getByRole('alert')).toHaveTextContent(/after the To/);
    expect(screen.getByRole('button', { name: /download/i })).toBeDisabled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fills the dates from a quick pick and closes on Escape', () => {
    const dialog = openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Last month' }));
    const { from, to } = quickRange('lastMonth');
    expect(screen.getByLabelText('From')).toHaveValue(from);
    expect(screen.getByLabelText('To')).toHaveValue(to);
    expect(dialog).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('from a filtered list', () => {
  it('asks for that list with its filters, or every paid order when picked', async () => {
    respond({ ok: true, status: 200, disposition: 'attachment; filename="o.csv"' });
    render(<OrderExportButton list={{ params: { stage: 'processing', payment: 'pay_later', q: 'kochi' }, filtered: true }} />);
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    setDates('2026-12-01', '2026-12-10');
    fireEvent.click(screen.getByRole('button', { name: /download/i }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    const url = String((global.fetch as jest.Mock).mock.calls[0][0]);
    for (const part of ['match=list', 'stage=processing', 'payment=pay_later', 'q=kochi', 'from=2026-12-01', 'to=2026-12-10']) expect(url).toContain(part);

    fireEvent.click(screen.getByLabelText(/Every paid order/));
    fireEvent.click(screen.getByRole('button', { name: /download/i }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    expect(String((global.fetch as jest.Mock).mock.calls[1][0])).not.toMatch(/match=|payment=|stage=/);
  });
});
