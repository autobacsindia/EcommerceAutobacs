'use client';

import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  MONTH_NAMES, autoSlash, dateInWords, daysInMonth, formatDayFirst, isoDay, parseDayFirst,
  rangeProblem, splitIso, timeInWords, todayIso,
} from '@/lib/dayFirstDate';

/**
 * Date boxes that always read DAY / MONTH / YEAR, on every computer.
 *
 * A native `<input type="date">` follows the operating system's locale, so on a
 * Windows PC set to US English `08/12/2026` means 12 August — that refused a real
 * payout on 12 Dec 2026. `DateField` is a plain text box read as DD/MM/YYYY, a
 * calendar button, and the chosen day in words underneath ("8 December 2026") so a
 * swapped day and month is visible before saving.
 *
 * Drop-in for the native box: `value` and `onChange` speak the same ISO
 * `YYYY-MM-DD` (`''` while empty or not a real date), `min`/`max` are ISO days and
 * block form submission like the native ones, and `name` posts the ISO value.
 */

/* Inline icons: no icon-library import, so a test that stubs that library cannot break the box. */
const svgProps = { 'aria-hidden': true, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const CalendarDays = ({ className }: { className?: string }) => (
  <svg {...svgProps} className={className}><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
);
const ChevronLeft = ({ className }: { className?: string }) => <svg {...svgProps} className={className}><path d="m15 18-6-6 6-6" /></svg>;
const ChevronRight = ({ className }: { className?: string }) => <svg {...svgProps} className={className}><path d="m9 18 6-6-6-6" /></svg>;

type BaseProps = Omit<InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'size'>;

export type DateFieldProps = BaseProps & {
  /** `YYYY-MM-DD`, or '' when empty. Leave undefined (with `defaultValue`) for an uncontrolled box. */
  value?: string | null;
  defaultValue?: string | null;
  /** Called with `YYYY-MM-DD`, or '' when the box is empty or not a real date. */
  onChange?: (value: string) => void;
  /** Earliest / latest allowed day, `YYYY-MM-DD`. */
  min?: string;
  max?: string;
  /** Classes for the outer wrapper (the `className` styles the text box itself). */
  wrapperClassName?: string;
  /** Hide the "8 December 2026" line (e.g. when a parent shows its own words). */
  hideWords?: boolean;
  /** Internal (DateTimeField): a pasted `YYYY-MM-DDTHH:mm` hands its time here. */
  onTimePasted?: (time: string) => void;
};

const EXAMPLE = 'e.g. 08/12/2026';
const INVALID = `Not a real date. Type day/month/year, ${EXAMPLE}.`;

export function DateField({
  value, defaultValue, onChange, min, max, className = '', wrapperClassName = '', hideWords = false,
  id, name, disabled, readOnly, required, onBlur, placeholder = 'DD/MM/YYYY', onTimePasted, ...rest
}: DateFieldProps) {
  const controlled = value !== undefined;
  const autoId = useId();
  const inputId = id ?? `date-${autoId}`;
  const wordsId = `${inputId}-words`;
  const [inner, setInner] = useState(() => (controlled ? value ?? '' : defaultValue ?? ''));
  const iso = controlled ? value ?? '' : inner;
  const [text, setText] = useState(() => formatDayFirst(iso));
  const [touched, setTouched] = useState(false);
  const [open, setOpen] = useState(false);
  const lastSent = useRef(iso);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // A value changed by the parent (reset, prefill) replaces what is typed.
  useEffect(() => {
    if (iso !== lastSent.current) {
      lastSent.current = iso;
      setText(formatDayFirst(iso));
    }
  }, [iso]);

  const parsed = parseDayFirst(text);
  const problem = text.trim() === ''
    ? (required ? 'Choose a date.' : '')
    : !parsed ? INVALID : rangeProblem(parsed, min, max);

  // Block form submission on a bad date the way a native date box does.
  useEffect(() => {
    inputRef.current?.setCustomValidity(text.trim() === '' ? '' : problem);
  }, [problem, text]);

  const send = (next: string) => {
    lastSent.current = next;
    if (!controlled) setInner(next);
    if (next !== iso) onChange?.(next);
  };

  const onType = (raw: string) => {
    // A whole ISO date-time pasted in (2026-12-08T15:30): the day goes here, the time to its box.
    const stamp = onTimePasted ? /^\s*(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(raw) : null;
    if (stamp && parseDayFirst(stamp[1])) {
      onTimePasted?.(stamp[2]); // first, so the parent sends day + time together
      setText(formatDayFirst(stamp[1]));
      send(stamp[1]);
      return;
    }
    // A typed "/" right after the one we added for them is swallowed, not doubled.
    const cleaned = raw.replace(/[^\d/.\- ]/g, '').replace(/([/.\- ])[/.\- ]+/g, '$1');
    const nextText = autoSlash(cleaned, text).slice(0, 10);
    setText(nextText);
    send(parseDayFirst(nextText) ?? '');
  };

  const choose = (day: string) => {
    setText(formatDayFirst(day));
    setTouched(true);
    send(day);
    setOpen(false);
    inputRef.current?.focus();
  };

  const showError = Boolean(problem) && text.trim() !== '' && (touched || text.length >= 10);
  const words = parsed ? dateInWords(parsed) : '';
  const hasWidth = /(^|\s)(w-|min-w-|flex-1|grow)/.test(className);

  return (
    <div ref={wrapRef} className={`relative ${hasWidth ? '' : 'inline-block'} ${wrapperClassName}`}>
      <div className="relative">
        <input
          {...rest}
          ref={inputRef}
          id={inputId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder={placeholder}
          value={text}
          disabled={disabled}
          readOnly={readOnly}
          required={required}
          size={hasWidth ? undefined : 11}
          aria-invalid={showError || undefined}
          aria-describedby={[rest['aria-describedby'], hideWords && !showError ? '' : wordsId].filter(Boolean).join(' ') || undefined}
          onChange={(e) => onType(e.target.value)}
          onBlur={(e) => {
            setTouched(true);
            // `onBlur` means "the person left this date field", like a native date box,
            // whose own picker never blurs it. Focus moving to the calendar button or
            // into the open calendar is still inside the field. (22 Dec 2026: a quick-add
            // chip hid the box on blur, so the box vanished on mousedown and the
            // calendar icon could never be clicked.)
            const to = e.relatedTarget as Element | null;
            if (to && (wrapRef.current?.contains(to) || to.closest('[data-date-calendar]'))) return;
            onBlur?.(e);
          }}
          className={`${className} pr-9`}
        />
        <button
          ref={buttonRef}
          type="button"
          disabled={disabled || readOnly}
          aria-label="Open calendar"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Open calendar"
          // Keep the focus (and the caret) in the text box: pressing the icon must not
          // blur it. Safari never focuses a clicked button, so this also makes every
          // browser behave the same.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen((o) => !o)}
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-gray-500 hover:text-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-current disabled:opacity-40"
        >
          <CalendarDays className="h-4 w-4" />
        </button>
      </div>
      {name ? <input type="hidden" name={name} value={iso} /> : null}
      {(!hideWords || showError) && (
        // aria-hidden + aria-describedby: screen readers hear it as the box's
        // description, not as part of a wrapping <label>'s name.
        <output id={wordsId} aria-hidden="true" className={`mt-0.5 block text-xs ${showError ? 'text-red-600' : 'text-gray-500'}`}>
          {showError ? problem : words}
        </output>
      )}
      {open && (
        <CalendarPopup
          anchorRef={wrapRef}
          selected={parsed ?? ''}
          min={min}
          max={max}
          onPick={choose}
          onClose={(refocus) => { setOpen(false); if (refocus) buttonRef.current?.focus(); }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ calendar */

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function shiftDay(day: string, by: number): string {
  const p = splitIso(day)!;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + by));
  return isoDay(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function shiftMonth(day: string, by: number): string {
  const p = splitIso(day)!;
  const first = new Date(Date.UTC(p.year, p.month - 1 + by, 1));
  const y = first.getUTCFullYear();
  const m = first.getUTCMonth() + 1;
  return isoDay(y, m, Math.min(p.day, daysInMonth(y, m)));
}

function clampDay(day: string, min?: string, max?: string) {
  if (min && splitIso(min) && day < min.slice(0, 10)) return min.slice(0, 10);
  if (max && splitIso(max) && day > max.slice(0, 10)) return max.slice(0, 10);
  return day;
}

const POPUP_WIDTH = 288;
const POPUP_HEIGHT = 340;

/**
 * The month grid. Rendered into <body> with fixed positioning so a scrolling table,
 * a modal or an `overflow: hidden` card cannot clip it; it sits under the anchor,
 * or above it when there is no room below. Clicks inside never reach the card or
 * row underneath (React bubbles through portals).
 */
function CalendarPopup({ anchorRef, selected, min, max, onPick, onClose, onClear }: {
  anchorRef: RefObject<HTMLElement | null>;
  selected: string; min?: string; max?: string; onPick: (day: string) => void;
  /** Shown as a "Clear" button when given. */
  onClear?: () => void;
  /** `refocus` is true when the user closed it from the keyboard (Escape, Close). */
  onClose: (refocus: boolean) => void;
}) {
  const today = todayIso();
  const [focusDay, setFocusDay] = useState(() => selected || clampDay(today, min, max));
  const gridRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const p = splitIso(focusDay)!;

  useLayoutEffect(() => {
    const place = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      const below = r.bottom + 4;
      const top = below + POPUP_HEIGHT > window.innerHeight && r.top - POPUP_HEIGHT - 4 > 0 ? r.top - POPUP_HEIGHT - 4 : below;
      const left = Math.max(4, Math.min(r.left, window.innerWidth - POPUP_WIDTH - 4));
      setPos({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchorRef]);

  // Close on a press outside both the anchor and the calendar.
  useEffect(() => {
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !anchorRef.current?.contains(t)) onClose(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('touchstart', onDown); };
  }, [anchorRef, onClose]);

  useEffect(() => {
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus();
  }, [focusDay]);

  const lead = (new Date(Date.UTC(p.year, p.month - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  const count = daysInMonth(p.year, p.month);
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: count }, (_, i) => isoDay(p.year, p.month, i + 1)),
  ];
  const outside = (d: string) => Boolean(rangeProblem(d, min, max));
  const minYear = splitIso(min)?.year ?? 1940;
  const maxYear = splitIso(max)?.year ?? Number(today.slice(0, 4)) + 10;
  const years = [];
  for (let y = Math.min(minYear, p.year); y <= Math.max(maxYear, p.year); y += 1) years.push(y);

  const onKey = (e: ReactKeyboardEvent) => {
    const moves: Record<string, () => string> = {
      ArrowLeft: () => shiftDay(focusDay, -1),
      ArrowRight: () => shiftDay(focusDay, 1),
      ArrowUp: () => shiftDay(focusDay, -7),
      ArrowDown: () => shiftDay(focusDay, 7),
      PageUp: () => shiftMonth(focusDay, -1),
      PageDown: () => shiftMonth(focusDay, 1),
      Home: () => isoDay(p.year, p.month, 1),
      End: () => isoDay(p.year, p.month, count),
    };
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(true); return; }
    const move = moves[e.key];
    if (move && (e.target as HTMLElement).dataset.day) { e.preventDefault(); setFocusDay(move()); }
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={popRef}
      role="dialog"
      aria-label="Choose a date"
      // Marks the calendar as part of its field (DateField's blur) and of any form
      // that treats its pop-overs as its own (the Tasks quick add).
      data-date-calendar
      data-popover
      onKeyDown={onKey}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: POPUP_WIDTH }}
      className="z-[1000] rounded-lg border border-gray-200 bg-white p-3 text-left text-gray-900 shadow-lg"
    >
      <div className="mb-2 flex items-center gap-1">
        <button type="button" aria-label="Previous month" onClick={() => setFocusDay(shiftMonth(focusDay, -1))}
          className="rounded p-1 hover:bg-gray-100"><ChevronLeft className="h-4 w-4" /></button>
        <select aria-label="Month" value={p.month} onChange={(e) => setFocusDay(isoDay(p.year, Number(e.target.value), Math.min(p.day, daysInMonth(p.year, Number(e.target.value)))))}
          className="flex-1 rounded border border-gray-200 bg-white px-1 py-0.5 text-sm">
          {MONTH_NAMES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <select aria-label="Year" value={p.year} onChange={(e) => setFocusDay(isoDay(Number(e.target.value), p.month, Math.min(p.day, daysInMonth(Number(e.target.value), p.month))))}
          className="rounded border border-gray-200 bg-white px-1 py-0.5 text-sm">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <button type="button" aria-label="Next month" onClick={() => setFocusDay(shiftMonth(focusDay, 1))}
          className="rounded p-1 hover:bg-gray-100"><ChevronRight className="h-4 w-4" /></button>
      </div>
      <div ref={gridRef} role="grid" aria-label={`${MONTH_NAMES[p.month - 1]} ${p.year}`}>
        <div role="row" className="grid grid-cols-7 text-center text-[11px] font-medium text-gray-500">
          {WEEKDAYS.map((w) => <span role="columnheader" key={w}>{w}</span>)}
        </div>
        {Array.from({ length: Math.ceil(cells.length / 7) }, (_, r) => (
          <div role="row" key={r} className="grid grid-cols-7">
            {cells.slice(r * 7, r * 7 + 7).map((d, i) => (d ? (
              <span role="gridcell" key={d} aria-selected={d === selected}>
                <button
                  type="button"
                  data-day={d}
                  tabIndex={d === focusDay ? 0 : -1}
                  disabled={outside(d)}
                  aria-label={dateInWords(d)}
                  aria-current={d === today ? 'date' : undefined}
                  onClick={() => onPick(d)}
                  className={`m-0.5 h-8 w-8 rounded text-sm disabled:cursor-not-allowed disabled:text-gray-300 ${
                    d === selected ? 'bg-gray-900 font-semibold text-white' : d === today ? 'font-semibold ring-1 ring-gray-400 hover:bg-gray-100' : 'hover:bg-gray-100'}`}
                >
                  {Number(d.slice(8))}
                </button>
              </span>
            ) : <span role="gridcell" key={`x${r}-${i}`} />))}
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs">
        <button type="button" disabled={outside(today)} onClick={() => onPick(today)} className="rounded px-2 py-1 font-medium hover:bg-gray-100 disabled:opacity-40">Today</button>
        <span className="flex gap-1">
          {onClear && <button type="button" onClick={onClear} className="rounded px-2 py-1 text-red-700 hover:bg-red-50">Clear</button>}
          <button type="button" onClick={() => onClose(true)} className="rounded px-2 py-1 hover:bg-gray-100">Close</button>
        </span>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------ button + calendar */

export type DatePickerButtonProps = {
  /** The chosen day, `YYYY-MM-DD` (highlighted in the calendar). */
  value?: string | null;
  min?: string;
  max?: string;
  disabled?: boolean;
  /** Called with the picked `YYYY-MM-DD`. */
  onPick: (day: string) => void;
  /** When given (and a day is set), the calendar offers "Clear", which calls this. */
  onClear?: () => void;
  'aria-label': string;
  title?: string;
  className?: string;
  wrapperClassName?: string;
  children: ReactNode;
};

/**
 * A button that opens the day-first calendar — for compact spots (a task card's
 * due-date pill, a bulk-action bar) that used to open the browser's own date
 * picker from an invisible `<input type="date">`.
 */
export function DatePickerButton({
  value, min, max, disabled, onPick, onClear, className = '', wrapperClassName = '', children, title, ...aria
}: DatePickerButtonProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <span ref={wrapRef} className={wrapperClassName || 'relative inline-flex'}>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-label={aria['aria-label']}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        onKeyDown={(e) => e.stopPropagation()}
        className={className}
      >
        {children}
      </button>
      {open && (
        <CalendarPopup
          anchorRef={wrapRef}
          selected={splitIso(value) ? String(value).slice(0, 10) : ''}
          min={min}
          max={max}
          onPick={(d) => { setOpen(false); buttonRef.current?.focus(); onPick(d); }}
          onClear={onClear && value ? () => { setOpen(false); buttonRef.current?.focus(); onClear(); } : undefined}
          onClose={(refocus) => { setOpen(false); if (refocus) buttonRef.current?.focus(); }}
        />
      )}
    </span>
  );
}

/* --------------------------------------------------------------- date + time */

export type DateTimeFieldProps = Omit<DateFieldProps, 'hideWords' | 'placeholder'> & {
  /** Label for the time box (screen readers); defaults to "Time". */
  timeLabel?: string;
};

/**
 * Drop-in for `<input type="datetime-local">`: the same naive `YYYY-MM-DDTHH:mm`
 * value, with the day typed day-first and the time in a native time box (a time
 * has no day/month order to get wrong). Sends '' until both halves are filled.
 */
export function DateTimeField({
  value, defaultValue, onChange, min, max, name, required, disabled, readOnly, timeLabel = 'Time',
  className = '', wrapperClassName = '', id, ...rest
}: DateTimeFieldProps) {
  const controlled = value !== undefined;
  const [inner, setInner] = useState(() => (controlled ? value ?? '' : defaultValue ?? ''));
  const full = controlled ? value ?? '' : inner;
  const [day, setDay] = useState(() => full.slice(0, 10));
  const [time, setTime] = useState(() => full.slice(11, 16));
  const lastSent = useRef(full);
  const timeRef = useRef<HTMLInputElement>(null);
  const pastedTime = useRef<string | null>(null);

  useEffect(() => {
    if (full !== lastSent.current) {
      lastSent.current = full;
      setDay(full.slice(0, 10));
      setTime(full.slice(11, 16));
    }
  }, [full]);

  const send = (d: string, t: string) => {
    const next = d && t ? `${d}T${t}` : '';
    lastSent.current = next;
    if (!controlled) setInner(next);
    if (next !== full) onChange?.(next);
  };

  const combined = day && time ? `${day}T${time}` : '';
  const timeProblem = combined && min && combined < min.slice(0, 16) ? `Choose ${dateInWords(min)}, ${timeInWords(min.slice(11, 16))} or later.`
    : combined && max && combined > max.slice(0, 16) ? `Choose ${dateInWords(max)}, ${timeInWords(max.slice(11, 16))} or earlier.` : '';
  useEffect(() => { timeRef.current?.setCustomValidity(timeProblem); }, [timeProblem]);

  return (
    <div className={`${wrapperClassName}`}>
      <div className="flex flex-wrap items-start gap-2">
        <DateField
          {...rest}
          id={id}
          className={className}
          value={day}
          min={min?.slice(0, 10)}
          max={max?.slice(0, 10)}
          required={required}
          disabled={disabled}
          readOnly={readOnly}
          hideWords
          onChange={(d) => {
            const t = pastedTime.current ?? time;
            pastedTime.current = null;
            setDay(d);
            send(d, t);
          }}
          onTimePasted={(t) => { pastedTime.current = t; setTime(t); }}
        />
        <input
          ref={timeRef}
          type="time"
          aria-label={timeLabel}
          className={className.replace(/(^|\s)w-\S+/g, ' ')}
          style={{ width: 'auto' }}
          value={time}
          required={required}
          disabled={disabled}
          readOnly={readOnly}
          onChange={(e) => { setTime(e.target.value); send(day, e.target.value); }}
        />
      </div>
      {name ? <input type="hidden" name={name} value={full} /> : null}
      <output aria-hidden="true" className={`mt-0.5 block text-xs ${timeProblem ? 'text-red-600' : 'text-gray-500'}`}>
        {timeProblem || (day ? `${dateInWords(day)}${time ? `, ${timeInWords(time)}` : ''}` : '')}
      </output>
    </div>
  );
}

export default DateField;
