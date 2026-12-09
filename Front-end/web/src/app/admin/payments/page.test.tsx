import { fireEvent, render, screen } from '@testing-library/react';
import AdminPaymentsPage from './page';
import { addressBar } from '@/test-utils/addressBarMock';

jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('@/components/payments/AdminToPayList', () => ({ __esModule: true, default: () => <div data-testid="to-pay-everything" /> }));
jest.mock('@/components/staff/returns/RefundsToPayNotice', () => ({ __esModule: true, default: () => <div data-testid="refunds-to-pay-notice" /> }));
jest.mock('@/components/payments/SupplierPayQueue', () => ({ __esModule: true, default: () => <div data-testid="supplier-queue" /> }));
jest.mock('@/components/payments/PaymentRequestList', () => ({ __esModule: true, default: () => <div data-testid="all-requests" /> }));
jest.mock('@/components/payments/subscriptions/SubscriptionList', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/SupplierCredit', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/ReimbursementReport', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/SupplierBills', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/ImportShipment', () => ({ __esModule: true, ImportList: () => null }));

beforeEach(() => addressBar.reset('/admin/payments'));

// Owner, 2026-12-08: "every payment that only the admin has to pay should be in this
// panel" — a customer's refund was missed because the page opened on supplier payments.
it('opens on the one list of everything to pay', () => {
  render(<AdminPaymentsPage />);
  expect(screen.getByRole('tab', { name: 'To pay — everything' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByTestId('to-pay-everything')).toBeInTheDocument();
  expect(screen.queryByTestId('supplier-queue')).not.toBeInTheDocument();
  // The list already holds the refunds: no second notice about them here.
  expect(screen.queryByTestId('refunds-to-pay-notice')).not.toBeInTheDocument();
});

it('keeps each kind on its own tab, with the refund notice above it', () => {
  render(<AdminPaymentsPage />);
  fireEvent.click(screen.getByRole('tab', { name: 'Supplier payments — by supplier' }));
  expect(addressBar.replace).toHaveBeenLastCalledWith('/admin/payments?view=suppliers', { scroll: false });
});

it.each([['suppliers', 'supplier-queue'], ['all', 'all-requests']])('?view=%s still opens that tab', (view, testId) => {
  addressBar.search = `view=${view}`;
  render(<AdminPaymentsPage />);
  const notice = screen.getByTestId('refunds-to-pay-notice');
  expect(notice.compareDocumentPosition(screen.getByTestId(testId)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByTestId('to-pay-everything')).not.toBeInTheDocument();
});
