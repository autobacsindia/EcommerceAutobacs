/**
 * The boxes around the product form that save on their own (RV web:
 * FestivalOfferSettingPanel, SeoScorePanel, SeoReviewControl) and the old-link
 * choice, which is saved with the product (OldLinkTarget).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type CatalogueProduct, type SeoReviewStatus } from '../api';
import { CATALOGUE_KEYS } from '../api/catalogue';
import { imageKey, SEO_REVIEW, seoReviewStatus, StaleError, type ProductDraft } from '../lib/catalogueForms';
import { formatWhen } from '../lib/dates';
import {
  FESTIVAL_OPTIONS, festivalDraftOf, festivalOnProductOnly, festivalSave, festivalState, linkMode, MODEL_FESTIVAL_OPTIONS, type FestivalDraft, type FestivalRow,
  type LinkMode,
} from '../lib/productOffers';
import { linesToRich } from '../lib/richText';
import { computeSeoScore, seoDataFromProduct, seoRating } from '../lib/seoScore';
import { linesBody, tagsBody } from '../lib/productParts';
import { colors, spacing } from '../theme';
import { Button, Chip, Field, Segmented, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { FilterSelect } from '../ui/FilterSelect';
import { Section } from '../ui/kit';
import { Pressable } from '../ui/selectable';
import { useBase } from '../ui/useBase';
import { useDebounced } from '../ui/useDebounced';

const Bad = ({ text }: { text?: string }) => (text ? <T kind="small" style={{ color: colors.bad }}>{text}</T> : null);

// ── Diwali offer ─────────────────────────────────────────────────────────────

export function FestivalCard({ product: live }: { product: CatalogueProduct }) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState<FestivalDraft | null>(null);
  const product = useBase(live, typed !== null);
  const draft = typed ?? festivalDraftOf(product);
  const set = (patch: Partial<FestivalDraft>) => { save.reset(); setTyped({ ...draft, ...patch }); };
  const check = festivalSave(draft, product);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      const { choice } = check;
      if (!choice) return;
      // No version guard on this save either: read again, refuse if someone changed the offer or the models.
      if (festivalState(await catalogueApi.product(product._id)) !== festivalState(product)) throw new StaleError();
      if (festivalOnProductOnly(product)) {
        const r = await catalogueApi.setFestivalOffers([product._id], choice.mode, choice.percent ?? null);
        if (r.notFound.length) throw new Error('This product was not found. It may have been removed.');
      } else await catalogueApi.saveFestivalOffer(product._id, choice);
    },
    onSuccess: () => setTyped(null),
    onSettled: () => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.products }),
  });
  const busy = save.isPending;
  const models = product.productType === 'variable' ? (product.variants ?? []).filter((v) => v._id) : [];
  const setModel = (id: string, patch: Partial<FestivalRow>) => set({ models: { ...draft.models, [id]: { ...(draft.models[id] ?? { mode: '', percent: '' }), ...patch } } });
  return (
    <Section title="Diwali offer">
      <T kind="caption">Only takes effect while the Diwali discount is switched on. Saved on its own, not with the product.</T>
      <Segmented value={draft.mode} onChange={(mode) => set({ mode })} options={FESTIVAL_OPTIONS} />
      <T kind="caption">Automatic follows the price, like the rest of the shop.{models.length ? ' Every model left at “Same as product” follows this choice.' : ''}</T>
      {draft.mode === 'custom' ? <Field label="Percent (1 to 30)" value={draft.percent} onChangeText={(percent) => set({ percent })} keyboardType="number-pad" maxLength={2} editable={!busy} /> : null}
      {models.map((v) => {
        const row = draft.models[v._id as string] ?? { mode: '', percent: '' };
        return (
          <View key={v._id} style={{ gap: 4, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
            <T kind="bodyBold">{v.label}</T>
            <FilterSelect label={v.label} allLabel="Same as product" value={row.mode} onChange={(mode) => setModel(v._id as string, { mode: mode as FestivalRow['mode'] })} options={MODEL_FESTIVAL_OPTIONS} />
            {row.mode === 'custom' ? <Field label="Percent (1 to 30)" value={row.percent} onChangeText={(percent) => setModel(v._id as string, { percent })} keyboardType="number-pad" maxLength={2} editable={!busy} /> : null}
          </View>
        );
      })}
      <Bad text={typed ? check.error : ''} />
      <Bad text={save.error ? errorMessage(save.error) : ''} />
      {save.error instanceof StaleError ? <Button label="Show the latest" onPress={() => { save.reset(); setTyped(null); }} /> : null}
      {save.isSuccess && !typed ? <T kind="small" style={{ color: colors.green }}>Saved.</T> : null}
      <ConfirmButton
        label="Save the Diwali offer" question={`Change ${check.changes.join(', ')}? The server works out what customers pay.`} confirmLabel="Yes, save"
        disabled={!check.choice || busy} loading={busy} onConfirm={() => save.mutate()}
      />
    </Section>
  );
}

// ── SEO ──────────────────────────────────────────────────────────────────────

/** RV web's score and its advice, worked out from what is typed now. */
export function SeoScoreCard({ draft, saved }: { draft: ProductDraft; saved: CatalogueProduct }) {
  const [open, setOpen] = useState(false);
  const alts = new Map((saved.images ?? []).map((i) => [imageKey(i), i.alt]));
  const data = seoDataFromProduct({
    name: draft.name, slug: draft.slug, brand: draft.brand, shortDescription: draft.shortDescription, categories: draft.categories,
    // A description that can only be read here is scored as it is saved.
    description: draft.description ? linesToRich(draft.description) : saved.description,
    tags: tagsBody(draft.tags), features: linesBody(draft.features), whyChoose: linesBody(draft.whyChoose),
    images: draft.gallery.filter((i) => !i.isNew).map((i) => ({ url: i.url, public_id: i.key, alt: alts.get(i.key) })),
  });
  const { score, groups } = computeSeoScore({ ...data, newImageCount: draft.gallery.filter((i) => i.isNew).length });
  const r = seoRating(score);
  return (
    <Section title="SEO score" right={<Button label={open ? 'Hide' : 'Show'} variant="ghost" onPress={() => setOpen(!open)} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <T kind="bodyBold">{score} out of 100</T>
        <Chip label={r.label} tone={r.rating === 'good' ? 'ok' : r.rating === 'poor' ? 'bad' : 'warn'} />
      </View>
      {open ? groups.map((g) => (
        <View key={g.title} style={{ gap: 2 }}>
          <T kind="bodyBold">{g.title}</T>
          {g.checks.map((c) => <T key={c.label} kind="small">{c.label}: {c.earned} of {c.possible}{c.tip ? `. ${c.tip}` : ''}</T>)}
        </View>
      )) : null}
    </Section>
  );
}

/** Needs check, Working, Completed. Staff only, so it saves at once as on RV web. */
export function SeoReviewCard({ product }: { product: CatalogueProduct }) {
  const qc = useQueryClient();
  const now = seoReviewStatus(product.seoReview);
  const save = useMutation({
    mutationFn: (status: SeoReviewStatus) => catalogueApi.setSeoReview(product._id, status),
    onSettled: () => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.products }),
  });
  return (
    <Section title="SEO work" right={<Chip label={SEO_REVIEW[now].label} tone={SEO_REVIEW[now].tone} />}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {(Object.keys(SEO_REVIEW) as SeoReviewStatus[]).map((s) => (
          <Button
            key={s} label={SEO_REVIEW[s].label} variant={s === now ? 'primary' : 'outline'} loading={save.isPending && save.variables === s}
            disabled={save.isPending || (s === now && !!product.seoReview?.status)} onPress={() => save.mutate(s)}
          />
        ))}
      </View>
      <T kind="caption">{product.seoReview?.updatedAt ? `Updated ${formatWhen(product.seoReview.updatedAt)}` : 'Not marked yet'}. Saves as soon as you tap.</T>
      <Bad text={save.error ? errorMessage(save.error) : ''} />
    </Section>
  );
}

// ── the old link of a switched-off product ───────────────────────────────────

export function OldLinkPicker({ value, onChange, excludeSlug, disabled }: { value: string | null; onChange: (to: string | null) => void; excludeSlug?: string; disabled: boolean }) {
  const [mode, setMode] = useState<LinkMode>(linkMode(value));
  const [text, setText] = useState('');
  const search = useDebounced(text.trim());
  const found = useQuery({
    queryKey: [...CATALOGUE_KEYS.pickers, 'live-products', search], queryFn: () => catalogueApi.liveProducts(search, 8), enabled: mode === 'product' && search.length > 1,
  });
  const cats = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'categories'], queryFn: () => catalogueApi.categories(false), staleTime: 5 * 60_000, enabled: mode === 'category' });
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Where should its old link go?</T>
      <Segmented
        value={mode}
        onChange={(m) => { setMode(m); if (m === 'default') onChange(null); }}
        options={[{ value: 'default', label: 'Nowhere' }, { value: 'product', label: 'A product' }, { value: 'category', label: 'A category' }]}
      />
      {mode === 'default' ? <T kind="caption">People see “page not found” while the product is off.</T> : null}
      {mode === 'product' ? (
        <>
          {linkMode(value) === 'product' ? <T kind="small">Goes to {value}</T> : null}
          <Field label="Replacement product" placeholder="Type a product name" value={text} onChangeText={setText} autoCorrect={false} editable={!disabled} />
          {(found.data ?? []).filter((p) => p.slug && p.slug !== excludeSlug).map((p) => (
            <Pressable key={p._id} disabled={disabled} accessibilityRole="button" onPress={() => { onChange(`/products/${p.slug}`); setText(''); }} style={{ paddingVertical: 8 }}>
              <T kind="body">{p.name}</T>
            </Pressable>
          ))}
          <Bad text={found.error ? errorMessage(found.error) : ''} />
        </>
      ) : null}
      {mode === 'category' ? (
        <>
          <FilterSelect
            label="Category" allLabel="Choose a category" value={linkMode(value) === 'category' ? value ?? '' : ''} onChange={(v) => onChange(v || null)}
            options={(cats.data ?? []).filter((c) => c.isActive !== false).map((c) => ({ value: `/categories/${c.slug}`, label: c.name }))}
          />
          <Bad text={cats.error ? errorMessage(cats.error) : ''} />
        </>
      ) : null}
      {mode !== 'default' && !value ? <T kind="caption">Nothing chosen yet: until you choose, people see “page not found”.</T> : null}
      <T kind="caption">Saved together with the product. The website follows it within about 5 minutes.</T>
    </View>
  );
}
