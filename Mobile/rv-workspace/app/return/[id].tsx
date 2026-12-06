/**
 * One return, for whoever works its next step — RV web's ReturnPanel:
 *   GET /staff/returns/:id, then the step forms in src/returns (the same
 *   endpoints and bodies as the web panel).
 *
 * What came back and why, the customer's evidence, and the next step. Which
 * form shows comes from the server's `can` flags; the server re-checks every
 * action. The customer refund is Accounts' own screen (Return refund) — this
 * screen links to it when the server says this person may send it. Figures
 * shown are the server's. Edit (when the server's `can.edit`) is
 * src/returns/EditReturnForm; raising a new return and adding photos or a video
 * file to one stay on RV web (they need the customer's own files, not a camera).
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, supplyApi, type ReturnCase } from '../../src/api';
import { returnPaths } from '../../src/api/supply';
import { useAccess } from '../../src/auth/session';
import { formatWhen } from '../../src/lib/dates';
import { rupees, statusLabel } from '../../src/lib/format';
import { FAULT_LABEL, faultNow } from '../../src/lib/supply';
import { ProofThumbs } from '../../src/orders/dispatchParts';
import { EditReturnForm } from '../../src/returns/EditReturnForm';
import { InspectionForm, PickupForm, ReviewForm, SupplierCheckForm } from '../../src/returns/ReturnForms';
import { SupplierClaims } from '../../src/returns/SupplierClaims';
import { returnCaseKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, T } from '../../src/ui';
import { ContactButtons } from '../../src/ui/Contact';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const open = (url: string) => void Linking.openURL(url).catch(() => {});

function Evidence({ r }: { r: ReturnCase }) {
  const video = r.evidence.video?.url || r.evidence.videoLink || '';
  const stepFiles = r.files.map((f) => ({ id: f.id, url: returnPaths.file(r.id, f.id), contentType: f.contentType, name: f.name || `${f.purpose}.jpg` }));
  return (
    <Section title="Evidence">
      {video ? <Button label="Unboxing video" icon="videocam-outline" onPress={() => open(video)} /> : r.origin !== 'admin_offline' ? <T kind="small">No unboxing video</T> : null}
      {r.evidence.proofOfPurchase?.url ? <Button label="Proof of purchase" icon="document-text-outline" onPress={() => open(r.evidence.proofOfPurchase!.url)} /> : null}
      {r.evidence.images.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {r.evidence.images.map((img, i) => <Button key={img.url} label={`Customer photo ${i + 1}`} icon="image-outline" onPress={() => open(img.url)} />)}
        </View>
      ) : null}
      {stepFiles.length ? (
        <>
          <T kind="caption">Photos added by the team ({r.files.map((f) => f.purpose.replace(/_/g, ' ')).filter((p, i, a) => a.indexOf(p) === i).join(', ')})</T>
          <ProofThumbs proofs={stepFiles} title={r.ref} />
        </>
      ) : null}
    </Section>
  );
}

export default function ReturnCaseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const access = useAccess();
  const q = useQuery({ queryKey: returnCaseKey(id), queryFn: () => supplyApi.returnCase(id) });
  const pull = usePullRefresh(() => q.refetch());
  const [editing, setEditing] = useState(false);
  const r = q.data;

  if (q.isPending) return <Screen><Stack.Screen options={{ title: 'Return' }} /><DetailSkeleton /></Screen>;
  if (!r) return <Screen><Stack.Screen options={{ title: 'Return' }} /><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;

  const refund = r.refundDetail;
  const anyStep = r.can.review || r.can.pickup || r.can.droppedAtStore || r.can.received || r.can.supplierCheck || r.can.inspect;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: r.ref }} />
      {q.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(q.error)} Showing what was loaded.</T> : null}
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Chip label={r.stage || statusLabel(r.status)} tone="info" />
          {r.orderNumber ? <T kind="caption">order {r.orderNumber}</T> : null}
        </View>
        <T kind="bodyBold">{r.customerContact.name || r.customer}</T>
        <T kind="small">
          Sold by {r.seller || '—'}{r.raisedBy ? ` · raised by ${r.raisedBy}` : r.origin === 'customer' ? ' · raised on the website' : ''}
        </T>
        <T kind="body">{r.problemDescription}</T>
        {r.repeatReturns > 1 ? <T kind="small" style={{ color: colors.warn }}>{r.repeatReturns} returns from this customer in the last 6 months</T> : null}
        {r.rejectionReason ? <T kind="small" style={{ color: colors.bad }}>Rejected: {r.rejectionReason}</T> : null}
        <ContactButtons phone={r.customerContact.phone} />
        {r.customerContact.alternatePhone ? <T kind="caption">Other number: {r.customerContact.alternatePhone}</T> : null}
      </Card>

      <Section title="Items">
        {r.lines.map((l, i) => (
          <View key={l.orderItemId || String(i)} style={{ gap: 4 }}>
            <T kind="bodyBold">{l.name} × {l.quantity}</T>
            <T kind="small">{rupees(l.unitPrice)} each · {l.reasonLabel}</T>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Chip label={`${FAULT_LABEL[faultNow(l)]}${l.fault.confirmed ? ' · confirmed' : ''}`} tone={faultNow(l) === 'ours' ? 'info' : 'warn'} />
            </View>
            {l.fault.note ? <T kind="caption">{l.fault.note}</T> : null}
          </View>
        ))}
      </Section>

      <Evidence r={r} />

      {r.courier?.trackingNumber ? (
        <T kind="small">
          Pickup: {r.courier.provider} · AWB {r.courier.trackingNumber}{r.courier.bookedAt ? ` · ${formatWhen(r.courier.bookedAt)}` : ''}
          {r.pickupAttempts ? ` · ${r.pickupAttempts} failed attempt${r.pickupAttempts > 1 ? 's' : ''}` : ''}
        </T>
      ) : null}
      {r.inspection?.passed != null ? (
        <T kind="small">Inspection: {r.inspection.passed ? 'passed' : 'failed'}{r.inspection.notes ? ` — ${r.inspection.notes}` : ''}</T>
      ) : null}
      {!r.can.edit && r.editLock ? <T kind="caption">{r.editLock}</T> : null}
      {r.can.edit ? (editing
        ? <EditReturnForm key={r.updatedAt ?? 'edit'} r={r} onDone={() => setEditing(false)} />
        : <Button label="Edit this return" icon="create-outline" onPress={() => setEditing(true)} />) : null}

      {r.can.review ? <ReviewForm r={r} /> : null}
      {r.can.pickup || r.can.droppedAtStore || r.can.received ? <PickupForm r={r} /> : null}
      {r.can.supplierCheck ? <SupplierCheckForm r={r} /> : null}
      {r.can.inspect ? <InspectionForm r={r} /> : null}

      {refund?.finalAmount || r.can.refund ? (
        <Section title="Customer refund">
          {refund?.finalAmount ? <T kind="bodyBold">{rupees(refund.finalAmount)} · {statusLabel(refund.status)}</T> : <T kind="small">Not sent yet.</T>}
          {refund?.pickupDeduction ? <T kind="small">Pickup cost taken off: {rupees(refund.pickupDeduction)}</T> : null}
          {r.can.refund && access.refunds ? (
            <Button label="Open the refund" icon="wallet-outline" variant="primary" onPress={() => router.push({ pathname: '/return-refund/[id]', params: { id: r.id } })} />
          ) : null}
        </Section>
      ) : null}

      <SupplierClaims r={r} />

      {!anyStep && !r.can.refund && !r.can.supplierClaims && !r.can.supplierMoney ? (
        <T kind="caption" style={{ textAlign: 'center' }}>Nothing for you to do on this return right now.</T>
      ) : null}

      <Section title="History">
        {r.timeline.map((t, i) => (
          <T key={`${t.timestamp}-${i}`} kind="small">{formatWhen(t.timestamp)} — {t.note || statusLabel(t.status)}</T>
        ))}
      </Section>
    </Screen>
  );
}
