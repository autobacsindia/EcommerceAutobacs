/**
 * "Ships from … / Ships to …" as the SERVER worded it (Back-end utils/shipsFrom.js), the
 * same words as the website, emails and WhatsApp. City only, never a supplier. The server
 * sends nothing while the feature is switched off, and then the app shows nothing: the
 * switch needs no app update.
 * Pure: no React Native imports, so it runs under `node --test`.
 */
export interface ShipsFromInfo {
  from: string;
  to: string;
  note: string;
  /** Which item leaves from where, only when it is not the same for every item. */
  items: { itemId: string; from: string }[];
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Read it safely; anything malformed means "show nothing". */
export function parseShipsFrom(raw: unknown): ShipsFromInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const from = str(r.from);
  if (!from) return null;
  const items = (Array.isArray(r.items) ? r.items : [])
    .map((i) => ({ itemId: str((i as Record<string, unknown> | null)?.itemId), from: str((i as Record<string, unknown> | null)?.from) }))
    .filter((i) => i.itemId && i.from);
  return { from, to: str(r.to), note: str(r.note), items };
}
