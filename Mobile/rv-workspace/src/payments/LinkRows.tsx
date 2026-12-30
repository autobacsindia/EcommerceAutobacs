/**
 * What a payment is for: its order, project, task and other ID, with Change when the
 * server allows it (can.linkOrder, can.linkProject). No money changes; the server keeps
 * each change in the history.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { payDeskApi, type PayDetail } from '../api';
import { linksBody } from '../lib/payEdit';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { OrderPick } from './CourierPick';
import { useMoneySend } from './useMoneySend';

function Row({ k, v }: { k: string; v?: string | null }) {
  if (!v) return null;
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <T kind="small" style={{ width: 104, color: colors.muted }}>{k}</T>
      <T kind="small" style={{ flex: 1, color: colors.ink }} selectable>{v}</T>
    </View>
  );
}

export function LinkRows({ r, onSaved }: { r: PayDetail; onSaved: (next: PayDetail) => void }) {
  const [open, setOpen] = useState<null | 'order' | 'links'>(null);
  const [order, setOrder] = useState<{ id: string; number: string } | null>(null);
  const [d, setD] = useState({ project: '', task: '', reference: '' });
  const saved = (next: PayDetail) => { setOpen(null); setOrder(null); onSaved(next); };
  const link = useMoneySend({ send: (orderId: string | null) => payDeskApi.linkOrder(r.id, orderId), onSaved: saved });
  const links = useMoneySend({ send: (v: typeof d) => payDeskApi.setLinks(r.id, linksBody(r, v)), onSaved: saved });
  const busy = link.busy || links.busy;
  const error = link.error || links.error;
  return (
    <>
      <Row k="Order" v={r.order?.number ?? (r.can.linkOrder ? 'Not linked to an order' : null)} />
      <Row k="Project" v={r.project ? `${r.project.code} ${r.project.name}`.trim() : null} />
      <Row k="Task" v={r.task ? `${r.task.code} ${r.task.title}`.trim() : null} />
      <Row k="Other ID" v={r.reference} />
      {open === 'order' ? (
        <View style={{ gap: spacing.sm }}>
          <OrderPick picked={order} onPick={setOrder} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setOpen(null)} disabled={busy} style={{ flex: 1 }} />
            <Button label={order ? `Link ${order.number}` : 'Link order'} variant="primary" disabled={!order} loading={busy} onPress={() => link.submit(order!.id)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : open === 'links' ? (
        <View style={{ gap: spacing.sm }}>
          <Field label="Project ID (empty for none)" value={d.project} onChangeText={(project) => setD({ ...d, project })} placeholder="PRJ-0007" autoCapitalize="characters" autoCorrect={false} maxLength={20} />
          <Field label="Task ID (empty for none)" value={d.task} onChangeText={(task) => setD({ ...d, task })} placeholder="T-42" autoCapitalize="characters" autoCorrect={false} maxLength={12} />
          <Field label="Other ID (empty for none)" value={d.reference} onChangeText={(reference) => setD({ ...d, reference })} placeholder="INV-2231" autoCorrect={false} maxLength={60} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setOpen(null)} disabled={busy} style={{ flex: 1 }} />
            <Button label="Save" variant="primary" loading={busy} onPress={() => links.submit(d)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ gap: spacing.sm }}>
          {r.can.linkOrder ? <Button label={r.order ? 'Change the order' : 'Link to an order'} icon="link-outline" disabled={busy} onPress={() => { link.reset(); setOpen('order'); }} /> : null}
          {r.can.linkOrder && r.order ? (
            <ConfirmButton label="Remove the order" question={`Remove order ${r.order.number} from ${r.number}?`} confirmLabel="Yes, remove" variant="danger" loading={link.busy} onConfirm={() => link.submit(null)} />
          ) : null}
          {r.can.linkProject ? (
            <Button label={r.project || r.task || r.reference ? 'Change project, task or other ID' : 'Link a project, task or other ID'} icon="link-outline" disabled={busy}
              onPress={() => { links.reset(); setD({ project: r.project?.code ?? '', task: r.task?.code ?? '', reference: r.reference ?? '' }); setOpen('links'); }} />
          ) : null}
        </View>
      )}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </>
  );
}
