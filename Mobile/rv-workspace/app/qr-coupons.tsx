/**
 * QR coupons (RV web /team/sales/qr-coupons and /team/marketing/qr-campaigns).
 * GTM sees the results, the people and the QR. Marketing and the admin also make,
 * change, pause and stop campaigns (the server's adminOrMarketing checks again).
 */
import { useState } from 'react';
import { Linking, Share, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, promoApi } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatDay, formatWhen, istDate } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { qrBadge, qrLink, QR_MOVES, REGISTRATION_STATUS, ruleLines, type QrCampaign, type QrRegistration, type QrStatus } from '../src/lib/qrCoupons';
import { FollowUpCustomer } from '../src/coupons/FollowUpCustomer';
import { heldByOther, PEOPLE_SHOWS, stageText } from '../src/lib/couponFollowUp';
import { QrCode } from '../src/promo/QrCode';
import { QrForm } from '../src/promo/QrForm';
import { onTrip } from '../src/settings/lockRules';
import { QR_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { DetailSkeleton, Empty, PagedList, Section, StatTile } from '../src/ui/kit';
import { ChipRow, FilterChip } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { Pressable } from '../src/ui/selectable';

const day = (iso: string) => formatDay(istDate(new Date(iso)));
const n = (v: number) => v.toLocaleString('en-IN');

function Head({ c, canEdit, onEdit }: { c: QrCampaign; canEdit: boolean; onEdit: () => void }) {
  const qc = useQueryClient();
  const move = useMutation({
    meta: { haptic: true },
    mutationFn: (status: QrStatus) => promoApi.setQrStatus(c.id, status),
    onSettled: () => qc.invalidateQueries({ queryKey: QR_KEY }),
  });
  const badge = qrBadge(c);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
        <T kind="h2" style={{ flex: 1 }}>{c.name}</T>
        <Chip label={badge.label} tone={badge.tone} />
      </View>
      <T kind="small">
        {c.startsAt ? `From ${day(c.startsAt)} ` : ''}{c.endsAt ? `until ${day(c.endsAt)}` : 'No last day set'} · up to {n(c.maxCoupons)} coupons{c.destination ? ` · QR opens ${c.destination}` : ''}
      </T>
      {canEdit ? (
        <>
          <Button label="Change" icon="create-outline" onPress={onEdit} disabled={move.isPending} />
          {QR_MOVES[c.status].map((m) => (
            <ConfirmButton key={`${c.status}-${m.to}`} label={m.label} question={m.ask} confirmLabel={`Yes, ${m.label.toLowerCase()}`} variant={m.to === 'live' ? 'primary' : m.to === 'off' ? 'danger' : 'outline'}
              loading={move.isPending && move.variables === m.to} disabled={move.isPending && move.variables !== m.to} onConfirm={() => move.mutate(m.to)} />
          ))}
        </>
      ) : null}
      {move.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(move.error)}</T> : null}
    </Card>
  );
}

function Results({ id }: { id: string }) {
  const q = useQuery({ queryKey: [...QR_KEY, id, 'summary'], queryFn: () => promoApi.qrSummary(id) });
  if (q.isPending) return <DetailSkeleton />;
  if (!q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const t = q.data.total;
  const places = q.data.sources.filter((s) => s.scans || s.coupons);
  const tiles: [string, string][] = [['Visits', n(t.scans)], ['Coupons made', n(t.coupons)], ['Paid orders', n(t.purchases)], ['Discount given', rupees(t.discount)]];
  return (
    <Section title="Results">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {tiles.map(([label, value]) => <View key={label} style={{ width: '48%' }}><StatTile label={label} value={value} icon="stats-chart-outline" /></View>)}
      </View>
      {t.purchases ? <T kind="small">{rupees(t.revenue)} in sales</T> : null}
      {places.length ? (
        <Card style={{ gap: spacing.sm }}>
          {places.map((s) => (
            <View key={s.key}>
              <T kind="bodyBold">{s.label}</T>
              <T kind="small">{n(s.scans)} visits · {n(s.coupons)} coupons · {n(s.purchases)} paid{s.purchases ? ` · ${rupees(s.revenue)} sales · ${rupees(s.discount)} off` : ''}</T>
            </View>
          ))}
        </Card>
      ) : null}
      <T kind="caption">One person scanning twice is two visits. Refunded and cancelled orders are not counted as paid.</T>
    </Section>
  );
}

function Person({ r, canOpen, canPick }: { r: QrRegistration; canOpen: boolean; canPick: boolean }) {
  const s = REGISTRATION_STATUS[r.status];
  return (
    <Card style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
        <T kind="bodyBold" style={{ flex: 1 }}>{r.name}</T>
        <Chip label={s.label} tone={s.tone} />
      </View>
      {heldByOther(r.followUp) ? <T selectable>{r.phone}</T> : <Pressable accessibilityRole="button" accessibilityLabel={`Call ${r.name}`} onPress={() => void Linking.openURL(`tel:+91${r.phone}`)}><T style={{ color: colors.green }}>{r.phone}</T></Pressable>}
      {r.noMessages ? <T kind="caption" style={{ color: colors.bad }}>Do not message: replied STOP on WhatsApp. Call only.</T> : null}
      <T kind="small" selectable>{r.email}</T>
      <T kind="bodyBold" selectable style={{ letterSpacing: 1 }}>{r.code}</T>
      <T kind="caption">Made {formatWhen(r.createdAt)} · {r.status === 'expired' ? 'Expired' : 'Valid until'} {formatWhen(r.expiresAt)}</T>
      <T kind="caption">{r.sourceLabel}{r.promoOptIn ? ' · wants offers' : ''}</T>
      {r.order ? (
        <Pressable disabled={!canOpen} accessibilityRole={canOpen ? 'link' : undefined} onPress={() => router.push({ pathname: '/orders/[id]', params: { id: r.order!.id, list: 'processing' } })}>
          <T kind="small" style={canOpen ? { color: colors.green } : undefined}>{r.order.number} · {rupees(r.order.total)} · {rupees(r.order.discount)} off</T>
        </Pressable>
      ) : null}
      {r.stage && !r.order ? <T kind="small">{stageText(r.stage)}</T> : null}
      {r.followUp ? <FollowUpCustomer kind="qr" id={r.id} value={r.followUp} canPick={canPick} /> : null}
    </Card>
  );
}

function People({ id, canOpen, followUps }: { id: string; canOpen: boolean; followUps: boolean }) {
  const [show, setShow] = useState<string>(followUps ? 'to_follow_up' : '');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const q = useInfiniteQuery({
    queryKey: [...QR_KEY, id, 'people', search, show],
    queryFn: ({ pageParam }) => promoApi.qrRegistrations(id, { cursor: pageParam, search, show }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const canPick = followUps && !!q.data?.pages[0]?.canPick;
  return (
    <Section title="People">
      <ChipRow>{PEOPLE_SHOWS.map((x) => <FilterChip key={x.value} label={x.label} on={show === x.value} onPress={() => setShow(x.value)} />)}</ChipRow>
      <Field label="Search" placeholder="Name, phone, email or code" value={text} autoCorrect={false} returnKeyType="search"
        onChangeText={(v) => { setText(v); if (!v.trim()) setSearch(''); }} onSubmitEditing={() => setSearch(text.trim())} />
      <PagedList query={q} what="People" rowsOf={(p) => p.registrations}
        empty={<Empty icon="people-outline" title={q.hasNextPage ? 'Nobody on this page. Load more to look further back' : search ? 'Nobody matches that search' : PEOPLE_SHOWS.find((x) => x.value === show)!.empty} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <Person key={`${show}${r.id}`} r={r} canOpen={canOpen} canPick={canPick} />)}</View>} />
    </Section>
  );
}

function Code({ slug, sources }: { slug: string; sources: { key: string; label: string }[] }) {
  const [source, setSource] = useState(sources[0]?.key ?? 'other');
  const [error, setError] = useState('');
  const link = qrLink(slug, source);
  const place = sources.find((s) => s.key === source)?.label ?? source;
  return (
    <Section title="QR code">
      <T kind="small">Where will people scan it? A different QR for each place shows which one works.</T>
      <ChipRow>{sources.map((s) => <FilterChip key={s.key} label={s.label} on={s.key === source} onPress={() => setSource(s.key)} />)}</ChipRow>
      <QrCode text={link} label={`QR code for ${place}`} />
      <T kind="caption" selectable style={{ textAlign: 'center' }}>{link}</T>
      <Button label="Share the link" icon="share-outline" onPress={() => { setError(''); onTrip(() => Share.share({ message: link })).catch(() => setError('Could not open the share sheet.')); }} />
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <T kind="caption">Show this screen to a customer to scan. The picture file for print is on RV web.</T>
    </Section>
  );
}

export default function QrCoupons() {
  const access = useAccess();
  const q = useQuery({ queryKey: [...QR_KEY, 'list'], queryFn: () => promoApi.qrCampaigns() });
  const qc = useQueryClient();
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: QR_KEY }));
  const [picked, setPicked] = useState('');
  const [form, setForm] = useState<'' | 'new' | 'edit'>('');
  const [rules, setRules] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  if (q.isPending) return <DetailSkeleton />;
  if (!q.data) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const { campaigns } = q.data;
  const c = campaigns.find((x) => x.id === picked) ?? campaigns[0] ?? null;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'QR coupons' }} />
      <T kind="small">People scan the QR, fill in a short form and get a personal coupon. Everyone who registers is listed here and in the leads.</T>
      {access.qrEdit && !form ? <Button label="New campaign" icon="add-outline" onPress={() => setForm('new')} /> : null}
      {form ? (
        <QrForm key={form} campaign={form === 'edit' ? c : null} rules={q.data.rules} onCancel={() => setForm('')} onDone={(saved) => { setPicked(saved.id); setForm(''); }} />
      ) : null}
      {campaigns.length > 1 ? <ChipRow>{campaigns.map((x) => <FilterChip key={x.id} label={`${x.name} · ${qrBadge(x).label}`} on={x.id === c?.id} onPress={() => { setPicked(x.id); setForm(''); }} />)}</ChipRow> : null}
      {!c && !form ? <Empty icon="qr-code-outline" title="No campaigns yet" hint={access.qrEdit ? 'Make one to get your QR code.' : 'Marketing makes them.'} /> : null}
      {c && !form ? (
        <>
          <Head key={`h${c.id}`} c={c} canEdit={access.qrEdit} onEdit={() => setForm('edit')} />
          {/* Sales comes here for the people, so they are first and the QR is one press away; Marketing sees the QR and numbers first. */}
          {access.qrEdit || qrOpen ? <Code key={`q${c.id}`} slug={c.slug} sources={q.data.sources} /> : null}
          {access.qrEdit ? <Results key={`r${c.id}`} id={c.id} /> : <Button label={qrOpen ? 'Hide the QR code' : 'Show the QR code'} icon="qr-code-outline" variant="ghost" onPress={() => setQrOpen((v) => !v)} />}
          <People key={`p${c.id}`} id={c.id} canOpen={access.orderLists.includes('processing')} followUps={!access.qrEdit} />
          {access.qrEdit ? null : <Results key={`r${c.id}`} id={c.id} />}
        </>
      ) : null}
      <Button label={rules ? 'Hide how the discount works' : 'How the discount works (staff only)'} variant="ghost" onPress={() => setRules((v) => !v)} />
      {rules ? <Card style={{ gap: spacing.sm }}><T kind="bodyBold">Never tell customers the rate.</T>{ruleLines(q.data.rules).map((l) => <T key={l} kind="small">{l}</T>)}</Card> : null}
    </Screen>
  );
}
