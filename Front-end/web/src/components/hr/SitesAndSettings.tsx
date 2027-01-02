'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { MapPin, Plus } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { hoursText, useOfficeHours } from '@/hooks/queries/useOfficeHours';
import { describeHrError } from '@/lib/hr/errors';
import type { HrSettings, HrSettingsInput, Shift, WorkSite } from '@/lib/hr/types';
import ShiftForm from './ShiftForm';
import OfficeHoursPlan from './OfficeHoursPlan';
import StatusChip from './StatusChip';
import { SiteLocationPicker, SitesOverviewMap, latLngFromText, parseLatLng, round6 } from './SiteMap';
import { useHrList } from './useHrList';
import { HrEmpty, HrErrorState, HrLoadMore, HrLoading, HrPageHeader, hrBtnGhost, hrBtnPrimary, hrCard, hrInput } from './HrStates';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { settingsMessage, siteMessage } from './hrMessages';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type SiteDraft = { name: string; address: string; lat: string; lng: string; radiusM: string };

const toDraft = (s?: WorkSite): SiteDraft => s
  ? { name: s.name, address: s.address || '', lat: String(s.lat), lng: String(s.lng), radiusM: String(s.radiusM) }
  : { name: '', address: '', lat: '', lng: '', radiusM: '150' };

/**
 * Add or edit a site. The map and the number boxes are two views of the same
 * values: click/drag on the map fills the numbers; typing or pasting a Google
 * Maps link moves the pin. The server validates everything again on save.
 */
function SiteForm({ site, onDone }: { site?: WorkSite; onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<SiteDraft>(() => toDraft(site));
  const [paste, setPaste] = useState('');
  // The version being edited: a live refresh must not let this form overwrite someone else's newer save.
  const [rev] = useState(site?.rev);
  const [error, setError] = useState<string | null>(null);
  const point = parseLatLng(f.lat, f.lng);
  const radius = Number(f.radiusM);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), address: f.address.trim(), lat: Number(f.lat), lng: Number(f.lng), radiusM: radius };
      return site ? hrApi.updateSite(site.id, rev ?? site.rev, body) : hrApi.createSite(body);
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: hrKeys.sites() });
      showActionMessage(siteMessage(res.site, !site));
      onDone();
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { setError('Give the site a name.'); return; }
    if (!point) { setError('Place the site on the map, or type its latitude and longitude.'); return; }
    if (!Number.isFinite(radius) || radius <= 0) { setError('Set how far from the centre staff may clock in (metres).'); return; }
    setError(null);
    save.mutate();
  };
  const onPaste = (text: string) => {
    setPaste(text);
    const p = latLngFromText(text);
    if (p) setF((d) => ({ ...d, lat: String(round6(p.lat)), lng: String(round6(p.lng)) }));
  };
  const input = (k: keyof SiteDraft, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-gray-700">{label}</span>
      <input value={f[k]} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} className={hrInput} {...props} />
    </label>
  );
  return (
    <form onSubmit={submit} className={`${hrCard} mb-3 grid gap-3 p-4 sm:grid-cols-2`} aria-label={site ? `Edit ${site.name}` : 'Add a work site'}>
      {input('name', 'Site name')}
      {input('address', 'Address')}
      <div className="sm:col-span-2">
        <SiteLocationPicker
          value={point}
          radiusM={radius}
          onChange={(p) => setF((d) => ({ ...d, lat: String(p.lat), lng: String(p.lng) }))}
        />
      </div>
      <label className="block text-sm sm:col-span-2">
        <span className="mb-1 block font-medium text-gray-700">Or paste a Google Maps link / &ldquo;lat, lng&rdquo;</span>
        <input value={paste} onChange={(e) => onPaste(e.target.value)} className={hrInput} placeholder="https://maps.google.com/…@9.9816,76.2999,17z" />
      </label>
      {input('lat', 'Latitude', { inputMode: 'decimal', placeholder: '12.9716' })}
      {input('lng', 'Longitude', { inputMode: 'decimal', placeholder: '77.5946' })}
      {input('radiusM', 'Clock-in allowed within (metres)', { inputMode: 'numeric' })}
      <div className="flex items-end gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={save.isPending}>{save.isPending ? 'Saving…' : site ? 'Save changes' : 'Add site'}</button>
        <button type="button" className={hrBtnGhost} onClick={onDone} disabled={save.isPending}>Cancel</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700 sm:col-span-2">{error}</p>}
    </form>
  );
}

function Sites() {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const list = useHrList<WorkSite>(hrKeys.sites(), (cursor) => hrApi.listSites(cursor));
  const unavailable = list.isError;
  return (
    <section aria-labelledby="hr-sites" className="mb-8">
      <div className="mb-2 flex items-center justify-between">
        <h2 id="hr-sites" className="text-lg font-bold text-gray-900">Work sites</h2>
        {!adding && !unavailable && <button type="button" className={hrBtnGhost} onClick={() => { setAdding(true); setEditing(null); }}><Plus className="h-4 w-4" aria-hidden="true" /> Add site</button>}
      </div>
      {adding && <SiteForm onDone={() => setAdding(false)} />}
      {list.isError ? <HrErrorState error={list.error} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <HrEmpty title="No work sites yet">Add the showroom and workshop so staff can clock in there.</HrEmpty>
      ) : (
        <>
          {!adding && !editing && <div className="mb-3"><SitesOverviewMap sites={list.rows} /></div>}
          <ul className="grid gap-3 sm:grid-cols-2">
            {list.rows.map((s) => editing === s.id ? (
              <li key={s.id} className="sm:col-span-2"><SiteForm site={s} onDone={() => setEditing(null)} /></li>
            ) : (
              <li key={s.id} className={`${hrCard} p-4`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="flex items-center gap-1.5 font-semibold text-gray-900"><MapPin className="h-4 w-4 text-emerald-700" aria-hidden="true" /> {s.name}</p>
                  <StatusChip tone={s.active ? 'ok' : 'muted'}>{s.active ? 'In use' : 'Off'}</StatusChip>
                </div>
                {s.address && <p className="mt-1 text-sm text-gray-600">{s.address}</p>}
                <p className="mt-2 text-sm text-gray-700">Clock-in allowed within <strong>{s.radiusM} m</strong></p>
                <button type="button" className="mt-2 text-sm font-semibold text-emerald-700 hover:underline" onClick={() => { setEditing(s.id); setAdding(false); }}>
                  Edit location
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
      <p className="mt-2 text-xs text-gray-500">Staff can only clock in inside the circle. Field staff can be allowed anywhere; their punches are marked &ldquo;outside site&rdquo;.</p>
    </section>
  );
}

function Shifts() {
  const hours = hoursText(useOfficeHours());
  // A shift id, 'new', or nothing open.
  const [open, setOpen] = useState<string | null>(null);
  const list = useHrList<Shift>(hrKeys.shifts(), (cursor) => hrApi.listShifts(cursor));
  return (
    <section aria-labelledby="hr-shifts" className="mb-8">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="hr-shifts" className="text-lg font-bold text-gray-900">Shifts</h2>
        {open !== 'new' && <button type="button" className={hrBtnGhost} onClick={() => setOpen('new')}><Plus className="h-4 w-4" aria-hidden="true" /> Add a shift</button>}
      </div>
      {open === 'new' && <div className="mb-3 max-w-md"><ShiftForm onClose={() => setOpen(null)} /></div>}
      {list.isError ? <HrErrorState error={list.error} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <HrEmpty title="No shifts yet">Until one is added, everyone works {hours || 'the company hours'} with Sunday off.</HrEmpty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {list.rows.map((s) => (open === s.id ? <li key={s.id}><ShiftForm shift={s} onClose={() => setOpen(null)} /></li> : (
            <li key={s.id} className={`${hrCard} p-4 text-sm`}>
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-gray-900">{s.name}</p>
                <span className="flex gap-1">{s.isDefault && <StatusChip tone="info">Default</StatusChip>}{!s.active && <StatusChip tone="muted">Off</StatusChip>}</span>
              </div>
              <p className="mt-1 text-gray-700">{s.start} – {s.end} · {s.graceMinutes} min grace</p>
              <p className="text-gray-500">Weekly off: {s.weeklyOff.length ? s.weeklyOff.map((d) => WEEKDAYS[d]).join(', ') : 'none'}</p>
              <button type="button" className="mt-2 font-semibold text-emerald-700 underline" aria-label={`Change ${s.name}`} onClick={() => setOpen(s.id)}>Change</button>
            </li>
          )))}
        </ul>
      )}
      <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
      <p className="mt-2 text-xs text-gray-500">Grace, half day and marks are set on <Link href="/hr/rules" className="font-semibold text-emerald-700 underline">Attendance rules</Link>.</p>
    </section>
  );
}

const NUMBER_FIELDS: { key: 'maxFaceAttempts' | 'offlineMaxHours' | 'gpsMaxAccuracyM' | 'payday' | 'compOffExpiryDays' | 'earlyLeaveMaxMinutes' | 'earlyLeavePerMonth'; label: string; min: number; max: number }[] = [
  { key: 'maxFaceAttempts', label: 'Face tries before HR review', min: 1, max: 10 },
  { key: 'offlineMaxHours', label: 'Offline clock-in allowed for (hours)', min: 1, max: 168 },
  { key: 'gpsMaxAccuracyM', label: 'Reject GPS weaker than (metres)', min: 10, max: 1000 },
  { key: 'payday', label: 'Payday (day of month)', min: 1, max: 28 },
  { key: 'compOffExpiryDays', label: 'Comp-off can be used within (days of the day worked)', min: 1, max: 365 },
  { key: 'earlyLeaveMaxMinutes', label: 'Leave early: at most (minutes before closing)', min: 15, max: 240 },
  { key: 'earlyLeavePerMonth', label: 'Leave early: times a month (0 = off)', min: 0, max: 31 },
];

const ALARM_SWITCHES: { key: 'alarmClockIn' | 'alarmClockOut' | 'alarmLeftArea' | 'alarmBreakOver'; label: string }[] = [
  { key: 'alarmClockIn', label: 'Alarm: not clocked in by shift start + grace' },
  { key: 'alarmClockOut', label: 'Alarm: still clocked in at shift end' },
  { key: 'alarmLeftArea', label: 'Alarm: left the work site while clocked in (not on a break)' },
  { key: 'alarmBreakOver', label: 'Alarm: break time is over' },
];

const ALARM_NUMBERS: { key: 'alarmRepeatMinutes' | 'alarmRepeatTimes' | 'breaksPerDay' | 'breakMinutes'; label: string; min: number; max: number }[] = [
  { key: 'alarmRepeatMinutes', label: 'Unanswered alarm rings again every (minutes)', min: 1, max: 30 },
  { key: 'alarmRepeatTimes', label: 'Rings in all, then the team head is told', min: 1, max: 10 },
  { key: 'breaksPerDay', label: 'Breaks a day (0 = no limit)', min: 0, max: 6 },
  { key: 'breakMinutes', label: 'Each break (minutes)', min: 5, max: 180 },
];

const SWITCH_LABEL: Partial<Record<keyof HrSettingsInput, string>> = {
  punchMovementCheck: 'Head movement at clock-in', leaveHeadStep: 'Team head approves leave before HR',
  includeIncentives: 'Roav Points on payslips', clockInReminder: 'Reminder to clock in', clockOutReminder: 'Reminder to clock out',
};

/** One line per setting that was changed, with its new value. */
function savedSettings(input: HrSettingsInput): string[] {
  const labels = new Map<string, string>([...NUMBER_FIELDS, ...ALARM_NUMBERS, ...ALARM_SWITCHES].map((x) => [x.key, x.label]));
  return Object.entries(input).map(([k, v]) => {
    const label = SWITCH_LABEL[k as keyof HrSettingsInput] ?? labels.get(k) ?? k;
    return `${label}: ${typeof v === 'boolean' ? (v ? 'on' : 'off') : v}`;
  });
}

function SettingsForm({ settings }: { settings: HrSettings }) {
  const qc = useQueryClient();
  const [initial] = useState<Required<Omit<HrSettingsInput, 'officeHours'>>>(() => ({
    maxFaceAttempts: settings.maxFaceAttempts, offlineMaxHours: settings.offlineMaxHours, gpsMaxAccuracyM: settings.gpsMaxAccuracyM,
    payday: settings.payday, leaveHeadStep: settings.leaveHeadStep, includeIncentives: settings.includeIncentives,
    punchMovementCheck: settings.punchMovementCheck === true,
    // Older servers send nothing → the server default.
    clockInReminder: settings.clockInReminder !== false, clockOutReminder: settings.clockOutReminder !== false,
    alarmClockIn: settings.alarmClockIn !== false, alarmClockOut: settings.alarmClockOut !== false,
    alarmLeftArea: settings.alarmLeftArea !== false, alarmBreakOver: settings.alarmBreakOver !== false,
    alarmRepeatMinutes: settings.alarmRepeatMinutes ?? 5, alarmRepeatTimes: settings.alarmRepeatTimes ?? 3,
    breaksPerDay: settings.breaksPerDay ?? 2, breakMinutes: settings.breakMinutes ?? 30,
    compOffExpiryDays: settings.compOffExpiryDays ?? 60,
    earlyLeaveMaxMinutes: settings.earlyLeaveMaxMinutes ?? 120, earlyLeavePerMonth: settings.earlyLeavePerMonth ?? 2,
  }));
  const [f, setF] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = useMutation({
    mutationFn: (input: HrSettingsInput) => hrApi.updateSettings(settings.rev, input),
    onSuccess: (res, input) => {
      qc.setQueryData(hrKeys.settings(), res);
      setMsg(null);
      showActionMessage(settingsMessage('general', 'HR settings saved', savedSettings(input)));
    },
    onError: (err) => {
      const v = describeHrError(err);
      setMsg({ ok: false, text: v.message });
      if (v.kind === 'conflict') qc.invalidateQueries({ queryKey: hrKeys.settings() });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const changed: HrSettingsInput = {};
    (Object.keys(f) as (keyof typeof f)[]).forEach((k) => { if (f[k] !== initial[k]) (changed as Record<string, unknown>)[k] = f[k]; });
    if (!Object.keys(changed).length) { setMsg({ ok: true, text: 'Nothing has changed.' }); return; }
    save.mutate(changed);
  };
  return (
    <form onSubmit={submit} className={`${hrCard} grid gap-4 p-4 sm:grid-cols-2`}>
      {NUMBER_FIELDS.map((n) => (
        <label key={n.key} className="block text-sm">
          <span className="mb-1 block font-medium text-gray-700">{n.label}</span>
          <input
            type="number" min={n.min} max={n.max} value={f[n.key]} className={hrInput}
            onChange={(e) => setF((p) => ({ ...p, [n.key]: Number(e.target.value) }))}
          />
        </label>
      ))}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={f.punchMovementCheck} onChange={(e) => setF((p) => ({ ...p, punchMovementCheck: e.target.checked }))} />
        <span>
          Ask for a head movement at clock-in
          <span className="block text-xs text-gray-500">
            Off: one quick look at the camera. On: staff also turn their head or move closer, which a photo of a face cannot do.
          </span>
        </span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.leaveHeadStep} onChange={(e) => setF((p) => ({ ...p, leaveHeadStep: e.target.checked }))} />
        Team head approves leave before HR
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.includeIncentives} onChange={(e) => setF((p) => ({ ...p, includeIncentives: e.target.checked }))} />
        Show approved Roav Points on payslips
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.clockInReminder} onChange={(e) => setF((p) => ({ ...p, clockInReminder: e.target.checked }))} />
        Phone reminder: &ldquo;You haven&rsquo;t clocked in&rdquo; (15 min after shift start + grace)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.clockOutReminder} onChange={(e) => setF((p) => ({ ...p, clockOutReminder: e.target.checked }))} />
        Phone reminder: &ldquo;Forgot to clock out?&rdquo; (1 hour after shift end)
      </label>
      <fieldset className="grid gap-3 border-t border-gray-100 pt-3 sm:col-span-2 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-bold text-gray-900">Phone alarms (RV Team app)</legend>
        <p className="text-xs text-gray-500 sm:col-span-2">The phone rings for at least 10 seconds with vibration, even on silent, and asks for a reason. The answers are on Alarm reasons.</p>
        {ALARM_SWITCHES.map((a) => (
          <label key={a.key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f[a.key]} onChange={(e) => setF((p) => ({ ...p, [a.key]: e.target.checked }))} />
            {a.label}
          </label>
        ))}
        {ALARM_NUMBERS.map((n) => (
          <label key={n.key} className="block text-sm">
            <span className="mb-1 block font-medium text-gray-700">{n.label}</span>
            <input
              type="number" min={n.min} max={n.max} value={f[n.key]} className={hrInput}
              onChange={(e) => setF((p) => ({ ...p, [n.key]: Number(e.target.value) }))}
            />
          </label>
        ))}
      </fieldset>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="submit" className={hrBtnPrimary} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save settings'}</button>
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
      </div>
    </form>
  );
}

function Settings() {
  const q = useQuery({ queryKey: hrKeys.settings(), queryFn: () => hrApi.getSettings(), retry: false });
  return (
    <section aria-labelledby="hr-settings">
      <h2 id="hr-settings" className="mb-2 text-lg font-bold text-gray-900">HR settings</h2>
      {q.isPending ? <HrLoading /> : q.isError ? <HrErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        // Remount on a new rev so the form shows what the server now holds.
        <SettingsForm key={q.data.settings.rev} settings={q.data.settings} />
      )}
      <p className="mt-2 text-xs text-gray-500">PF, ESI and professional-tax rates are set with the accountant and are not changed here.</p>
    </section>
  );
}

function OfficeHours() {
  const q = useQuery({ queryKey: hrKeys.settings(), queryFn: () => hrApi.getSettings(), retry: false });
  // Loading and errors are shown once, by the settings form below (the same request).
  return q.data ? <OfficeHoursPlan settings={q.data.settings} /> : null;
}

export default function SitesAndSettings() {
  return (
    <div className="max-w-5xl">
      <HrPageHeader title="Work sites & settings" />
      <Sites />
      <OfficeHours />
      <Shifts />
      <Settings />
    </div>
  );
}
