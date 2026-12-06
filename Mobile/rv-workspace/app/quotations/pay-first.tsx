/**
 * Payment first (RV web: /team/sales/pay-first) — a customer ready to pay now,
 * without a quotation shared first. Same form, same pricing: POST
 * /staff/sales/quotations, then POST …/:id/accept, exactly as RV web does. The
 * order screen that opens next shows the server's total and lets the seller send
 * a payment link. Sellers only (the server's canSell). Asks before it creates
 * the order.
 */
import { useState } from 'react';
import { Stack } from 'expo-router';
import { emptyForm } from '../../src/lib/sales';
import { QuotationFormView } from '../../src/sales/QuotationFormView';
import { Screen, T } from '../../src/ui';

export default function PayFirst() {
  const [initial] = useState(emptyForm);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Payment first' }} />
      <T kind="small">For a customer ready to pay now. Choose the products, create the order, then send the payment link. Accounts confirms the payment as usual.</T>
      <QuotationFormView initial={initial} payFirst />
    </Screen>
  );
}
