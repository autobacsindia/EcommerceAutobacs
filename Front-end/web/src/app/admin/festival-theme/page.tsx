'use client';

import { useCallback, useEffect, useState } from 'react';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { FESTIVAL_THEMES } from '@/lib/festival/themes';
import { istInputToIso, isoToIstInput } from '@/lib/festival/istInput';
import { formatDateTimeIST } from '@/lib/datetime';
import FestivalOfferPanel from '@/components/admin/FestivalOfferPanel';
import { DateTimeField } from '@/components/ui/DateField';

/**
 * Admin — festival theme: Diwali, Black Friday or Christmas (decoration, cursor, deal badges,
 * countdown, the festive home page). One theme at a time; Black Friday being the
 * chosen theme IS the Black Friday event switch (events.blackFriday on the public read).
 *
 * One switch and a window in IST. The storefront hides the theme by itself once
 * the end time passes — no deploy and no need to come back and switch it off.
 * The theme never shows in the admin or staff panels. Checkout stays plain, except
 * that Christmas dresses its header (colours and garland only, no motion).
 */

interface ThemeSettings {
  /** The theme that takes over by itself at its start time. */
  next?: { themeKey: string; startsAt: string; endsAt: string | null } | null;
  enabled: boolean;
  themeKey: string;
  startsAt: string | null;
  endsAt: string | null;
  live: boolean;
  updatedAt: string | null;
}

const label = 'block text-sm font-medium text-gray-700 mb-1';
const input = 'w-full border border-gray-300 rounded-lg px-3 py-2';
const hint = 'mt-1 text-xs text-gray-500';

/** What each theme puts on the site, in the owner's words. */
const THEME_HELP: Record<string, string> = {
  diwali: 'Toran along the top, diya mouse pointer and sparkles, gold "Diwali Deal" badges, lantern home page, fireworks when an order is confirmed.',
  blackfriday: 'Black-and-red neon look: moving "Black Friday" strip on top, red price-tag mouse pointer with sparks, big countdown, "Up to X% off" tag (the real top saving), red "Black Friday Deal" badges and offer cards. The gold "Without shipping, packing, delivery charges" seal appears only while the price offer below waives delivery fees, so it never promises what checkout does not do. Suggested dates: 23 Nov 00:00 to 30 Nov 23:59.',
  newyear: 'New Year look with the SAME offers as Christmas (the ₹0 delivery-fees offer keeps running): Autobacs green, white and gold, our pickup carrying gifts under fireworks, a "New Year benefits" ₹0 strip, a mint countdown bar and gold fireworks when an order is confirmed. No Santa, snow or scratch card.',
  christmas: 'Christmas Drive look with the SAME offers as Black Friday (the ₹0 delivery-fees offer works exactly as it did): red "Christmas Drive Sale" strip on top, snowy hero with Santa driving our red Hilux, a "Christmas benefits" ₹0 strip, big countdown, and festive red-green-gold colours, garland and snow on every page (header, listings, product pages, cart, checkout, account, footer). Snowflakes follow the mouse (computers only), and "Santa gave you a gift!" plays when an offer or coupon is applied. To end it, switch this off or let the end date pass. Suggested dates: 1 Dec 00:00 to 31 Dec 23:59.',
};

function statusText(s: ThemeSettings): string {
  const name = FESTIVAL_THEMES[s.themeKey]?.name ?? 'The festival theme';
  if (s.live) return `${name} is showing on the website now`;
  if (!s.enabled) return 'Off';
  if (s.startsAt && Date.parse(s.startsAt) > Date.now()) return `Starts ${formatDateTimeIST(s.startsAt)}`;
  if (s.endsAt && Date.parse(s.endsAt) <= Date.now()) return 'Ended — switched off automatically';
  return 'Off';
}

export default function AdminFestivalThemePage() {
  const [saved, setSaved] = useState<ThemeSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [themeKey, setThemeKey] = useState('diwali');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [nextKey, setNextKey] = useState('');
  const [nextStart, setNextStart] = useState('');
  const [nextEnd, setNextEnd] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = (t: ThemeSettings) => {
    setSaved(t);
    setEnabled(t.enabled);
    setThemeKey(t.themeKey || 'diwali');
    setStartsAt(isoToIstInput(t.startsAt));
    setEndsAt(isoToIstInput(t.endsAt));
    setNextKey(t.next?.themeKey ?? '');
    setNextStart(isoToIstInput(t.next?.startsAt ?? null));
    setNextEnd(isoToIstInput(t.next?.endsAt ?? null));
  };

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get<{ success: boolean; theme: ThemeSettings }>(API_ENDPOINTS.FESTIVAL_THEME_ADMIN);
      apply(res.theme);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load the festival settings');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setMsg(null);
    setError(null);
    const start = istInputToIso(startsAt);
    const end = istInputToIso(endsAt);
    if (start && end && Date.parse(end) <= Date.parse(start)) {
      setError('The end must be after the start.');
      return;
    }
    const nStart = istInputToIso(nextStart);
    const nEnd = istInputToIso(nextEnd);
    if (nextKey && !nStart) {
      setError('Choose when the next theme starts.');
      return;
    }
    if (nextKey && nStart && nEnd && Date.parse(nEnd) <= Date.parse(nStart)) {
      setError('The next theme must end after it starts.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiClient.put<{ success: boolean; theme: ThemeSettings }>(API_ENDPOINTS.FESTIVAL_THEME_ADMIN, {
        enabled, themeKey, startsAt: start, endsAt: end,
        next: nextKey ? { themeKey: nextKey, startsAt: nStart, endsAt: nEnd } : null,
      });
      apply(res.theme);
      setMsg('Saved. The website updates within a minute.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-8 max-w-2xl">
      <h1 className="text-3xl font-bold mb-2">Festival theme</h1>
      <p className="text-gray-600 mb-6">
        Festive look for the shop — Diwali, Black Friday, Christmas or New Year. Pick one, set the dates and switch it
        on. It switches itself off at the end time, and the normal site comes back by itself.
        It never shows in the admin or staff panels, and checkout only gets the colours (Christmas and New Year).
      </p>

      {saved && (
        <p className={`mb-6 inline-block rounded-full px-3 py-1 text-sm font-medium ${saved.live ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`} data-testid="festival-status">
          {statusText(saved)}
        </p>
      )}

      <div className="space-y-5 rounded-lg border border-gray-200 bg-white p-6">
        <label className="flex items-center gap-3">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-5 w-5" />
          <span className="font-medium">Festival theme on</span>
        </label>

        <div>
          <label className={label} htmlFor="fx-theme">Festival</label>
          <select id="fx-theme" className={input} value={themeKey} onChange={(e) => setThemeKey(e.target.value)}>
            {Object.values(FESTIVAL_THEMES).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
          </select>
          {THEME_HELP[themeKey] && <p className={hint} data-testid="festival-theme-help">{THEME_HELP[themeKey]}</p>}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="fx-start">Starts (IST)</label>
            <DateTimeField id="fx-start" className={input} value={startsAt} onChange={(v) => setStartsAt(v)} />
            <p className={hint}>Leave empty to start as soon as you save.</p>
          </div>
          <div>
            <label className={label} htmlFor="fx-end">Ends (IST)</label>
            <DateTimeField id="fx-end" className={input} value={endsAt} onChange={(v) => setEndsAt(v)} />
            <p className={hint}>When the festive design comes off. The countdown follows the offer&apos;s end date below. ₹0 delivery also needs a sale theme on, so keep one running until the offer ends.</p>
          </div>
        </div>

        <fieldset className="rounded-lg border border-gray-200 p-4">
          <legend className="px-1 text-sm font-medium text-gray-700">Then switch to (optional)</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className={label} htmlFor="fx-next">Next festival</label>
              <select id="fx-next" className={input} value={nextKey} onChange={(e) => setNextKey(e.target.value)}>
                <option value="">None</option>
                {Object.values(FESTIVAL_THEMES).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
              </select>
            </div>
            {nextKey && (
              <>
                <div>
                  <label className={label} htmlFor="fx-next-start">Starts (IST)</label>
                  <DateTimeField id="fx-next-start" className={input} value={nextStart} onChange={(v) => setNextStart(v)} />
                </div>
                <div>
                  <label className={label} htmlFor="fx-next-end">Ends (IST)</label>
                  <DateTimeField id="fx-next-end" className={input} value={nextEnd} onChange={(v) => setNextEnd(v)} />
                </div>
              </>
            )}
          </div>
          <p className={hint}>The website changes over by itself at the start time, with no need to come back.</p>
        </fieldset>

        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        {msg && <p className="text-sm text-green-700">{msg}</p>}

        <button onClick={save} disabled={saving} className="bg-blue-600 text-white rounded-lg px-5 py-2 font-medium hover:bg-blue-700 disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>

      <FestivalOfferPanel
        themeStartsAt={isoToIstInput(saved?.startsAt ?? null)}
        themeEndsAt={isoToIstInput(saved?.endsAt ?? null)}
      />
    </div>
  );
}
