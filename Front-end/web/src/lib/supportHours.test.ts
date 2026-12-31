import { ALL_FAQS } from '@/lib/help/faq';
import { supportHoursLabel, supportHoursText } from './supportHours';

const dec = new Date('2026-12-31T23:59:00+05:30');
const jan = new Date('2027-01-01T00:00:00+05:30');
afterEach(() => jest.useRealTimers());

it('changes at midnight in India, on the date the owner chose', () => {
  expect([supportHoursText(dec), supportHoursText(jan)]).toEqual(['Monday to Saturday, 10 AM to 6 PM', 'Monday to Saturday, 9 AM to 5 PM']);
  expect([supportHoursLabel(dec), supportHoursLabel(jan)]).toEqual(['Mon–Sat, 10:00 AM – 6:00 PM IST', 'Mon–Sat, 9:00 AM – 5:00 PM IST']);
});

it('the FAQ answer follows the date without a reload of the server', () => {
  const answer = () => ALL_FAQS.find((f) => f.id === 'contact-us')!.answer;
  jest.useFakeTimers().setSystemTime(dec);
  expect(answer()).toContain('10 AM to 6 PM');
  jest.setSystemTime(jan);
  expect(answer()).toContain('9 AM to 5 PM');
});
