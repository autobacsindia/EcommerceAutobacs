/**
 * New quotation (RV web: /team/sales/new) for a customer who called or messaged.
 * POST /staff/sales/quotations — the server prices it; the quotation screen that
 * opens next shows its figures. Sellers only (the server's canSell).
 * `?from=<orderId>` ("New order for this customer") starts the form with that
 * order's customer and address; `?leadKind=lead|meta&lead=<id>` ("Make a quote"
 * on a lead) starts it from the lead and links the two. Both are read from the
 * server by id — like RV web, no personal details travel in the link.
 */
import { useMemo } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, ordersApi, salesApi } from '../../src/api';
import { formForLead, leadRefOf, missingLine } from '../../src/lib/leadQuote';
import { emptyForm, formForCustomerOf } from '../../src/lib/sales';
import { QuotationFormView } from '../../src/sales/QuotationFormView';
import { Screen, T } from '../../src/ui';
import { DetailSkeleton } from '../../src/ui/kit';
import { colors } from '../../src/theme';

export default function NewQuotation() {
  const params = useLocalSearchParams<{ from?: string; leadKind?: string; lead?: string }>();
  const from = String(params.from ?? '');
  const lead = from ? null : leadRefOf(params.leadKind, params.lead);
  const source = useQuery({ queryKey: ['order', from, 'sales'], queryFn: () => ordersApi.salesOrder(from), enabled: !!from, staleTime: 60_000 });
  const prefill = useQuery({
    queryKey: ['lead-prefill', lead?.kind, lead?.id], queryFn: () => salesApi.leadPrefill(lead!.kind, lead!.id),
    // Read once: a later re-read must not start the form again over what was typed.
    enabled: !!lead, retry: false, staleTime: Infinity, gcTime: 0,
  });
  const initial = useMemo(
    () => (source.data ? formForCustomerOf(source.data) : prefill.data ? formForLead(prefill.data.prefill) : emptyForm()),
    [source.data, prefill.data],
  );
  if ((from && source.isPending) || (lead && prefill.isPending)) return <DetailSkeleton />;
  const missing = prefill.data ? missingLine(prefill.data.prefill.missing) : '';
  return (
    <Screen>
      <Stack.Screen options={{ title: 'New quotation' }} />
      <T kind="small">Share the quotation PDF; when they agree, create the order from it and send how to pay.</T>
      {source.data ? <T kind="small">Customer and address copied from order {source.data.orderNumber}. Choose B2B or B2C and add the items.</T> : null}
      {from && source.error ? <T kind="small" style={{ color: colors.bad }}>Could not copy the customer from that order: {errorMessage(source.error)}. Type the details in.</T> : null}
      {prefill.data ? <T kind="small">From lead: {prefill.data.lead.name}. Choose B2B or B2C and add the items.</T> : null}
      {missing ? <T kind="small" style={{ color: colors.warn }}>{missing}</T> : null}
      {lead && prefill.error ? (
        <T kind="small" style={{ color: colors.bad }}>{errorMessage(prefill.error)} You can still type the details in, but the quotation will not be linked to the lead.</T>
      ) : null}
      <QuotationFormView key={source.data?.id ?? prefill.data?.lead.id ?? 'new'} initial={initial} lead={prefill.data ? lead ?? undefined : undefined} />
    </Screen>
  );
}
