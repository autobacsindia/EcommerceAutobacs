import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import BulkActionsBar from './BulkActionsBar';
import { ADMIN_CANCELLATION_REASONS } from '@/lib/constants';

const props = {
  selectedCount: 3, totalCount: 10,
  onSelectAll: jest.fn(), onClearSelection: jest.fn(),
  onBulkStatusUpdate: jest.fn(), onExportSelected: jest.fn(), onBulkDelete: jest.fn(),
};

it('admin: export, delete and status changes', () => {
  render(<BulkActionsBar {...props} />);
  expect(screen.getByRole('button', { name: /Export/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Delete/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Update Status/ })).toBeInTheDocument();
});

it('view-only (marketing): export only', () => {
  render(<BulkActionsBar {...props} canManage={false} />);
  expect(screen.getByRole('button', { name: /Export/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Update Status/ })).toBeNull();
});

it('never offers "Refund" as a bulk status — money goes back only from an order\'s own Refund button', () => {
  render(<BulkActionsBar {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /Update Status/ }));
  const options = Array.from((screen.getAllByRole('combobox')[0] as HTMLSelectElement).options).map((o) => o.value);
  expect(options).not.toContain('refunded');
  expect(options).toEqual(expect.arrayContaining(['shipped', 'delivered', 'cancelled']));
});

describe('reason picker', () => {
  const openForm = () => {
    render(<BulkActionsBar {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Update Status/ }));
  };
  const pickStatus = (value: string) =>
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value } });

  it('offers only the reasons the server accepts for a cancel', () => {
    openForm();
    pickStatus('cancelled');
    const options = Array.from((screen.getByLabelText('Reason') as HTMLSelectElement).options)
      .map((o) => o.value).filter(Boolean);
    expect(options).toEqual(ADMIN_CANCELLATION_REASONS.map((r) => r.value));
  });

  it('asks for no reason on other statuses, and sends none', async () => {
    const onBulkStatusUpdate = jest.fn().mockResolvedValue(undefined);
    render(<BulkActionsBar {...props} onBulkStatusUpdate={onBulkStatusUpdate} />);
    fireEvent.click(screen.getByRole('button', { name: /Update Status/ }));

    pickStatus('cancelled');
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'quality_issue' } });
    pickStatus('shipped');
    expect(screen.queryByLabelText('Reason')).toBeNull();

    fireEvent.submit(screen.getAllByRole('combobox')[0].closest('form')!);
    await waitFor(() => expect(onBulkStatusUpdate).toHaveBeenCalledWith('shipped', '', ''));
  });

  // Regression: bulk "Process" on unpaid orders recorded them as paid with no money.
  // Moving an order to processing is what its payment does; the bar must not offer it.
  it('does not offer "Process" — only a payment moves an order to processing', () => {
    openForm();
    const values = Array.from((screen.getAllByRole('combobox')[0] as HTMLSelectElement).options).map((o) => o.value);
    expect(values).not.toContain('processing');
    expect(values).toContain('shipped');
  });

  it('sends the picked reason with a cancel', async () => {
    const onBulkStatusUpdate = jest.fn().mockResolvedValue(undefined);
    render(<BulkActionsBar {...props} onBulkStatusUpdate={onBulkStatusUpdate} />);
    fireEvent.click(screen.getByRole('button', { name: /Update Status/ }));

    pickStatus('cancelled');
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'other' } });
    fireEvent.submit(screen.getAllByRole('combobox')[0].closest('form')!);
    await waitFor(() => expect(onBulkStatusUpdate).toHaveBeenCalledWith('cancelled', 'other', ''));
  });
});

it('fits a phone screen: the bar is inset and its rows wrap instead of running off the edge', () => {
  render(<BulkActionsBar {...props} />);
  const bar = screen.getByTestId('bulk-actions-bar');
  expect(bar.className).toContain('w-[calc(100%-1rem)]');
  const rows = Array.from(bar.querySelectorAll('div')).filter((d) => d.className.includes('flex-wrap'));
  // The outer row, the count/select group and the buttons group all wrap.
  expect(rows.length).toBeGreaterThanOrEqual(3);
});
