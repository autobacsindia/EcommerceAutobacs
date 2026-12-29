/**
 * One money form's sender (no React here, so it is tested on its own).
 *   - nothing is sent while a send is still going, even for two taps in one frame;
 *   - the same id goes with every try until the server says it is saved, so a retry
 *     after a lost answer is stored once (the server matches the id);
 *   - after a save the next one gets a new id.
 */
export type MoneySender = {
  readonly id: string;
  readonly going: boolean;
  /** false: one is already going, so do not send. */
  start(): boolean;
  end(saved: boolean): void;
};

export function createMoneySender(newId: () => string): MoneySender {
  let id = newId();
  let going = false;
  return {
    get id() { return id; },
    get going() { return going; },
    start() {
      if (going) return false;
      going = true;
      return true;
    },
    end(saved) {
      going = false;
      if (saved) id = newId();
    },
  };
}

/** The server refused because the record changed since this screen read it (or someone else acted first). */
export const changedMeanwhile = (e: unknown): boolean => (e as { status?: number } | null)?.status === 409;
