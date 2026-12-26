import { emptyReview, reviewFields, reviewFormProblem } from '../src/lib/reviewSubmit';

const photo = { uri: 'file:///r.png', mimeType: 'image/png', size: 1000 };
const five = 5 * 1024 * 1024;

test('what must be there before a screenshot is sent', () => {
  expect(reviewFormProblem(emptyReview({ customerName: 'Asha' }), null)).toBe('Add the screenshot of the review.');
  expect(reviewFormProblem(emptyReview({ customerName: 'Asha' }), { ...photo, mimeType: 'application/pdf' })).toMatch(/JPG, PNG or WebP/);
  expect(reviewFormProblem(emptyReview({ customerName: 'Asha' }), { ...photo, size: five + 1 }, five)).toBe('The screenshot is too large (5 MB maximum).');
  expect(reviewFormProblem(emptyReview(), photo, five)).toBe('Enter the customer’s name or phone number.');
  expect(reviewFormProblem(emptyReview({ customerPhone: '98470' }), photo, five)).toMatch(/10-digit/);
  expect(reviewFormProblem(emptyReview({ customerPhone: '+91 98470 12345' }), photo, five)).toBe('');
  expect(reviewFormProblem(emptyReview({ customerName: 'Asha' }), photo)).toBe('');
});

test('the fields the server takes; a retry of the same form carries the same submitId', () => {
  const f = emptyReview({ customerName: ' Asha ', orderRef: 'AB-1', claimedStars: 4 });
  const fields = reviewFields(f, 'ws-abc-12345678');
  expect(Object.fromEntries(fields)).toEqual({ submitId: 'ws-abc-12345678', customerName: 'Asha', customerPhone: '', orderRef: 'AB-1', claimedStars: '4', notes: '' });
  expect(reviewFields(f, 'ws-abc-12345678')).toEqual(fields);
  expect(reviewFields(emptyReview(), 'x').some(([k]) => k === 'claimedStars')).toBe(false);
});
