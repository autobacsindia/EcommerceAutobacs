'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Download, Loader2, Lock, Share2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import apiClient from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { giftOfferKeys } from '@/hooks/queries/keys';
import { capture } from '@/lib/analytics';
import { formatDateIST, formatTimeIST } from '@/lib/datetime';
import { savePendingCoupon } from '@/lib/pendingCoupon';
import { SITE_URL } from '@/lib/siteUrl';
import {
  codeStart, forgetGift, giftPath, qrPath, readGift, saveGift, stillOpen, type GiftCoupon, type GiftDetails, type GiftOffer,
} from '@/lib/giftOffer';
import GiftCard, { type DrumState } from './GiftCard';
import GiftCountdown from './GiftCountdown';
import s from './gift.module.css';
import useIsMounted from '@/lib/hooks/useIsMounted';

/*
  The page behind a campaign QR and the home page's "Generate coupon" button: the steps, a
  short form, then a personal coupon. A signed-in customer finds the form already filled.

  It never works out or shows a rate: the saving appears in the cart, in rupees, from the
  server. The code only works on an account whose confirmed email is the one typed here,
  so the page spends its words on that. Name, phone and email go to the server and
  nowhere else: not to the address bar, analytics or this device's storage.
*/
const ROLL_MS = 2100;
const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const till = (iso: string) => `${formatTimeIST(iso)}, ${formatDateIST(iso)}`;

type Fields = { name: string; phone: string; email: string };
const EMPTY: Fields = { name: '', phone: '', email: '' };

/** Early help only; the server checks everything again. */
export function problems(f: Fields): Partial<Fields> {
  const out: Partial<Fields> = {};
  if (f.name.trim().length < 2) out.name = 'Please enter your full name.';
  if (!/^(?:\+?91|0)?[6-9]\d{9}$/.test(f.phone.replace(/[\s()-]/g, ''))) out.phone = 'Please enter a 10-digit Indian mobile number.';
  if (!/^\S+@\S+\.\S{2,}$/.test(f.email.trim())) out.email = 'Please enter a valid email address.';
  return out;
}

const messageOf = (e: unknown) =>
  (e instanceof Error && (e as { status?: number }).status && e.message) || 'We could not reach the shop. Check your connection and try again.';

type Mine = { coupon: GiftCoupon | null; details?: GiftDetails | null };

export default function GiftLanding({ offer, source }: { offer: GiftOffer; source: string }) {
  const qc = useQueryClient();
  const { user, isAuthenticated, isLoading } = useAuth();
  const [coupon, setCoupon] = useState<GiftCoupon | null>(null);
  const [drums, setDrums] = useState<DrumState>('blank');
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [now, setNow] = useState(() => Date.now());
  const card = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLHeadingElement>(null);

  const show = useCallback((c: GiftCoupon, how: DrumState) => {
    setCoupon(c); setNow(Date.now()); setDrums(how);
    saveGift(offer.slug, c);
    // The cart picks it up by itself once they are signed in.
    if (stillOpen(c.expiresAt, Date.now())) savePendingCoupon(c.code);
  }, [offer.slug]);

  // Back from the login page, or a reload: the card is still theirs.
  useEffect(() => {
    const kept = readGift(offer.slug);
    if (kept) show(kept, 'still');
  }, [offer.slug, show]);

  // Signed in: the server knows their details, and (once the email is confirmed) their coupon.
  const mine = useQuery({
    queryKey: giftOfferKeys.mine(offer.slug, user?._id),
    queryFn: () => apiClient.get<Mine>(`/qr-offers/${offer.slug}/mine`),
    enabled: isAuthenticated,
    staleTime: 0,
  });
  const owned = mine.data?.coupon ?? null;
  useEffect(() => {
    // Also when only the end time differs: staff can move it after the card was saved here.
    if (owned && (owned.code !== coupon?.code || owned.expiresAt !== coupon?.expiresAt)) show(owned, 'still');
  }, [owned, coupon?.code, coupon?.expiresAt, show]);

  // Saves typing what the account already holds. The email is always the account's: the
  // coupon works on no other. A different person signing in never sees the last one's details.
  const details = mine.data?.details;
  const known = useMemo<Fields | null>(() => (user
    ? { name: details?.name || user.name || '', phone: details?.phone || '', email: user.email || '' } : null), [user, details]);
  const filledFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    const changed = !!filledFor.current && filledFor.current !== user?._id;
    filledFor.current = user?._id;
    setFields((f) => {
      const typed = changed ? EMPTY : f;
      return known ? { name: typed.name || known.name, phone: typed.phone || known.phone, email: known.email } : typed;
    });
  }, [known, user?._id]);

  useEffect(() => {
    if (!coupon) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [coupon]);

  useEffect(() => {
    if (drums !== 'rolling') return;
    const t = setTimeout(() => { setDrums('still'); result.current?.focus({ preventScroll: true }); }, ROLL_MS);
    return () => clearTimeout(t);
  }, [drums]);

  const alive = !!coupon && stillOpen(coupon.expiresAt, now);
  const person: Person = isLoading ? 'checking'
    : !isAuthenticated ? 'guest'
      : user?.accountType === 'enterprise' ? 'business'
        : !user?.isVerified ? 'unconfirmed'
          : mine.isPending || mine.isError ? 'checking'
            : owned?.code === coupon?.code ? 'owner' : 'other';
  // The coupon panel ends in its own "Shop now" for these; everyone else gets it below.
  const shopInPanel = coupon ? alive && person !== 'guest' && person !== 'unconfirmed' : offer.state !== 'open';
  const typed = codeStart(fields.name, fields.phone);
  const arrived = (c: GiftCoupon) => {
    // The answer fetched before said "none yet"; left alone, the page would tell the owner
    // that this coupon belongs to someone else. The form always sends the account's email.
    if (user) qc.setQueryData<Mine>(giftOfferKeys.mine(offer.slug, user._id), (m) => ({ ...m, coupon: c }));
    show(c, 'rolling');
    capture('qr_coupon_created', { campaign: offer.slug, source: source || 'other' });
    card.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  };

  return (
    <div className={s.page}>
      <div className={s.bar}>
        <Link href="/" aria-label="Autobacs India home">
          {/* eslint-disable-next-line @next/next/no-img-element -- small static logo */}
          <img src="/images/autobacs-logo-v2-white.png" alt="Autobacs India" />
        </Link>
      </div>
      <div className={s.grid}>
        <div className={s.intro}>
          <h1 className={`${s.title} ph-no-capture`} data-private>
            {coupon ? `${coupon.firstName}, this one is yours.` : offer.headline || 'There’s a surprise waiting for you.'}
          </h1>
          {!coupon && offer.state === 'open' && (
            <>
              <p className={s.lead}>
                {isAuthenticated ? 'Check your details and make your coupon.' : 'Fill in three details to open it.'} It’s for orders of {inr(offer.minOrder)} or more{offer.endsAt ? `, until ${till(offer.endsAt)}` : ''}.
              </p>
              {offer.endsAt && <GiftCountdown endsAt={offer.endsAt} label="Offer ends in" />}
            </>
          )}
          {(coupon ? alive : offer.state === 'open') && <Steps now={coupon ? 2 : 0} known={isAuthenticated} />}
        </div>
        <div className={s.stage}>
          <div className={s.cardArea}><div className={drums === 'rolling' ? s.lift : s.arrive}>
            <GiftCard
              ref={card}
              letters={coupon ? coupon.code.slice(0, 4) : typed.letters}
              digits={coupon ? coupon.code.slice(4, 6) : typed.digits}
              last={coupon?.code.slice(6) ?? ''}
              drums={drums}
              name={coupon?.firstName ?? fields.name.trim().split(/\s+/)[0] ?? ''}
              validTill={coupon ? till(coupon.expiresAt) : ''}
              minOrder={inr(offer.minOrder)}
              expired={!!coupon && !alive}
            />
          </div></div>
          {offer.state === 'open' && offer.qrOpensHere && <PageQr slug={offer.slug} />}
        </div>
        <div className={s.form}>
        {coupon ? (
          <Result
            headingRef={result} offer={offer} coupon={coupon} alive={alive} fresh={drums !== 'still'} card={card}
            person={person}
            email={user?.email ?? ''}
            formEmail={fields.email.trim()}
            onForget={() => { forgetGift(offer.slug); setCoupon(null); setDrums('blank'); setFields(known ?? EMPTY); }}
          />
        ) : offer.state === 'open' ? (
          <GiftForm
            offer={offer} source={source} fields={fields} setFields={setFields} known={known}
            checking={isAuthenticated && mine.isLoading} person={person}
            onBusy={(busy) => setDrums(busy ? 'spinning' : 'blank')} onMade={arrived}
          />
        ) : (
          <div className={s.panel}>
            <h2>{CLOSED[offer.state].title}</h2>
            <p className={s.hint}>{CLOSED[offer.state].text}</p>
            <Link href="/products" className={s.main}>Browse the shop</Link>
          </div>
        )}
        </div>
        {!shopInPanel && (
          <div className={s.shop}>
            <p>{coupon ? 'See what you could use it on.' : 'Want to look around first?'}</p>
            <Link href="/products" className={s.shopBtn}>Shop now</Link>
          </div>
        )}
      </div>
    </div>
  );
}

const CLOSED = {
  soon: { title: 'This offer has not started yet', text: 'Come back a little later.' },
  full: { title: 'All coupons have been given out', text: 'Already have one? Log in with the same email to see it here.' },
  closed: { title: 'This offer has ended', text: 'Already have a coupon? Log in with the same email to see it here.' },
};

/** The steps, with the one they are on marked. Signing in is not one: a coupon can be made without it. */
function Steps({ now, known }: { now: number; known: boolean }) {
  const names = [known ? 'Check your details' : 'Fill in your details', 'Generate your coupon', 'Shop'];
  return (
    <ol className={s.track} aria-label="How to get your coupon">
      {names.map((name, i) => (
        <li key={name} className={i < now ? s.done : i === now ? s.current : undefined} aria-current={i === now ? 'step' : undefined}>
          <span className={s.trackDot} aria-hidden>{i < now ? <Check className="h-4 w-4" /> : i + 1}</span>
          <span>{name}{i < now && <span className={s.srOnly}> (done)</span>}</span>
        </li>
      ))}
    </ol>
  );
}

/** This page's own QR, counted apart from the posted ones. A phone cannot scan its own screen, so there it is for a friend. */
function PageQr({ slug }: { slug: string }) {
  return (
    <div className={s.qr}>
      <span className={s.qrTile}><QRCodeSVG value={`${SITE_URL}${qrPath(slug, 'page')}`} size={256} level="M" marginSize={2} title="QR code for this page" /></span>
      <p className={s.onWide}><b>Rather use your phone?</b> Scan this with its camera to open this page there.</p>
      <p className={s.onPhone}><b>With a friend?</b> Let them scan this from your screen to get their own coupon.</p>
    </div>
  );
}

function GiftForm({ offer, source, fields, setFields, known, checking, person, onBusy, onMade }: {
  offer: GiftOffer; source: string; fields: Fields; setFields: React.Dispatch<React.SetStateAction<Fields>>;
  /** What the account holds; null when not signed in. */
  known: Fields | null;
  /** Still asking the server whether they already have a coupon. */
  checking: boolean; person: Person;
  onBusy: (busy: boolean) => void; onMade: (c: GiftCoupon) => void;
}) {
  const [optIn, setOptIn] = useState(false);
  const ready = useIsMounted(); // see the note in useIsMounted: no press before the page's code is running
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; login: boolean } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  // One id per form: a double tap, or a retry after a lost reply, gives the same coupon back.
  const requestId = useRef('');
  const bad = tried ? problems(fields) : {};

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || checking) return;
    setTried(true); setError(null);
    const first = Object.keys(problems(fields))[0];
    if (first) { form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus(); return; }
    requestId.current ||= crypto.randomUUID();
    setBusy(true); onBusy(true);
    try {
      const { coupon } = await apiClient.post<{ coupon: GiftCoupon }>(`/qr-offers/${offer.slug}/coupons`, {
        name: fields.name.trim(), phone: fields.phone, email: fields.email.trim(),
        promoOptIn: optIn, requestId: requestId.current, ...(source ? { source } : {}),
      });
      onMade(coupon);
    } catch (err) {
      setError({ text: messageOf(err), login: (err as { status?: number })?.status === 409 }); setBusy(false); onBusy(false);
    }
  };

  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement>) => setFields((f) => ({ ...f, [k]: e.target.value }));

  const missing = known && !checking ? (['name', 'phone'] as const).filter((k) => !known[k]) : [];
  const login = `/login?redirect=${encodeURIComponent(giftPath(offer.slug, source))}`;

  return (
    <form ref={form} method="post" className={s.panel} onSubmit={submit} noValidate aria-label="Get your coupon">
      {known ? (
        <>
          <h2>Check your details</h2>
          <p className={s.hint}>
            {checking ? 'Getting your details…'
              : missing.length ? `Please add your ${missing.map((k) => (k === 'name' ? 'full name' : 'phone number')).join(' and ')}. The rest is from your account.`
                : 'This is from your account. If it looks right, just press the button.'}
          </p>
        </>
      ) : (
        <div className={s.signIn}>
          <p><b>Have an account?</b> Sign in and we’ll fill this in for you.</p>
          <Link href={login} className={s.minor}>Sign in</Link>
        </div>
      )}
      {person === 'business' && <p className={s.note}>You’re on a business account. Gift coupons only work on personal accounts.</p>}
      <Field label="Full name" name="name" value={fields.name} onChange={set('name')} problem={bad.name} autoComplete="name" maxLength={60} />
      <Field label="Phone number" name="phone" value={fields.phone} onChange={set('phone')} problem={bad.phone} type="tel" inputMode="tel" autoComplete="tel" maxLength={18} />
      <Field
        label="Email address" name="email" value={fields.email} onChange={set('email')} problem={bad.email}
        type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254}
        readOnly={!!known}
        hint={known ? 'Your coupon will only work on this account, so the email stays the same.' : 'Use the email of your Autobacs India account. The coupon only works when you log in with it, and each email and phone number can get only one.'}
      />
      <label className={s.check}>
        <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} />
        <span>Also send me offers and news from Autobacs India (optional)</span>
      </label>
      {error && <p role="alert" className={s.problem}>{error.text}{' '}
        {error.login && person === 'unconfirmed' && <Link className={s.link} href="/profile">Confirm your email</Link>}
        {error.login && !known && <Link className={s.link} href={`/login?redirect=${encodeURIComponent(giftPath(offer.slug))}`}>Log in</Link>}</p>}
      <button type="submit" className={s.main} disabled={!ready || busy || checking}>
        {(busy || checking) && <Loader2 className="h-5 w-5 animate-spin" aria-hidden />}{busy ? 'Making your coupon…' : 'Generate My Coupon'}
      </button>
      <p className={s.foot}>
        We use these details to make your coupon, and our sales team may contact you to help with your order. <Link className={s.link} href="/privacy">Privacy policy</Link>
      </p>
    </form>
  );
}

function Field({ label, problem, hint, ...input }: { label: string; problem?: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={s.field}>
      <span><label htmlFor={id}>{label}</label>{input.readOnly && <Lock className="h-3.5 w-3.5" aria-hidden />}</span>
      <input id={id} {...input} aria-invalid={!!problem} aria-describedby={problem || hint ? `${id}-d` : undefined} />
      {(problem || hint) && <p id={`${id}-d`} className={problem ? s.problem : s.hint}>{problem || hint}</p>}
    </div>
  );
}

type Person = 'checking' | 'guest' | 'unconfirmed' | 'business' | 'owner' | 'other';

function Result({ headingRef, offer, coupon, alive, fresh, card, person, email, formEmail, onForget }: {
  headingRef: React.RefObject<HTMLHeadingElement | null>; offer: GiftOffer; coupon: GiftCoupon; alive: boolean; fresh: boolean;
  card: React.RefObject<HTMLDivElement | null>; person: Person; email: string; formEmail: string; onForget: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Whether to animate in is decided once: later ticks must not restart it.
  const [animate] = useState(fresh);
  const back = encodeURIComponent(giftPath(offer.slug));
  const track = (event: string) => capture(event, { campaign: offer.slug });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(coupon.code);
      setCopied(true); setTimeout(() => setCopied(false), 2000); track('qr_coupon_copied');
    } catch { setError('Could not copy. Press and hold the code to copy it.'); }
  };

  const picture = async () => {
    const { toBlob } = await import('html-to-image');
    const blob = card.current && await toBlob(card.current, { pixelRatio: 3 });
    if (!blob) throw new Error('no picture');
    return new File([blob], `autobacs-gift-${coupon.code}.png`, { type: 'image/png' });
  };

  const save = async () => {
    setBusy(true); setError('');
    try {
      const url = URL.createObjectURL(await picture());
      const a = document.createElement('a');
      a.href = url; a.download = `autobacs-gift-${coupon.code}.png`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); track('qr_coupon_saved');
    } catch { setError('Could not save the picture. A screenshot works too.'); } finally { setBusy(false); }
  };

  const share = async () => {
    setError('');
    // The link carries the campaign only; a friend who opens it makes their own coupon.
    const text = `My Autobacs India gift coupon is ${coupon.code}, valid until ${till(coupon.expiresAt)}. Get your own: ${SITE_URL}/q/${offer.slug}?s=whatsapp`;
    try {
      if (navigator.share) await navigator.share({ text });
      else window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
      track('qr_coupon_shared');
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setError('Could not open sharing. Copy the code instead.');
    }
  };

  if (!alive) {
    return (
      <div className={s.panel}>
        <h2 ref={headingRef} tabIndex={-1}>This coupon has expired</h2>
        <p className={s.hint}>It could be used until {till(coupon.expiresAt)}. Each email and phone number can get only one.</p>
        {person === 'guest' && offer.state === 'open' ? (
          // This is only what the phone remembers; the server may have a later end time.
          <>
            <p className={s.note}>The end time may have changed since. Log in with the same email to check.</p>
            <Link href={`/login?redirect=${back}`} className={s.main}>Log in to check</Link>
          </>
        ) : <Link href="/products" className={s.main}>Browse the shop</Link>}
        <p className={s.foot}><button type="button" className={s.link} onClick={onForget}>Not {coupon.firstName}? Use your own details</button></p>
      </div>
    );
  }

  return (
    <div className={`${s.panel} ${s.reveal} ${animate ? '' : s.now}`}>
      <h2 ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>Your coupon is ready</h2>
      <GiftCountdown endsAt={coupon.expiresAt} label="Your coupon ends in" />
      <div className={s.row}>
        <button type="button" className={s.minor} onClick={copy}>
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}<span aria-live="polite">{copied ? 'Copied' : 'Copy code'}</span>
        </button>
        <button type="button" className={s.minor} onClick={save} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}Save card
        </button>
        <button type="button" className={s.minor} onClick={share}><Share2 className="h-4 w-4" aria-hidden />Share</button>
      </div>
      {error && <p role="alert" className={s.problem}>{error}</p>}

      <ol className={s.steps}>
        <li><span>1</span><span>
          {person === 'owner' ? <>You’re logged in as <b data-private className="ph-no-capture">{email}</b>. That’s the right email.</>
            : <>Log in with <b data-private className="ph-no-capture">{formEmail && person === 'guest' ? formEmail : 'the email you typed here'}</b>. It won’t work on another email.</>}
        </span></li>
        <li><span>2</span><span>Fill your cart to {inr(offer.minOrder)} or more.</span></li>
        <li><span>3</span><span>Your saving comes off in the cart. Place the order before the time runs out.</span></li>
      </ol>

      {person === 'other' && <p className={s.note}>You’re logged in as <b data-private className="ph-no-capture">{email}</b>, which is not the email this coupon was made for. Log out, then log in with the right one.</p>}
      {person === 'unconfirmed' && <p className={s.note}>Confirm your email address first. We sent you a link when you signed up, and you can ask for a new one on your profile.</p>}
      {person === 'business' && <p className={s.note}>You’re on a business account. Gift coupons only work on personal accounts.</p>}

      {person === 'guest' ? (
        <>
          <Link href={`/login?redirect=${back}`} className={s.main}>Log in to use it</Link>
          <p className={s.foot}>New here? <Link className={s.link} href={`/register?redirect=${back}`}>Create an account</Link> with the same email and confirm it from your inbox.</p>
        </>
      ) : person === 'unconfirmed' ? <Link href="/profile" className={s.main}>Confirm my email</Link>
        : <Link href="/products" className={s.main}>Shop now</Link>}
      <p className={s.foot}>
        One use, by you only. It can’t be combined with other coupons or reward points.{' '}
        {person !== 'owner' && <button type="button" className={s.link} onClick={onForget}>Not {coupon.firstName}?</button>}
      </p>
    </div>
  );
}
