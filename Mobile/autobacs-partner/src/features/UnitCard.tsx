/**
 * One unit (a serial number, or the QR on its label): what it is, where it is,
 * its warranty and history, and what to do with it now — sold, moved to another
 * godown, damaged, or taken back. Nothing changes until the server confirms.
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import type { SerialDetail } from '../api/types';
import { newKey } from '../lib/moveKey';
import { shortDate } from './enquiry';
import { MAIN, openGodowns, SERIAL_STATUS_TEXT, warrantyText } from './godowns';
import { unitsParam } from './labels';
import { afterStockMove, storeListing } from './listingCache';
import { GodownChips, hasGodowns, useGodowns } from './StockPickers';
import { UNIT_ACTION, unitActions, unitMove, type UnitAction } from './unitActions';
import { colors, radius, spacing, themed } from '../theme';
import { Banner, Button, Card, T } from '../ui';
import { useFeature } from '../featureFlags';

const REASON: Record<string, string> = {
  opening: 'Opening stock', received: 'Received', returned: 'Returned to you', sold: 'Sold', damaged: 'Damaged', adjust: 'Adjusted', count: 'Counted', transfer: 'Moved',
};

export function UnitCard({ unit: s }: { unit: SerialDetail }) {
  const labelsOn = useFeature('labels');
  const qc = useQueryClient();
  const godowns = useGodowns();
  const [action, setAction] = useState<UnitAction | null>(null);
  const [to, setTo] = useState(MAIN);
  const [key, setKey] = useState(newKey);
  const save = useMutation({
    mutationFn: (a: UnitAction) => api.moveStock(s.listingId, unitMove(s, a, to, key)),
    meta: { haptic: true },
    onSuccess: (r) => {
      setAction(null);
      storeListing(qc, r.listing);
      afterStockMove(qc); // re-reads this unit too
    },
  });
  const open = (a: UnitAction) => {
    save.reset();
    setKey(newKey());
    setTo(a === 'move' ? openGodowns(godowns.data).find((g) => g.id !== s.godownId)?.id ?? '' : MAIN);
    setAction(a);
  };
  const actions = unitActions(s.status, hasGodowns(godowns.data));

  return (
    <>
      <Card style={{ gap: spacing.xs }}>
        <T kind="h2" selectable>{s.serial}</T>
        <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/listing/[id]', params: { id: s.listingId } })}>
          <T style={{ color: colors.green }}>{s.title}{s.variantName ? ` · ${s.variantName}` : ''}</T>
        </Pressable>
        <View style={styles.row}><T style={{ flex: 1 }}>Status</T><T kind="bodyBold">{SERIAL_STATUS_TEXT[s.status] ?? s.status}</T></View>
        <View style={styles.row}><T style={{ flex: 1 }}>{s.status === 'in_stock' ? 'Godown' : 'Last at'}</T><T kind="bodyBold">{s.godownName}</T></View>
        {s.receivedAt ? <View style={styles.row}><T style={{ flex: 1 }}>First received</T><T>{shortDate(s.receivedAt)}</T></View> : null}
        {s.soldAt ? <View style={styles.row}><T style={{ flex: 1 }}>Sold</T><T>{shortDate(s.soldAt)}</T></View> : null}
        {s.status === 'sold' ? <Banner tone={s.warrantyUntil && s.warrantyUntil >= new Date().toISOString().slice(0, 10) ? 'info' : 'warn'}>{warrantyText(s.warrantyUntil, s.warrantyMonths)}</Banner> : null}
        {s.status === 'missing' || s.status === 'damaged' ? <T kind="caption">Found it, or fixed it? Count this product and include this serial to put it back in stock.</T> : null}

        {action ? (
          <View style={styles.form}>
            <T kind="bodyBold">{UNIT_ACTION[action].label}</T>
            {action === 'move' ? <GodownChips label="To" value={to} exclude={s.godownId} onChange={setTo} /> : null}
            {action === 'return' ? <GodownChips label="Into" value={to} onChange={setTo} /> : null}
            {save.isError ? <Banner tone="error">{errorMessage(save.error)}</Banner> : null}
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button small label="Cancel" variant="outline" style={{ flex: 1 }} disabled={save.isPending} onPress={() => setAction(null)} />
              <Button small label={UNIT_ACTION[action].save} style={{ flex: 1.4 }} loading={save.isPending} disabled={!to} onPress={() => save.mutate(action)} />
            </View>
          </View>
        ) : actions.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs }}>
            {actions.map((a) => <Button key={a} small variant="outline" label={UNIT_ACTION[a].label} style={{ flexGrow: 1 }} onPress={() => open(a)} />)}
          </View>
        ) : null}
        {labelsOn && !action ? (
          <Button small variant="ghost" icon="qr-code-outline" label="Print its QR label" style={{ alignSelf: 'flex-start' }}
            onPress={() => router.push({ pathname: '/labels', params: { units: unitsParam({ ids: [s.id] }), count: '1' } })} />
        ) : null}
      </Card>
      <Card style={{ gap: 4 }}>
        <T kind="label">History</T>
        {s.history.map((h, i) => (
          <View key={`${h.at}-${i}`} style={styles.row}>
            <T style={{ flex: 1 }}>{REASON[h.reason] ?? h.reason}{h.toGodownName ? ` · ${h.godownName} → ${h.toGodownName}` : ` · ${h.godownName}`}</T>
            <T kind="caption">{shortDate(h.at)}</T>
          </View>
        ))}
      </Card>
    </>
  );
}

const styles = themed(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 3 },
  form: { gap: spacing.sm, backgroundColor: colors.page, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.xs },
}));
