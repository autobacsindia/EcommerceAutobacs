import { isHomePath, normalizeRoutePath } from './routePath';

describe('normalizeRoutePath / isHomePath', () => {
  it.each([
    ['/', '/'], ['', '/'], [null, '/'], [undefined, '/'],
    ['/index', '/'], ['/index/', '/'], // Vercel's ISR render of the home page
    ['/cart/', '/cart'], ['/products/x', '/products/x'], ['/indexes', '/indexes'], ['/index/x', '/index/x'],
  ])('%p → %p', (input, want) => {
    expect(normalizeRoutePath(input as string | null | undefined)).toBe(want);
    expect(isHomePath(input as string | null | undefined)).toBe(want === '/');
  });
});
