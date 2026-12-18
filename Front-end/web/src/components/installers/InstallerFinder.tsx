'use client';

/**
 * /installers — filters, "near me", the list, and the map.
 *
 * The server hands over every active installer (a bounded list), so filtering
 * and "near me" run here with no extra requests. The map is loaded lazily
 * (next/dynamic, ssr: false) behind a fixed-height placeholder, so Leaflet never
 * delays the first paint and nothing shifts when it arrives.
 *
 * Location is asked for ONLY when the visitor taps "Near me".
 *
 * "Enter area" (owner, 2026-12-18): type an area — "Kakkanad", "682030" — and the
 * map zooms there, with the list nearest-first from it. A city or pincode we have
 * installers in is answered from the list itself; anything else is looked up by
 * the server (/installers/area, cached), so typing costs nothing until Enter.
 */
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import {
  areaFromInstallers, fetchArea, type AreaMatch,
  citiesOf, filterInstallers, formatKm, formatPhone, installerPath, sortByDistance, statesOf, telHref, whatsappHref,
  type InstallerSummary, type LatLng,
} from '@/lib/installers';

const InstallerMap = dynamic(() => import('./InstallerMap'), {
  ssr: false,
  loading: () => <div className="if-map if-map-loading" aria-hidden="true"><span>Loading map…</span></div>,
});

type LocateState = 'idle' | 'locating' | 'denied' | 'error';
type AreaState = 'idle' | 'finding' | 'notfound' | 'error';

/** The "Enter area" box: one input, Enter to zoom. */
function AreaBox({ value, onChange, onSubmit, status }: {
  value: string; onChange: (v: string) => void; onSubmit: () => void; status: AreaState;
}) {
  return (
    <form className="st-card if-area" role="search" aria-label="Zoom the map to an area" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <label className="if-area-field">
        <span className="if-area-label">Enter area</span>
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          placeholder="e.g. Kakkanad, Edappally or 682030"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={100}
          aria-describedby="if-area-msg"
        />
      </label>
      <button type="submit" className="sh-btn sh-btn-primary if-area-go" disabled={status === 'finding' || value.trim().length < 2}>
        {status === 'finding' ? 'Finding…' : 'Go'}
      </button>
      <p id="if-area-msg" className="if-area-msg" role="status" aria-live="polite">
        {status === 'notfound' && `Couldn’t find “${value.trim()}”. Try a nearby town or the pincode.`}
        {status === 'error' && 'The map search isn’t answering right now. Try again in a moment.'}
      </p>
    </form>
  );
}

export default function InstallerFinder({ installers, supportWhatsappHref }: {
  installers: InstallerSummary[];
  supportWhatsappHref: string;
}) {
  const [state, setState] = useState('');
  const [city, setCity] = useState('');
  const [query, setQuery] = useState('');
  const [me, setMe] = useState<LatLng | null>(null);
  const [locate, setLocate] = useState<LocateState>('idle');
  const [selected, setSelected] = useState<string | null>(null);
  const [areaText, setAreaText] = useState('');
  const [area, setArea] = useState<AreaMatch | null>(null);
  const [areaState, setAreaState] = useState<AreaState>('idle');
  const areaRequest = useRef<AbortController | null>(null);

  const states = useMemo(() => statesOf(installers), [installers]);
  const cities = useMemo(() => citiesOf(installers, state), [installers, state]);

  const visible = useMemo(() => {
    const list = filterInstallers(installers, { state, city, query });
    const from = me ?? area;
    return from ? sortByDistance(list, from) : list.map((i) => ({ ...i, distanceKm: NaN }));
  }, [installers, state, city, query, me, area]);

  const fitKey = `${state}|${city}|${query}|${me ? `${me.lat},${me.lng}` : ''}|${area ? `${area.lat},${area.lng}` : ''}|${visible.length}`;

  const findArea = async () => {
    const text = areaText.trim();
    if (text.length < 2) return;
    areaRequest.current?.abort();
    setMe(null); setState(''); setCity(''); setQuery(''); setSelected(null); setLocate('idle');
    const local = areaFromInstallers(installers, text);
    if (local) { setArea(local); setAreaState('idle'); return; }
    const ctrl = new AbortController();
    areaRequest.current = ctrl;
    setAreaState('finding');
    try {
      const found = await fetchArea(text, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setArea(found);
      setAreaState(found ? 'idle' : 'notfound');
    } catch {
      if (!ctrl.signal.aborted) setAreaState('error');
    }
  };
  const areaBox = <AreaBox value={areaText} onChange={(v) => { setAreaText(v); if (areaState !== 'finding') setAreaState('idle'); }} onSubmit={() => void findArea()} status={areaState} />;

  const nearMe = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setLocate('error'); return; }
    setLocate('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setMe({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setState(''); setCity(''); setQuery(''); setArea(null); setAreaText('');
        setLocate('idle');
      },
      (err) => setLocate(err.code === err.PERMISSION_DENIED ? 'denied' : 'error'),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 300_000 },
    );
  };

  const clear = () => {
    areaRequest.current?.abort();
    setState(''); setCity(''); setQuery(''); setMe(null); setSelected(null); setLocate('idle');
    setArea(null); setAreaText(''); setAreaState('idle');
  };
  const filtered = Boolean(state || city || query || me || area);

  // Before the first installer is added, still show the map of India (no pins)
  // so the page looks like what it is, with a note and a WhatsApp fallback.
  if (installers.length === 0) {
    return (
      <div className="if-finder">
        <section className="st-card if-empty">
          <h2 className="if-h2">Installers are being added</h2>
          <p>We&apos;re bringing fitting partners onto the map across India. Tell us your city and we&apos;ll find you one.</p>
          <a className="sh-btn sh-btn-wa" href={supportWhatsappHref} target="_blank" rel="noopener noreferrer">Ask on WhatsApp</a>
        </section>
        {areaBox}
        <div className="if-map-solo">
          <InstallerMap installers={[]} selectedSlug={null} onSelect={setSelected} userLocation={null} fitKey="empty" area={area} height="100%" />
        </div>
      </div>
    );
  }

  return (
    <div className="if-finder">
      {areaBox}
      <form className="st-card if-tools" role="search" aria-label="Find an installer" onSubmit={(e) => e.preventDefault()}>
        <label className="if-search">
          <span className="sh-sr-only">Search by name, city or pincode</span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            type="search"
            inputMode="search"
            placeholder="City, pincode or installer name"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setMe(null); setArea(null); }}
            maxLength={60}
          />
        </label>
        <label className="sh-field if-select">
          <span>State</span>
          <select value={state} onChange={(e) => { setState(e.target.value); setCity(''); setMe(null); setArea(null); }}>
            <option value="">All states</option>
            {states.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="sh-field if-select">
          <span>City</span>
          <select value={city} onChange={(e) => { setCity(e.target.value); setMe(null); setArea(null); }} disabled={cities.length === 0}>
            <option value="">All cities</option>
            {cities.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <button type="button" className="sh-btn sh-btn-primary if-near" onClick={nearMe} disabled={locate === 'locating'}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" fill="currentColor" /></svg>
          {locate === 'locating' ? 'Finding you…' : 'Near me'}
        </button>
      </form>

      <p className="if-status" role="status" aria-live="polite">
        {locate === 'denied' && 'Location is blocked for this site — pick your state or type your pincode instead. '}
        {locate === 'error' && 'Couldn’t get your location — pick your state or type your pincode instead. '}
        {area && !me ? `Nearest to ${area.label} first · ${visible.length} installer${visible.length === 1 ? '' : 's'}` : me ? `Nearest first · ${visible.length} installer${visible.length === 1 ? '' : 's'}` : `${visible.length} of ${installers.length} installer${installers.length === 1 ? '' : 's'}`}
        {filtered && <button type="button" className="if-clear" onClick={clear}>Clear</button>}
      </p>

      <div className="if-layout">
        <div className="if-map-col">
          <InstallerMap
            installers={visible}
            selectedSlug={selected}
            onSelect={setSelected}
            userLocation={me}
            fitKey={fitKey}
            area={me ? null : area}
            height="100%"
          />
        </div>

        <ol className="if-list" aria-label="Installers">
          {visible.length === 0 && (
            <li className="st-card if-none">
              No installer matches yet. <button type="button" className="if-clear" onClick={clear}>Show all</button> or{' '}
              <a href={supportWhatsappHref} target="_blank" rel="noopener noreferrer">ask us on WhatsApp</a>.
            </li>
          )}
          {visible.map((it) => {
            const tel = telHref(it.phone);
            const wa = whatsappHref(it.whatsapp, it.name);
            return (
              <li key={it._id} className={`st-card if-card${selected === it.slug ? ' is-selected' : ''}`}>
                <button type="button" className="if-card-main" onClick={() => setSelected(it.slug)} aria-label={`Show ${it.name} on the map`}>
                  <span className="if-card-pin" aria-hidden="true" />
                  <span className="if-card-text">
                    <span className="if-card-name">{it.name}</span>
                    <span className="if-card-addr">{[it.city, it.state].filter(Boolean).join(', ')} {it.pincode}</span>
                    {(it.services?.length ?? 0) > 0 && (
                      <span className="if-card-tags">{it.services!.slice(0, 3).join(' · ')}</span>
                    )}
                  </span>
                  {Number.isFinite(it.distanceKm) && <span className="if-card-km">{formatKm(it.distanceKm)}</span>}
                </button>
                <div className="if-card-actions">
                  <a className="if-act if-act-primary" href={it.directionsUrl} target="_blank" rel="noopener noreferrer">Directions</a>
                  {tel && <a className="if-act" href={tel} aria-label={`Call ${it.name} on ${formatPhone(it.phone)}`}>Call</a>}
                  {wa && <a className="if-act if-act-wa" href={wa} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
                  <Link className="if-act" href={installerPath(it.slug)}>Details</Link>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
