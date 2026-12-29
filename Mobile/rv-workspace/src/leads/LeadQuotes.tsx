/**
 * A lead's quotations (number, status, the server's total) and "Make a quote",
 * which opens the quotation form filled from the lead. The server checks who may
 * quote it (the person following up, or the GTM head) and says why when not.
 */
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, salesApi } from '../api';
import { useAccess } from '../auth/session';
import { formatWhen } from '../lib/dates';
import { rupees, statusLabel } from '../lib/format';
import type { QuoteLeadKind } from '../lib/leadQuote';
import { QUOTATIONS_KEY } from '../work/keys';
import { QUOTATION_TONE } from '../work/tones';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, Li, T } from '../ui';
import { Pressable } from '../ui/selectable';

/** `closed`: the lead is resolved, so its quotations show but no new one is offered. */
export function LeadQuotes({ kind, id, closed = false }: { kind: QuoteLeadKind; id: string; closed?: boolean }) {
  const seller = useAccess().newQuotation && !closed;
  // Under QUOTATIONS_KEY, so a new or edited quotation refreshes this list too.
  const q = useQuery({ queryKey: [...QUOTATIONS_KEY, 'lead', kind, id], queryFn: () => salesApi.leadQuotations(kind, id), staleTime: 30_000 });
  const rows = q.data ?? [];
  if (!seller && !rows.length && !q.error) return null;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Quotations</T>
      {q.error ? <T kind="small" style={{ color: colors.bad }}>Could not load the quotations: {errorMessage(q.error)}</T> : null}
      {rows.map((r, i) => (
        <Pressable key={r.id} accessibilityRole="button" accessibilityLabel={`Quotation ${r.number}`}
          onPress={() => router.push({ pathname: '/quotations/[id]', params: { id: r.id } })}>
          <Li last={i === rows.length - 1}>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <T kind="bodyBold">{r.number}</T>
                <T kind="bodyBold">{rupees(r.totalAmount)}</T>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <Chip label={statusLabel(r.status)} tone={QUOTATION_TONE[r.status] ?? 'grey'} />
                <T kind="caption">{[r.salesPerson, formatWhen(r.createdAt)].filter(Boolean).join(' · ')}</T>
              </View>
            </View>
          </Li>
        </Pressable>
      ))}
      {seller ? (
        <Button label="Make a quote" icon="document-text-outline" onPress={() => router.push({ pathname: '/quotations/new', params: { leadKind: kind, lead: id } })} />
      ) : null}
    </Card>
  );
}
