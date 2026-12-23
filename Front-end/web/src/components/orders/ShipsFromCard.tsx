import { MapPin } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * "Ships from … / Ships to …" as the SERVER worded it (Back-end utils/shipsFrom.js), so
 * the website, the app, emails and WhatsApp say the same thing. City only — never a
 * supplier. The server sends nothing while the feature is switched off, or when there is
 * nothing true to say (a cancelled order), and then this shows nothing.
 */
export type ShipsFromInfo = {
  /** Orders: procurement has confirmed the city. Absent on a cart quote. */
  confirmed?: boolean;
  from: string;
  to: string;
  note: string;
  /** Which item leaves from where — only when it is not the same for every item. */
  items?: { itemId: string; from: string }[];
};

export default function ShipsFromCard({ info, itemNames, className }: {
  info: ShipsFromInfo | null | undefined;
  /** Order item id → name, for the per-item list. */
  itemNames?: Record<string, string>;
  className?: string;
}) {
  if (!info) return null;
  const rows = (info.items ?? []).filter((i) => itemNames?.[i.itemId]);
  return (
    <div className={cn('flex items-start gap-2 text-sm font-display', className)} data-testid="ships-from">
      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />
      <div className="min-w-0 space-y-1">
        <dl className="space-y-0.5">
          <div className="flex flex-wrap gap-x-1.5"><dt className="text-ink-muted">Ships from:</dt><dd className="font-semibold text-ink">{info.from}</dd></div>
          {info.to && <div className="flex flex-wrap gap-x-1.5"><dt className="text-ink-muted">Ships to:</dt><dd className="font-semibold text-ink">{info.to}</dd></div>}
        </dl>
        {rows.length > 0 && (
          <ul className="space-y-0.5 text-xs text-ink-muted">
            {rows.map((r) => <li key={r.itemId}><span className="text-ink">{itemNames![r.itemId]}</span>: {r.from}</li>)}
          </ul>
        )}
        {info.note && <p className="text-xs leading-relaxed text-ink-muted">{info.note}</p>}
      </div>
    </div>
  );
}
