import { relativeTime, avatarColour, AVATAR_COLOURS, initial, formatCount } from './reviewFormat';
import { toReviewSummary, MIN_SUMMARY_REVIEWS } from './storeData';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86400000).toISOString();

describe('relativeTime', () => {
  it.each([
    [0, 'today'], [1, 'yesterday'], [3, '3 days ago'], [7, 'a week ago'], [15, '2 weeks ago'],
    [29, '4 weeks ago'], [30, 'a month ago'], [95, '3 months ago'], [365, 'a year ago'], [800, '2 years ago'],
  ])('%i days → %s', (days, words) => {
    expect(relativeTime(ago(days), NOW)).toBe(words);
  });

  it('gives nothing for a missing or broken date', () => {
    expect(relativeTime(undefined, NOW)).toBeNull();
    expect(relativeTime('not a date', NOW)).toBeNull();
  });

  it('reads a future date (clock skew) as today, never "in 3 days"', () => {
    expect(relativeTime(ago(-3), NOW)).toBe('today');
  });
});

describe('avatar helpers', () => {
  it('gives the same name the same colour, from the readable palette', () => {
    expect(avatarColour('Anshad')).toBe(avatarColour(' anshad '));
    expect(AVATAR_COLOURS).toContain(avatarColour('T Chaudhary'));
  });
  it('initial falls back to ?', () => {
    expect(initial('kp vajramunie')).toBe('K');
    expect(initial('  ')).toBe('?');
  });
  it('formats counts the Indian way', () => {
    expect(formatCount(123456)).toBe('1,23,456');
  });
});

describe('toReviewSummary', () => {
  it('rounds the average to one decimal', () => {
    expect(toReviewSummary({ average: 4.8667, count: 120 })).toEqual({ average: 4.9, count: 120 });
  });
  it("shows the score for today's 9 reviews (owner, 13 Dec)", () => {
    expect(toReviewSummary({ average: 5, count: 9 })).toEqual({ average: 5, count: 9 });
  });

  it(`hides the score below ${MIN_SUMMARY_REVIEWS} reviews, so "5.0 from 2" never shows`, () => {
    expect(toReviewSummary({ average: 5, count: MIN_SUMMARY_REVIEWS - 1 })).toBeNull();
    expect(toReviewSummary({ average: 5, count: MIN_SUMMARY_REVIEWS })).not.toBeNull();
  });
  it('rejects missing or impossible values', () => {
    expect(toReviewSummary(null)).toBeNull();
    expect(toReviewSummary(undefined)).toBeNull();
    expect(toReviewSummary({ average: 7, count: 100 })).toBeNull();
    expect(toReviewSummary({ count: 100 })).toBeNull();
  });
});
