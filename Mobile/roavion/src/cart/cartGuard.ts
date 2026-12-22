/**
 * Which server answer may become the cart on screen.
 *
 * Cart reads (launch, cart tab, after sign-in) and writes (add, quantity, coupon)
 * overlap, and answers can arrive out of order on a slow phone network. Without
 * this, a read sent before "Add to cart" could land after it and put the old cart
 * back: the new item vanished until the next refresh.
 *
 *   - a read counts only if no write began or was running while it was out, and no
 *     newer read has already been shown;
 *   - a write counts unless a later write has already been shown.
 *
 * Pure, so it is unit-tested.
 */
export function createCartGuard() {
  let writes = 0;
  let running = 0;
  let shownWrite = 0;
  let reads = 0;
  let shownRead = 0;

  return {
    /** Call before a read; the result says whether its answer may be used. */
    startRead(): () => boolean {
      const read = ++reads;
      const writesAtStart = writes;
      const wasRunning = running > 0;
      return () => {
        if (wasRunning || writes !== writesAtStart || read < shownRead) return false;
        shownRead = read;
        return true;
      };
    },
    /** Call before a write; `done` must be called once when it ends, either way. */
    startWrite(): { accept: () => boolean; done: () => void } {
      const write = ++writes;
      running += 1;
      return {
        accept: () => {
          if (write < shownWrite) return false;
          shownWrite = write;
          return true;
        },
        done: () => { running -= 1; },
      };
    },
    /** The cart was emptied on purpose (sign-out): nothing already on its way may refill it. */
    reset(): void {
      writes += 1;
      shownWrite = writes;
    },
  };
}
