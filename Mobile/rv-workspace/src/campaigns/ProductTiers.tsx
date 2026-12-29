/**
 * Which products are in each product tier (RV web ProductTierPanel): search,
 * review every match, then save the reviewed products, never the raw search.
 *   GET  /campaigns/:id/product-tiers?tierCode=&cursor=      what is assigned, keyset
 *   GET  /campaigns/:id/product-tiers/preview?tierCode=&query=
 *   POST /campaigns/:id/product-tiers { tierCode, query, productIds, confirm }
 *   GET  /campaigns/:id/product-tiers/drift                  products that match but are in no tier
 * Clearing a whole tier is the admin's, on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type CampaignDetail } from '../api';
import { assignQuestion, laddersMoved, previewLine, tierName } from '../lib/campaignTiers';
import { StaleError } from '../lib/catalogueForms';
import { rupees } from '../lib/format';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { FilterSelect } from '../ui/FilterSelect';
import { Empty, PagedList, Section } from '../ui/kit';
import { Pressable } from '../ui/selectable';
import { campaignKey } from '../work/keys';

/** Rows drawn at first; the rest must be opened before saving, because reviewing them is the point. */
const FIRST = 50;

function Assign({ c }: { c: CampaignDetail }) {
  const qc = useQueryClient();
  const tiers = c.productTiers ?? [];
  const [code, setCode] = useState('');
  const [text, setText] = useState('');
  const [dropped, setDropped] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const preview = useMutation({
    mutationFn: () => marketingApi.previewTier(c._id, code, text),
    onSuccess: () => { setDropped([]); setAll(false); },
  });
  const p = preview.data;
  const chosen = (p?.products ?? []).map((x) => x.id).filter((id) => !dropped.includes(id));
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      if (!p) return;
      // The percent in the question must still be true.
      if (laddersMoved(c, await marketingApi.campaign(c.slug))) throw new StaleError();
      await marketingApi.assignTier(c._id, { tierCode: p.tierCode, query: p.query, productIds: chosen, confirm: p.requiresConfirmation });
    },
    onSuccess: () => { preview.reset(); setText(''); },
    onSettled: () => qc.invalidateQueries({ queryKey: campaignKey(c.slug) }),
  });
  const clear = () => { preview.reset(); save.reset(); };
  const hidden = p && !all ? Math.max(0, p.products.length - FIRST) : 0;
  const busy = preview.isPending || save.isPending;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Put products in a tier</T>
      <FilterSelect label="Tier" allLabel="Choose a tier" value={code} onChange={(v) => { setCode(v); clear(); }} options={tiers.filter((t) => !t.isDefault).map((t) => ({ value: t.code, label: `${t.label || t.code} (${t.percent}%)` }))} />
      <Field label="Search words" placeholder="e.g. proman" value={text} onChangeText={(t) => { setText(t); clear(); }} maxLength={120} autoCorrect={false} editable={!save.isPending} />
      <Button label="Show the products" loading={preview.isPending} disabled={!code || !text.trim() || busy} onPress={() => preview.mutate()} />
      {preview.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(preview.error)}</T> : null}
      {save.isSuccess && !p ? <T kind="small" style={{ color: colors.green }}>Saved.</T> : null}
      {p ? (
        <>
          <T kind="small">{previewLine(p)}</T>
          {p.requiresConfirmation && p.warning ? <T kind="small" style={{ color: colors.warn }}>{p.warning}</T> : null}
          {p.truncated ? <T kind="caption">Only the first matches are listed, and only those are saved. Use narrower words for the rest.</T> : null}
          {p.products.slice(0, all ? undefined : FIRST).map((x) => {
            const on = !dropped.includes(x.id);
            return (
              <Pressable
                key={x.id} disabled={busy} onPress={() => setDropped((d) => (on ? [...d, x.id] : d.filter((i) => i !== x.id)))} accessibilityRole="checkbox"
                accessibilityState={{ checked: on }} accessibilityLabel={`Include ${x.name}`} style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingVertical: 6 }}
              >
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.muted} />
                <View style={{ flex: 1 }}>
                  <T kind="body">{x.name}</T>
                  <T kind="caption">
                    {[x.brand, rupees(x.price), x.onSale ? 'on offer, gets 2%' : '', x.resultingTier === p.tierCode ? `goes in ${tierName(tiers, x.resultingTier)}` : `stays in ${tierName(tiers, x.resultingTier)}`].filter(Boolean).join(' · ')}
                  </T>
                </View>
              </Pressable>
            );
          })}
          {hidden ? <Button label={`Show ${hidden} more to check`} onPress={() => setAll(true)} /> : null}
          {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
          <ConfirmButton
            label={`Put ${chosen.length} product${chosen.length === 1 ? '' : 's'} in this tier`} question={assignQuestion(p, chosen, tiers)} confirmLabel="Yes, save"
            disabled={!chosen.length || hidden > 0 || busy} loading={save.isPending} onConfirm={() => save.mutate()}
          />
          <Button label="Cancel" disabled={busy} onPress={clear} />
        </>
      ) : null}
    </Card>
  );
}

export function ProductTiers({ c }: { c: CampaignDetail }) {
  const tiers = c.productTiers ?? [];
  const [only, setOnly] = useState('');
  const q = useInfiniteQuery({
    queryKey: [...campaignKey(c.slug), 'tier-products', only], queryFn: ({ pageParam }) => marketingApi.tierAssignments(c._id, only, pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor,
  });
  const drift = useMutation({ mutationFn: () => marketingApi.tierDrift(c._id) });
  const counts = q.data?.pages[0]?.counts;
  const d = drift.data;
  return (
    <Section title="Products in the tiers">
      <T kind="caption">Uses the saved tiers above. Save a changed tier first.</T>
      <Assign c={c} />
      <Button label="Check for unassigned products" loading={drift.isPending} onPress={() => drift.mutate()} />
      {drift.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(drift.error)}</T> : null}
      {d ? (
        <Card style={{ gap: 4 }}>
          <T kind="small">
            {d.unassigned === 0
              ? 'Every product matching a saved tier search is assigned.'
              : `${d.unassigned} product${d.unassigned === 1 ? ' matches' : 's match'} a tier’s saved search but ${d.unassigned === 1 ? 'is' : 'are'} in no tier, so the default rate applies.`}
          </T>
          {d.byTier.map((b) => <T key={`${b.tierCode}-${b.query}`} kind="caption">{b.label}, “{b.query}”: {b.missing.map((m) => m.name).join(', ')}</T>)}
        </Card>
      ) : null}
      <FilterSelect
        label="Show" allLabel="All tiers" value={only} onChange={setOnly}
        options={tiers.filter((t) => !t.isDefault).map((t) => ({ value: t.code, label: `${t.label || t.code}${counts ? ` (${counts[t.code] ?? 0})` : ''}` }))}
      />
      <PagedList
        query={q} what="Product tiers" rowsOf={(p) => p.rows}
        empty={<Empty icon="pricetag-outline" title={only ? 'Nothing assigned in this tier yet' : 'Nothing assigned yet'} hint="Everything falls to the default rate." />}
        render={(rows) => (
          <Card style={{ gap: spacing.sm }}>
            {rows.map((r) => {
              const also = r.matchedCodes.filter((x) => x !== r.tierCode).map((x) => tierName(tiers, x)).join(', ');
              return (
                <View key={r._id}>
                  <T kind="body">{r.product?.name ?? 'Product removed'}</T>
                  <T kind="caption">
                    {[`${tierName(tiers, r.tierCode)} ${tiers.find((t) => t.code === r.tierCode)?.percent ?? 0}%`, also && `also matched ${also}`, r.matchedQueries.length ? `from “${r.matchedQueries.join('”, “')}”` : ''].filter(Boolean).join(' · ')}
                  </T>
                </View>
              );
            })}
          </Card>
        )}
      />
    </Section>
  );
}
