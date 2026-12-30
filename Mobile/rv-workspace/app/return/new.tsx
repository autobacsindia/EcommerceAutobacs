/**
 * Raise a return for a customer (a GTM seller, operations or the admin — the
 * server's `canRaiseReturn` on the order) — RV web's RaiseReturnDialog:
 *
 *   GET  /staff/returns/orders/:orderId/options   what can come back, and until when
 *   POST /staff/returns/upload-targets            one-use upload place per file
 *   POST /staff/returns { orderId, items[{itemId, quantity, reason}], description,
 *                         unusedDeclared?, images[], video? | videoLink? }
 *
 * The same rules as RV web, all re-checked by the server: at least one customer
 * photo and the unboxing video (a file, or a Google Drive / YouTube link) on
 * every return; 7 days from delivery for our fault, 4 for the customer's own
 * reason; a customer-reason return needs the "unused, in its box" tick.
 *
 * There is no price or refund on this screen — the server works that out.
 * Raising emails the customer, so it asks first. Nothing shows as raised until
 * the server answers; a refusal shows its words and the order's options are
 * read again. RV web sends no idempotency key and neither does this: the button
 * is off while sending, and the server refuses items already on a return.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, supplyApi } from '../../src/api';
import { rupees } from '../../src/lib/format';
import { RETURN_REASON_OPTIONS } from '../../src/lib/returnEdit';
import {
  EMPTY_RAISE, faultOfReason, raiseBody, raiseProblem, reasonState, RETURN_DESCRIPTION_MAX, RETURN_MAX_PHOTOS, type RaiseDraft, type RaiseLine,
} from '../../src/lib/returnRaise';
import { EvidenceFields } from '../../src/returns/EvidenceFields';
import { Tick } from '../../src/sales/QuotationFormView';
import { HOME_KEY, RETURNS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { FilterChip } from '../../src/ui/premium';

function LineCard({ line, pick, now, onChange }: {
  line: RaiseLine; pick: { quantity: number; reason: string } | undefined; now: number; onChange: (p: { quantity: number; reason: string } | null) => void;
}) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <Tick label={line.name} on={!!pick} onChange={(on) => onChange(on ? { quantity: 1, reason: '' } : null)} />
      <T kind="caption">{rupees(line.unitPrice)} each (the order price) · {line.returnableQuantity} can come back</T>
      {pick ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Button label="−" onPress={() => onChange({ ...pick, quantity: Math.max(1, pick.quantity - 1) })} disabled={pick.quantity <= 1} style={{ minWidth: 48 }} />
            <T kind="h2" style={{ minWidth: 36, textAlign: 'center' }}>{pick.quantity}</T>
            <Button label="+" onPress={() => onChange({ ...pick, quantity: Math.min(line.returnableQuantity, pick.quantity + 1) })} disabled={pick.quantity >= line.returnableQuantity} style={{ minWidth: 48 }} />
          </View>
          <T kind="label">Why is it coming back?</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityLabel={`Reason for ${line.name}`}>
            {RETURN_REASON_OPTIONS.map((o) => {
              const s = reasonState(line, o.value, now);
              if (s.closed || s.blocked) return null;
              return <FilterChip key={o.value} label={o.label} on={pick.reason === o.value} onPress={() => onChange({ ...pick, reason: o.value })} />;
            })}
          </View>
          {RETURN_REASON_OPTIONS.some((o) => reasonState(line, o.value, now).closed) ? (
            <T kind="caption">Reasons whose return window has closed are not shown.</T>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

export default function RaiseReturnScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const qc = useQueryClient();
  const [now] = useState(() => Date.now());
  const key = ['returns', 'raise-options', orderId] as const;
  const q = useQuery({ queryKey: key, queryFn: () => supplyApi.returnRaiseOptions(orderId), enabled: !!orderId, gcTime: 0 });
  const [d, setD] = useState<RaiseDraft>(EMPTY_RAISE);
  const [uploading, setUploading] = useState(false);

  const submit = useMutation({
    meta: { haptic: true },
    mutationFn: () => supplyApi.raiseReturn(raiseBody(orderId, d)),
    // Refused: the order may have moved (already returned, window closed). Read its options again.
    onError: () => void qc.invalidateQueries({ queryKey: key }),
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: RETURNS_KEY, predicate: (x) => x.queryKey[1] !== 'raise-options' }),
      qc.invalidateQueries({ queryKey: HOME_KEY }),
      qc.invalidateQueries({ queryKey: ['order', orderId] }),
    ]),
  });

  const title = <Stack.Screen options={{ title: 'Raise a return' }} />;
  if (!orderId) return <Screen>{title}<ErrorState message="Open this from an order." /></Screen>;
  if (submit.isSuccess) {
    return (
      <Screen>
        {title}
        <Card style={{ gap: spacing.sm }}>
          <T kind="h2" style={{ color: colors.green }}>Return {submit.data.ref} raised</T>
          <T>Operations will check the photos. The customer gets an email. You will see each step under Returns → Mine.</T>
          <Button label="Open the return" variant="primary" onPress={() => router.replace({ pathname: '/return/[id]', params: { id: submit.data.id } })} />
          <Button label="Back to the order" variant="ghost" onPress={() => router.back()} />
        </Card>
      </Screen>
    );
  }
  if (q.isPending) return <Screen>{title}<DetailSkeleton /></Screen>;
  const o = q.data;
  if (!o) return <Screen>{title}<ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;

  const returnable = o.lines.filter((l) => l.returnableQuantity > 0);
  const blocked = o.lines.filter((l) => !(l.returnableQuantity > 0));
  const anyCustomer = Object.values(d.picked).some((p) => faultOfReason(p.reason) === 'customer');
  const problem = raiseProblem(o, d, uploading, now);
  const names = returnable.filter((l) => d.picked[l.itemId]).map((l) => `${l.name} × ${d.picked[l.itemId].quantity}`).join(', ');

  return (
    <Screen>
      {title}
      <Card style={{ gap: 4 }}>
        <T kind="bodyBold">Order {o.orderNumber}</T>
        <T kind="small">{o.customer}</T>
        {o.repeatReturns > 0 ? (
          <T kind="small" style={{ color: colors.warn }}>This customer raised {o.repeatReturns} return{o.repeatReturns > 1 ? 's' : ''} in the last 6 months.</T>
        ) : null}
      </Card>

      {blocked.map((l) => (
        <T key={l.itemId} kind="small">{l.name}: {l.blockedReason || 'can’t be returned.'}</T>
      ))}

      {!returnable.length ? (
        <T>Nothing on this order can be returned.</T>
      ) : (
        <>
          <Section title="What is coming back">
            {returnable.map((l) => (
              <LineCard
                key={l.itemId}
                line={l}
                now={now}
                pick={d.picked[l.itemId]}
                onChange={(p) => setD((s) => {
                  const picked = { ...s.picked };
                  if (p) picked[l.itemId] = p; else delete picked[l.itemId];
                  return { ...s, picked };
                })}
              />
            ))}
          </Section>

          <Field label="What is wrong, in the customer’s words" value={d.description} multiline maxLength={RETURN_DESCRIPTION_MAX} onChangeText={(description) => setD((s) => ({ ...s, description }))} />

          {anyCustomer ? (
            <Tick
              label="The customer confirms it is unused, not installed, and in its original box. (They get the item price back, minus the real pickup cost.)"
              on={d.unused}
              onChange={(unused) => setD((s) => ({ ...s, unused }))}
            />
          ) : null}

          <Section title="The customer’s unboxing video and photos">
            <T kind="small">At least one photo and the video — both are required on every return.</T>
            <EvidenceFields
              photos={d.photos}
              onPhotos={(photos) => setD((s) => ({ ...s, photos }))}
              photoRoom={RETURN_MAX_PHOTOS - d.photos.length}
              video={d.video}
              onVideo={(video) => setD((s) => ({ ...s, video }))}
              videoLink={d.videoLink}
              onVideoLink={(videoLink) => setD((s) => ({ ...s, videoLink }))}
              videoLabel={d.video ? 'Replace video' : 'Choose video'}
              linkLabel="Video too big? Paste the customer’s Google Drive or YouTube link"
              onBusy={setUploading}
              disabled={submit.isPending}
            />
          </Section>

          {submit.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(submit.error)}</T> : null}
          {problem ? <T kind="small" style={{ color: colors.warn }}>{problem}</T> : null}
          <ConfirmButton
            label="Raise return"
            icon="return-down-back-outline"
            question={`Raise a return on order ${o.orderNumber} for ${names}? ${o.customer} is emailed, and Operations checks the photos. The refund is worked out by the server.`}
            confirmLabel="Yes, raise it"
            disabled={!!problem}
            loading={submit.isPending}
            onConfirm={() => { if (!submit.isPending) submit.mutate(); }}
          />
        </>
      )}
      <Button label="Cancel" variant="ghost" disabled={submit.isPending} onPress={() => router.back()} />
    </Screen>
  );
}
