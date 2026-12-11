/**
 * These private pages showed the home page's title in the browser tab. Each now
 * names itself and stays noindex (robots.ts also disallows them).
 */
import { metadata as forgot } from './forgot-password/layout';
import { metadata as reset } from './reset-password/layout';
import { metadata as verify } from './verify-email/layout';
import { metadata as support } from './support/layout';
import { metadata as claim } from './claim-order/layout';

describe('private page titles', () => {
  it.each([
    ['forgot-password', forgot, 'Forgot password'],
    ['reset-password', reset, 'Reset password'],
    ['verify-email', verify, 'Verify your email'],
    ['support', support, 'My support requests'],
    ['claim-order', claim, 'Claim your order'],
  ])('/%s has its own title and is noindex', (_path, meta, title) => {
    expect(meta.title).toBe(title);
    expect(meta.robots).toEqual({ index: false, follow: true });
  });
});
