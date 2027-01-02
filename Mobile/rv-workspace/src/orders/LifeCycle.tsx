/**
 * The customer call, the handover date and how it went, on an order (RV web LifeCycleCard).
 * Shows nothing while the life cycle is switched off, or on an order from before it.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, opsApi, type LifeCycleSave, type OrderLifeCycle } from '../api';
import { formatDay, formatWhen } from '../lib/dates';
import { callMissing, feedbackMissing, type CallDraft, type FeedbackDraft } from '../lib/lifeCycle';
import { INSTALLER_REQUESTS_KEY, orderInstallerKey, orderLifeCycleKey } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { Section } from '../ui/kit';
import { FilterChip } from '../ui/premium';

type FormProps = { busy: boolean; onSave: (v: LifeCycleSave) => void; onCancel: () => void };

function Buttons({ label, danger, error, busy, onSave, onCancel }: { label: string; danger?: boolean; error: string; busy: boolean; onSave: () => void; onCancel: () => void }) {
  return (
    <>
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" onPress={onCancel} disabled={busy} style={{ flex: 1 }} />
        <Button label={label} variant={danger ? 'danger' : 'primary'} loading={busy} onPress={onSave} style={{ flex: 1 }} />
      </View>
    </>
  );
}

function CallForm({ call, ...p }: FormProps & { call: OrderLifeCycle['call'] }) {
  const [d, setD] = useState<CallDraft>({ needs: call?.needs ?? '', fitting: call?.fitting ?? null, handoverDate: call?.handoverDate ?? '' });
  const [error, setError] = useState('');
  const set = (patch: Partial<CallDraft>) => setD((x) => ({ ...x, ...patch }));
  const save = () => {
    const why = callMissing(d);
    setError(why);
    if (!why) p.onSave({ what: 'call', body: { needs: d.needs.trim(), fitting: d.fitting === true, handoverDate: d.handoverDate } });
  };
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="What the customer needs" value={d.needs} onChangeText={(needs) => set({ needs })} multiline maxLength={500} placeholder="Car, colour, anything special they asked for" />
      <T kind="small">Should we arrange fitting?</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <FilterChip label="Yes, find an installer" on={d.fitting === true} onPress={() => set({ fitting: true })} />
        <FilterChip label="No, only the product" on={d.fitting === false} onPress={() => set({ fitting: false })} />
      </View>
      <DateField label="Handover date agreed with the customer" value={d.handoverDate} onChange={(handoverDate) => set({ handoverDate })} />
      <Buttons label="Save the call" error={error} busy={p.busy} onSave={save} onCancel={p.onCancel} />
    </View>
  );
}

function ReleaseForm(p: FormProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const save = () => {
    setError(reason.trim() ? '' : 'Write the reason.');
    if (reason.trim()) p.onSave({ what: 'release', body: { reason: reason.trim() } });
  };
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="Why may the goods leave before the call? Everyone on the order can read this." value={reason} onChangeText={setReason} multiline maxLength={300} />
      <Buttons label="Allow dispatch" danger error={error} busy={p.busy} onSave={save} onCancel={p.onCancel} />
    </View>
  );
}

function FeedbackForm(p: FormProps) {
  const [d, setD] = useState<FeedbackDraft>({ result: '', note: '' });
  const [error, setError] = useState('');
  const save = () => {
    const why = feedbackMissing(d);
    setError(why);
    if (!why && d.result) p.onSave({ what: 'feedback', body: { result: d.result, note: d.note.trim() } });
  };
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="small">What did the customer say?</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <FilterChip label="All good" on={d.result === 'good'} onPress={() => setD({ ...d, result: 'good' })} />
        <FilterChip label="There is a problem" on={d.result === 'problem'} onPress={() => setD({ ...d, result: 'problem' })} />
      </View>
      <Field label={d.result === 'problem' ? 'What is the problem?' : 'In their words (optional)'} value={d.note} onChangeText={(note) => setD({ ...d, note })} multiline maxLength={500} />
      <Buttons label="Save" error={error} busy={p.busy} onSave={save} onCancel={p.onCancel} />
    </View>
  );
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export function LifeCycleCard({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const key = orderLifeCycleKey(orderId);
  const [open, setOpen] = useState<LifeCycleSave['what'] | null>(null);
  // One id per filled form: the same answers sent again are the same save, new answers a new one.
  const sent = useRef({ key: '', id: '' });
  const sending = useRef(false);
  const q = useQuery({ queryKey: key, queryFn: () => opsApi.lifeCycle(orderId), retry: 1 });
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: ({ rev, id, what }: { rev: number; id: string; what: LifeCycleSave }) => opsApi.saveLifeCycle(orderId, rev, id, what),
    onSuccess: (next) => {
      setOpen(null);
      qc.setQueryData(key, next);
      for (const queryKey of [orderInstallerKey(orderId), INSTALLER_REQUESTS_KEY]) void qc.invalidateQueries({ queryKey }); // "fitting: yes" marks it
    },
    // Somebody may have changed it meanwhile: show the latest, keep what was typed.
    onError: () => void qc.invalidateQueries({ queryKey: key }),
    onSettled: () => { sending.current = false; },
  });
  const d = q.data;
  // A server from before the life cycle has no such page: nothing to show, nothing to say.
  if (!d) return null;
  const onSave = (what: LifeCycleSave) => {
    if (sending.current) return;
    sending.current = true;
    const form = JSON.stringify(what);
    if (sent.current.key !== form) sent.current = { key: form, id: newId() };
    save.mutate({ rev: d.rev, id: sent.current.id, what });
  };
  const show = (what: typeof open) => { save.reset(); setOpen(what); };
  const form = { busy: save.isPending, onSave, onCancel: () => show(null) };
  const { call, can } = d;
  const showing = open && can[open] ? open : null;
  return (
    <Section title="Customer call">
      {call ? (
        <View style={{ gap: 2 }}>
          <T kind="bodyBold">Handover on {formatDay(call.handoverDate)}</T>
          <T>{call.needs}</T>
          <T kind="small">{call.fitting ? 'Fitting: yes, we arrange it' : 'Fitting: not needed'}</T>
          <T kind="caption">Called by {call.by} · {formatWhen(call.at)}</T>
        </View>
      ) : <T>{can.call || d.waiting.some((w) => w.key === 'call') ? 'The customer has not been called yet.' : 'No customer call was recorded.'}</T>}
      {d.held ? <T kind="small" style={{ color: colors.bad }}>Do not dispatch yet. {d.held}</T> : null}
      {d.release ? <T kind="small">Dispatch allowed before the call by {d.release.by}, {formatWhen(d.release.at)}: {d.release.reason}</T> : null}
      {d.feedback ? (
        <View style={{ gap: 2 }}>
          <T kind="bodyBold" style={{ color: d.feedback.result === 'good' ? colors.green : colors.bad }}>{d.feedback.result === 'good' ? 'The customer is happy' : 'The customer reported a problem'}</T>
          {d.feedback.note ? <T>{d.feedback.note}</T> : null}
          <T kind="caption">{d.feedback.by} · {formatWhen(d.feedback.at)}</T>
        </View>
      ) : null}
      {showing === 'call' ? <CallForm call={call} {...form} /> : null}
      {showing === 'release' ? <ReleaseForm {...form} /> : null}
      {showing === 'feedback' ? <FeedbackForm {...form} /> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {showing === null ? (
        <>
          {can.feedback ? <Button label="Record how it went" variant="primary" onPress={() => show('feedback')} /> : null}
          {can.call ? <Button label={call ? 'Change the call' : 'Record the call'} variant={call ? 'outline' : 'primary'} onPress={() => show('call')} /> : null}
          {can.release ? <Button label="Allow dispatch without the call" variant="outline" onPress={() => show('release')} /> : null}
        </>
      ) : null}
    </Section>
  );
}
