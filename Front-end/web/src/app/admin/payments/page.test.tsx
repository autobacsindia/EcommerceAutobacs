import { render, screen } from '@testing-library/react';
import AdminPaymentsPage from './page';

jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('@/components/staff/returns/RefundsToPayNotice', () => ({ __esModule: true, default: () => <div data-testid="refunds-to-pay-notice" /> }));
jest.mock('@/components/payments/SupplierPayQueue', () => ({ __esModule: true, default: () => <div data-testid="supplier-queue" /> }));
jest.mock('@/components/payments/PaymentRequestList', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/subscriptions/SubscriptionList', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/SupplierCredit', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/ReimbursementReport', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/SupplierBills', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/payments/ImportShipment', () => ({ __esModule: true, ImportList: () => null }));

// A customer's bank-transfer refund is not a payment request: the page where the admin
// looks for money to send must point at it (it was missed on 2026-12-08).
it('shows the customer-refunds-to-pay notice above the payment views', () => {
  render(<AdminPaymentsPage />);
  const notice = screen.getByTestId('refunds-to-pay-notice');
  expect(notice.compareDocumentPosition(screen.getByTestId('supplier-queue')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
