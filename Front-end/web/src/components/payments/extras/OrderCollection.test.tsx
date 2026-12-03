/**
 * The order header and list amount lay out the SERVER's figures: original order +
 * extra charges = total to collect, paid so far, balance due. Nothing is added here.
 */
import { render, screen } from '@testing-library/react';
import { OrderCollectionBox, RowAmount, type OrderCollection } from './OrderCollection';

const base: OrderCollection = {
  orderTotal: 40000, gatewayOffer: 0, extrasAdded: 0, extrasPaid: 0, extrasUnpaid: 0, extrasAwaitingAccounts: 0,
  totalToCollect: 40000, orderPaid: 40000, paidSoFar: 40000, balanceDue: 0,
};
const amountUnder = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

describe('OrderCollectionBox', () => {
  it('₹40,000 order + ₹2,500 paid extra: ₹42,500 to collect, ₹42,500 paid, ₹0 due', () => {
    render(<OrderCollectionBox c={{ ...base, extrasAdded: 2500, extrasPaid: 2500, totalToCollect: 42500, paidSoFar: 42500 }} />);
    expect(amountUnder('Original order')).toBe('₹40,000');
    expect(amountUnder('+ Extra charges')).toBe('₹2,500');
    expect(amountUnder('= Total to collect')).toBe('₹42,500');
    expect(amountUnder('Paid so far')).toBe('₹42,500');
    expect(amountUnder('Balance due')).toBe('₹0');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  });

  it('an unpaid extra shows as a balance due', () => {
    render(<OrderCollectionBox c={{ ...base, extrasAdded: 2500, extrasUnpaid: 2500, totalToCollect: 42500, balanceDue: 2500 }} />);
    expect(amountUnder('Balance due')).toBe('₹2,500');
    expect(screen.getByText('₹2,500 not paid yet')).toBeInTheDocument();
  });

  it('an order with no extras keeps its plain three figures', () => {
    render(<OrderCollectionBox c={base} />);
    expect(amountUnder('Order total')).toBe('₹40,000');
    expect(screen.queryByText('+ Extra charges')).not.toBeInTheDocument();
  });
});

describe('RowAmount', () => {
  it('shows the total to collect and names the extra', () => {
    render(<RowAmount totalAmount={40000} extras={{ added: 2500, paid: 2500, unpaid: 0, awaitingAccounts: 0, totalToCollect: 42500, balanceDue: 0 }} />);
    expect(screen.getByText('₹42,500')).toBeInTheDocument();
    expect(screen.getByText('incl. ₹2,500 extra')).toBeInTheDocument();
  });

  it('a row without extras shows the order total as before', () => {
    render(<RowAmount totalAmount={40000} extras={null} />);
    expect(screen.getByText('₹40,000')).toBeInTheDocument();
    expect(screen.queryByText(/extra/)).not.toBeInTheDocument();
  });
});
