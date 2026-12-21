import { isHttpsSubdomainOf } from '../utils/corsOrigins.js';

const SITE = 'https://autobacsindia.com';

it.each([
  ['https://www.autobacsindia.com', true],
  ['https://a.b.autobacsindia.com', true],
  // Live until 2026-12-21: any scheme passed.
  ['http://www.autobacsindia.com', false],
  ['ftp://www.autobacsindia.com', false],
  ['https://www.autobacsindia.com:8443', false],
  ['https://evilautobacsindia.com', false],
  ['https://autobacsindia.com.evil.test', false],
  ['https://evil.test/.autobacsindia.com', false],
  ['null', false],
])('%s → %s', (origin, allowed) => {
  expect(isHttpsSubdomainOf(origin, SITE)).toBe(allowed);
});

it('allows nothing when the site address is not set or is broken', () => {
  expect(isHttpsSubdomainOf('https://www.autobacsindia.com', undefined)).toBe(false);
  expect(isHttpsSubdomainOf('https://www.autobacsindia.com', 'autobacsindia')).toBe(false);
});
