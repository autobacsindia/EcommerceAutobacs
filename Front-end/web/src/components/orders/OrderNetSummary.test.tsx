import { render, screen } from '@testing-library/react';
import OrderNetSummary, { type OrderNet } from './OrderNetSummary';

const base: OrderNet = {
  orderTotal: 11950,
  priceChange: 0,
  corrections: 800,
  correctionsPaid: 800,
  correctionsOwed: 0,
  refunded: 0,
  sentBack: 800,
  finalAmount: 11150,
  fullyRefunded: false,
  lines: [{
    lineId: 'l1', name: 'LED Pod Light', original: 11950, reduced: 800, total: 11150,
    corrections: [{ id: 'c1', amount: 800, reason: 'missed_offer', reasonLabel: 'Offer not applied', status: 'paid', paid: true, paidAt: '2026-12-09T06:00:00.000Z' }],
  }],
};

describe('OrderNetSummary', () => {
  it('renders nothing on an ordinary order (net null)', () => {
    const { container } = render(<OrderNetSummary net={null} tone="customer" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when nothing was sent back', () => {
    const { container } = render(<OrderNetSummary net={{ ...base, sentBack: 0 }} tone="admin" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the server final amount and each correction to the customer, without staff detail', () => {
    render(
      <OrderNetSummary
        net={base}
        tone="customer"
        // Even if a caller passed payouts by mistake, the customer tone never renders them.
        payouts={{ c1: { method: 'Bank transfer', reference: 'UTR123' } }}
      />,
    );
    expect(screen.getByText('Money sent back to you')).toBeInTheDocument();
    expect(screen.getByTestId('order-net-final')).toHaveTextContent('11,150');
    const row = screen.getByTestId('order-net-correction');
    expect(row).toHaveTextContent('Offer not applied');
    expect(row).toHaveTextContent('LED Pod Light');
    expect(row).toHaveTextContent('sent back on');
    expect(row).not.toHaveTextContent('UTR123');
    expect(row).not.toHaveTextContent('Bank transfer');
  });

  it('shows how it was paid on the admin page', () => {
    render(<OrderNetSummary net={base} tone="admin" payouts={{ c1: { method: 'Bank transfer', reference: 'UTR123' } }} />);
    expect(screen.getByText('Price corrections sent back')).toBeInTheDocument();
    expect(screen.getByTestId('order-net-correction')).toHaveTextContent('Bank transfer (ref UTR123)');
  });

  it('shows a completed refund and an approved-but-unpaid correction as on its way', () => {
    const net: OrderNet = {
      ...base,
      correctionsPaid: 0,
      correctionsOwed: 800,
      refunded: 1665.25,
      sentBack: 2465.25,
      finalAmount: 9484.75,
      lines: [{ ...base.lines[0], corrections: [{ ...base.lines[0].corrections[0], status: 'approved', paid: false, paidAt: null }] }],
    };
    render(<OrderNetSummary net={net} tone="staff" />);
    expect(screen.getByText('Refunded')).toBeInTheDocument();
    expect(screen.getByText(/1,665\.25/)).toBeInTheDocument();
    expect(screen.getByTestId('order-net-correction')).toHaveTextContent('on its way');
    expect(screen.getByText(/approved and on its way back/)).toBeInTheDocument();
    expect(screen.getByTestId('order-net-final')).toHaveTextContent('9,484.75');
  });

  it('shows a delivery fee refund to the customer as "Delivery fee refunded" and the amount only', () => {
    render(
      <OrderNetSummary
        tone="customer"
        net={{
          ...base, corrections: 1665.25, correctionsPaid: 1665.25, sentBack: 1665.25, finalAmount: 32500, lines: [],
          feeCorrections: [{ id: 'f1', amount: 1665.25, reason: 'delivery_fee', reasonLabel: 'Delivery fee refunded', status: 'paid', paid: true, paidAt: '2026-12-09T06:00:00.000Z' }],
        }}
      />,
    );
    expect(screen.getByTestId('order-net-correction')).toHaveTextContent(/^₹1,665.25 · Delivery fee refunded · sent back on/);
    expect(screen.getByTestId('order-net-final')).toHaveTextContent('32,500');
  });

  it('labels a fully refunded order', () => {
    render(<OrderNetSummary net={{ ...base, corrections: 0, lines: [], refunded: 11950, sentBack: 11950, finalAmount: 0, fullyRefunded: true }} tone="customer" />);
    expect(screen.getByText('Final amount paid (fully refunded)')).toBeInTheDocument();
    expect(screen.getByText('Refunded to you')).toBeInTheDocument();
  });
});
