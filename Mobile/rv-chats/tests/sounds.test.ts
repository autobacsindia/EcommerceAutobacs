import { MESSAGE_GAP_MS, shouldPlay } from '../src/settings/sounds';

describe('shouldPlay', () => {
  const base = { inCall: false, now: 10_000, lastMessageAt: -Infinity };
  it('plays when sounds are on', () => {
    expect(shouldPlay('sent', { sounds: true }, base)).toBe(true);
    expect(shouldPlay('message', { sounds: true }, base)).toBe(true);
  });
  it('is silent when sounds are off', () => {
    expect(shouldPlay('sent', { sounds: false }, base)).toBe(false);
  });
  it('is silent during a call', () => {
    expect(shouldPlay('message', { sounds: true }, { ...base, inCall: true })).toBe(false);
  });
  it('a burst of messages dings once', () => {
    expect(shouldPlay('message', { sounds: true }, { ...base, lastMessageAt: base.now - MESSAGE_GAP_MS + 1 })).toBe(false);
    expect(shouldPlay('message', { sounds: true }, { ...base, lastMessageAt: base.now - MESSAGE_GAP_MS })).toBe(true);
    // the "sent" pop is not rate-limited by incoming messages
    expect(shouldPlay('sent', { sounds: true }, { ...base, lastMessageAt: base.now })).toBe(true);
  });
});
