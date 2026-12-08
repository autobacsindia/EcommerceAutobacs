import { render, screen } from '@testing-library/react';
import OrderReturns, { refundArrived, type CustomerReturn } from './OrderReturns';

const base = {
  _id: 'aaaaaaaaaaaaaaaaret00001', status: 'refunded', createdAt: '2026-12-01T06:00:00.000Z',
  items: [{ orderItemId: 'l1', product: { _id: 'p1', name: 'Roof rack' }, quantity: 1, reason: 'damaged', fault: 'ours' }],
  courier: null, pickupMode: null, inspection: { passed: true },
  refund: { status: 'processing', finalAmount: 900, method: 'gateway' },
} as unknown as CustomerReturn;

const show = (r: CustomerReturn) => render(<OrderReturns requests={[r]} itemName={() => 'Roof rack'} />);
const lastStep = () => screen.getByRole('list', { name: 'Return progress' }).lastElementChild?.textContent;

describe('a return says "Refunded" only once the money has gone back', () => {
  it('refund sent but still with Razorpay: "on its way", last step not ticked', () => {
    show(base);
    expect(screen.getByText('Refund on its way')).toBeInTheDocument();
    expect(screen.queryByText('Refunded', { selector: 'p' })).not.toBeInTheDocument();
    expect(lastStep()).toBe('○ Refunded');
  });

  it('refund failed at Razorpay: not shown as refunded', () => {
    show({ ...base, refund: { ...base.refund, status: 'failed' } });
    expect(lastStep()).toBe('○ Refunded');
    expect(refundArrived({ ...base, refund: { ...base.refund, status: 'failed' } })).toBe(false);
  });

  it('refund completed: "Refunded", last step ticked', () => {
    show({ ...base, refund: { ...base.refund, status: 'completed' } });
    expect(screen.getByText('Refunded', { selector: 'p' })).toBeInTheDocument();
    expect(lastStep()).toBe('● Refunded');
  });

  it('an older refunded return with no refund status still counts as done', () => {
    expect(refundArrived({ status: 'refunded', refund: { status: '', finalAmount: 900 } })).toBe(true);
  });
});
