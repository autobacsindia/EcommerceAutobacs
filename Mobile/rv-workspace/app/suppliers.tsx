/**
 * Suppliers (GET /suppliers?status=active) — procurement and accounts, read
 * only: who they are and how to reach them (call / WhatsApp from the phone).
 * Bank account numbers stay masked as the server sends them; adding, editing
 * and revealing an account number stay on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { queuesApi, type SupplierRow } from '../src/api';
import { SUPPLIERS_KEY } from '../src/work/keys';
import { spacing } from '../src/theme';
import { Card, Chip, Field, Screen, T } from '../src/ui';
import { ContactButtons } from '../src/ui/Contact';
import { Empty, PagedList } from '../src/ui/kit';

function payLine(p: SupplierRow['payment']): string {
  if (!p?.method || p.method === 'none') return 'No payment details yet';
  if (p.method === 'upi') return `UPI${p.upiId ? ` · ${p.upiId}` : ''}`;
  return ['Bank', p.bankName, p.accountMasked].filter(Boolean).join(' · ');
}

export default function Suppliers() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...SUPPLIERS_KEY, q],
    queryFn: ({ pageParam }) => queuesApi.suppliers({ q, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
  });
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: SUPPLIERS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Suppliers' }} />
      <Field
        label="Search"
        placeholder="Name, person or phone"
        value={text}
        onChangeText={(v) => { setText(v); if (!v.trim()) setQ(''); }}
        onSubmitEditing={() => setQ(text.trim())}
        returnKeyType="search"
      />
      <PagedList
        query={query}
        what="Suppliers"
        rowsOf={(p) => p.suppliers}
        empty={<Empty icon="business-outline" title={q ? 'Nothing matches' : 'No suppliers yet'} />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((s) => (
              <Card key={s.id} style={{ gap: spacing.sm }}>
                <View style={{ gap: 2 }}>
                  <T kind="bodyBold">{s.name}</T>
                  <T kind="caption">{[s.contactPerson, s.gstin ? `GSTIN ${s.gstin}` : null].filter(Boolean).join(' · ')}</T>
                </View>
                <Chip label={payLine(s.payment)} tone={s.payment?.method && s.payment.method !== 'none' ? 'grey' : 'warn'} />
                <ContactButtons phone={s.phone} />
              </Card>
            ))}
          </View>
        )}
      />
    </Screen>
  );
}
