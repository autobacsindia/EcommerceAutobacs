/**
 * A Carkart request: a bulk buyer sent it from the Partner app (RV web CarkartRequestPanel).
 * Nobody owns it until a seller takes it. The buyer sees a version, and can accept it in
 * the app, only after the seller shares it here; an edit has to be shared again.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, salesApi, type SalesQuotation } from '../api';
import { formatWhen } from '../lib/dates';
import { carkartStep } from '../lib/deal';
import { rupees } from '../lib/format';
import { QUOTATIONS_KEY, quotationKey } from '../work/keys';
import { colors } from '../theme';
import { Button, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';

/** `canAct`: the signed-in person sells (the server refuses everyone else, the admin too). */
export function CarkartRequest({ q, canAct }: { q: SalesQuotation; canAct: boolean }) {
  const qc = useQueryClient();
  const act = useMutation({
    meta: { haptic: true },
    mutationFn: (what: 'claim' | 'share') => salesApi.carkartRequest(q.id, what),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: quotationKey(q.id) }); void qc.invalidateQueries({ queryKey: QUOTATIONS_KEY }); },
    // No reload here: once another seller has it this page is a 404, and the reason would be lost.
  });
  const p = q.partner;
  if (!p) return null;
  const step = carkartStep(q);
  return (
    <Section title={`Carkart request from ${p.companyName}`}>
      <T kind="caption">Sent from the Partner app on {formatWhen(p.requestedAt)}.</T>
      {p.note ? <T>“{p.note}”</T> : null}
      {step === 'take' ? (
        <>
          <T kind="small">Nobody has taken this yet. {canAct ? 'Take it to check the prices and answer the buyer.' : 'A GTM seller takes it, then answers the buyer.'}</T>
          {canAct ? <Button label="Take this request" icon="hand-left-outline" variant="primary" loading={act.isPending} onPress={() => act.mutate('claim')} /> : null}
        </>
      ) : null}
      {step === 'shared' ? <T kind="small">Shared{p.sharedAt ? ` on ${formatWhen(p.sharedAt)}` : ''}. The buyer can accept it in their app.</T> : null}
      {step === 'approval' ? <T kind="small">Get the discount approved, then share it with the buyer.</T> : null}
      {step === 'share' ? (
        <>
          <T kind="small">{p.sharedAt ? 'You changed the quotation. The buyer cannot see the new version yet.' : 'The buyer cannot accept yet. Check the products, prices and delivery, then share it.'}</T>
          {canAct ? <ConfirmButton label="Share in their app" icon="send-outline" variant="primary" question={`Show ${q.number} (${rupees(q.totalAmount)}) to ${p.companyName}? They can accept it at these prices.`}
            confirmLabel="Yes, share it" loading={act.isPending} onConfirm={() => act.mutate('share')} /> : null}
        </>
      ) : null}
      {act.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}
    </Section>
  );
}
