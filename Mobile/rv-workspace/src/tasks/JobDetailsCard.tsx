/**
 * A project's job details and its slips (RV web's ProjectDetails and SlipMenu):
 * the form, its boxes and its groups come from the server, and so does the
 * balance. A form being filled in is never replaced by a refresh; a conflict
 * keeps the answers and asks to save again.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, tasksApi, taskToolsApi, type Job } from '../api';
import type { Slip, SlipField, SlipItem } from '../api/tasks';
import {
  asksFirst, blanks, detailGroups, detailsBody, emptyItem, fillFromOrder, ITEMS_MAX, jobDetailsDraft, lostFields, missingField, slipBody, slipDraft, slipsOf, switchForm,
} from '../lib/projectForm';
import { jobFacts } from '../lib/tasks';
import { openPdf } from '../lib/openPdf';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, Field, Li, T } from '../ui';
import { DateField } from '../ui/DateField';
import { FilterSelect } from '../ui/FilterSelect';
import { showToast } from '../ui/toast';
import { FORM_TEMPLATES_KEY, jobKey, JOBS_KEY } from './keys';

type Reload = () => Promise<Job | undefined>;
const useForms = () => useQuery({ queryKey: FORM_TEMPLATES_KEY, queryFn: () => taskToolsApi.formTemplates(), staleTime: 10 * 60_000 });

/** Saves against the newest revision seen; after a conflict, reads the project again and keeps the answers. */
function useProjectSave(p: Job, reload: Reload, onSaved: (next: Job) => void) {
  const qc = useQueryClient();
  const [rev, setRev] = useState(p.rev);
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (send: (ref: Pick<Job, 'id' | 'rev'>) => Promise<Job>) => send({ id: p.id, rev }),
    meta: { haptic: true },
    onSuccess: async (next) => {
      setError('');
      setRev(next.rev);
      qc.setQueryData(jobKey(p.id), next);
      await Promise.all([qc.invalidateQueries({ queryKey: jobKey(p.id), exact: true }), qc.invalidateQueries({ queryKey: JOBS_KEY })]);
      onSaved(next);
    },
    onError: async (e) => {
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 409) {
        const now = await reload();
        if (now) setRev(now.rev);
        setError('Someone changed this project just now. Your answers are still here: save again.');
      }
    },
  });
  return { save, error };
}

function Box({ f, value, onChange }: { f: Pick<SlipField, 'label' | 'type' | 'max' | 'upper' | 'placeholder'> & { required?: boolean }; value: string; onChange: (v: string) => void }) {
  const label = f.required ? `${f.label} (required)` : f.label;
  if (f.type === 'date') {
    return <View style={{ gap: 4 }}><DateField label={label} value={value} onChange={onChange} />{value ? <Button label="Clear the date" variant="ghost" onPress={() => onChange('')} /> : null}</View>;
  }
  return (
    <Field label={label} value={value} onChangeText={onChange} placeholder={f.placeholder} multiline={f.type === 'textarea'}
      keyboardType={f.type === 'money' || f.type === 'number' ? 'decimal-pad' : f.type === 'phone' ? 'phone-pad' : f.type === 'email' ? 'email-address' : undefined}
      autoCapitalize={f.upper ? 'characters' : f.type === 'email' ? 'none' : undefined}
      maxLength={f.max ?? (f.type === 'textarea' ? 20000 : f.type === 'phone' ? 20 : f.type === 'email' ? 254 : 120)} />
  );
}

function DetailsForm({ p, reload, onDone }: { p: Job; reload: Reload; onDone: () => void }) {
  const forms = useForms();
  const [d, setD] = useState(() => jobDetailsDraft(p));
  const [next, setNext] = useState('');
  const [order, setOrder] = useState('');
  const { save, error } = useProjectSave(p, reload, () => { showToast({ text: 'Details saved' }); onDone(); });
  const fill = useMutation({
    mutationFn: () => taskToolsApi.detailsFromOrder(p.id, order),
    meta: { haptic: true },
    onSuccess: (r) => { setD((x) => fillFromOrder(x, r)); setOrder(''); showToast({ text: `Filled from order ${r.order.number}. Check it and save` }); },
  });
  if (!forms.data) return <Card><T kind="small">{forms.error ? errorMessage(forms.error) : 'Loading the form…'}</T>{forms.error ? <Button label="Try again" onPress={() => void forms.refetch()} /> : null}</Card>;
  const { templates, limits } = forms.data;
  const form = templates.find((t) => t.key === d.template);
  const target = templates.find((t) => t.key === next);
  const lost = target ? lostFields(d, target).length : 0;
  const missing = missingField(d, form);
  const setCustom = (i: number, patch: Partial<{ label: string; value: string }>) => setD({ ...d, custom: d.custom.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  return (
    <Card style={{ gap: spacing.md, borderColor: colors.green }}>
      <T kind="h2">Job details</T>
      <View style={{ flexDirection: 'row' }}>
        <FilterSelect label="Form" value={d.template} options={templates.map((t) => ({ value: t.key, label: t.label }))}
          onChange={(key) => { const t = templates.find((x) => x.key === key); if (!t || key === d.template) return; if (lostFields(d, t).length) setNext(key); else setD(switchForm(d, t)); }} />
      </View>
      {form?.hint ? <T kind="caption">{form.hint}</T> : null}
      {target && lost ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="small">{`The ${target.label} form has no place for ${lost} filled-in field${lost === 1 ? '' : 's'}. They will be cleared when you save. Switch anyway?`}</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Keep this form" style={{ flex: 1 }} onPress={() => setNext('')} />
            <Button label="Yes, switch" variant="primary" style={{ flex: 1 }} onPress={() => { setD(switchForm(d, target)); setNext(''); }} />
          </View>
        </View>
      ) : null}
      {p.can?.fillFromOrder ? (
        <View style={{ gap: spacing.sm }}>
          <Field label="Fill the customer from an order" value={order} onChangeText={setOrder} autoCapitalize="characters" placeholder="Order number like #AB12CD34, or its link" />
          <Button label="Fill" disabled={!order.trim()} loading={fill.isPending} onPress={() => fill.mutate()} />
          {fill.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(fill.error)}</T> : null}
          {d.orderNumber ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <T kind="small" style={{ flex: 1 }}>{`Linked to order ${d.orderNumber}`}</T>
              <Button label="Unlink" onPress={() => setD({ ...d, orderId: null, orderNumber: undefined })} />
            </View>
          ) : null}
        </View>
      ) : null}
      {form ? Object.entries(form.groups).map(([g, title]) => (
        <View key={g} style={{ gap: spacing.sm }}>
          <T kind="label">{title}</T>
          {form.fields.filter((f) => f.group === g).map((f) => <Box key={f.key} f={f} value={d.values[f.key] ?? ''} onChange={(v) => setD({ ...d, values: { ...d.values, [f.key]: v } })} />)}
        </View>
      )) : null}
      <T kind="label">Other details</T>
      {d.custom.map((c, i) => (
        <View key={i} style={{ gap: spacing.sm }}>
          <Field label={`Extra field ${i + 1} name`} value={c.label} onChangeText={(label) => setCustom(i, { label })} maxLength={limits.customLabel} placeholder="e.g. Key tag" />
          <Field label="Value" value={c.value} onChangeText={(value) => setCustom(i, { value })} maxLength={limits.customValue} />
          <Button label="Remove this field" variant="ghost" onPress={() => setD({ ...d, custom: d.custom.filter((_, j) => j !== i) })} />
        </View>
      ))}
      {d.custom.length < limits.customFields ? <Button label="Add a field" icon="add" onPress={() => setD({ ...d, custom: [...d.custom, { label: '', value: '' }] })} /> : null}
      {missing ? <T kind="small" style={{ color: colors.bad }}>{`Fill in ${missing} to save.`}</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" style={{ flex: 1 }} disabled={save.isPending} onPress={onDone} />
        <Button label="Save details" variant="primary" style={{ flex: 1 }} loading={save.isPending} disabled={!!missing} onPress={() => save.mutate((ref) => taskToolsApi.saveDetails(ref, detailsBody(d)))} />
      </View>
    </Card>
  );
}

function Items({ f, rows, onChange }: { f: SlipField; rows: SlipItem[]; onChange: (r: SlipItem[]) => void }) {
  const set = (i: number, patch: Partial<SlipItem>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <View style={{ gap: spacing.md }}>
      <T kind="label">{f.label}</T>
      {rows.map((r, i) => (
        <View key={i} style={{ gap: spacing.sm }}>
          <Field label={`Item ${i + 1}`} value={r.name} onChangeText={(name) => set(i, { name })} maxLength={80} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}><Field label="Qty" keyboardType="decimal-pad" value={String(r.qty)} onChangeText={(qty) => set(i, { qty })} /></View>
            <View style={{ flex: 1 }}><Field label="Rate (₹)" keyboardType="decimal-pad" value={String(r.rate)} onChangeText={(rate) => set(i, { rate })} /></View>
          </View>
          {rows.length > 1 ? <Button label="Remove this item" variant="ghost" onPress={() => onChange(rows.filter((_, j) => j !== i))} /> : null}
        </View>
      ))}
      {rows.length < ITEMS_MAX ? <Button label="Add an item" icon="add" onPress={() => onChange([...rows, emptyItem()])} /> : null}
      <T kind="caption">Amounts and the total are worked out on the slip.</T>
    </View>
  );
}

function useSlipPdf(p: Job) {
  return useMutation({
    mutationFn: async (s: Slip) => openPdf(await tasksApi.jobCardPdf(p.id, s.key), `${s.label} ${p.code}`),
    onError: (e) => showToast({ text: errorMessage(e), tone: 'bad' }),
  });
}

function SlipForm({ p, slip, reload, onDone }: { p: Job; slip: Slip; reload: Reload; onDone: () => void }) {
  const [d, setD] = useState(() => slipDraft(slip));
  const pdf = useSlipPdf(p);
  const { save, error } = useProjectSave(p, reload, () => pdf.mutate(slip, { onSuccess: onDone }));
  const busy = save.isPending || pdf.isPending;
  return (
    <Card style={{ gap: spacing.md, borderColor: colors.green }}>
      <T kind="h2">{slip.label}</T>
      <T kind="caption">The rest comes from the project&apos;s details. These answers are kept for next time.</T>
      {(slip.fields ?? []).map((f) => (f.type === 'items'
        ? <Items key={f.key} f={f} rows={d[f.key] as SlipItem[]} onChange={(rows) => setD({ ...d, [f.key]: rows })} />
        : <Box key={f.key} f={f} value={d[f.key] as string} onChange={(v) => setD({ ...d, [f.key]: v })} />))}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <Button label="Save and open the slip" variant="primary" loading={busy} onPress={() => save.mutate((ref) => taskToolsApi.saveSlip(ref, slip.key, slipBody(d)))} />
      <Button label="Open the last saved one" disabled={busy} onPress={() => pdf.mutate(slip)} />
      <Button label="Close" variant="ghost" disabled={busy} onPress={onDone} />
    </Card>
  );
}

function Slips({ p, reload }: { p: Job; reload: Reload }) {
  const [filling, setFilling] = useState<Slip | null>(null);
  const pdf = useSlipPdf(p);
  const canFill = !!p.can?.editDetails;
  if (filling) return <SlipForm key={filling.key} p={p} slip={filling} reload={reload} onDone={() => setFilling(null)} />;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Slips to print</T>
      {slipsOf(p).map((s) => {
        const blank = blanks(s, canFill);
        return (
          <View key={s.key} style={{ gap: 4 }}>
            <Button label={`${s.label} (PDF)`} icon="document-text-outline" disabled={pdf.isPending} loading={pdf.isPending && pdf.variables?.key === s.key} onPress={() => (asksFirst(s, canFill) ? setFilling(s) : pdf.mutate(s))} />
            {blank.length ? <T kind="caption">{`Blank to fill by hand: ${blank.join(', ')}`}</T> : null}
          </View>
        );
      })}
    </View>
  );
}

export function JobDetailsCard({ p, reload }: { p: Job; reload: Reload }) {
  const forms = useForms();
  const [editing, setEditing] = useState(false);
  const d = p.details;
  const form = forms.data?.templates.find((t) => t.key === d?.template);
  // Without the form (offline, or a form since removed) the work facts still show.
  const groups = form ? detailGroups(d, form) : jobFacts(d).length ? [{ title: '', rows: jobFacts(d) }] : [];
  const canEdit = !!p.can?.editDetails;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="h2">Job details</T>
      {editing ? <DetailsForm p={p} reload={reload} onDone={() => setEditing(false)} /> : (
        <>
          {d ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}><Chip label={d.templateLabel} />{d.order ? <Chip label={`Order ${d.order.number}`} icon="receipt-outline" /> : null}</View> : null}
          {groups.length ? groups.map((g) => (
            <Card key={g.title} style={{ paddingVertical: 4 }}>
              {g.title ? <T kind="label" style={{ paddingTop: 8 }}>{g.title}</T> : null}
              {g.rows.map((r, i) => (
                <Li key={`${r.label}-${i}`} last={i === g.rows.length - 1}>
                  <T kind="small">{r.label}</T>
                  <T kind="bodyBold" style={{ flexShrink: 1, textAlign: 'right', marginLeft: spacing.md }}>{r.value}</T>
                </Li>
              ))}
            </Card>
          )) : <Card><T kind="small">{canEdit ? 'Nothing here yet. Keep the customer, the vehicle, the work and the price in one place.' : 'No customer or vehicle details yet.'}</T></Card>}
          {canEdit ? <Button label={d ? 'Edit details' : 'Add details'} icon="create-outline" onPress={() => setEditing(true)} /> : null}
          <Slips p={p} reload={reload} />
        </>
      )}
    </View>
  );
}
