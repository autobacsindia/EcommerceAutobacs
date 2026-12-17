import { orderUpdatesEmailTo, emailUpdatesOptedOut, orderUpdatesEmailFields } from '../../../utils/orderUpdatesEmail.js';

describe('orderUpdatesEmailTo — who gets an order email', () => {
  const user = { email: 'login@example.com' };
  it.each([
    ['an older order (no choice stored): the account email', {}, user, 'login@example.com'],
    ['email ticked, no other address: the account email', { emailUpdatesOptIn: true }, user, 'login@example.com'],
    ['a different address typed: that address', { emailUpdatesOptIn: true, updatesEmail: 'orders@example.com' }, user, 'orders@example.com'],
    ['email unticked: nobody', { emailUpdatesOptIn: false, updatesEmail: 'orders@example.com' }, user, null],
    ['a guest order: the guest email', { guestEmail: 'guest@example.com' }, null, 'guest@example.com'],
    ['nothing at all: nobody', {}, null, null],
  ])('%s', (_label, order, u, expected) => {
    expect(orderUpdatesEmailTo(order, u)).toBe(expected);
  });
  it('no order → null', () => expect(orderUpdatesEmailTo(null, user)).toBeNull());
  it('opted out only on an explicit false', () => {
    expect(emailUpdatesOptedOut({ emailUpdatesOptIn: false })).toBe(true);
    expect(emailUpdatesOptedOut({})).toBe(false);
    expect(emailUpdatesOptedOut({ emailUpdatesOptIn: true })).toBe(false);
  });
});

describe('orderUpdatesEmailFields — what a checkout order stores', () => {
  it('stores nothing when the field is missing or not a boolean (phone app, older checkout)', () => {
    expect(orderUpdatesEmailFields({}, 'a@b.co')).toEqual({});
    expect(orderUpdatesEmailFields({ emailUpdatesOptIn: 'yes', updatesEmail: 'x@y.co' }, 'a@b.co')).toEqual({});
  });
  it('keeps a different address, lowercased and trimmed', () => {
    expect(orderUpdatesEmailFields({ emailUpdatesOptIn: true, updatesEmail: '  Orders@Example.COM ' }, 'login@example.com'))
      .toEqual({ emailUpdatesOptIn: true, updatesEmail: 'orders@example.com' });
  });
  it('does not store a copy of the login email', () => {
    expect(orderUpdatesEmailFields({ emailUpdatesOptIn: true, updatesEmail: 'LOGIN@example.com' }, 'login@example.com'))
      .toEqual({ emailUpdatesOptIn: true });
  });
  it('blank address with email ticked → the account email', () => {
    expect(orderUpdatesEmailFields({ emailUpdatesOptIn: true, updatesEmail: '   ' }, 'login@example.com')).toEqual({ emailUpdatesOptIn: true });
  });
  it.each(['nope', 'a@b', 'a b@c.com', `${'x'.repeat(250)}@b.co`])('refuses %s', (bad) => {
    expect(() => orderUpdatesEmailFields({ emailUpdatesOptIn: true, updatesEmail: bad }, 'l@x.co')).toThrow(/valid email/);
  });
  it('email off + WhatsApp on is fine', () => {
    expect(orderUpdatesEmailFields({ emailUpdatesOptIn: false, whatsappOptIn: true }, 'l@x.co')).toEqual({ emailUpdatesOptIn: false });
  });
  it('both off is refused with a 400', () => {
    try {
      orderUpdatesEmailFields({ emailUpdatesOptIn: false, whatsappOptIn: false }, 'l@x.co');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.statusCode).toBe(400);
      expect(err.message).toMatch(/WhatsApp or email/);
    }
  });
  it('a malformed address is ignored when email is unticked', () => {
    expect(orderUpdatesEmailFields({ emailUpdatesOptIn: false, updatesEmail: 'junk', whatsappOptIn: true }, 'l@x.co')).toEqual({ emailUpdatesOptIn: false });
  });
});
