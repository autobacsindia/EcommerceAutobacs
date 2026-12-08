import { createTokenGate } from '../src/push/tokenGate';

describe('device-token gate (stops the register → event → register loop)', () => {
  test('the first token passes once; the same token again never does', () => {
    const gate = createTokenGate();
    expect(gate.changed('fcm-1')).toBe(true);
    for (let i = 0; i < 100; i += 1) expect(gate.changed('fcm-1')).toBe(false);
  });

  test('a token we read ourselves does not count as new when its event arrives', () => {
    const gate = createTokenGate();
    gate.note('fcm-1');
    expect(gate.changed('fcm-1')).toBe(false);
  });

  test('a genuinely rotated token passes, once', () => {
    const gate = createTokenGate();
    gate.note('fcm-1');
    expect(gate.changed('fcm-2')).toBe(true);
    expect(gate.changed('fcm-2')).toBe(false);
    expect(gate.changed('fcm-1')).toBe(true); // rotated back is still a change
  });

  test('junk is never a new token and does not forget the real one', () => {
    const gate = createTokenGate();
    gate.note('fcm-1');
    for (const junk of [null, undefined, '', 42, {}, []]) {
      expect(gate.changed(junk)).toBe(false);
      gate.note(junk);
    }
    expect(gate.changed('fcm-1')).toBe(false);
  });

  // The library behaviour that caused the flood: every read of the token fires the event.
  test('a listener behind the gate registers once, however often the read re-fires the event', () => {
    const gate = createTokenGate();
    let registrations = 0;
    let events = 0;
    const listeners: ((t: { data: string }) => void)[] = [];
    const readToken = () => {
      const token = { data: 'fcm-1' };
      // What the library does: hand back the token, then fire the event.
      if (events < 500) {
        events += 1;
        listeners.forEach((fn) => fn(token));
      }
      return token;
    };
    const register = (known?: { data: string }) => {
      const device = known ?? readToken();
      gate.note(device.data);
      registrations += 1;
    };
    listeners.push((t) => {
      if (gate.changed(t.data)) register(t);
    });

    register(); // the launch registration
    expect(registrations).toBeLessThanOrEqual(2);
    expect(events).toBe(1);
  });
});
