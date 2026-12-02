/**
 * newClientId must work in a binary without expo-crypto's native half (Expo Go
 * on some phones): it falls back instead of throwing, and every path yields an
 * id inside the server's 8–64 [A-Za-z0-9_-] rule.
 */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SERVER_RULE = /^[A-Za-z0-9_-]{8,64}$/;

describe('newClientId', () => {
  afterEach(() => jest.resetModules());

  it('falls back to a v4 id when ExpoCrypto is missing', () => {
    jest.doMock('../src/lib/nativeModule', () => ({ hasNativeModule: () => false }));
    const { newClientId } = require('../src/lib/ids');
    const a = newClientId();
    const b = newClientId();
    expect(a).toMatch(UUID_V4);
    expect(a).toMatch(SERVER_RULE);
    expect(a).not.toBe(b);
  });

  it('jsUuidV4 is a valid, unique v4 id', () => {
    const { jsUuidV4 } = require('../src/lib/ids');
    const ids = new Set(Array.from({ length: 200 }, () => jsUuidV4()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(UUID_V4);
  });
});
