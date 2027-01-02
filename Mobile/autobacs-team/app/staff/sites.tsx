/** HR: where people may clock in, and the shifts they work. A site is placed on the map, by link, or by standing there. */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, hrSetupApi } from '../../src/api';
import type { ShiftSetup, SiteInput, SiteSetup } from '../../src/api/hrSetup';
import { Note, Picks } from '../../src/calendar/ui';
import { useHoursOn } from '../../src/hooks/useOfficeHours';
import { formatClock, istDate } from '../../src/lib/dates';
import { hoursText } from '../../src/lib/officeHours';
import { readLocation } from '../../src/punch/capture';
import { HrGate } from '../../src/staff/Gate';
import { placeFromText, placeText, siteForm, siteInput, siteOnMap, weeklyOffText, type SiteForm as SiteFields } from '../../src/staff/hrSettings';
import { ShiftForm } from '../../src/staff/ShiftForm';
import { useSettingsChanged } from '../../src/staff/settingsChanged';
import { useSend } from '../../src/staff/useSend';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, SkeletonList, T } from '../../src/ui';
import { SiteMap } from '../../src/ui/SiteMap';

export default function SitesScreen() {
  return <HrGate><Sites /></HrGate>;
}

function Sites() {
  const hours = useHoursOn(istDate());
  const sites = useQuery({ queryKey: ['hr-setup', 'sites'], queryFn: () => hrSetupApi.sites() });
  const shifts = useQuery({ queryKey: ['hr-setup', 'shifts'], queryFn: () => hrSetupApi.shifts() });
  const [form, setForm] = useState<'new' | SiteSetup | null>(null);
  const [shift, setShift] = useState<'new' | ShiftSetup | null>(null);
  const [saved, setSaved] = useState('');
  const [savedShift, setSavedShift] = useState('');
  const open = (which: 'new' | SiteSetup) => { setSaved(''); setForm(which); };
  if (form) {
    return (
      <Screen edges={['bottom']}>
        <SiteCard before={form === 'new' ? undefined : form} onClose={(name) => { setForm(null); setSaved(name ? `${name} saved.` : ''); }} />
      </Screen>
    );
  }
  if (shift) {
    return (
      <Screen edges={['bottom']}>
        <ShiftForm before={shift === 'new' ? undefined : shift} onClose={(name) => { setShift(null); setSavedShift(name ? `${name} saved.` : ''); }} />
      </Screen>
    );
  }
  return (
    <Screen edges={['bottom']} onRefresh={() => Promise.all([sites.refetch(), shifts.refetch()])}>
      <T kind="h2">Work sites</T>
      {saved ? <Note tone="info">{saved}</Note> : null}
      {sites.isPending ? <SkeletonList rows={4} /> : !sites.data ? <ErrorState message={errorMessage(sites.error)} onRetry={() => void sites.refetch()} /> : (
        <>
          <Button label="Add site" icon="add" onPress={() => open('new')} />
          {sites.data.length ? <SiteMap setup sites={sites.data.filter((s) => s.active)} fix={null} /> : <Card><T kind="small">No work sites yet. Add the showroom and workshop so staff can clock in there.</T></Card>}
          {sites.data.map((s) => (
            <Card key={s.id} style={{ gap: spacing.sm }}>
              <T kind="bodyBold">{s.name}</T>
              {s.address ? <T kind="small">{s.address}</T> : null}
              <T kind="small">{`Clock-in allowed within ${s.radiusM} m`}</T>
              <Picks><Chip label={s.active ? 'In use' : 'Off'} tone={s.active ? 'ok' : 'grey'} /></Picks>
              <Button label="Edit location" onPress={() => open(s)} />
            </Card>
          ))}
          <T kind="caption">Staff can only clock in inside the circle. Field staff can be allowed anywhere; their clock-ins are marked “outside site”.</T>
        </>
      )}
      <T kind="h2">Shifts</T>
      {savedShift ? <Note tone="info">{savedShift}</Note> : null}
      {shifts.data ? <Button label="Add a shift" icon="add" onPress={() => { setSavedShift(''); setShift('new'); }} /> : null}
      {shifts.isPending ? <SkeletonList rows={2} /> : !shifts.data ? <ErrorState message={errorMessage(shifts.error)} onRetry={() => void shifts.refetch()} /> : !shifts.data.length ? (
        <Card><T kind="small">No shifts yet. Until one is added, everyone works {hours ? hoursText(hours) : 'the company hours'} with Sunday off.</T></Card>
      ) : shifts.data.map((s) => (
        <Card key={s.id} style={{ gap: spacing.sm }}>
          <T kind="bodyBold">{s.name}</T>
          <T kind="small">{`${formatClock(s.start)} to ${formatClock(s.end)} · ${s.graceMinutes} min grace`}</T>
          <T kind="small">{`Weekly off: ${weeklyOffText(s.weeklyOff)}`}</T>
          {s.isDefault || !s.active ? <Picks>{s.isDefault ? <Chip label="Default" tone="info" /> : null}{s.active ? null : <Chip label="Off" />}</Picks> : null}
          <Button label="Change" onPress={() => { setSavedShift(''); setShift(s); }} />
        </Card>
      ))}
      <T kind="caption">Grace, half day and marks are set on Attendance rules.</T>
    </Screen>
  );
}

const WHY_NOT = { denied: 'Allow location for this app in the phone’s settings, then try again.', off: 'Turn on location on this phone, then try again.', failed: 'Could not find where you are. Step outside or type the place.' };

function SiteCard({ before, onClose }: { before?: SiteSetup; onClose: (savedName: string) => void }) {
  const [f, setF] = useState(() => siteForm(before));
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState('');
  const [here, setHere] = useState({ busy: false, text: '' });
  const changed = useSettingsChanged();
  const set = (patch: Partial<SiteFields>) => setF((was) => ({ ...was, ...patch }));
  const save = useSend((input: SiteInput) => (before ? hrSetupApi.saveSite(before.id, before.rev, input) : hrSetupApi.createSite(input)), { success: (s) => { changed(); onClose(s.name); }, error: changed });
  const submit = () => {
    const out = siteInput(f);
    setProblem('problem' in out ? out.problem : '');
    if ('input' in out) save.send(out.input);
  };
  const paste = (text: string) => {
    setLink(text);
    const p = placeFromText(text);
    if (p) set(placeText(p));
  };
  const fromHere = async () => {
    if (here.busy) return;
    setHere({ busy: true, text: '' });
    const r = await readLocation({ sites: [], anywhereAllowed: false });
    if (!r.ok) { setHere({ busy: false, text: WHY_NOT[r.reason] }); return; }
    if (r.reading.mocked) { setHere({ busy: false, text: 'This phone is using a fake location. Turn that off, then try again.' }); return; }
    set(placeText(r.reading));
    setHere({ busy: false, text: r.reading.accuracyM === null ? 'Set to where you are now.' : `Set to where you are now, right to within ${Math.ceil(r.reading.accuracyM)} m.` });
  };
  const drawn = useSettled(f);
  const onMap = siteOnMap(drawn);
  return (
    <>
      <Card style={{ gap: spacing.md }}>
        <T kind="h2">{before ? `Edit ${before.name}` : 'Add a work site'}</T>
        <Field label="Site name" value={f.name} onChangeText={(name) => set({ name })} maxLength={80} />
        <Field label="Address" value={f.address} onChangeText={(address) => set({ address })} maxLength={400} multiline />
        <T kind="small">Tap the map where the site is. The green circle is where staff can clock in.</T>
        <SiteMap setup sites={onMap ? [onMap] : []} fix={null} height={280} onPick={(p) => set(placeText(p))} />
        <Button label="Use my current location" icon="locate-outline" loading={here.busy} onPress={() => void fromHere()} />
        {here.text ? <T kind="caption">{here.text}</T> : null}
        <Field label="Or paste a Google Maps link, or “lat, lng”" value={link} onChangeText={paste} autoCapitalize="none" autoCorrect={false} placeholder="9.9816, 76.2999" />
        {link.trim() && !placeFromText(link) ? <T kind="caption">This link does not carry the place (short links do not). Tap the map instead.</T> : null}
        <Field label="Latitude" value={f.lat} onChangeText={(lat) => set({ lat })} keyboardType="numbers-and-punctuation" maxLength={14} />
        <Field label="Longitude" value={f.lng} onChangeText={(lng) => set({ lng })} keyboardType="numbers-and-punctuation" maxLength={14} />
        <Field label="Clock-in allowed within (metres)" value={f.radiusM} onChangeText={(radiusM) => set({ radiusM })} keyboardType="number-pad" maxLength={4} />
      </Card>
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label={before ? 'Save changes' : 'Add site'} variant="primary" loading={save.busy} onPress={submit} />
      <Button label="Cancel" disabled={save.busy} onPress={() => onClose('')} />
    </>
  );
}

/** The value once typing has paused, so the map is not rebuilt at every key. */
function useSettled<V>(value: V, ms = 600): V {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}
