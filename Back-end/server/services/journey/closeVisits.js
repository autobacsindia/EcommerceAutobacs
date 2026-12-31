/**
 * The every-minute job: visits quiet for 30 minutes are folded into one document each.
 * Safe to run twice or to die half-way: a visit is removed from Redis only after it is
 * saved, and saving it again replaces the same document.
 */
import { CLOSE_BATCH, PAYMENT_WAIT_MS, VISIT_IDLE_MS } from '../../config/journey.js';
import journeyVisitRepository from '../../repositories/journeyVisitRepository.js';
import { foldVisit } from './foldVisit.js';
import * as store from './journeyStore.js';

const PAID = new Set(['paid', 'refunded']);
const RECHECK_MS = 10 * 60 * 1000;

const orderIdsOf = (events) => [...new Set(events.map((e) => e.o).filter(Boolean))];

/** The order that decides the visit: a paid one if there is one. Null when none is real. */
function orderFor(visit, ids, statuses, ownerOf) {
  // Paid for in a later visit: here it is an order that was not paid.
  const known = ids.filter((id) => statuses.has(id))
    .map((id) => (ownerOf.get(id) === visit ? statuses.get(id) : 'expired'));
  if (!known.length) return null;
  return { paid: known.some((s) => PAID.has(s)), pending: known.includes('pending') };
}

export async function closeVisits({ now = Date.now(), limit = CLOSE_BATCH } = {}) {
  const due = await store.dueVisits(limit, now);
  const open = [];
  for (const visit of due) {
    try {
      const { events, meta } = await store.read(visit);
      if (events.length) open.push({ visit, events, meta });
      else await store.dropMarker(visit);
    } catch (err) {
      // One unreadable visit must not hold up the rest.
      console.error('[journey] visit skipped:', err?.message);
      await store.lookAgainAt(visit, now + RECHECK_MS);
    }
  }

  const orderIds = [...new Set(open.flatMap(({ events }) => orderIdsOf(events)))];
  const [statuses, owners] = await Promise.all([journeyVisitRepository.paymentStatusOf(orderIds), store.ownersOf(orderIds)]);
  const ownerOf = new Map(orderIds.map((id, i) => [id, owners[i]]));
  const ready = [];
  let waiting = 0;
  for (const item of open) {
    const order = orderFor(item.visit, orderIdsOf(item.events), statuses, ownerOf);
    const lastSeen = Number(item.meta.seen) || 0;
    // Payment confirmed by the bank can arrive after the shopper has gone.
    if (order?.pending && !order.paid && now - lastSeen < PAYMENT_WAIT_MS) {
      await store.lookAgainAt(item.visit, Math.max(now + RECHECK_MS, lastSeen + VISIT_IDLE_MS));
      waiting += 1;
      continue;
    }
    const doc = foldVisit({ ...item, order });
    if (doc) ready.push({ doc, seen: item.meta.seen });
  }

  await journeyVisitRepository.saveMany(ready.map(({ doc }) => doc));
  for (const { doc, seen } of ready) await store.forget(doc._id, seen);
  return { saved: ready.length, waiting };
}
