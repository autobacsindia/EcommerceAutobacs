/**
 * What the target card says. The server does the counting; these are the words.
 */
import apiClient from '@/lib/api-client';
import { leftText, progressOf, streakText, weekdayOf, noteCallTap } from './salesActivity';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { post: jest.fn() } }));

it('progress is capped between 0 and 1', () => {
  expect(progressOf(25, 50)).toBe(0.5);
  expect(progressOf(80, 50)).toBe(1);
  expect(progressOf(-1, 50)).toBe(0);
  expect(progressOf(5, 0)).toBe(0);
});

it('says how many are left, or that the target is done', () => {
  expect(leftText({ followUps: 32, target: 50, left: 18 })).toBe('18 left to reach 50');
  expect(leftText({ followUps: 50, target: 50, left: 0 })).toBe('Target done for today');
  expect(leftText({ followUps: 57, target: 50, left: 0 })).toBe('Target done, 7 extra');
});

it('streak wording', () => {
  expect(streakText(0, false)).toMatch(/No streak yet/);
  expect(streakText(1, false)).toBe('1 workday in a row at the target');
  expect(streakText(5, false)).toBe('5 workdays in a row at the target');
  expect(streakText(60, true)).toBe('60+ workdays in a row at the target');
});

it('weekday of an India day', () => {
  expect(weekdayOf('2026-12-17')).toBe('Thu');
  expect(weekdayOf('2026-12-13')).toBe('Sun');
});

it('a call tap is sent with the source and id only, and a failure never throws', async () => {
  const post = apiClient.post as jest.Mock;
  post.mockResolvedValueOnce({ counted: true });
  const done = jest.fn();
  noteCallTap('lead', 'L1', done);
  expect(post).toHaveBeenCalledWith('/staff/sales-activity/calls', { source: 'lead', id: 'L1' });
  await Promise.resolve(); await Promise.resolve();
  expect(done).toHaveBeenCalled();
  post.mockRejectedValueOnce(new Error('offline'));
  expect(() => noteCallTap('whatsapp', '+919876543210')).not.toThrow();
});

describe('report ranges', () => {
  const { istToday, addDays, rangeOf, rangeProblem, minutesText } = jest.requireActual('./salesActivity');
  const at = new Date('2026-12-17T20:00:00Z'); // 01:30 on the 18th in India
  it('uses the India day, not the computer clock', () => expect(istToday(at)).toBe('2026-12-18'));
  it('presets', () => {
    expect(rangeOf('yesterday', at)).toEqual({ from: '2026-12-17', to: '2026-12-17' });
    expect(rangeOf('week', at)).toEqual({ from: '2026-12-12', to: '2026-12-18' });
    expect(rangeOf('month', at)).toEqual({ from: '2026-12-01', to: '2026-12-18' });
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('range problems', () => {
    expect(rangeProblem('2026-12-01', '2026-12-31')).toBe('');
    expect(rangeProblem('2026-12-31', '2026-12-01')).toMatch(/after/);
    expect(rangeProblem('2026-01-01', '2026-12-31')).toMatch(/at most 92/);
    expect(rangeProblem('', '2026-12-01')).toMatch(/both/);
  });
  it('minutes', () => {
    expect(minutesText(null)).toBe('—');
    expect(minutesText(35)).toBe('35 min');
    expect(minutesText(125)).toBe('2 h 05 min');
  });
});
