/**
 * The payout date is checked by INDIAN calendar day (12 Dec 2026 refusal): a date-only
 * payout is midnight, so comparing instants refused a payout dated the order's own day.
 */
import { payoutDateProblem } from '../utils/priceCorrection.js';

const NOW = new Date('2026-12-12T10:00:00.000Z'); // 3:30 pm IST, 12 Dec

describe('payoutDateProblem', () => {
  // Order placed 3 pm IST on 7 Dec.
  const placed = new Date('2026-12-07T09:30:00.000Z');

  it('allows a payout dated the same IST day as the order, even though midnight is earlier', () => {
    expect(payoutDateProblem(new Date('2026-12-07'), placed, NOW)).toBeNull();
  });

  it('refuses a payout dated the day before the order', () => {
    expect(payoutDateProblem(new Date('2026-12-06'), placed, NOW)).toBe('before_order');
  });

  it('allows later days and today', () => {
    expect(payoutDateProblem(new Date('2026-12-08'), placed, NOW)).toBeNull();
    expect(payoutDateProblem(new Date('2026-12-12'), placed, NOW)).toBeNull();
  });

  it('uses the IST day near IST midnight, not the UTC day', () => {
    // 11:50 pm IST on 7 Dec is 18:20Z on 7 Dec; 12:10 am IST on 8 Dec is 18:40Z on 7 Dec.
    const lateOn7th = new Date('2026-12-07T18:20:00.000Z');
    const earlyOn8th = new Date('2026-12-07T18:40:00.000Z');
    // Order placed at 12:10 am IST on 8 Dec: a payout dated 7 Dec is the day before…
    expect(payoutDateProblem(new Date('2026-12-07'), earlyOn8th, NOW)).toBe('before_order');
    // …and one dated 8 Dec is the same day, fine.
    expect(payoutDateProblem(new Date('2026-12-08'), earlyOn8th, NOW)).toBeNull();
    // Order at 11:50 pm IST on 7 Dec: a payout dated 7 Dec is the same day.
    expect(payoutDateProblem(new Date('2026-12-07'), lateOn7th, NOW)).toBeNull();
  });

  it('treats today as not future between IST midnight and 5:30 am', () => {
    const earlyMorning = new Date('2026-12-11T19:00:00.000Z'); // 12:30 am IST on 12 Dec
    expect(payoutDateProblem(new Date('2026-12-12'), null, earlyMorning)).toBeNull();
    expect(payoutDateProblem(new Date('2026-12-13'), null, earlyMorning)).toBe('future');
  });

  it('refuses tomorrow and an invalid date', () => {
    expect(payoutDateProblem(new Date('2026-12-13'), placed, NOW)).toBe('future');
    expect(payoutDateProblem(new Date('nope'), placed, NOW)).toBe('invalid');
  });

  it('has nothing to compare when the order time is missing', () => {
    expect(payoutDateProblem(new Date('2001-01-01'), null, NOW)).toBeNull();
  });
});
