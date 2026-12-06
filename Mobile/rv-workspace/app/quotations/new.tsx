/**
 * New quotation (RV web: /team/sales/new) for a customer who called or messaged.
 * POST /staff/sales/quotations — the server prices it; the quotation screen that
 * opens next shows its figures. Sellers only (the server's canSell).
 */
import { useState } from 'react';
import { Stack } from 'expo-router';
import { emptyForm } from '../../src/lib/sales';
import { QuotationFormView } from '../../src/sales/QuotationFormView';
import { Screen, T } from '../../src/ui';

export default function NewQuotation() {
  const [initial] = useState(emptyForm);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'New quotation' }} />
      <T kind="small">Share the quotation PDF; when they agree, the order is created from it on RV web.</T>
      <QuotationFormView initial={initial} />
    </Screen>
  );
}
