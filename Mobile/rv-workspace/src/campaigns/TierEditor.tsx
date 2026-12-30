/**
 * The discount ladder of a campaign, by cart value or by product (RV web
 * admin/campaigns/[slug]: the tier rows and ProductLadderCard).
 *   PUT /campaigns/:id { tiers } or { productTiers }   the whole ladder, only when it changed
 * The campaign is read again just before saving; the server refuses a ladder
 * that falls, or removing a tier that still has products, in its own words.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type CampaignDetail } from '../api';
import { laddersMoved, newTier, tierDraftsOf, tiersSave, type TierDraft } from '../lib/campaignTiers';
import { StaleError } from '../lib/catalogueForms';
import { isProductMode } from '../lib/marketingOffers';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { useBase } from '../ui/useBase';
import { CAMPAIGNS_KEY } from '../work/keys';

export function TierEditor({ c: live }: { c: CampaignDetail }) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState<TierDraft[] | null>(null);
  const c = useBase(live, typed !== null);
  const kind = isProductMode(c) ? 'product' : 'cart';
  const rows = typed ?? tierDraftsOf(c, kind);
  const check = tiersSave(c, rows, kind);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      if (!check.patch) return;
      if (laddersMoved(c, await marketingApi.campaign(c.slug))) throw new StaleError();
      await marketingApi.updateCampaign(c._id, check.patch);
    },
    onSuccess: () => setTyped(null),
    onSettled: () => qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY }),
  });
  const busy = save.isPending;
  const change = (next: TierDraft[]) => { save.reset(); setTyped(next); };
  const set = (key: string, patch: Partial<TierDraft>) => change(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <Section title={kind === 'product' ? 'Product tiers' : 'Discount tiers'}>
      <T kind="caption">
        {kind === 'product'
          ? 'Each line earns the rate of the tier its product is in. Where a product matches several tiers the lowest rate wins, and anything already on offer is capped at 2%.'
          : c.resolution === 'best'
            ? 'Best for the customer: whichever tier gives the most is applied, so a customer’s saving never falls as their cart grows.'
            : 'Window: the first tier whose range contains the cart value wins. This can reduce a discount as a cart grows.'}
      </T>
      {rows.map((r) => {
        const e = typed ? check.errors[r.key] ?? {} : {};
        return (
          <Card key={r.key} style={{ gap: spacing.sm }}>
            {kind === 'product' ? <T kind="caption">Code {r.key}. A code is fixed: products are assigned against it.</T> : null}
            <Field label="Label" value={r.label} onChangeText={(label) => set(r.key, { label })} maxLength={60} error={e.label} editable={!busy} />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              {kind === 'cart' ? <View style={{ flex: 1 }}><Field label="Cart from (₹)" value={r.from} onChangeText={(from) => set(r.key, { from })} keyboardType="decimal-pad" error={e.from} editable={!busy} /></View> : null}
              <View style={{ flex: 1 }}><Field label="Percent off" value={r.percent} onChangeText={(percent) => set(r.key, { percent })} keyboardType="decimal-pad" error={e.percent} editable={!busy} /></View>
            </View>
            {kind === 'cart' ? <Field label="Most it can save (₹)" placeholder="No limit" value={r.max} onChangeText={(max) => set(r.key, { max })} keyboardType="decimal-pad" error={e.max} editable={!busy} /> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' }}>
              {kind === 'product' ? (r.isDefault
                ? <T kind="small">This tier is for everything else.</T>
                : <Button label="Use for everything else" disabled={busy} onPress={() => change(rows.map((x) => ({ ...x, isDefault: x.key === r.key })))} />) : null}
              <Button label="Remove tier" disabled={busy} onPress={() => change(rows.filter((x) => x.key !== r.key))} />
            </View>
          </Card>
        );
      })}
      <Button label="Add a tier" icon="add-circle-outline" disabled={busy} onPress={() => change([...rows, newTier(rows, kind)])} />
      {typed && check.error ? <T kind="small" style={{ color: colors.bad }}>{check.error}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {typed ? (
        <>
          <ConfirmButton
            label="Save the tiers" confirmLabel="Yes, save" disabled={!check.patch || busy} loading={busy} onConfirm={() => save.mutate()}
            question={`Change ${check.changes.join(', ')}? ${c.status === 'live' ? 'The campaign is live: this applies to the next cart.' : 'The campaign is not live yet.'} Orders already placed are not changed.`}
          />
          <Button label="Discard changes" disabled={busy} onPress={() => { save.reset(); setTyped(null); }} />
        </>
      ) : null}
    </Section>
  );
}
