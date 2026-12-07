jest.mock('expo-constants', () => ({ expoConfig: { extra: { webUrl: 'https://autobacsindia.com' } } }));

// eslint-disable-next-line import/first
import { forgotPasswordUrl, webBase } from '../src/lib/webLinks';

describe('links to the website', () => {
  test('reads the address from app.json and drops a trailing slash', () => {
    expect(webBase()).toBe('https://autobacsindia.com');
    expect(webBase('https://autobacsindia.com///')).toBe('https://autobacsindia.com');
  });

  test('refuses anything that is not a plain https host', () => {
    for (const bad of ['', null, 42, 'http://autobacsindia.com', 'autobacsindia.com', 'https://a.com/path', 'https://a.com x', 'javascript:alert(1)']) {
      expect(webBase(bad)).toBe('');
    }
  });

  test('forgot password goes to the website reset page, or nowhere when unset', () => {
    expect(forgotPasswordUrl()).toBe('https://autobacsindia.com/forgot-password');
    expect(forgotPasswordUrl('')).toBeNull();
  });

  test('app.json carries the website address', () => {
    const cfg = require('../app.json');
    expect(webBase(cfg.expo.extra.webUrl)).toBe('https://autobacsindia.com');
  });
});
