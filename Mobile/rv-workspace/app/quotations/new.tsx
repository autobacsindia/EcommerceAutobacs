/**
 * New quotation (RV web: /team/sales/new) for a customer who called or messaged.
 * POST /staff/sales/quotations — the server prices it; the quotation screen that
 * opens next shows its figures. Sellers only (the server's canSell).
 * `?from=<orderId>` ("New order for this customer") starts the form with that
 * order's customer and address, read from the server by id — like RV web, no
 * personal details travel in the link.
 */
import { useMemo } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, ordersApi } from '../../src/api';
import { emptyForm, formForCustomerOf } from '../../src/lib/sales';
import { QuotationFormView } from '../../src/sales/QuotationFormView';
import { Screen, T } from '../../src/ui';
import { DetailSkeleton } from '../../src/ui/kit';
import { colors } from '../../src/theme';

export default function NewQuotation() {
  const from = String(useLocalSearchParams<{ from?: string }>().from ?? '');
  const source = useQuery({ queryKey: ['order', from, 'sales'], queryFn: () => ordersApi.salesOrder(from), enabled: !!from, staleTime: 60_000 });
  const initial = useMemo(() => (source.data ? formForCustomerOf(source.data) : emptyForm()), [source.data]);
  if (from && source.isPending) return <DetailSkeleton />;
  return (
    <Screen>
      <Stack.Screen options={{ title: 'New quotation' }} />
      <T kind="small">Share the quotation PDF; when they agree, create the order from it and send how to pay.</T>
      {source.data ? <T kind="small">Customer and address copied from order {source.data.orderNumber}. Choose B2B or B2C and add the items.</T> : null}
      {from && source.error ? <T kind="small" style={{ color: colors.bad }}>Could not copy the customer from that order: {errorMessage(source.error)}. Type the details in.</T> : null}
      <QuotationFormView key={source.data?.id ?? 'new'} initial={initial} />
    </Screen>
  );
}
