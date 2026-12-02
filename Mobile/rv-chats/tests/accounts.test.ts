/** Several accounts on one phone: the saved list, parked sessions, limits and bad data. */
import {
  cleanAccounts, forgetAccount, hasParked, listAccounts, MAX_ACCOUNTS, park, rememberAccount, setVault, unpark, type Vault,
} from '../src/auth/accounts';

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);
const C = 'c'.repeat(24);
const D = 'd'.repeat(24);
const pair = (t: string) => ({ accessToken: `acc-${t}`, refreshToken: `ref-${t}`, signedIn: true });

let mem: Map<string, string>;
let writes: number;
beforeEach(() => {
  mem = new Map();
  writes = 0;
  const v: Vault = {
    get: async (k) => mem.get(k) ?? null,
    set: async (k, val) => {
      writes += 1;
      mem.set(k, val);
    },
    del: async (k) => {
      mem.delete(k);
    },
  };
  setVault(v);
});
afterAll(() => setVault(null));

describe('saved accounts list', () => {
  it('remembers accounts in order and updates details in place', async () => {
    await rememberAccount({ userId: A, name: 'Arjun' });
    await rememberAccount({ userId: B, name: 'Priya' });
    await rememberAccount({ userId: A, name: 'Arjun K', avatarUrl: 'https://x/a.jpg' });
    expect(await listAccounts()).toEqual([
      { userId: A, name: 'Arjun K', avatarUrl: 'https://x/a.jpg' },
      { userId: B, name: 'Priya', avatarUrl: null },
    ]);
  });
  it('an empty name never overwrites a known one, and unchanged details write nothing', async () => {
    await rememberAccount({ userId: A, name: 'Arjun' });
    const before = writes;
    await rememberAccount({ userId: A, name: '' });
    expect(writes).toBe(before);
    expect((await listAccounts())[0].name).toBe('Arjun');
  });
  it(`refuses a ${MAX_ACCOUNTS + 1}th account`, async () => {
    for (const id of [A, B, C]) await rememberAccount({ userId: id, name: id[0] });
    await expect(rememberAccount({ userId: D, name: 'd' })).rejects.toThrow(String(MAX_ACCOUNTS));
    expect((await listAccounts()).map((a) => a.userId)).toEqual([A, B, C]);
  });
  it('a broken or tampered list is cleaned, not trusted', async () => {
    mem.set('rv-chats.accounts', '{not json');
    expect(await listAccounts()).toEqual([]);
    expect(cleanAccounts([{ userId: '../x' }, { userId: A, name: 5 }, { userId: A }, null, 'x'])).toEqual([
      { userId: A, name: 'Staff account', avatarUrl: null },
    ]);
  });
});

describe('parked sessions', () => {
  it('park → unpark gives the same session back, once', async () => {
    await park(A, pair('a'));
    expect(await hasParked(A)).toBe(true);
    expect(await unpark(A)).toEqual(pair('a'));
    expect(await unpark(A)).toBeNull();
    expect(await hasParked(A)).toBe(false);
  });
  it('each account keeps its own session', async () => {
    await park(A, pair('a'));
    await park(B, pair('b'));
    expect(await unpark(B)).toEqual(pair('b'));
    expect(await unpark(A)).toEqual(pair('a'));
  });
  it('an empty session or a bad id is never stored', async () => {
    await park(A, { accessToken: null, refreshToken: null, signedIn: false });
    await park('nope', pair('x'));
    expect(mem.size).toBe(0);
    expect(await unpark('nope')).toBeNull();
  });
  it('a corrupt parked session reads as none', async () => {
    mem.set(`rv-chats.acct.${A}`, 'garbage');
    expect(await unpark(A)).toBeNull();
  });
  it('forgetting an account drops it from the list and its parked session', async () => {
    await rememberAccount({ userId: A, name: 'Arjun' });
    await rememberAccount({ userId: B, name: 'Priya' });
    await park(B, pair('b'));
    expect((await forgetAccount(B)).map((a) => a.userId)).toEqual([A]);
    expect(await hasParked(B)).toBe(false);
  });
});
