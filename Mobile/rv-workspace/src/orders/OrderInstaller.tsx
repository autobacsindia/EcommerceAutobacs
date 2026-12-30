/**
 * "Customer needs an installer" on an order (RV web OrderInstallerCard), for everyone
 * who can open it. Anyone marks it; Operations writes down who they found. It is a side
 * note: it holds nothing up, and nobody outside the team is messaged.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, opsApi, type InstallerDetails, type InstallerRequest, type InstallerSearch, type InstallerStep, type OrderInstaller } from '../api';
import { formatDay, formatWhen } from '../lib/dates';
import { stepSaid } from '../lib/installerJourney';
import { detailsStart, INSTALLER_CHIP, pickedDetails, readablePhone } from '../lib/installerRequest';
import { INSTALLER_REQUESTS_KEY, INSTALLERS_KEY, orderInstallerKey, WORK_QUEUE_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Chip, Field, Segmented, T } from '../ui';
import { ContactButtons } from '../ui/Contact';
import { DateField } from '../ui/DateField';
import { Section } from '../ui/kit';
import { FilterChip } from '../ui/premium';
import { showToast } from '../ui/toast';
import { useDebounced } from '../ui/useDebounced';
import { InstallerJourneyView } from './InstallerJourney';

/** The marker on order rows; nothing when nobody asked for an installer. */
export function InstallerChip({ status }: { status?: InstallerSearch | null }) {
  const c = status ? INSTALLER_CHIP[status] : null;
  return c ? <Chip label={c.label} tone={c.tone} icon="construct-outline" /> : null;
}

type Change = () => Promise<OrderInstaller>;
type FormProps<V> = { busy: boolean; onSave: (v: V) => void; onCancel: () => void };

function Buttons({ save, danger, busy, onSave, onCancel }: { save: string; danger?: boolean; busy: boolean; onSave: () => void; onCancel: () => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <Button label="Cancel" onPress={onCancel} disabled={busy} style={{ flex: 1 }} />
      <Button label={save} variant={danger ? 'danger' : 'primary'} loading={busy} onPress={onSave} style={{ flex: 1 }} />
    </View>
  );
}

function WordsForm({ label, start = '', save, danger, busy, onSave, onCancel }: FormProps<string> & { label: string; start?: string; save: string; danger?: boolean }) {
  const [text, setText] = useState(start);
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label={label} value={text} onChangeText={setText} multiline maxLength={500} />
      <Buttons save={save} danger={danger} busy={busy} onSave={() => onSave(text.trim())} onCancel={onCancel} />
    </View>
  );
}

const STEPS: { value: InstallerSearch; label: string }[] = [
  { value: 'needed', label: 'Still looking' }, { value: 'found', label: 'Found' }, { value: 'done', label: 'Fitting done' },
];

/** `journey`: the day and "done" have their own steps, so this form only says who and where. */
function DetailsForm({ request, journey, busy, onSave, onCancel }: FormProps<InstallerDetails> & { request: InstallerRequest; journey: boolean }) {
  const [form, setForm] = useState(() => detailsStart(request));
  const [word, setWord] = useState('');
  const term = useDebounced(word.trim(), 350);
  const listed = useQuery({
    queryKey: [...INSTALLERS_KEY, 'pick', term], queryFn: () => opsApi.installers({ status: 'all', q: term }), enabled: term.length >= 2,
  });
  const set = (patch: Partial<InstallerDetails>) => setForm((f) => ({ ...f, ...patch }));
  const naming = form.status !== 'needed';
  const found = listed.data?.items.slice(0, 8) ?? [];
  return (
    <View style={{ gap: spacing.sm }}>
      <Segmented value={form.status} onChange={(status) => set({ status })} options={journey ? STEPS.filter((s) => s.value !== 'done') : STEPS} />
      {naming ? (
        <>
          <Field label="Find in our installer list (optional)" value={word} onChangeText={setWord} placeholder="Name, city or pincode" autoCorrect={false} />
          {term.length >= 2 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {found.map((i) => <FilterChip key={i._id} label={[i.name, i.city].filter(Boolean).join(' · ')} on={form.installerId === i._id} onPress={() => { set(pickedDetails(i)); setWord(''); }} />)}
              {listed.isPending ? <T kind="caption">Searching…</T> : null}
              {listed.error ? <T kind="caption">Could not search the list. You can type the details below.</T> : null}
              {listed.data && !found.length ? <T kind="caption">Not on our list. Type the details below.</T> : null}
            </View>
          ) : null}
          {/* A name typed over a chosen one is no longer that installer. */}
          <Field label="Installer’s name" value={form.name} onChangeText={(name) => set({ name, installerId: null })} maxLength={120} />
          <Field label="Phone (optional)" value={form.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" maxLength={20} />
          <Field label={journey ? 'Where the customer brings the vehicle' : 'Place (optional)'} value={form.place} onChangeText={(place) => set({ place })} maxLength={200} />
          {journey ? (
            <>
              <Field label="Workshop name (optional)" value={form.workshop ?? ''} onChangeText={(workshop) => set({ workshop })} maxLength={120} />
              <Field label="Workshop address (this or the place above is needed before the date is confirmed)" value={form.address ?? ''} onChangeText={(address) => set({ address })} maxLength={300} />
            </>
          ) : <DateField label="Fitting date (optional)" value={form.date} onChange={(date) => set({ date })} />}
          {form.date && !journey ? <Button label="Clear the date" variant="ghost" onPress={() => set({ date: '' })} /> : null}
        </>
      ) : request.installer ? (
        <T kind="small">{request.installer.name} will be cleared from this order. The name stays in the history.</T>
      ) : null}
      <Field label="Note (optional)" value={form.note} onChangeText={(note) => set({ note })} multiline maxLength={500}
        placeholder={naming ? 'Charges agreed, timing' : 'Who you have called so far'} />
      <Buttons save="Save" busy={busy} onSave={() => onSave(form)} onCancel={onCancel} />
    </View>
  );
}

export function OrderInstallerCard({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const key = orderInstallerKey(orderId);
  const [open, setOpen] = useState<'mark' | 'note' | 'remove' | 'details' | null>(null);
  const [asked, setStep] = useState<InstallerStep | null>(null);
  const [past, setPast] = useState(false);
  const sending = useRef(false);
  const q = useQuery({ queryKey: key, queryFn: () => opsApi.orderInstaller(orderId) });
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (run: Change) => run(),
    onSuccess: (next) => {
      setOpen(null);
      setStep(null);
      qc.setQueryData(key, next);
      for (const queryKey of [INSTALLER_REQUESTS_KEY, WORK_QUEUE_KEY, ['orders']]) void qc.invalidateQueries({ queryKey });
    },
    // Somebody may have changed it meanwhile: show the latest, keep what was typed.
    onError: () => void qc.invalidateQueries({ queryKey: key }),
    onSettled: () => { sending.current = false; },
  });
  // A second tap in the same instant, before the button greys out, sends nothing.
  const send = (run: Change) => { if (!sending.current) { sending.current = true; save.mutate(run); } };
  const show = (what: typeof open) => { save.reset(); setOpen(what); };
  const close = () => show(null);

  if (q.isPending) return null;
  if (!q.data) {
    return (
      <Section title="Installer">
        <T kind="small" style={{ color: colors.bad }}>Could not load the installer details. {errorMessage(q.error)}</T>
        <Button label="Try again" onPress={() => void q.refetch()} loading={q.isFetching} />
      </Section>
    );
  }
  const { request: r, can, rev, history, journey } = q.data;
  // Someone else may have done this step meanwhile: its form closes, the other buttons come back.
  const step = asked && journey?.can[asked] ? asked : null;
  if (!r && !can.mark && !history.length) return null;
  const i = r?.installer;
  const busy = save.isPending;
  return (
    <Section title="Installer">
      {r ? (
        <>
          <View style={{ flexDirection: 'row' }}><InstallerChip status={r.status} /></View>
          <T kind="caption">Marked by {r.neededBy} · {formatWhen(r.neededAt)}</T>
          {q.data.waitingForPayment ? <T kind="small" style={{ color: colors.warn }}>Operations will see this once the order is paid.</T> : null}
          {r.note && open !== 'note' ? <T>{r.note}</T> : null}
          {i && open !== 'details' ? (
            <View style={{ gap: 4, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line }}>
              <T kind="bodyBold">{i.name}</T>
              {i.phone || i.place || i.workshop || i.address ? <T kind="small">{[readablePhone(i.phone), i.workshop, i.address, i.place].filter(Boolean).join(' · ')}</T> : null}
              {i.date ? <T kind="small">Fitting date: {formatDay(i.date)}</T> : null}
              {i.phone ? <ContactButtons phone={i.phone} /> : null}
            </View>
          ) : null}
          {r.operationsNote && open !== 'details' ? <T kind="small">Operations: {r.operationsNote}</T> : null}
          {!i && !can.record && !journey && !q.data.waitingForPayment ? <T kind="small">Operations is finding an installer. The details will show here.</T> : null}
        </>
      ) : null}

      {r && journey && open === null ? (
        <InstallerJourneyView orderId={orderId} journey={journey} open={step} busy={busy} onOpen={(s) => { save.reset(); setStep(s); }}
          onStep={(name, body, photos) => send(async () => {
            const next = await opsApi.installerStep(orderId, name, rev, body, photos);
            showToast({ text: stepSaid(name, next) });
            return next;
          })} />
      ) : null}

      {open === 'mark' ? <WordsForm label="Anything Operations should know? (optional)" save="Mark it" busy={busy} onSave={(note) => send(() => opsApi.markInstallerNeeded(orderId, note))} onCancel={close} /> : null}
      {r && open === 'note' ? <WordsForm label="Note" start={r.note} save="Save note" busy={busy} onSave={(note) => send(() => opsApi.editInstallerNote(orderId, rev, note))} onCancel={close} /> : null}
      {r && open === 'remove' ? <WordsForm label="Why is an installer not needed? (optional)" save="Take it off" danger busy={busy} onSave={(why) => send(() => opsApi.removeInstallerNeed(orderId, rev, why))} onCancel={close} /> : null}
      {r && open === 'details' ? <DetailsForm request={r} journey={!!journey} busy={busy} onSave={(d) => send(() => opsApi.recordInstaller(orderId, rev, d))} onCancel={close} /> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}

      {open === null && step === null ? (
        <>
          {can.mark ? <Button label="Customer needs an installer" icon="construct-outline" onPress={() => show('mark')} /> : null}
          {can.record ? <Button label={i ? 'Change installer details' : 'Add installer details'} variant={i && journey ? 'outline' : 'primary'} onPress={() => show('details')} /> : null}
          {can.editNote || can.remove ? (
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              {can.editNote ? <Button label={r?.note ? 'Edit note' : 'Add a note'} onPress={() => show('note')} style={{ flex: 1 }} /> : null}
              {can.remove ? <Button label="Not needed" onPress={() => show('remove')} style={{ flex: 1 }} /> : null}
            </View>
          ) : null}
        </>
      ) : null}
      {history.length ? <Button label={past ? 'Hide history' : `Installer history (${history.length})`} variant="ghost" onPress={() => setPast(!past)} /> : null}
      {past ? history.map((h, n) => (
        <View key={`${h.at}-${n}`} style={{ gap: 2 }}>
          <T kind="small">{h.action}</T>
          <T kind="caption">{h.by} · {formatWhen(h.at)}{h.note ? ` · ${h.note}` : ''}</T>
        </View>
      )) : null}
    </Section>
  );
}
