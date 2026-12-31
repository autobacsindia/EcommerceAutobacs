import { cleanEvent, cleanText, cleanUrl, isPrivateLinkPath } from './trackingPrivacy';

const SITE = 'https://shop.example';

describe('cleanUrl', () => {
  it('drops everything in the query except where the visit came from and what was searched', () => {
    expect(cleanUrl(`${SITE}/reset-password?token=abc123secret`)).toBe(`${SITE}/reset-password`);
    expect(cleanUrl(`${SITE}/forgot-password?email=a@b.com`)).toBe(`${SITE}/forgot-password`);
    expect(cleanUrl(`${SITE}/products?utm_source=ig&gclid=G1&x=1&q=alloy+wheels#top`)).toBe(
      `${SITE}/products?utm_source=ig&gclid=G1&q=alloy+wheels`,
    );
  });
  it('removes contact details typed into a kept parameter', () => {
    expect(decodeURIComponent(cleanUrl('/products/search?q=98954 13505'))).toBe('/products/search?q=[number]');
  });
  it('drops a private value that is part of the path', () => {
    expect(cleanUrl(`${SITE}/rate/s3cr3t-value`)).toBe(`${SITE}/rate`);
  });
  it('gives nothing for something that is not an address', () => {
    expect(cleanUrl('http://')).toBe('');
  });
});

describe('cleanText', () => {
  it('keeps ordinary searches, including part numbers and years', () => {
    for (const q of ['toyota hilux 2026', '265/65 R17', 'bmw e46 m3', 'part 1234567']) expect(cleanText(q)).toBe(q);
  });
  it('removes emails and phone numbers', () => {
    expect(cleanText('call +91 98765 43210 or me@x.in')).toBe('call [number] or [email]');
  });
});

describe('cleanEvent', () => {
  it('cleans every address PostHog adds by itself, wherever it sits', () => {
    const bad = `${SITE}/reset-password?token=abc123secret`;
    const event = {
      properties: {
        $current_url: bad, $referrer: bad, $session_entry_url: bad, $pathname: '/rate/abc123secret',
        $elements_chain: `a:attr__href="/reset-password?token=abc123secret"nth-child="1"`,
        $set_once: { $initial_current_url: bad }, value: 10, query: 'wheels',
      },
      $set: { $current_url: bad },
      $set_once: { $initial_referrer: bad },
    };
    const text = JSON.stringify(cleanEvent(event));
    expect(text).not.toContain('abc123secret');
    expect(event.properties.value).toBe(10);
    expect(event.properties.query).toBe('wheels');
  });
  it('passes a dropped event through', () => expect(cleanEvent(null)).toBeNull());
});

it('knows the pages opened from a private link', () => {
  expect(isPrivateLinkPath('/verify-email')).toBe(true);
  expect(isPrivateLinkPath('/rate/x')).toBe(true);
  expect(isPrivateLinkPath('/rates')).toBe(false);
  expect(isPrivateLinkPath('/products')).toBe(false);
});
