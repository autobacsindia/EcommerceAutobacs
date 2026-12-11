import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import fs from 'fs';
import path from 'path';
import OrderCardList, { type OrderCardData } from './OrderCardList';

const paid: OrderCardData = {
  _id: '6b0fa5c9e72c16651aa99d56',
  orderNumber: 'AB-1042',
  user: { name: 'Priya Venkataraman' },
  totalAmount: 44990,
  status: 'processing',
  paymentStatus: 'paid',
  paidAt: '2026-12-01T06:30:00.000Z',
  createdAt: '2026-12-01T06:00:00.000Z',
};
const unpaid: OrderCardData = {
  _id: '6b0fa5c9e72c16651aa99d51',
  orderNumber: 'AB-1041',
  user: { name: 'Ravi' },
  totalAmount: 5990,
  status: 'awaiting_payment',
  paymentStatus: 'pending',
  createdAt: '2026-11-30T10:00:00.000Z',
  pinned: true,
};

const renderCards = (selected: string[] = [], onToggle = jest.fn()) =>
  render(<OrderCardList orders={[paid, unpaid]} panelBase="/admin" selected={selected} onToggle={onToggle} />);

describe('OrderCardList (staff orders on phones)', () => {
  it('shows the GSTIN on a business order card, and nothing on a retail one', () => {
    render(<OrderCardList orders={[{ ...paid, buyer: { type: 'enterprise', gstin: '32AAACR5055K1ZG' } }, unpaid]}
      panelBase="/team" selected={[]} onToggle={jest.fn()} />);
    const [business, retail] = screen.getAllByRole('listitem');
    expect(within(business).getByText('GSTIN 32AAACR5055K1ZG')).toBeInTheDocument();
    expect(within(retail).queryByText(/GSTIN|Business \(GST\)/)).not.toBeInTheDocument();
  });

  it('is phone-only', () => {
    renderCards();
    expect(screen.getByTestId('order-cards')).toHaveClass('md:hidden');
  });

  it('shows number, customer, total, status and date on each card', () => {
    renderCards();
    const [first] = screen.getAllByRole('listitem');
    expect(within(first).getByRole('link', { name: /#AB-1042/ })).toHaveAttribute('href', '/admin/orders/6b0fa5c9e72c16651aa99d56');
    expect(first).toHaveTextContent('Priya Venkataraman');
    expect(first).toHaveTextContent('₹44,990.00');
    expect(first).toHaveTextContent('Processing');
    expect(first).toHaveTextContent('Paid');
    expect(first).toHaveTextContent(/Paid .*2026|Paid .*Dec/);
  });

  it('an unpaid order shows its payment state as the status, dated when created', () => {
    renderCards();
    const second = screen.getAllByRole('listitem')[1];
    expect(second).toHaveTextContent('Awaiting payment');
    expect(second).toHaveTextContent(/Created/);
    expect(within(second).getByLabelText('Pinned')).toBeInTheDocument();
  });

  it('the tick box selects the order for bulk actions', () => {
    const onToggle = jest.fn();
    renderCards([paid._id], onToggle);
    const box = screen.getByRole('checkbox', { name: 'Select order #AB-1041' });
    fireEvent.click(box);
    expect(onToggle).toHaveBeenCalledWith(unpaid._id);
    expect(screen.getByRole('checkbox', { name: 'Select order #AB-1042' })).toBeChecked();
  });

  it('opens the order in the team panel when used there', () => {
    render(<OrderCardList orders={[paid]} panelBase="/team" selected={[]} onToggle={jest.fn()} />);
    expect(screen.getByRole('link', { name: /#AB-1042/ })).toHaveAttribute('href', '/team/orders/6b0fa5c9e72c16651aa99d56');
  });
});

describe('orders page wiring', () => {
  // The page is a 1000-line client component with many queries; asserting the
  // layout split on its source keeps this test about the regression only.
  const page = fs.readFileSync(path.join(__dirname, '../../app/admin/orders/page.tsx'), 'utf8');

  it('renders the phone cards and hides the wide table below md', () => {
    expect(page).toMatch(/<OrderCardList[\s\S]*?orders=\{orders\}/);
    expect(page).toMatch(/className="hidden md:block bg-white rounded-lg shadow overflow-hidden"/);
  });
});
