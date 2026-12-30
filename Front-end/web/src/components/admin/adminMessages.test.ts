/** Admin messages follow the server's answer; money that is only on its way is never called received. */
import { adminReturnMessage, affiliateMessage, couponMessage, payoutMessage, reviewMessage } from './adminMessages';

const r = { _id: '65f0000000000000ab12cd34', status: 'received' as const, order: { orderNumber: 'AB-1001' } };

it('a refund still on its way is not called refunded', () => {
  expect(adminReturnMessage('refund', r, { refund: { status: 'processing', amount: 1500 } })).toMatchObject({
    id: `return:${r._id}`, title: 'Refund of ₹1,500 sent for return AB12CD34', next: 'it reaches them in 5–9 business days.',
  });
  expect(adminReturnMessage('refund', r, { refund: { status: 'completed', amount: 1500 } }).title).toBe('₹1,500 refunded for return AB12CD34');
});

it('an offline refund with a step that failed is amber and says which', () => {
  const m = adminReturnMessage('refund', r, { message: 'Recorded ₹1500 refunded by Cash. Some follow-up steps need checking: payment record.', warnings: ['payment record'], refund: { status: 'completed', amount: 1500, method: 'offline' } });
  expect(m).toMatchObject({ tone: 'warning', detail: expect.stringContaining('payment record') });
});

it('the same courier details again say nothing changed, and promise no email', () => {
  const courier = { provider: 'Delhivery', trackingNumber: 'T1' };
  const booked = { ...r, status: 'courier_booked' as const, courier };
  expect(adminReturnMessage('courier', booked, { request: { courier } }).detail).toBe('Nothing changed and no email was sent.');
  expect(adminReturnMessage('courier', booked, { request: { courier: { ...courier, trackingNumber: 'T2' } } }).title).toBe('Courier details corrected for return AB12CD34');
  expect(adminReturnMessage('courier', { ...r, status: 'approved' }, { request: { courier } }).title).toBe('Pickup booked for return AB12CD34');
});

it('affiliate and payout messages', () => {
  expect(affiliateMessage('approved', { _id: 'a', name: 'Test Partner', code: 'TEST10', commissionPercent: 10, repeatCommissionPercent: 5, discountPercent: 5 }).detail)
    .toBe('Code TEST10. Commission 10%, repeat customers 5%, buyer discount 5%. They get an email with their code and link.');
  expect(payoutMessage('built', 'Test Partner', { _id: 'p', netPaise: 450000 }).detail).toBe('₹4,500 to transfer. No money has been sent yet.');
  expect(payoutMessage('failed', 'Test Partner', { _id: 'p', netPaise: 450000 }, 'Wrong IFSC').detail).toBe('₹4,500 goes back to what we owe them. Reason: “Wrong IFSC”.');
});

it('coupons say whether customers can use them', () => {
  const c = { _id: 'c', code: 'DIWALI10', type: 'percentage', value: 10, visibility: 'hidden', isActive: false };
  expect(couponMessage('created', c).detail).toBe('10% off, hidden from customers. It is off: nobody can use it yet.');
});

it('a review with no known writer still reads well', () => {
  expect(reviewMessage('approved', { id: '1' })).toMatchObject({ title: 'The review approved', detail: 'Customers can see it on the website.' });
});
