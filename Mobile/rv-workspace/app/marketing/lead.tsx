/**
 * One lead from the marketing Leads sheet (RV web admin/leads/[id]). Marketing
 * team and admin. See src/api/siteLeads.ts for the calls.
 *
 * Every step is the server's: a claim someone else won answers 409 in its own
 * words, and the lead is read again after every answer. Logging a contact has no
 * repeat guard on the server, so it goes through lib/sendOnce.
 * Editing details and closing a deal by hand are the admin's, on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, siteLeadsApi } from '../../src/api';
import { useAccess } from '../../src/auth/session';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { LEAD_STATUS_LABELS, LEAD_STATUS_TONE, leadScore, leadSources } from '../../src/lib/marketingTables';
import { loaded } from '../../src/lib/queryState';
import { NotSureError, sameWords, sendGuard } from '../../src/lib/sendOnce';
import { contactIds, customerBadge, customerValue, leadJourney, nextStatuses, realEmail, type ContactType, type LeadStatusValue, type SiteLead } from '../../src/lib/siteLeads';
import { LEAD_REPS_KEY, MARKETING_LEADS_KEY, siteLeadKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { ContactButtons } from '../../src/ui/Contact';
import { FilterRow, FilterSelect } from '../../src/ui/FilterSelect';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const Bad = ({ error }: { error: unknown }) => (error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(error)}</T> : null);

/** One write on this lead; the lead and every list are read again after it, whatever the answer. */
function useStep<V>(run: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ meta: { haptic: true }, mutationFn: run, onSettled: () => qc.invalidateQueries({ queryKey: MARKETING_LEADS_KEY }) });
}

function Owner({ l }: { l: SiteLead }) {
  const reps = useQuery({ queryKey: LEAD_REPS_KEY, queryFn: siteLeadsApi.reps });
  const [rep, setRep] = useState('');
  const owner = l.assignedRep;
  const save = useStep(async () => { await (owner ? siteLeadsApi.assign(l._id, rep) : siteLeadsApi.claim(l._id, rep)); setRep(''); });
  const release = useStep(() => siteLeadsApi.release(l._id));
  const options = (reps.data ?? []).filter((r) => r.isActive !== false && r._id !== owner?._id).map((r) => ({ value: r._id, label: r.name }));
  const name = options.find((o) => o.value === rep)?.label ?? '';
  const busy = save.isPending || release.isPending;
  return (
    <Section title="Owner">
      <T>{owner ? `${owner.name ?? 'Someone'}${owner.isActive === false ? ' (inactive)' : ''}` : 'Nobody yet. It is in the pool for anyone to claim.'}</T>
      {reps.error ? <Bad error={reps.error} /> : (
        <FilterRow><FilterSelect label={owner ? 'New owner' : 'Claim for'} allLabel={owner ? 'Change owner: choose a name' : 'Claim for: choose a name'} value={rep} onChange={setRep} options={options} /></FilterRow>
      )}
      {rep ? (
        <ConfirmButton
          label={owner ? `Give to ${name}` : `Claim for ${name}`}
          question={owner ? `Move this lead from ${owner.name ?? 'its owner'} to ${name}?` : `Claim this lead for ${name}?`}
          confirmLabel={owner ? 'Yes, move' : 'Yes, claim'}
          loading={save.isPending} disabled={busy} onConfirm={() => save.mutate(undefined)}
        />
      ) : null}
      {owner ? <ConfirmButton label="Put back in the pool" variant="outline" question="Take this lead off its owner? Anyone can then claim it." confirmLabel="Yes, put back" loading={release.isPending} disabled={busy} onConfirm={() => release.mutate(undefined)} /> : null}
      <Bad error={save.error ?? release.error} />
    </Section>
  );
}

function Status({ l }: { l: SiteLead }) {
  const save = useStep((s: LeadStatusValue) => siteLeadsApi.setStatus(l._id, s, l.assignedRep?._id));
  const steps = nextStatuses(l.status);
  return (
    <Section title="Status">
      <T>{LEAD_STATUS_LABELS[l.status] ?? l.status}{l.status === 'lost' && l.lostReason ? `: ${l.lostReason}` : ''}</T>
      {steps.map((s) => (
        <ConfirmButton
          key={s} label={`Mark ${LEAD_STATUS_LABELS[s].toLowerCase()}`} variant={s === 'lost' ? 'danger' : 'outline'}
          question={s === 'lost' ? 'Mark this lead as lost? It is closed and cannot be moved back by hand.' : `Mark this lead as ${LEAD_STATUS_LABELS[s].toLowerCase()}? It cannot be moved back afterwards.`}
          confirmLabel="Yes, mark" loading={save.isPending && save.variables === s} disabled={save.isPending} onConfirm={() => save.mutate(s)}
        />
      ))}
      <T kind="caption">{steps.length ? 'A lead becomes won by itself when the customer pays for an order.' : 'This lead is closed. It opens again by itself if the customer comes back.'}</T>
      <Bad error={save.error} />
    </Section>
  );
}

const CONTACTS: { value: ContactType; label: string }[] = [{ value: 'call', label: 'Call' }, { value: 'note', label: 'Note' }, { value: 'email', label: 'Email' }];

function LogContact({ l }: { l: SiteLead }) {
  const key = `lead-contact:${l._id}`;
  // An attempt whose answer was lost comes back as it was, locked until it is settled.
  const [open, setOpen] = useState(() => sendGuard.unsettled(key));
  const first = open ? JSON.parse(open) as { type: ContactType; notes: string } : null;
  const [type, setType] = useState<ContactType>(first?.type ?? 'call');
  const [notes, setNotes] = useState(first?.notes ?? '');
  const [done, setDone] = useState('');
  const save = useStep(async () => {
    const r = await sendGuard.run({
      key,
      what: JSON.stringify({ type, notes }),
      send: () => siteLeadsApi.logContact(l._id, { type, notes, repId: l.assignedRep?._id }),
      list: async () => contactIds((await siteLeadsApi.lead(l._id)).lead, type, (s) => sameWords(s) === sameWords(notes)),
    });
    if (r === 'busy') return;
    setNotes('');
    setDone(r === 'found' ? 'Saved. The first try had gone through.' : 'Saved.');
  });
  const locked = !!open;
  return (
    <Section title="Log a contact">
      <Segmented value={type} onChange={(v) => { if (!locked && !save.isPending) setType(v); }} options={CONTACTS} />
      <Field label="What was said" value={notes} onChangeText={(v) => { setDone(''); setNotes(v); }} multiline editable={!locked && !save.isPending} />
      <T kind="caption">Logging a call or email marks the lead as contacted. The customer does not see this.</T>
      <Button
        label={locked ? 'Check and save' : 'Save'} variant="primary" loading={save.isPending} disabled={!notes.trim()}
        onPress={() => save.mutate(undefined, { onSettled: () => setOpen(sendGuard.unsettled(key)) })}
      />
      {save.error ? <T kind="small" style={{ color: save.error instanceof NotSureError ? colors.warn : colors.bad }}>{errorMessage(save.error)}</T> : done ? <T kind="small" style={{ color: colors.green }}>{done}</T> : null}
    </Section>
  );
}

export default function MarketingLead() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  // An ordinary marketing person has no order screen: they see the number (roles.canOpenOrders, server canView).
  const opensOrders = useAccess().orderLists.includes('processing');
  const q = useQuery({ queryKey: siteLeadKey(id), queryFn: () => siteLeadsApi.lead(id) });
  const pull = usePullRefresh(() => q.refetch());
  const v = loaded(q);
  if (v.kind === 'loading') return <DetailSkeleton />;
  if (v.kind === 'failed') return <Screen><ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /></Screen>;
  const { lead: l, orderHistory, pastSales } = v.data;
  const score = leadScore(l.leadScore);
  const badge = customerBadge(l);
  const value = customerValue(l.linkedUser, formatWhen);
  const email = realEmail(l.email);
  const journey = leadJourney(l, orderHistory);
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: l.name || 'Lead' }} />
      {q.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(q.error)} Showing what was loaded.</T> : null}
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">{l.name || 'No name'}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label={LEAD_STATUS_LABELS[l.status] ?? l.status} tone={LEAD_STATUS_TONE[l.status] ?? 'grey'} />
          <Chip label={score.label} tone={score.tone} />
          {badge ? <Chip label={badge} tone={l.hasPurchased ? 'ok' : 'grey'} /> : null}
          {value?.vip ? <Chip label="VIP" tone="warn" /> : null}
        </View>
        <T kind="small">{leadSources(l).join(' · ')}</T>
        <T kind="small" selectable>{[l.phone, email].filter(Boolean).join(' · ') || 'No contact saved'}</T>
        {/* This list does not say who replied STOP on WhatsApp, so no WhatsApp button here. */}
        <ContactButtons phone={l.phone} email={email} noMessages />
        <T kind="caption">{[`Came in ${formatWhen(l.createdAt)}`, l.lastContactedAt ? `last contact ${formatWhen(l.lastContactedAt)}` : '', l.nextFollowUpAt ? `next follow-up ${formatWhen(l.nextFollowUpAt)}` : ''].filter(Boolean).join(' · ')}</T>
      </Card>

      <Owner l={l} />
      <Status l={l} />
      <LogContact l={l} />

      {value ? <Section title="Customer value">{value.lines.map((x) => <T key={x} kind="small">{x}</T>)}</Section> : null}

      {orderHistory.length ? (
        <Section title="Website orders">
          {orderHistory.map((o) => (
            <View key={o._id} style={{ gap: 4 }}>
              <T kind="small">{o.orderNumber ?? o._id.slice(-8)} · {rupees(o.totalAmount)} · {formatWhen(o.createdAt)}</T>
              {opensOrders ? <Button label={`Open order ${o.orderNumber ?? o._id.slice(-8)}`} variant="ghost" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o._id } })} /> : null}
            </View>
          ))}
        </Section>
      ) : null}

      {pastSales.length ? (
        <Section title="Past sales (store and phone)">
          {pastSales.map((s) => (
            <View key={s.id} style={{ gap: 2 }}>
              <T kind="small">{[s.saleDate, rupees(s.totalAmount), s.invoiceNo, s.soldBy ? `sold by ${s.soldBy}` : ''].filter(Boolean).join(' · ')}</T>
              <T kind="caption">{(s.items ?? []).map((i) => `${i.name} × ${i.quantity}`).join(', ')}</T>
            </View>
          ))}
        </Section>
      ) : null}

      <Section title="Journey">
        {journey.map((c) => (
          <View key={c.cycleNo} style={{ gap: spacing.sm }}>
            {journey.length > 1 ? <T kind="bodyBold">{[`Cycle ${c.cycleNo}`, c.outcome === 'open' ? 'open now' : LEAD_STATUS_LABELS[c.outcome] ?? c.outcome, c.rep, c.lostReason].filter(Boolean).join(' · ')}</T> : null}
            {c.events.length ? c.events.map((e, i) => (
              <View key={`${e.at}-${i}`} style={{ gap: 2 }}>
                <T kind="small">{e.title}</T>
                {e.detail ? <T kind="small" style={{ color: colors.muted }}>{e.detail}</T> : null}
                <T kind="caption">{formatWhen(new Date(e.at).toISOString())}</T>
              </View>
            )) : <T kind="caption">Nothing recorded yet.</T>}
          </View>
        ))}
      </Section>
    </Screen>
  );
}
