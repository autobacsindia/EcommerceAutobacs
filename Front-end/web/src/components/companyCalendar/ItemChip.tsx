import { formatDueTime } from '@/components/tasks/types';
import { allDayOn, itemTime, lookOf, spoken, type FeedItem } from './types';

type Props = { item: FeedItem; onOpen: (i: FeedItem) => void };
const isDone = (i: FeedItem) => i.kind !== 'company' && i.kind !== 'hr' && i.done;
const isLate = (i: FeedItem) => i.kind !== 'company' && i.kind !== 'hr' && i.late && !i.done;

/** One line in a month cell or the all-day row. Colour, and an icon so colour is never the only sign. */
export function Chip({ item, onOpen }: Props) {
  const look = lookOf(item);
  const solid = allDayOn(item);
  return (
    <button type="button" onClick={() => onOpen(item)} title={[`${look.one}: ${item.title}`, itemTime(item)].filter(Boolean).join(' · ')} aria-label={spoken(item)}
      style={solid ? { background: look.main, color: '#ffffff' } : { background: look.soft, color: look.ink }}
      className={`flex w-full min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-left text-xs font-medium hover:brightness-95 ${isDone(item) ? 'line-through opacity-60' : ''}`}>
      <look.icon aria-hidden className="h-3 w-3 shrink-0" />
      <span className="truncate">{isLate(item) && <b className="mr-1">!</b>}{!solid && <b className="mr-1">{formatDueTime(item.time)}</b>}{item.title}</span>
    </button>
  );
}

/** A day as a list: phones, the "+N more" pop-up, and the week on a phone. */
export function ItemList({ items, onOpen, empty = 'Nothing on this day.' }: { items: FeedItem[]; onOpen: (i: FeedItem) => void; empty?: string }) {
  if (!items.length) return <p className="rounded-xl border border-dashed border-gray-300 px-4 py-5 text-center text-sm text-gray-600">{empty}</p>;
  return (
    <ul className="space-y-2">
      {items.map((i) => {
        const look = lookOf(i);
        return (
          <li key={i.key}>
            <button type="button" onClick={() => onOpen(i)} aria-label={spoken(i)} style={{ borderLeftColor: look.main }}
              className="flex w-full items-start gap-3 rounded-xl border border-l-4 border-gray-200 bg-white px-3 py-2.5 text-left hover:bg-gray-50">
              <span aria-hidden className="mt-0.5 rounded-lg p-1.5" style={{ background: look.soft, color: look.ink }}><look.icon className="h-4 w-4" /></span>
              <span className="min-w-0">
                <span className={`block break-words text-sm font-semibold text-gray-900 ${isDone(i) ? 'line-through opacity-60' : ''}`}>{i.title}</span>
                <span className="block text-xs text-gray-600">{isLate(i) && <b className="text-red-700">Late · </b>}{[itemTime(i), look.one, i.kind === 'company' ? i.audience.label : ''].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
