'use client';

/**
 * Staff panel → Installers: the fitting partners on the public Installer Finder
 * (/installers) and in the customer app.
 *
 * Admin and the Operations team can add and edit; only admin can delete (the API
 * enforces both). Saving purges the site's caches, so a change is live within
 * seconds. Mounted at /admin/installers and re-exported at /team/installers.
 *
 * Adding one is a single paste (owner, 2026-12-18): a Google Maps link or the full
 * address copied from Google. The server finds the pin and the address parts;
 * the pin shows on the map at once, and everything else is optional, folded
 * under "More details".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { MapPin, Plus, Search, Trash2, X, Upload, ExternalLink, Loader2, CheckCircle2 } from 'lucide-react';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { usePanel } from '@/lib/usePanel';
import { uploadImagesToCloudinary } from '@/lib/cloudinaryUpload';
import SeoPanel, { EMPTY_SEO, toSeoFormValue, type SeoFormValue } from '@/components/admin/SeoPanel';
import { WEEK_DAYS, type LatLng } from '@/lib/installers';
import { applyFoundPlace, emptyInstallerForm, formFromInstaller, latLngFromMapsLink, payloadFromForm, type FoundPlace, type InstallerForm } from '@/lib/installerForm';
import '../../../components/installers/installers.css';

const InstallerMap = dynamic(() => import('@/components/installers/InstallerMap'), {
  ssr: false,
  loading: () => <div className="h-[260px] rounded-lg bg-gray-100" aria-hidden="true" />,
});

interface Row {
  _id: string; name: string; slug: string; city: string; state: string; pincode: string;
  phone?: string; isActive: boolean; isDemo?: boolean; updatedAt?: string;
}

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20';
const label = 'block text-xs font-semibold text-gray-600 mb-1';

function errorsOf(err: unknown): { message: string; fields: Record<string, string> } {
  const e = err as { message?: string; rawData?: { message?: string; errors?: Record<string, string> } };
  return { message: e?.rawData?.message || e?.message || 'Something went wrong', fields: e?.rawData?.errors || {} };
}

function FieldError({ text }: { text?: string }) {
  return text ? <p className="mt-1 text-xs text-red-600">{text}</p> : null;
}

export default function AdminInstallersPage() {
  const { isAdmin } = usePanel();
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<InstallerForm>(emptyInstallerForm());
  const [seo, setSeo] = useState<SeoFormValue>(EMPTY_SEO);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [place, setPlace] = useState('');
  const [finding, setFinding] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [found, setFound] = useState<string | null>(null);
  /** The latest pasted text, so an answer to an older paste is dropped. */
  const latestPlace = useRef('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async (after: string | null) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '50', status });
      if (debouncedQ) qs.set('q', debouncedQ);
      if (after) qs.set('cursor', after);
      const res = await apiClient.get<{ items: Row[]; nextCursor: string | null; summary?: number }>(`${API_ENDPOINTS.INSTALLERS_ADMIN}?${qs}`);
      setRows((prev) => (after ? [...prev, ...res.items] : res.items));
      setCursor(res.nextCursor);
      if (!after) setTotal(typeof res.summary === 'number' ? res.summary : null);
      setListError(null);
    } catch (err) {
      setListError(errorsOf(err).message);
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, status]);

  useEffect(() => { void load(null); }, [load]);

  const set = <K extends keyof InstallerForm>(key: K, value: InstallerForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  const resetPlace = () => { latestPlace.current = ''; setPlace(''); setPlaceError(null); setFound(null); setFinding(false); };

  const startCreate = () => {
    setEditingId(null); setForm(emptyInstallerForm()); setSeo(EMPTY_SEO);
    setFieldErrors({}); setFormError(null); resetPlace(); setOpen(true);
  };

  /** Look up what was pasted and drop the pin. A stale answer (staff pasted again meanwhile) is ignored. */
  const findPlace = async (text: string) => {
    const value = text.trim();
    if (!value) return;
    setFinding(true); setPlaceError(null); setFound(null);
    latestPlace.current = value;
    try {
      const res = await apiClient.post<{ place: FoundPlace }>(API_ENDPOINTS.INSTALLER_LOOKUP, { place: value });
      if (latestPlace.current !== value) return;
      setForm((f) => applyFoundPlace(f, res.place));
      setFound([res.place.address, res.place.city, res.place.state].filter(Boolean).join(', ') || `${res.place.lat}, ${res.place.lng}`);
    } catch (err) {
      if (latestPlace.current === value) setPlaceError(errorsOf(err).message);
    } finally {
      if (latestPlace.current === value) setFinding(false);
    }
  };

  const startEdit = async (id: string) => {
    setFieldErrors({}); setFormError(null);
    try {
      const res = await apiClient.get<{ installer: Record<string, unknown> & { seo?: Partial<SeoFormValue> } }>(API_ENDPOINTS.INSTALLER_ADMIN_BY_ID(id));
      setEditingId(id);
      setForm(formFromInstaller(res.installer));
      setSeo(toSeoFormValue(res.installer.seo));
      resetPlace();
      setOpen(true);
    } catch (err) {
      setNotice(errorsOf(err).message);
    }
  };

  const point: LatLng | null = useMemo(() => {
    const lat = Number(form.lat); const lng = Number(form.lng);
    return form.lat !== '' && form.lng !== '' && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  }, [form.lat, form.lng]);

  const onMapsLink = (value: string) => {
    set('googleMapsUrl', value);
    const p = latLngFromMapsLink(value);
    if (p) setForm((f) => ({ ...f, googleMapsUrl: value, lat: String(p.lat), lng: String(p.lng) }));
  };

  const onPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const up = await uploadImagesToCloudinary(Array.from(files).slice(0, 8 - form.photos.length), 'installers');
      setForm((f) => ({ ...f, photos: [...f.photos, ...up.map((u) => ({ url: u.url, alt: '' }))].slice(0, 8) }));
    } catch (err) {
      setFormError(errorsOf(err).message);
    } finally {
      setUploading(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setFormError(null); setFieldErrors({});
    try {
      const payload = { ...payloadFromForm(form), seo };
      if (editingId) await apiClient.put(API_ENDPOINTS.INSTALLER_ADMIN_BY_ID(editingId), payload);
      else await apiClient.post(API_ENDPOINTS.INSTALLERS_ADMIN, payload);
      setOpen(false);
      setNotice(editingId ? 'Saved. The website shows the change within a minute.' : 'Installer added. It is on the map now.');
      void load(null);
    } catch (err) {
      const { message, fields } = errorsOf(err);
      setFormError(message); setFieldErrors(fields);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editingId || !isAdmin) return;
    if (!window.confirm(`Delete "${form.name}"? It disappears from the website and app. This cannot be undone — to hide it for now, untick "Show on website" instead.`)) return;
    try {
      await apiClient.delete(API_ENDPOINTS.INSTALLER_ADMIN_BY_ID(editingId));
      setOpen(false); setNotice('Installer deleted.'); void load(null);
    } catch (err) {
      setFormError(errorsOf(err).message);
    }
  };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Installers</h1>
          <p className="text-sm text-gray-600">Fitting partners on the website&apos;s <a className="text-emerald-700 underline" href="/installers" target="_blank" rel="noreferrer">installer map</a> and in the app.</p>
        </div>
        <button type="button" onClick={startCreate} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">
          <Plus className="h-4 w-4" /> Add installer
        </button>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-4 py-2 text-sm text-emerald-900" role="status">
          {notice}<button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"><X className="h-4 w-4" /></button>
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <label className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
          <span className="sr-only">Search installers</span>
          <input className={`${input} pl-9`} placeholder="Name, city, state or pincode" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <select className={`${input} w-auto`} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Show">
          <option value="all">All</option>
          <option value="active">On website</option>
          <option value="inactive">Hidden</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr><th className="px-4 py-3">Installer</th><th className="px-4 py-3">Place</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => (
              <tr key={r._id} className="cursor-pointer hover:bg-gray-50" onClick={() => void startEdit(r._id)}>
                <td className="px-4 py-3">
                  <button type="button" className="text-left font-semibold text-gray-900 hover:text-emerald-700" onClick={(e) => { e.stopPropagation(); void startEdit(r._id); }}>{r.name}</button>
                  <div className="text-xs text-gray-500">/installers/{r.slug}</div>
                </td>
                <td className="px-4 py-3 text-gray-700">{[r.city, r.state].filter(Boolean).join(', ')} {r.pincode}</td>
                <td className="px-4 py-3 text-gray-700">{r.phone || '—'}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.isActive ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-100 text-gray-600'}`}>{r.isActive ? 'On website' : 'Hidden'}</span>
                  {r.isDemo && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">Demo</span>}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && !listError && (
              <tr><td colSpan={4} className="px-4 py-10 text-center text-gray-500">No installers yet. Use <b>Add installer</b> to put the first one on the map.</td></tr>
            )}
            {listError && (
              <tr><td colSpan={4} className="px-4 py-6 text-center text-red-600">{listError} <button type="button" className="underline" onClick={() => void load(null)}>Try again</button></td></tr>
            )}
          </tbody>
        </table>
        <div className="flex items-center justify-between border-t border-gray-100 px-4 py-3 text-xs text-gray-500">
          <span>{total !== null ? `${total} installer${total === 1 ? '' : 's'}` : ''}</span>
          {cursor && <button type="button" disabled={loading} onClick={() => void load(cursor)} className="font-semibold text-emerald-700 hover:underline disabled:opacity-50">{loading ? 'Loading…' : 'Load more'}</button>}
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40" role="dialog" aria-modal="true" aria-label={editingId ? 'Edit installer' : 'Add installer'}>
          <form onSubmit={save} className="flex h-full w-full max-w-3xl flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b px-5 py-4">
              <h2 className="text-lg font-bold">{editingId ? 'Edit installer' : 'Add installer'}</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close"><X className="h-5 w-5" /></button>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
              {formError && <div className="rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700" role="alert">{formError}</div>}

              <section className="space-y-3 rounded-xl border-2 border-emerald-600/30 bg-emerald-50/40 p-4">
                <label className="block text-sm font-bold text-gray-900" htmlFor="in-place">
                  {editingId ? 'Change location (optional)' : 'Paste the Google Maps link or the full address'}
                </label>
                <div className="flex gap-2">
                  <textarea
                    id="in-place"
                    className={`${input} min-h-[44px] flex-1`}
                    rows={2}
                    value={place}
                    onChange={(e) => setPlace(e.target.value)}
                    onPaste={(e) => { const text = e.clipboardData.getData('text'); if (text.trim()) { e.preventDefault(); setPlace(text); void findPlace(text); } }}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void findPlace(place); } }}
                    placeholder={'https://maps.app.goo.gl/…\nor: Kakkanad Car Care, Seaport-Airport Rd, Kakkanad, Kochi, Kerala 682030'}
                    autoFocus={!editingId}
                  />
                  <button type="button" onClick={() => void findPlace(place)} disabled={finding || !place.trim()} className="inline-flex items-center gap-1 self-start rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                    {finding ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />} {finding ? 'Finding…' : 'Find'}
                  </button>
                </div>
                <p className="text-xs text-gray-600">In Google Maps: open the shop → <b>Share</b> → <b>Copy link</b>, then paste here. Or copy the full address from Google.</p>
                {placeError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{placeError}</p>}
                {found && <p className="flex items-start gap-1.5 text-sm text-emerald-900" role="status"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> Found: {found}</p>}
                <FieldError text={fieldErrors.place || fieldErrors.location} />

                {point && (
                  <div className="rounded-lg border border-gray-200 bg-white p-2">
                    <InstallerMap
                      installers={[{ _id: 'pin', name: form.name || 'Installer', slug: 'pin', address: form.address, city: form.city, state: form.state, pincode: form.pincode, lat: point.lat, lng: point.lng, directionsUrl: '#', mapsUrl: '#' }]}
                      single
                      fitKey={`${form.lat},${form.lng}`}
                      height={260}
                      onPick={(p) => setForm((f) => ({ ...f, lat: String(p.lat), lng: String(p.lng) }))}
                      ariaLabel="The installer's pin. Click the map to move it."
                    />
                    <p className="px-1 pt-2 text-xs text-gray-500">Pin in the wrong spot? Zoom in and click the right place to move it.</p>
                  </div>
                )}

                <div><label className={label} htmlFor="in-name">Business name *</label><input id="in-name" className={input} value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={120} required placeholder="Filled from the link — change it if needed" /><FieldError text={fieldErrors.name} /></div>
              </section>

              <details className="group rounded-xl border border-gray-200" open={Boolean(editingId)}>
                <summary className="cursor-pointer select-none px-4 py-3 text-sm font-bold text-gray-800">More details (optional) — address, phone, hours, photos</summary>
                <div className="space-y-6 border-t px-4 py-4">
              <section className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2"><label className={label} htmlFor="in-slug">Page link (optional)</label><div className="flex items-center gap-1 text-sm text-gray-500">/installers/<input id="in-slug" className={input} value={form.slug} onChange={(e) => set('slug', e.target.value)} placeholder="made from name + city" maxLength={140} /></div><FieldError text={fieldErrors.slug} /></div>
                <div className="sm:col-span-2"><label className={label} htmlFor="in-desc">About (shown on their page)</label><textarea id="in-desc" className={input} rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={1000} /></div>
              </section>

              <section className="space-y-4">
                <h3 className="flex items-center gap-2 text-sm font-bold text-gray-800"><MapPin className="h-4 w-4 text-emerald-700" /> Address (filled from the link)</h3>
                <div><label className={label} htmlFor="in-addr">Street address</label><input id="in-addr" className={input} value={form.address} onChange={(e) => set('address', e.target.value)} maxLength={300} /><FieldError text={fieldErrors.address} /></div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div><label className={label} htmlFor="in-city">City</label><input id="in-city" className={input} value={form.city} onChange={(e) => set('city', e.target.value)} maxLength={80} /><FieldError text={fieldErrors.city} /></div>
                  <div><label className={label} htmlFor="in-state">State</label><input id="in-state" className={input} list="in-states" value={form.state} onChange={(e) => set('state', e.target.value)} maxLength={80} /><FieldError text={fieldErrors.state} /></div>
                  <div><label className={label} htmlFor="in-pin">Pincode</label><input id="in-pin" className={input} inputMode="numeric" value={form.pincode} onChange={(e) => set('pincode', e.target.value)} maxLength={6} /><FieldError text={fieldErrors.pincode} /></div>
                </div>
                <datalist id="in-states">{INDIAN_STATES.map((s) => <option key={s} value={s} />)}</datalist>
                <div><label className={label} htmlFor="in-gmap">Google Maps link (for the &ldquo;Open in Google Maps&rdquo; button)</label><input id="in-gmap" className={input} value={form.googleMapsUrl} onChange={(e) => onMapsLink(e.target.value)} placeholder="https://maps.app.goo.gl/…" /><FieldError text={fieldErrors.googleMapsUrl} /></div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><label className={label} htmlFor="in-lat">Latitude</label><input id="in-lat" className={input} inputMode="decimal" value={form.lat} onChange={(e) => set('lat', e.target.value)} placeholder="e.g. 9.9816" /></div>
                  <div><label className={label} htmlFor="in-lng">Longitude</label><input id="in-lng" className={input} inputMode="decimal" value={form.lng} onChange={(e) => set('lng', e.target.value)} placeholder="e.g. 76.2999" /></div>
                </div>
              </section>

              <section className="grid gap-4 sm:grid-cols-3">
                <h3 className="text-sm font-bold text-gray-800 sm:col-span-3">Contact</h3>
                <div><label className={label} htmlFor="in-phone">Phone</label><input id="in-phone" className={input} inputMode="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="98470 12345" /><FieldError text={fieldErrors.phone} /></div>
                <div><label className={label} htmlFor="in-wa">WhatsApp</label><input id="in-wa" className={input} inputMode="tel" value={form.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} placeholder="mobile number" /><FieldError text={fieldErrors.whatsapp} /></div>
                <div><label className={label} htmlFor="in-email">Email</label><input id="in-email" className={input} type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /><FieldError text={fieldErrors.email} /></div>
              </section>

              <section className="grid gap-4 sm:grid-cols-2">
                <div><label className={label} htmlFor="in-svc">Services (comma separated)</label><textarea id="in-svc" className={input} rows={2} value={form.services} onChange={(e) => set('services', e.target.value)} placeholder="Android screen fitting, Ambient lighting, Dash cam wiring" /></div>
                <div><label className={label} htmlFor="in-brands">Brands fitted (comma separated)</label><textarea id="in-brands" className={input} rows={2} value={form.brands} onChange={(e) => set('brands', e.target.value)} placeholder="Autobacs, Roavion" /></div>
              </section>

              <section>
                <h3 className="mb-2 text-sm font-bold text-gray-800">Opening hours</h3>
                <div className="space-y-2">
                  {WEEK_DAYS.map((day) => {
                    const h = form.hours[day];
                    return (
                      <div key={day} className="flex flex-wrap items-center gap-3 text-sm">
                        <label className="flex w-32 items-center gap-2"><input type="checkbox" checked={h.open} onChange={(e) => set('hours', { ...form.hours, [day]: { ...h, open: e.target.checked } })} /> {day}</label>
                        {h.open ? (
                          <>
                            <input type="time" className={`${input} w-32`} value={h.opens} onChange={(e) => set('hours', { ...form.hours, [day]: { ...h, opens: e.target.value } })} aria-label={`${day} opens`} />
                            <span className="text-gray-400">to</span>
                            <input type="time" className={`${input} w-32`} value={h.closes} onChange={(e) => set('hours', { ...form.hours, [day]: { ...h, closes: e.target.value } })} aria-label={`${day} closes`} />
                          </>
                        ) : <span className="text-gray-400">Closed</span>}
                      </div>
                    );
                  })}
                </div>
                <FieldError text={fieldErrors.openingHours} />
                <div className="mt-3"><label className={label} htmlFor="in-hnote">Note (optional)</label><input id="in-hnote" className={input} value={form.hoursNote} onChange={(e) => set('hoursNote', e.target.value)} maxLength={200} placeholder="e.g. Lunch break 1–2 pm" /></div>
              </section>

              <section>
                <h3 className="mb-2 text-sm font-bold text-gray-800">Photos ({form.photos.length}/8)</h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {form.photos.map((p, i) => (
                    <div key={p.url} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element -- admin preview of an uploaded image */}
                      <img src={p.url} alt={p.alt || ''} className="aspect-[4/3] w-full rounded-lg object-cover" />
                      <button type="button" className="absolute right-1 top-1 rounded-full bg-white/90 p-1" aria-label="Remove photo" onClick={() => set('photos', form.photos.filter((_, j) => j !== i))}><X className="h-3.5 w-3.5" /></button>
                      <input className={`${input} mt-1 py-1 text-xs`} placeholder="Describe the photo" value={p.alt} onChange={(e) => set('photos', form.photos.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)))} maxLength={160} />
                    </div>
                  ))}
                  {form.photos.length < 8 && (
                    <label className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-300 text-xs text-gray-500 hover:border-emerald-600">
                      <Upload className="h-5 w-5" />{uploading ? 'Uploading…' : 'Add photos'}
                      <input type="file" accept="image/*" multiple className="sr-only" disabled={uploading} onChange={(e) => { void onPhotos(e.target.files); e.target.value = ''; }} />
                    </label>
                  )}
                </div>
                <FieldError text={fieldErrors.photos} />
              </section>

              <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Show on website and app</label>

              <SeoPanel value={seo} onChange={setSeo} defaults={{ title: form.name ? `${form.name} — Car Accessory Installer${form.city ? ` in ${form.city}` : ''}` : '', description: form.description, url: form.slug ? `/installers/${form.slug}` : undefined }} />
                </div>
              </details>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t px-5 py-4">
              <button type="submit" disabled={saving || uploading || finding || !point} title={point ? undefined : 'Paste a link or address first'} className="rounded-lg bg-emerald-700 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">{saving ? 'Saving…' : editingId ? 'Save changes' : 'Add installer'}</button>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border px-4 py-2 text-sm">Cancel</button>
              {editingId && form.slug && <a href={`/installers/${form.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-emerald-700 hover:underline">View page <ExternalLink className="h-3.5 w-3.5" /></a>}
              {editingId && isAdmin && <button type="button" onClick={() => void remove()} className="ml-auto inline-flex items-center gap-1 text-sm font-semibold text-red-600 hover:underline"><Trash2 className="h-4 w-4" /> Delete</button>}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

const INDIAN_STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir',
  'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];
