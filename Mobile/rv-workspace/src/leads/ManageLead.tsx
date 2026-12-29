/**
 * Move a lead to someone else, and fix its details (RV web TeamLeadsList /
 * EditLeadDetails / MetaLeadPanel). Who may is the server's answer: the people to
 * move to come only for the GTM head and admin, a website lead's contact only for
 * those who may edit it, and Meta's canEdit. Saving sends what the form opened with,
 * so a save by someone else in between is refused, not overwritten.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { leadsApi, type MetaLeadDetail, type WebsiteLead } from '../api';
import { META_FIELDS, changedOnly, leadDateChange, readableLabel } from '../lib/leadDetails';
import { whenOf } from '../lib/marketingForms';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { WhenField } from '../ui/WhenField';
import { ChipRow, FilterChip } from '../ui/premium';
import { useLeadWrite } from './useLeadWrite';

type Kind = 'website' | 'meta';
type Message = { text: string; bad: boolean } | null;
const Note = ({ m }: { m: Message }) => (m ? <T kind="small" style={{ color: m.bad ? colors.bad : colors.warn }}>{m.text}</T> : null);

const usePeople = (kind: Kind) => useQuery({ queryKey: ['lead-people', kind], queryFn: () => (kind === 'meta' ? leadsApi.metaPeople() : leadsApi.websitePeople()), staleTime: 10 * 60_000 });
/** The server names people to move to only for those who may work on anyone's lead (GTM head, admin). */
export const useMayMove = (kind: Kind) => !!usePeople(kind).data?.length;

/** Give the lead back to Free. Asks first; the server refuses if someone changed it in between. */
export function LetGo({ holder, loading, onConfirm }: { holder: { name: string; mine: boolean }; loading: boolean; onConfirm: () => void }) {
  return (
    <ConfirmButton variant="outline" loading={loading} onConfirm={onConfirm} label={holder.mine ? 'Let go' : 'Make free'} confirmLabel={holder.mine ? 'Yes, let go' : 'Yes, make free'}
      question={holder.mine ? 'Stop following up? The lead goes back to Free for anyone to take.' : `Take this lead off ${holder.name}? It goes back to Free.`} />
  );
}

export function MoveLead({ kind, id, holder }: { kind: Kind; id: string; holder: string | null }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const people = usePeople(kind);
  const move = useLeadWrite(['lead', kind, id], ['leads', kind], async (userId: string) => {
    const r = await (kind === 'meta' ? leadsApi.metaMove(id, userId) : leadsApi.websiteMove(id, userId));
    setOpen(false);
    setTo('');
    return r;
  });
  const choices = (people.data ?? []).filter((p) => p.name !== holder);
  if (!choices.length) return null;
  if (!open) return <><Button label={holder ? 'Move to someone else' : 'Give to someone'} icon="swap-horizontal-outline" onPress={() => { move.clearMessage(); setOpen(true); }} /><Note m={move.message} /></>;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="small">Who should follow up? They get a notification on their phone.</T>
      <ChipRow>{choices.map((p) => <FilterChip key={p.userId} label={p.name} on={p.userId === to} onPress={() => setTo(p.userId)} />)}</ChipRow>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Cancel" style={{ flex: 1 }} disabled={move.isPending} onPress={() => setOpen(false)} />
        <Button label="Move" variant="primary" style={{ flex: 1 }} disabled={!to} loading={move.isPending} onPress={() => move.mutate(to)} />
      </View>
      <Note m={move.message} />
    </View>
  );
}

function SaveRow({ dirty, saving, onSave, onCancel }: { dirty: boolean; saving: boolean; onSave: () => void; onCancel: () => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <Button label="Cancel" style={{ flex: 1 }} disabled={saving} onPress={onCancel} />
      <Button label="Save details" variant="primary" style={{ flex: 1 }} disabled={!dirty} loading={saving} onPress={onSave} />
    </View>
  );
}

type Contact = { name: string; phone: string; email: string };
function ContactForm({ was, saving, onSave, onCancel }: { was: Contact; saving: boolean; onSave: (next: Contact) => void; onCancel: () => void }) {
  const [v, setV] = useState(was);
  const set = (k: keyof Contact) => (text: string) => setV((x) => ({ ...x, [k]: text }));
  return (
    <>
      <Field label="Name" value={v.name} maxLength={120} onChangeText={set('name')} />
      <Field label="Phone" value={v.phone} maxLength={20} keyboardType="phone-pad" onChangeText={set('phone')} />
      <Field label="E-mail" value={v.email} maxLength={254} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} onChangeText={set('email')} />
      <SaveRow dirty={Object.keys(changedOnly(was, v)).length > 0} saving={saving} onSave={() => onSave(v)} onCancel={onCancel} />
    </>
  );
}

export function EditContact({ id, contact }: { id: string; contact: NonNullable<WebsiteLead['contact']> }) {
  const [open, setOpen] = useState(false);
  const was: Contact = { name: contact.name ?? '', phone: contact.phone ?? '', email: contact.email ?? '' };
  const save = useLeadWrite(['lead', 'website', id], ['leads', 'website'], async (next: Contact) => {
    const r = await leadsApi.websiteEdit(id, next, was);
    setOpen(false);
    return r;
  });
  if (!open) return <><Button label="Edit details" icon="create-outline" onPress={() => { save.clearMessage(); setOpen(true); }} /><Note m={save.message} /></>;
  return (
    <View style={{ gap: spacing.sm }}>
      {/* Remounted when their version arrives, so nobody saves over it unseen. */}
      <ContactForm key={JSON.stringify(was)} was={was} saving={save.isPending} onSave={(next) => save.mutate(next)} onCancel={() => setOpen(false)} />
      <Note m={save.message} />
    </View>
  );
}

type MetaEdit = { changes: Record<string, string | null>; extras: Record<string, string> };
function MetaForm({ lead, saving, onSave, onCancel }: { lead: MetaLeadDetail; saving: boolean; onSave: (e: MetaEdit) => void; onCancel: () => void }) {
  const wasFields = Object.fromEntries(META_FIELDS.map((f) => [f.key, lead[f.key] ?? '']));
  const extras = (lead.extras ?? []).filter((x) => !x.readOnly);
  const wasExtras = Object.fromEntries(extras.map((x) => [x.label, x.value]));
  const [fields, setFields] = useState(wasFields);
  const [more, setMore] = useState(wasExtras);
  const [date, setDate] = useState(() => whenOf(lead.leadDate));
  const day = leadDateChange(lead.leadDate, date);
  const edit: MetaEdit = { changes: { ...changedOnly(wasFields, fields), ...day.change }, extras: changedOnly(wasExtras, more) };
  return (
    <>
      <WhenField label="Date (India time)" value={date} onChange={setDate} error={day.error} hint={!lead.leadDate && lead.dateRaw ? `In the sheet as: ${lead.dateRaw}` : undefined} />
      {META_FIELDS.map((f) => (
        <Field key={f.key} label={f.label} value={fields[f.key]} maxLength={2000} multiline={f.long} keyboardType={f.key === 'phone' ? 'phone-pad' : 'default'}
          autoCapitalize={f.key === 'email' ? 'none' : 'sentences'} onChangeText={(t) => setFields((x) => ({ ...x, [f.key]: t }))} />
      ))}
      {extras.length ? <T kind="label">Everything else from the sheet</T> : null}
      {extras.map((x) => <Field key={x.label} label={readableLabel(x.label)} value={more[x.label]} maxLength={2000} onChangeText={(t) => setMore((m) => ({ ...m, [x.label]: t }))} />)}
      <T kind="caption">The Google Sheet is updated too.</T>
      <SaveRow dirty={!day.error && Object.keys(edit.changes).length + Object.keys(edit.extras).length > 0} saving={saving} onSave={() => onSave(edit)} onCancel={onCancel} />
    </>
  );
}

export function EditMetaLead({ lead }: { lead: MetaLeadDetail }) {
  const [open, setOpen] = useState(false);
  const save = useLeadWrite(['lead', 'meta', lead.id], ['leads', 'meta'], async (e: MetaEdit) => {
    const r = await leadsApi.metaEdit(lead.id, { revision: lead.revision ?? 0, ...e });
    setOpen(false);
    return r;
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      {open ? <MetaForm key={lead.revision} lead={lead} saving={save.isPending} onSave={(e) => save.mutate(e)} onCancel={() => setOpen(false)} />
        : <Button label="Edit details" icon="create-outline" onPress={() => { save.clearMessage(); setOpen(true); }} />}
      <Note m={save.message} />
    </Card>
  );
}
