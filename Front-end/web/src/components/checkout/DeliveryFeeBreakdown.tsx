'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, PartyPopper, Tag, X } from 'lucide-react';
import { formatRupees } from '@/lib/formatRupees';
import { customerFeeLines } from '@/lib/checkout/customerFeeLines';
import { isValidPinCode } from '@/lib/utils';
import type { DeliveryFeesQuote } from '@/hooks/useCheckoutQuote';
import { hasCelebratedOffer, markOfferCelebrated } from '@/hooks/useDeliveryFeeOffer';
import { saleEventName } from '@/lib/festival/themes';
import { useFestival, useFestivalWindowTokens } from '@/components/festival/FestivalThemeContext';
import ScratchCardSlot from '@/components/festival/christmas/ScratchCardSlot';
import ShipsFromCard, { type ShipsFromInfo } from '@/components/orders/ShipsFromCard';
import { hasOnce, markOnce, SCRATCH_REVEALED_KEY } from '@/lib/festival/christmasOnce';
import SantaGiftCelebration from '@/components/festival/SantaGiftCelebration';

/**
 * Itemised delivery fees + the sale-event (Black Friday / Christmas) "Apply offer" button.
 *
 * Every figure comes from the server quote (`quote.deliveryFees`); this renders it and
 * collects one intent — "apply the offer". It never computes or zeroes a fee itself:
 * money is server-confirmed before the UI commits to it, so the "₹0" and the
 * celebration appear only once a quote comes back with `offer.applied`.
 *
 * `fees === null` means the shop has fees switched off: shipping is then paid to the
 * courier on delivery, exactly as before, and that is what this shows.
 */

interface Props {
  fees: DeliveryFeesQuote | null | undefined;
  /** A quote is in flight. */
  loading?: boolean;
  /** The customer's intent (useDeliveryFeeOffer). */
  requested: boolean;
  onRequestChange: (next: boolean) => void;
  /** Cart / first checkout step: a PIN box (no address chosen yet). */
  pinInput?: { value: string; onChange: (pin: string) => void };
  format?: (n: number) => string;
  /** The quote's server-computed savings: drives the "Total savings" breakdown. */
  savings?: SavingsBreakdown | null;
  /** Where it ships from and why delivery costs what it does — the server's words (`quote.shipsFrom`); absent while switched off. */
  shipsFrom?: ShipsFromInfo | null;
  /** Test seam — forces the no-motion rendering. */
  reducedMotionOverride?: boolean;
  /**
   * Cart only: while Christmas is live, a scratch card sits in front of the Apply
   * button (with "Tap to reveal" and "Skip"). Visual only — never on checkout.
   */
  christmasScratch?: boolean;
}

const defaultFormat = (n: number) => formatRupees(n ?? 0, { exact: true });

export interface SavingsBreakdown { discount?: number; deliveryFees?: number; total: number }

/** Shown beside a blocked Proceed / Pay button: the PIN code is mandatory. */
export const PIN_REQUIRED_MESSAGE = 'Enter your 6-digit delivery PIN code to continue.';
export const PIN_FIRST_MESSAGE = 'Enter your PIN code first to see your delivery fees and savings';

/**
 * Sachin's lines: delivery fees waived · goods discount · total. Every figure is the
 * server's (`quote.savings`); the browser never adds them up.
 */
function savingsRows(savings: SavingsBreakdown | null | undefined, feeSaving: number) {
  if (savings && typeof savings.deliveryFees === 'number') {
    return [
      { label: 'Shipping & fees waived', amount: savings.deliveryFees, total: false, struck: true },
      ...((savings.discount ?? 0) > 0 ? [{ label: 'Discount', amount: savings.discount as number, total: false }] : []),
      { label: 'Total savings', amount: savings.total, total: true },
    ];
  }
  return [{ label: 'Total savings', amount: feeSaving, total: true }];
}

/** Bring the PIN box (cart) or the address PIN field (checkout) into view and focus it. */
function focusPinField() {
  if (typeof document === 'undefined') return;
  const el = document.querySelector<HTMLInputElement>('#delivery-pin, [data-delivery-pin], input[name="postalCode"]');
  if (!el) return;
  el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
}

export default function DeliveryFeeBreakdown({
  fees, loading = false, requested, onRequestChange, pinInput, format = defaultFormat, savings, reducedMotionOverride,
  christmasScratch = false, shipsFrom,
}: Props) {
  // "Apply" tapped before a PIN: the fees are unknown, so the offer waits for one.
  const [pinHint, setPinHint] = useState(false);
  // Christmas scratch card: decoration only. Live theme + a decorated route
  // (useFestival is null on checkout) + the cart asked for it. Scratched or
  // skipped once → the plain Apply button for the rest of the visit. The quote
  // (and so this whole block) only exists client-side, so reading storage in the
  // initialiser cannot mismatch the server HTML.
  const festival = useFestival();
  const scratchOn = christmasScratch && festival?.tokens.style === 'christmas';
  const [scratched, setScratched] = useState(() => (typeof window === 'undefined' ? false : hasOnce(SCRATCH_REVEALED_KEY)));
  const onScratched = useCallback(() => { markOnce(SCRATCH_REVEALED_KEY); setScratched(true); }, []);
  // The PIN box is always there when the page asks for a PIN (cart / first checkout
  // step) — also before the quote loads and while fees are switched off, because the
  // PIN code is mandatory either way. Same keyed child of the same wrapper in every
  // branch, so a half-typed PIN survives the quote arriving.
  const pinBox = pinInput ? <PinBox key="pin" value={pinInput.value} onChange={pinInput.onChange} /> : null;
  if (fees === undefined) return pinBox ? <div className="space-y-2">{pinBox}</div> : null; // no quote yet
  if (fees === null) {
    return (
      <div className="space-y-2">
        {pinBox}
        <div className="flex justify-between text-sm">
          <span className="text-ink-muted font-display">Shipping</span>
          <span className="text-ink-muted font-display text-xs">₹0 (no delivery fee)</span>
        </div>
        <ShipsFromCard info={shipsFrom} className="pt-1" />
      </div>
    );
  }

  const { offer } = fees;
  // Named from the server's code ('blackfriday' | 'christmas'): words only.
  const eventName = saleEventName(offer.code);
  // The tap is waiting for the server: block a second tap (double-tap guard) and show
  // a spinner instead of a ₹0 the server has not confirmed yet.
  const pending = loading || offer.requested !== requested;
  const waived = offer.applied && !pending;

  const km = typeof fees.distanceKm === 'number' ? fees.distanceKm.toLocaleString('en-IN') : null;
  const placeName = [fees.place?.district, fees.place?.state].filter(Boolean).join(', ');

  return (
    <div className="space-y-2" data-testid="delivery-fees">
      <p className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] pt-1">
        Delivery fees
      </p>
      {pinBox}
      {fees.needsPin ? (
        <p className="text-sm text-ink-muted font-display" data-testid="delivery-fees-need-pin">
          {pinInput ? 'PIN code is required. Enter it to see delivery charges and continue.' : 'Enter your PIN code to see delivery charges.'}
        </p>
      ) : (
        <>
          {/* "~2,000 km from Delhi" is the distance the fee is priced on, not where this order
              leaves from. Beside "Ships from" it would read as a promise, so it goes. */}
          <ShipsFromCard info={shipsFrom} />
          {!shipsFrom && (placeName || km) && (
            <p className="text-xs text-ink-muted font-display" data-testid="delivery-place">
              {placeName || `PIN ${fees.pin}`}{km ? ` · ~${km} km from ${fees.origin || 'Delhi'}` : ''}
            </p>
          )}
          <ul className="space-y-1.5">
            {/* Docket, fuel and platform fees are shown inside "Shipping fee" (owner 2026-12-17). */}
            {customerFeeLines(fees.lines).map((l) => (
              <li key={l.code} className="flex justify-between text-sm">
                <span className="text-ink-muted font-display">{l.label}</span>
                <span className={`font-display ${waived ? 'text-ink-muted line-through' : 'text-ink/70'}`}>
                  {format(l.amount)}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex justify-between text-sm font-semibold">
            <span className="font-display text-ink">Delivery fees total</span>
            <span className={`font-display ${waived ? 'text-green-700' : 'text-ink'}`}>
              {waived ? format(0) : format(fees.total)}
            </span>
          </div>
        </>
      )}

      {offer.available && !waived && scratchOn && !scratched && !pending && (
        <ScratchCardSlot onReveal={onScratched} />
      )}

      {offer.available && !waived && !(scratchOn && !scratched && !pending) && (
        <button
          type="button"
          onClick={() => {
            // PIN first: without one there are no fees to waive (the server refuses too).
            if (fees.needsPin) { setPinHint(true); focusPinField(); return; }
            setPinHint(false);
            onRequestChange(true);
          }}
          disabled={pending}
          aria-busy={pending}
          className="w-full mt-2 rounded-lg bg-[#E3132C] hover:bg-[#c40f25] text-[#fff] font-display font-extrabold uppercase tracking-[0.08em] py-3.5 px-4 shadow-lg shadow-red-600/30 ring-2 ring-[#E3132C]/30 flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-wait transition-colors"
        >
          {pending
            ? <><Loader2 className="h-5 w-5 animate-spin" /> Applying…</>
            : <><Tag className="h-5 w-5" /> Apply {eventName} offer{fees.total > 0 ? ` — save ${format(fees.total)}` : ''}</>}
        </button>
      )}

      {fees.needsPin && (pinHint || offer.error === 'pin_required') && (
        <p role="alert" data-testid="offer-needs-pin" className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-display text-amber-800">
          {PIN_FIRST_MESSAGE}
        </p>
      )}

      {waived && (
        <div className="mt-2 rounded-lg border border-green-600/40 bg-green-600/10 px-3 py-2" data-testid="offer-applied">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-display font-bold text-green-700">
            {eventName} offer applied — every delivery fee is ₹0
          </span>
          <button
            type="button"
            onClick={() => onRequestChange(false)}
            className="text-xs font-display text-ink-muted underline hover:text-ink"
          >
            Remove
          </button>
        </div>
        <dl className="mt-2 space-y-1 text-sm font-display" data-testid="savings-breakdown">
          {savingsRows(savings, offer.saving).map((r) => (
            <div key={r.label} className={`flex justify-between text-green-700 ${r.total ? 'border-t border-green-600/30 pt-1 font-bold' : ''}`}>
              <dt>{r.label}</dt>
              <dd>{format(r.amount)}</dd>
            </div>
          ))}
        </dl>
        </div>
      )}

      {offer.error === 'offer_ended' && !pending && (
        <p role="alert" className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-display text-amber-800">
          The {eventName} offer has ended, so the delivery fees above now apply. Your total has been updated.
        </p>
      )}

      <FeeOfferCelebration
        // PIN code first, explicitly: only a quote the server priced for a valid PIN
        // may congratulate (a saving is 0 without one anyway — this does not rely on it).
        applied={waived && !fees.needsPin && isValidPinCode(fees.pin)}
        saving={offer.saving}
        rows={savingsRows(savings, offer.saving)}
        format={format}
        eventName={eventName}
        reducedMotionOverride={reducedMotionOverride}
      />
    </div>
  );
}

/**
 * "Congratulations! You saved ₹X" — on the transition into applied after the customer
 * taps Apply (or the first auto-apply of the session); a re-quote, PIN change or later
 * page says nothing. Dismissible, never blocks checkout, and all
 * motion sits behind prefers-reduced-motion.
 */
type SavingsRow = { label: string; amount: number; total: boolean; struck?: boolean };

function FeeOfferCelebration({
  applied, saving, rows, format, eventName, reducedMotionOverride,
}: { applied: boolean; saving: number; rows: SavingsRow[]; format: (n: number) => string; eventName: string; reducedMotionOverride?: boolean }) {
  // Christmas: Santa hands over the gift instead of the party popper. Look only —
  // it still fires only on the server-confirmed transition below.
  const style = useFestivalWindowTokens()?.style;
  const christmas = style === 'christmas';
  // New Year: midnight blue and gold instead of the Black Friday red.
  const ny = style === 'newyear';
  const accent = ny ? '#e9c77b' : '#E3132C';
  const [shown, setShown] = useState(false);
  const [frozenRows, setFrozenRows] = useState<SavingsRow[]>([]);
  // "Worth celebrating" = applied with a real saving. A tap before the PIN is known
  // (saving 0) celebrates once the PIN prices the fees, not before.
  const worth = applied && saving > 0;
  const wasWorth = useRef(worth);

  useEffect(() => {
    // Once per customer apply: the offer applies itself, so every PIN change would
    // otherwise pop it again. Tapping Apply/Remove re-arms it (useDeliveryFeeOffer).
    // The inline "You saved" lines still show every time.
    if (worth && !wasWorth.current && !hasCelebratedOffer()) {
      markOfferCelebrated();
      setFrozenRows(rows);
      setShown(true);
    }
    wasWorth.current = worth;
  }, [worth, saving, rows]);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShown(false); };
    window.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => setShown(false), 6000);
    return () => { window.removeEventListener('keydown', onKey); window.clearTimeout(t); };
  }, [shown]);

  if (!shown) return null;

  const reduced = reducedMotionOverride
    ?? (typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches));

  if (christmas) {
    return (
      <SantaGiftCelebration
        rows={frozenRows}
        note="Every delivery fee is ₹0 on this order."
        format={format}
        onClose={() => setShown(false)}
        reduced={reduced}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="fee-offer-title"
      style={{ '--cel': accent, '--cel-bg': ny ? '#0a1030' : '#0b0b0b', '--cel-name': ny ? accent : '#ff6b7e', '--cel-on': ny ? '#141a3a' : '#fff' } as React.CSSProperties}>
      <style>{`
        @keyframes abFeePop { from { opacity: 0; transform: translateY(12px) scale(0.95); } to { opacity: 1; transform: none; } }
        @keyframes abFeeConfetti { 0% { transform: translateY(-10vh) rotate(0); opacity: 1; } 100% { transform: translateY(70vh) rotate(540deg); opacity: 0; } }
      `}</style>
      <button type="button" aria-label="Dismiss" className="absolute inset-0 bg-black/60" onClick={() => setShown(false)} />
      {!reduced && (
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          {Array.from({ length: 28 }, (_, i) => (
            <span
              key={i}
              className="absolute top-0 block h-2.5 w-1.5 rounded-sm"
              style={{
                left: `${(i * 37) % 100}%`,
                background: [accent, ny ? '#ff6b5e' : '#111111', '#FFFFFF', '#F5B54A'][i % 4],
                animation: `abFeeConfetti ${1.6 + (i % 5) * 0.25}s ease-in ${(i % 7) * 0.08}s forwards`,
              }}
            />
          ))}
        </div>
      )}
      <div
        className="relative w-full max-w-sm rounded-xl border-2 border-[var(--cel)] bg-[var(--cel-bg)] p-6 text-center text-[#fff] shadow-2xl"
        style={reduced ? undefined : { animation: 'abFeePop 360ms cubic-bezier(0.16,1,0.3,1)' }}
      >
        <button type="button" onClick={() => setShown(false)} aria-label="Close" className="absolute right-3 top-3 text-white/60 hover:text-white">
          <X size={18} />
        </button>
        <PartyPopper size={34} className={`mx-auto mb-3 text-[var(--cel)] ${reduced ? '' : 'animate-bounce'}`} />
        <p className="text-xs font-display font-bold uppercase tracking-[0.2em] text-[var(--cel-name)]">{eventName}</p>
        <h2 id="fee-offer-title" className="mt-1 text-xl font-display font-extrabold">Congratulations!</h2>
        <dl className="mt-3 space-y-1 text-left text-sm font-display">
          {frozenRows.map((r) => (
            <div key={r.label} className={`flex justify-between gap-3 ${r.total ? 'border-t border-white/20 pt-1.5 text-lg font-extrabold text-[#F5B54A]' : 'text-white/85'}`}>
              <dt>{r.total ? 'You saved' : r.label}</dt>
              <dd>{format(r.amount)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-1 text-xs text-white/70 font-display">Every delivery fee is ₹0 on this order.</p>
        <button
          type="button"
          onClick={() => setShown(false)}
          className="mt-5 w-full rounded-lg bg-[var(--cel)] text-[var(--cel-on)] py-2.5 text-sm font-display font-bold uppercase tracking-wide hover:brightness-90"
        >
          Continue
        </button>
      </div>
    </div>
  );
}

/** 6-digit PIN box: reports a PIN only once it is complete and valid. */
function PinBox({ value, onChange }: { value: string; onChange: (pin: string) => void }) {
  const [draft, setDraft] = useState(value);
  // Remember what the box reported: an incomplete PIN reports '' — copying that
  // back would wipe the five digits still being typed (or corrected).
  const reported = useRef(value);
  useEffect(() => {
    if (value !== reported.current) { reported.current = value; setDraft(value); }
  }, [value]);
  const invalid = draft.length === 6 && !isValidPinCode(draft);
  return (
    <div>
      <label htmlFor="delivery-pin" className="sr-only">Delivery PIN code</label>
      <input
        id="delivery-pin"
        inputMode="numeric"
        autoComplete="postal-code"
        placeholder="Enter PIN code"
        maxLength={6}
        value={draft}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, '').slice(0, 6);
          setDraft(next);
          const pin = isValidPinCode(next) ? next : '';
          reported.current = pin;
          onChange(pin);
        }}
        aria-invalid={invalid}
        className="w-full bg-obsidian-raised border border-hairline text-ink rounded-lg px-3 py-2 text-sm font-display focus:outline-none focus:border-gold"
      />
      {invalid && <p className="mt-1 text-xs text-red-600 font-display">Please enter a valid 6-digit PIN code.</p>}
    </div>
  );
}
