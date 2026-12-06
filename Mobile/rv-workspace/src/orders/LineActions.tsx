/**
 * The buttons on one order line — the same as RV web's (WorkOrderPanel
 * lineButtons), shown only when the server lists them in the line's `actions`:
 *   procurement  In stock · Our warehouse · Out of stock (asks once more) · Undo
 *   GTM sellers  Customer will wait · Customer wants refund (asks once more;
 *                accounts reviews it — no money moves here) · Undo decision
 * Shipping is not a line button: the server's 'ship' / 'dispatch_own' actions feed
 * the dispatch forms (DispatchForms.tsx). Accounts' refund buttons are in
 * RefundParts.tsx, supplier payments and parts in SupplierLine.tsx. After any answer the order and the
 * queues are read again; nothing changes on screen until the server answered.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, queuesApi } from '../api';
import { APP_LINE_ACTIONS, type LineAction } from '../api/queues';
import { DELAYS_KEY, WORK_QUEUE_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';

const LABEL: Record<LineAction, string> = {
  in_stock: 'In stock',
  own_stock: 'Our warehouse',
  out_of_stock: 'Out of stock',
  stock_undo: 'Undo stock',
  wait: 'Customer will wait',
  refund: 'Customer wants refund',
  decision_undo: 'Undo decision',
};
const CONFIRM: Partial<Record<LineAction, (name: string) => string>> = {
  out_of_stock: (n) => `Mark “${n}” out of stock? The sales team will ask the customer to wait or take a refund.`,
  refund: () => 'The customer wants a refund for this item? Accounts will review it.',
  stock_undo: (n) => `Undo the stock decision on “${n}”? It goes back to New Order.`,
  decision_undo: (n) => `Undo the customer’s decision on “${n}”?`,
};
const DANGER = new Set<LineAction>(['out_of_stock', 'refund']);

/** The server's actions this app offers, in the panel's order. Pure, tested. */
export function appActions(server: readonly string[] | undefined): LineAction[] {
  return APP_LINE_ACTIONS.filter((a) => server?.includes(a));
}

export function LineActions({ orderId, itemId, name, actions }: { orderId: string; itemId: string; name: string; actions?: string[] }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState<LineAction | null>(null);
  const shown = appActions(actions);
  const act = useMutation({
    meta: { haptic: true },
    mutationFn: (a: LineAction) => queuesApi.lineAction(orderId, itemId, a),
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['order', orderId] }),
      qc.invalidateQueries({ queryKey: WORK_QUEUE_KEY }),
      qc.invalidateQueries({ queryKey: DELAYS_KEY }),
    ]),
    onSuccess: () => setAsking(null),
  });
  if (!shown.length) return null;

  const tap = (a: LineAction) => (CONFIRM[a] ? setAsking(a) : act.mutate(a));
  return (
    <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
      {act.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}
      {asking ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">{CONFIRM[asking]!(name)}</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setAsking(null)} style={{ flex: 1 }} disabled={act.isPending} />
            <Button label={LABEL[asking]} variant={DANGER.has(asking) ? 'danger' : 'primary'} onPress={() => act.mutate(asking)} loading={act.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {shown.map((a) => (
            <Button
              key={a}
              label={LABEL[a]}
              variant={DANGER.has(a) ? 'danger' : a === 'in_stock' || a === 'wait' ? 'primary' : 'outline'}
              onPress={() => tap(a)}
              disabled={act.isPending}
              loading={act.isPending && act.variables === a}
              style={{ flexGrow: 1 }}
            />
          ))}
        </View>
      )}
    </View>
  );
}
