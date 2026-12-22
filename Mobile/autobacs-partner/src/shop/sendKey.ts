/**
 * The key that makes "Send order" safe to repeat. Pure; tests/shop.test.ts.
 *
 * One order = one key. It is made at the first tap and saved on the phone BEFORE
 * anything is sent, and dropped only when the server has answered with a quote. So
 * a lost answer, a second tap or a restart of the app all repeat the same key, and
 * the server gives back the order it already has instead of making another.
 *
 * A refusal ("your cart is empty") keeps the key too: an earlier try with it may
 * still be on its way. `unsure` only decides whether the buyer is told that an
 * order got no answer.
 */
export type KeyStore = { get(): string | null; set(value: string): void };
export type Waiting = { key: string; account: string; unsure: boolean };

export function parseWaiting(raw: string | null): Waiting | null {
  try {
    const v = JSON.parse(raw ?? '') as Partial<Waiting> | null;
    return v && typeof v.key === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v.key) && typeof v.account === 'string' ? { key: v.key, account: v.account, unsure: v.unsure !== false } : null;
  } catch {
    return null;
  }
}

export function sendKeys(store: KeyStore, newKey: () => string) {
  // What this run of the app knows wins over the phone's storage, which may refuse to save.
  let memory: Waiting | null | undefined;
  const read = () => {
    if (memory === undefined) {
      try { memory = parseWaiting(store.get()); } catch { memory = null; }
    }
    return memory;
  };
  const write = (w: Waiting | null) => {
    memory = w;
    try { store.set(w ? JSON.stringify(w) : ''); } catch { /* the key still holds until the app closes */ }
  };
  return {
    /** A try from before that never got its answer. */
    waiting: (account: string) => {
      const w = read();
      return !!w && w.account === account && w.unsure;
    },
    /** The key to send with now. */
    take(account: string): string {
      const w = read();
      const key = w && w.account === account ? w.key : newKey();
      write({ key, account, unsure: true });
      return key;
    },
    /** The server said no, and we know no earlier try got through. The key stays. */
    refused(key: string) {
      const w = read();
      if (w?.key === key) write({ ...w, unsure: false });
    },
    /** The server answered with a quote: the next order gets a new key. */
    done(key: string) {
      if (read()?.key === key) write(null);
    },
  };
}

/**
 * The server answered. `earlier` = it gave back an order sent before, and what is in
 * the cart now was not part of it, so the buyer must be told it is not sent yet.
 */
export const sendResult = (replayed: boolean, linesLeft: number): 'sent' | 'earlier' => (replayed && linesLeft > 0 ? 'earlier' : 'sent');
