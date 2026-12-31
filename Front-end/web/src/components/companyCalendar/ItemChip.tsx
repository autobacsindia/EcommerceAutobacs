import type { MouseEvent, PointerEvent } from 'react';
import { formatDueTime } from '@/components/tasks/types';
import { allDayOn, isWaiting, itemTime, lookOf, spoken, type FeedItem } from './types';

export type OpenItem = (i: FeedItem, at: DOMRect) => void;
export type GrabItem = (e: PointerEvent, i: FeedItem) => void;
type Props = { item: FeedItem; onOpen: OpenItem };
export const placeOf = (e: MouseEvent<HTMLElement>) => e.currentTarget.getBoundingClientRect();
/** Struck through: finished, or the viewer said they are not coming. */
export const isDone = (i: FeedItem) => (i.kind === 'company' ? i.reply === 'no' : i.kind !== 'hr' && i.done);
const isLate = (i: FeedItem) => i.kind !== 'company' && i.kind !== 'hr' && i.late && !i.done;
const hint = (i: FeedItem) => [`${lookOf(i).one}: ${i.title}`, itemTime(i)].filter(Boolean).join(' · ');

/** One line in the month or the all-day row. A whole day is a filled bar; a time is a dot, the time and the title. */
export function Chip({ item, onOpen, onGrab, before = false, after = false, ghost = false }: Props & { onGrab?: GrabItem; before?: boolean; after?: boolean; /** Being dragged: its old place. */ ghost?: boolean }) {
  const look = lookOf(item);
  const solid = allDayOn(item);
  return (
    <button type="button" data-item={item.key} onClick={(e) => onOpen(item, placeOf(e))} onPointerDown={onGrab && ((e) => onGrab(e, item))} title={hint(item)} aria-label={spoken(item)}
      style={solid ? { background: look.main, color: '#ffffff' } : undefined}
      className={`flex h-5 w-full min-w-0 items-center gap-1 rounded px-1 text-left text-xs leading-5 sm:px-1.5 ${solid ? 'font-medium hover:brightness-95' : 'text-gray-900 hover:bg-gray-200'} ${before ? 'rounded-l-none' : ''} ${after ? 'rounded-r-none' : ''} ${ghost ? 'opacity-40' : ''} ${isDone(item) ? 'line-through opacity-60' : ''}`}>
      {solid ? <look.icon aria-hidden className="hidden h-3 w-3 shrink-0 sm:block" /> : <span aria-hidden className="h-2 w-2 shrink-0 rounded-full ring-1 ring-[rgb(255_255_255/0.5)]" style={isWaiting(item) ? { boxShadow: `inset 0 0 0 2px ${look.main}` } : { background: look.main }} />}
      <span className="truncate">{isLate(item) && <b className="mr-1">!</b>}{item.time && !before && <span className="mr-1 hidden sm:inline">{formatDueTime(item.time)}</span>}{item.title}</span>
    </button>
  );
}

/** A day as a list: the schedule and the "+N more" window. */
export function ItemList({ items, onOpen, empty = 'Nothing on this day.' }: { items: FeedItem[]; onOpen: OpenItem; empty?: string }) {
  if (!items.length) return <p className="px-2 py-1.5 text-sm text-gray-600">{empty}</p>;
  return (
    <ul>
      {items.map((i) => {
        const look = lookOf(i);
        const when = <>{isLate(i) && <b className="text-red-700">Late · </b>}{itemTime(i) || 'All day'}</>;
        return (
          <li key={i.key}>
            <button type="button" onClick={(e) => onOpen(i, placeOf(e))} aria-label={spoken(i)} className="flex min-h-10 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-gray-100">
              <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[#ffffff]" style={{ background: look.main }}><look.icon className="h-3.5 w-3.5" /></span>
              <span className="hidden w-36 shrink-0 text-sm text-gray-600 sm:block">{when}</span>
              <span className="min-w-0">
                <span className={`block break-words text-sm font-medium text-gray-900 ${isDone(i) ? 'line-through opacity-60' : ''}`}>{i.title}</span>
                <span className="block text-xs text-gray-600 sm:hidden">{when}</span>
                {i.kind === 'company' && i.location && <span className="block truncate text-xs text-gray-600">{i.location}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
