/** The installer journey on an order: the ten stages, who is next, the proof, and this person's own steps. */
import { useRef, useState } from 'react';
import { Modal, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { InstallerJourney, InstallerStep } from '../api';
import type { Frame } from '../api/types';
import { opsPaths } from '../api/ops';
import { todayIST } from '../lib/customPayment';
import { formatDay, formatWhen } from '../lib/dates';
import {
  checkText, emptyDraft, isBad, isSkipped, MAX_PHOTOS, onlyReason, STEP_BUTTONS, STEP_FORMS, stepBody, stepButton, stepMissing, stepTitle, waitingText, type StepDraft,
} from '../lib/installerJourney';
import { AuthImage } from '../tasks/AuthImage';
import { colors, radius, spacing } from '../theme';
import { Button, Field, T, type IconName } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { DateField } from '../ui/DateField';
import { FilterChip } from '../ui/premium';

type Signed = NonNullable<InstallerJourney['customer']>;
type Photo = { id: string };

const STATE: Record<InstallerJourney['stages'][number]['state'], { icon: IconName; color: string; word: string }> = {
  done: { icon: 'checkmark-circle', color: colors.green, word: 'Done' },
  now: { icon: 'time', color: colors.warn, word: 'Waiting' },
  problem: { icon: 'alert-circle', color: colors.bad, word: 'Problem' },
  later: { icon: 'ellipse-outline', color: colors.muted, word: 'Not yet' },
};

function Photos({ orderId, photos }: { orderId: string; photos: Photo[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!photos.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
      {photos.map((p) => <AuthImage key={p.id} url={opsPaths.installerPhoto(orderId, p.id)} failedText="Photo did not load" style={{ width: 64, height: 64 }} onPress={() => setOpen(p.id)} />)}
      <Modal visible={!!open} animationType="fade" onRequestClose={() => setOpen(null)}>
        <View style={{ flex: 1, backgroundColor: colors.bg, padding: spacing.lg, paddingTop: 56, gap: spacing.md }}>
          {open ? <AuthImage url={opsPaths.installerPhoto(orderId, open)} fit="contain" failedText="The photo did not load. Close it and try again." style={{ width: '100%', height: undefined, flex: 1 }} /> : null}
          <Button label="Close" onPress={() => setOpen(null)} />
        </View>
      </Modal>
    </View>
  );
}

function Fact({ title, value, signed, orderId, photos }: { title: string; value: string; signed: Signed; orderId: string; photos?: Photo[] }) {
  return (
    <View style={{ gap: 1 }}>
      <T kind="caption">{title}</T>
      <T>{value}</T>
      {signed.note ? <T kind="small">{signed.note}</T> : null}
      <T kind="caption">{signed.by} · {formatWhen(signed.at)}</T>
      {photos ? <Photos orderId={orderId} photos={photos} /> : null}
    </View>
  );
}

function StepFormView({ step, journey: j, busy, onSave, onCancel }: {
  step: InstallerStep; journey: InstallerJourney; busy: boolean; onSave: (body: Record<string, string>, photos: Frame[]) => void; onCancel: () => void;
}) {
  const f = STEP_FORMS[step];
  const [draft, setDraft] = useState<StepDraft>(() => emptyDraft(step, todayIST()));
  const [photos, setPhotos] = useState<Frame[]>([]);
  const [error, setError] = useState('');
  const set = (patch: Partial<StepDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const answer = (key: string, v: 'ok' | 'problem') => setDraft((x) => ({ ...x, answers: { ...x.answers, [key]: v } }));
  const d = { ...draft, photos: photos.length };
  const late = onlyReason(step, j);
  const skipped = isSkipped(step, j, d);
  const checking = !!f.checklist && !skipped;
  const withPhotos = checking || step === 'problem';
  const submit = () => {
    const why = stepMissing(step, j, d);
    setError(why);
    if (!why && !busy) onSave(stepBody(step, j, d), withPhotos ? photos : []);
  };
  return (
    <View style={{ gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
      <T kind="bodyBold">{stepTitle(step, j)}</T>
      {step === 'agree' && j.customer?.date ? <T>The customer can come on {formatDay(j.customer.date)}. Call the installer and confirm this day.</T> : null}
      {step === 'undo' && j.undo ? <T>This takes back: {STEP_FORMS[j.undo].title}</T> : null}
      {late ? <T kind="small">The product has already reached the installer, so it can no longer be checked before dispatch. Write why it was not checked.</T> : null}
      {f.date ? <DateField label={f.date} value={draft.date} onChange={(date) => set({ date })} /> : null}
      {checking ? j.checklist.map(({ key, label }) => (
        <View key={key} style={{ gap: 4 }}>
          <T kind="small">{label}</T>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <FilterChip label="Good" on={draft.answers[key] === 'ok'} onPress={() => answer(key, 'ok')} />
            <FilterChip label="Problem" on={draft.answers[key] === 'problem'} onPress={() => answer(key, 'problem')} />
          </View>
        </View>
      )) : null}
      {f.how ? (
        <View style={{ gap: 6 }}>
          <FilterChip label="It can be fitted, or was repaired" on={draft.how === 'fine'} onPress={() => set({ how: 'fine' })} />
          <FilterChip label="A replacement is coming" on={draft.how === 'replaced'} onPress={() => set({ how: 'replaced' })} />
        </View>
      ) : null}
      {withPhotos ? <AttachmentStrip label={`Photos (${photos.length} of ${MAX_PHOTOS})`} files={photos} onChange={setPhotos} max={MAX_PHOTOS} pdf={false} /> : null}
      <Field label={skipped ? 'Why was it not checked before dispatch?' : (checking && isBad(d) && 'What is wrong') || f.words} value={draft.note} onChangeText={(note) => set({ note })} multiline maxLength={500} />
      {step === 'before' && !late && !j.lifeCycle ? <FilterChip label="It could not be checked before dispatch" on={draft.skipped} onPress={() => set({ skipped: !draft.skipped })} /> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" onPress={onCancel} disabled={busy} style={{ flex: 1 }} />
        <Button label={f.save} variant={f.danger ? 'danger' : 'primary'} loading={busy} onPress={submit} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export function InstallerJourneyView({ orderId, journey: j, open, busy, onOpen, onStep }: {
  orderId: string; journey: InstallerJourney; open: InstallerStep | null; busy: boolean;
  onOpen: (s: InstallerStep | null) => void; onStep: (step: InstallerStep, body: Record<string, string>, photos: Frame[]) => void;
}) {
  // One id per filled form: the same answers sent again are the same save, new answers a new one.
  const sent = useRef({ key: '', id: '' });
  const save = (step: InstallerStep, body: Record<string, string>, photos: Frame[]) => {
    const key = JSON.stringify([step, body, photos.map((p) => p.uri)]);
    if (sent.current.key !== key) sent.current = { key, id: newId() };
    onStep(step, { ...body, requestId: sent.current.id }, photos);
  };
  const next = new Set<string>(j.waiting.map((w) => w.key));
  const p = j.problem;
  return (
    <View style={{ gap: spacing.md }}>
      <View style={{ gap: 6 }} accessibilityLabel="Installer journey">
        {j.stages.map((s) => {
          const look = STATE[s.state];
          return (
            <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Ionicons name={look.icon} size={20} color={look.color} />
              <T kind={s.state === 'later' ? 'small' : 'bodyBold'} style={{ flex: 1 }}>{s.label}</T>
              <T kind="caption" style={{ color: look.color }}>{look.word}</T>
            </View>
          );
        })}
      </View>
      {j.stopped ? <T kind="small">The order was cancelled or returned. Nothing is waiting here.</T> : null}
      {p && !p.closed ? (
        <View style={{ gap: 4, backgroundColor: colors.badSoft, borderRadius: radius.sm, padding: spacing.md }}>
          <T kind="bodyBold" style={{ color: colors.bad }}>Product problem: the installation is on hold</T>
          <T>{p.note}</T>
          <T kind="small">{p.points}</T>
          <T kind="caption">{p.by} · {formatWhen(p.at)}</T>
          <Photos orderId={orderId} photos={p.photos} />
        </View>
      ) : null}
      {j.waiting.length ? (
        <View style={{ gap: 2 }}>
          <T kind="label">Waiting now</T>
          {j.waiting.map((w) => <T key={w.key} kind={w.mine ? 'bodyBold' : 'small'}>{waitingText(w)}</T>)}
        </View>
      ) : null}
      {j.customer?.date ? <Fact orderId={orderId} title="Customer can come" value={formatDay(j.customer.date)} signed={j.customer} /> : null}
      {j.ask ? <Fact orderId={orderId} title="Another date needed" value="Operations asked GTM" signed={j.ask} /> : null}
      {j.agreed?.date ? <Fact orderId={orderId} title="Installer agreed to" value={formatDay(j.agreed.date)} signed={j.agreed} /> : null}
      {j.before ? <Fact orderId={orderId} title={j.lifeCycle ? 'Product when it reached us' : 'Product before dispatch'} value={checkText(j.before)} signed={j.before} photos={j.before.photos} /> : null}
      {j.release ? <Fact orderId={orderId} title="Sending to the garage" value="Allowed without the usual steps" signed={j.release} /> : null}
      {j.arrived?.date ? <Fact orderId={orderId} title="Reached the installer" value={formatDay(j.arrived.date)} signed={j.arrived} /> : null}
      {j.after ? <Fact orderId={orderId} title="Product at the installer" value={checkText(j.after)} signed={j.after} photos={j.after.photos} /> : null}
      {j.fitted?.date ? <Fact orderId={orderId} title="Installation completed" value={formatDay(j.fitted.date)} signed={j.fitted} /> : null}
      {j.handover?.date ? <Fact orderId={orderId} title="Vehicle back with the customer" value={formatDay(j.handover.date)} signed={j.handover} /> : null}
      {open && j.can[open] ? <StepFormView key={open} step={open} journey={j} busy={busy} onSave={(body, photos) => save(open, body, photos)} onCancel={() => onOpen(null)} />
        : STEP_BUTTONS.filter((b) => j.can[b.step]).map((b) => (
          <Button key={b.step} label={stepButton(b, j)} variant={b.danger ? 'danger' : next.has(b.step) ? 'primary' : undefined} onPress={() => onOpen(b.step)} />
        ))}
    </View>
  );
}
