/**
 * One product: change its price, its "was" price and its stock — nothing else.
 * The marketing team and the admin (server: adminOrMarketing).
 *   GET   /products/:id/price-stock
 *   PATCH /products/:id/price-stock { updatedAt, …only what changed }   after a yes
 * The checks and the body are lib/productEdit's (a simple product sends its own
 * price / stock; a product with models sends only the models changed). The
 * `updatedAt` loaded goes back as the guard: if someone else saved first the
 * server answers 409 — its message is shown and the product is read again, so
 * the form starts over from the new values. Nothing is optimistic: after a save
 * the screen prints the product the server sent back.
 */
import { useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, productsApi, type PriceStockBody } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { checkEdit, draftOf, saleRunning, saveQuestion, stockLabel, type ProductDraft, type RowDraft } from '../../src/lib/productEdit';
import { PRODUCT_LIST_KEY, productKey } from '../../src/work/keys';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

type Saved = { price: number; originalPrice: number | null; stock: string; saleEndsAt: string | null };

function RowEditor({
  saved, draft, onChange, stockOptions, errors, disabled,
}: {
  saved: Saved;
  draft: RowDraft;
  onChange: (d: RowDraft) => void;
  stockOptions: string[];
  errors: { price?: string; originalPrice?: string; stock?: string };
  disabled: boolean;
}) {
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="small">
        Now: {rupees(saved.price)}{saved.originalPrice !== null ? ` (was ${rupees(saved.originalPrice)})` : ''} · {stockLabel(saved.stock)}
      </T>
      <Field label="Price (₹)" value={draft.price} onChangeText={(price) => onChange({ ...draft, price })} keyboardType="decimal-pad" editable={!disabled} error={errors.price} />
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <Field
            label="Was price (₹) — shown struck through"
            placeholder="None"
            value={draft.originalPrice}
            onChangeText={(originalPrice) => onChange({ ...draft, originalPrice })}
            keyboardType="decimal-pad"
            editable={!disabled}
          />
        </View>
        <Button label="Clear" disabled={disabled || !draft.originalPrice} onPress={() => onChange({ ...draft, originalPrice: '' })} />
      </View>
      {errors.originalPrice ? <T kind="small" style={{ color: colors.bad }}>{errors.originalPrice}</T> : null}
      <T kind="small">Stock</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole="radiogroup">
        {stockOptions.map((s) => {
          const on = draft.stock === s;
          return (
            <Pressable
              key={s}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, disabled }}
              disabled={disabled}
              onPress={() => onChange({ ...draft, stock: s })}
              style={{
                borderWidth: 1, borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
                borderRadius: radius.md, paddingVertical: 9, paddingHorizontal: 12,
              }}
            >
              <T kind="small" style={{ color: on ? colors.green : colors.ink, fontFamily: on ? font.bold : font.regular }}>{stockLabel(s)}</T>
            </Pressable>
          );
        })}
      </View>
      {errors.stock ? <T kind="small" style={{ color: colors.bad }}>{errors.stock}</T> : null}
    </View>
  );
}

const errorsFor = (errors: Record<string, string>, prefix: string) => ({
  price: errors[`${prefix}price`], originalPrice: errors[`${prefix}originalPrice`], stock: errors[`${prefix}stock`],
});

export default function ProductPriceStock() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: productKey(id), queryFn: () => productsApi.priceStock(id) });
  // The form belongs to ONE loaded copy (its updatedAt). A newer copy from the server starts it over.
  const [edit, setEdit] = useState<{ at: string; draft: ProductDraft } | null>(null);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (body: PriceStockBody) => productsApi.savePriceStock(id, body),
    onSuccess: (r) => {
      qc.setQueryData(productKey(id), r.product);
      setEdit(null);
      void qc.invalidateQueries({ queryKey: PRODUCT_LIST_KEY });
    },
    // Refused (someone saved first, or a value the server will not take): read the server's copy again.
    onError: () => void qc.invalidateQueries({ queryKey: productKey(id) }),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: productKey(id) }));
  const p = one.data;
  const draft = p ? (edit && edit.at === p.updatedAt ? edit.draft : draftOf(p)) : null;
  const check = p && draft ? checkEdit(p, draft) : null;
  const change = (next: ProductDraft) => {
    if (!p) return;
    if (save.isSuccess || save.isError) save.reset();
    setEdit({ at: p.updatedAt, draft: next });
  };
  const variable = p?.productType === 'variable';

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: p?.name ?? 'Product' }} />
      {one.isPending ? <DetailSkeleton /> : null}
      {one.error && !p ? <ErrorState message={errorMessage(one.error)} onRetry={() => void one.refetch()} /> : null}
      {p && draft && check ? (
        <>
          <Card style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
            {p.image ? <Image source={{ uri: p.image }} style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.line }} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
            <View style={{ flex: 1, gap: 4 }}>
              <T kind="bodyBold">{p.name}</T>
              <T kind="caption">{[p.brand, p.sku ? `SKU ${p.sku}` : null].filter(Boolean).join(' · ') || 'No brand or SKU'}</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <Chip label={p.isActive ? 'On the website' : 'Draft — not on the website'} tone={p.isActive ? 'ok' : 'warn'} />
                {variable ? <Chip label={`${p.variants.length} model${p.variants.length === 1 ? '' : 's'}`} tone="grey" /> : null}
              </View>
              {variable && p.priceMin !== null && p.priceMax !== null ? <T kind="small">Price range {rupees(p.priceMin)} – {rupees(p.priceMax)}</T> : null}
            </View>
          </Card>

          {saleRunning(p) ? (
            <Card style={{ backgroundColor: colors.warnSoft }}>
              <T kind="small" style={{ color: colors.warn }}>A timed sale is running on this product. The sale and its end date are managed on RV web.</T>
            </Card>
          ) : null}

          {variable ? (
            p.variants.length ? p.variants.map((v) => {
              const d = draft.variants[v.id];
              if (!d) return null;
              return (
                <Section key={v.id} title={v.label || 'Model'}>
                  <Card style={{ gap: spacing.sm }}>
                    {v.sku ? <T kind="caption">SKU {v.sku}</T> : null}
                    {saleRunning({ saleEndsAt: v.saleEndsAt }) ? <T kind="caption">Timed sale until {formatWhen(v.saleEndsAt)}</T> : null}
                    <RowEditor
                      saved={v}
                      draft={d}
                      stockOptions={p.stockOptions}
                      errors={errorsFor(check.errors, `${v.id}:`)}
                      disabled={save.isPending}
                      onChange={(row) => change({ ...draft, variants: { ...draft.variants, [v.id]: row } })}
                    />
                  </Card>
                </Section>
              );
            }) : <Card><T kind="small">This product has no models yet. Add them on RV web.</T></Card>
          ) : (
            <Section title="Price and stock">
              <Card>
                <RowEditor
                  saved={p}
                  draft={draft.top}
                  stockOptions={p.stockOptions}
                  errors={errorsFor(check.errors, '')}
                  disabled={save.isPending}
                  onChange={(row) => change({ ...draft, top: row })}
                />
              </Card>
            </Section>
          )}

          {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)} The values above are the server’s newest.</T> : null}
          {save.isSuccess ? (
            <T kind="small" style={{ color: colors.green }}>
              {save.data.changed ? 'Saved. These are the values the server holds now.' : 'Nothing needed saving — the product already had these values.'}
            </T>
          ) : null}
          {Object.keys(check.errors).length > 0 ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
          <ConfirmButton
            label="Save changes"
            icon="save-outline"
            question={saveQuestion(check.changes)}
            confirmLabel="Yes, save"
            disabled={!check.body}
            loading={save.isPending}
            onConfirm={() => { if (check.body) save.mutate(check.body); }}
          />
          {!check.changes.length && !Object.keys(check.errors).length ? <T kind="caption" style={{ textAlign: 'center' }}>Change a price or the stock, then save.</T> : null}
          <T kind="caption" style={{ textAlign: 'center' }}>
            Name, photos, description and everything else are edited on RV web. Last changed {formatWhen(p.updatedAt)}.
          </T>
        </>
      ) : null}
    </Screen>
  );
}
