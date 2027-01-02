/**
 * Suppliers — RV web's SupplierDirectory (team/suppliers): procurement keeps
 * the list, accounts reads it; the server enforces both.
 *   GET  /suppliers?status=active|inactive|all&q=&after=
 *   POST /suppliers/:id/active { active }            procurement (the row's server `can.edit`)
 *   POST /suppliers/:id/account-number               accounts (`can.revealAccount`): the full number, audit-logged
 *   GET  /suppliers/:id/credit?after=               "Credit": what they owe us and every entry, view only
 * Adding and editing open app/supplier/[id].tsx.
 *
 * Bank details: rows show the masked number only — the list never keeps the
 * full one (api/queues listRow). Accounts' "Show account number" fetches it
 * once (the server records who looked), holds it in this card only, and it is
 * gone on Hide or when the screen closes. Nothing here is logged or stored.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, queuesApi, supplyApi, type SupplierRow, type SupplierStatus } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { locationLine } from '../src/lib/supplierLocation';
import { SUPPLIER_CREDIT_KEY, SUPPLIERS_KEY } from '../src/work/keys';
import { RatingChip } from '../src/suppliers/RatingChip';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../src/ui';
import { ContactButtons } from '../src/ui/Contact';
import { Empty, PagedList } from '../src/ui/kit';
import { listFilters } from '../src/lib/listFilters';
import { ListFilters, useListFilters } from '../src/ui/ListFilters';
import { SupplierCreditList } from '../src/work/SupplierCreditList';
import { usePullRefresh } from '../src/ui/usePullRefresh';

function payLine(p: SupplierRow['payment']): string {
  if (!p?.method || p.method === 'none') return 'No payment details yet';
  if (p.method === 'upi') return `UPI${p.upiId ? ` · ${p.upiId}` : ''}`;
  return ['Bank', p.bankName, p.accountMasked].filter(Boolean).join(' · ');
}

/** Accounts: the full number, on request, in this component's state only. */
function RevealAccount({ supplierId }: { supplierId: string }) {
  const [number, setNumber] = useState('');
  const show = useMutation({ mutationFn: () => supplyApi.revealAccount(supplierId), onSuccess: setNumber, gcTime: 0 });
  if (number) {
    return (
      <View style={{ gap: 4 }}>
        <T kind="bodyBold" style={{ letterSpacing: 1 }}>{number}</T>
        <Button label="Hide" variant="ghost" onPress={() => { setNumber(''); show.reset(); }} />
      </View>
    );
  }
  return (
    <View style={{ gap: 4 }}>
      <Button label="Show account number" icon="eye-outline" loading={show.isPending} onPress={() => show.mutate()} />
      <T kind="caption">Your name is recorded each time you view it.</T>
      {show.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(show.error)}</T> : null}
    </View>
  );
}

function SupplierCard({ s }: { s: SupplierRow }) {
  const access = useAccess();
  const [showCredit, setShowCredit] = useState(false);
  const qc = useQueryClient();
  // Not optimistic: the list is read again after the server answered.
  const toggle = useMutation({
    meta: { haptic: true },
    mutationFn: () => supplyApi.setSupplierActive(s.id, !s.active),
    onSettled: () => qc.invalidateQueries({ queryKey: SUPPLIERS_KEY }),
  });
  const hasPay = !!s.payment?.method && s.payment.method !== 'none';
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ gap: 2 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <T kind="bodyBold">{s.name}</T>
          {!s.active ? <Chip label="Inactive" tone="grey" /> : null}
        </View>
        <T kind="caption">{[s.contactPerson, s.email, s.gstin ? `GST ${s.gstin}` : null, s.location ? locationLine(s.location) : s.shipsFromCity ? `Ships from ${s.shipsFromCity}` : null].filter(Boolean).join(' · ')}</T>
      </View>
      <RatingChip rating={s.rating} />
      {s.rating && access.supplierRatings ? <Button label="See ratings" variant="ghost" onPress={() => router.push({ pathname: '/supplier-ratings/[id]', params: { id: s.id } })} /> : null}
      <Chip label={payLine(s.payment)} tone={hasPay ? 'grey' : 'warn'} />
      {s.can?.revealAccount ? <RevealAccount supplierId={s.id} /> : null}
      {s.bankChangedAt ? <T kind="small" style={{ color: colors.warn }}>Bank details changed {formatWhen(s.bankChangedAt)}{s.bankChangedBy ? ` by ${s.bankChangedBy}` : ''}</T> : null}
      <ContactButtons phone={s.phone} email={s.email} />
      {s.can?.edit ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Edit" icon="create-outline" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/supplier/[id]', params: { id: s.id } })} />
          <Button label={s.active ? 'Mark inactive' : 'Reactivate'} style={{ flex: 1 }} loading={toggle.isPending} onPress={() => toggle.mutate()} />
        </View>
      ) : null}
      {access.supplierCredit ? <Button label={showCredit ? 'Hide credit' : 'Credit'} variant="ghost" onPress={() => setShowCredit(!showCredit)} /> : null}
      {showCredit ? <SupplierCreditList supplierId={s.id} /> : null}
      {showCredit ? <Button label="Open credit to add or change" icon="swap-vertical-outline" onPress={() => router.push({ pathname: '/supplier-ledger/[id]', params: { id: s.id } })} /> : null}
      {toggle.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(toggle.error)}</T> : null}
    </Card>
  );
}

const STATUSES: { value: SupplierStatus; label: string }[] = [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All' }];

export default function Suppliers() {
  const qc = useQueryClient();
  const access = useAccess();
  const [status, setStatus] = useState<SupplierStatus>('active');
  const list = useListFilters(listFilters.suppliers());
  const query = useInfiniteQuery({
    queryKey: [...SUPPLIERS_KEY, status, list.query],
    queryFn: ({ pageParam }) => queuesApi.suppliers({ filters: list.query, after: pageParam, status }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SUPPLIERS_KEY }), () => qc.invalidateQueries({ queryKey: [...SUPPLIER_CREDIT_KEY, 'supplier'] }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Suppliers' }} />
      <Segmented value={status} onChange={setStatus} options={STATUSES} />
      {access.supplierEdit ? (
        <Button label="Add supplier" icon="add" variant="primary" onPress={() => router.push({ pathname: '/supplier/[id]', params: { id: 'new' } })} />
      ) : null}
      <ListFilters list={list} placeholder="Name, person, phone, GSTIN, UPI ID, bank" />
      <PagedList
        query={query}
        what="Suppliers"
        rowsOf={(p) => p.suppliers}
        empty={<Empty icon="business-outline" title={list.narrowed ? 'No supplier matches' : status === 'inactive' ? 'No inactive suppliers' : 'No suppliers saved yet'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((s) => <SupplierCard key={s.id} s={s} />)}</View>}
      />
    </Screen>
  );
}
