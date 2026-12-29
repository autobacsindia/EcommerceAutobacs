/**
 * The product form's boxes, shared by "Edit product" and "New product". All
 * the rules are in lib/catalogueForms productBody and lib/productParts; this
 * file only draws them. Same fields and limits as RV web's product form.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type CatalogueProduct } from '../api';
import { CATALOGUE_KEYS } from '../api/catalogue';
import { choosePhotos, PICK_FAILED } from '../files/pick';
import {
  descriptionForEditing, hasModels, idOf, knownVehicles, plainText, saleRunning, slugify, STOCK_OPTIONS, vehicleLabel,
  type Errors, type GalleryItem, type ProductDraft, type ProductField,
} from '../lib/catalogueForms';
import {
  modelErrors, modelsLocked, newModel, RETURN_REASONS, SIZE_CLASS_OPTIONS, SIZE_KEYS, SIZE_LABELS, sizeError, sourceUrlError, type ModelDraft,
  type SizeDraft, type SpecDraft,
} from '../lib/productParts';
import { colors, radius, spacing } from '../theme';
import { Button, Card, ErrorState, Field, Segmented, T } from '../ui';
import { FilterSelect } from '../ui/FilterSelect';
import { Section } from '../ui/kit';
import { WhenField } from '../ui/WhenField';
import { GalleryEditor, PickList, Toggle, type Option } from './parts';
import { VehiclePicker } from './VehiclePicker';

const PICKER_STALE = 5 * 60_000;

export type FieldsProps = {
  draft: ProductDraft;
  set: (patch: Partial<ProductDraft>) => void;
  errors: Errors<ProductField | 'gallery'>;
  serverErrors: Record<string, string>;
  /** null on "New product". */
  saved: CatalogueProduct | null;
  busy: boolean;
};

const Bad = ({ text }: { text?: string }) => (text ? <T kind="small" style={{ color: colors.bad }}>{text}</T> : null);

/** A heading that opens: the long form stays short until a part is needed. */
export function Fold({ title, hint, children, error, open: start = false }: { title: string; hint?: string; children: React.ReactNode; error?: string; open?: boolean }) {
  const [open, setOpen] = useState(start);
  const shown = open || !!error;
  return (
    <Section title={title} right={<Button label={shown ? 'Hide' : 'Show'} variant="ghost" onPress={() => setOpen(!shown)} />}>
      {hint ? <T kind="caption">{hint}</T> : null}
      {shown ? <View style={{ gap: spacing.md }}>{children}</View> : null}
      <Bad text={error} />
    </Section>
  );
}

// ── price, models, sale ──────────────────────────────────────────────────────

function StockPick({ value, onChange }: { value: ProductDraft['stock']; onChange: (s: ProductDraft['stock']) => void }) {
  return (
    <View style={{ gap: 4 }}>
      <T kind="small">Stock</T>
      <Segmented value={value} onChange={onChange} options={STOCK_OPTIONS.map((o) => ({ value: o.value, label: o.label.replace(' stock', '').replace('On ', '') }))} />
    </View>
  );
}

function ModelCard({ m, gallery, error = {}, disabled, onChange, onRemove }: {
  m: ModelDraft;
  gallery: GalleryItem[];
  error?: { label?: string; price?: string; originalPrice?: string };
  disabled: boolean;
  onChange: (m: ModelDraft) => void;
  /** Only for a model that is not saved yet. */
  onRemove?: () => void;
}) {
  const [bad, setBad] = useState('');
  const set = (patch: Partial<ModelDraft>) => onChange({ ...m, ...patch });
  const uri = m.photo?.uri ?? gallery.find((g) => g.key === m.imageKey)?.url;
  const pick = async () => {
    setBad('');
    try { const [photo] = await choosePhotos(1); if (photo) set({ photo }); } catch { setBad(PICK_FAILED); }
  };
  return (
    <Card style={{ gap: spacing.sm, borderWidth: 1, borderColor: colors.line }}>
      <Field label="Model / option *" value={m.label} onChangeText={(label) => set({ label })} error={error.label} editable={!disabled} />
      <Field label="Price (₹) *" value={m.price} onChangeText={(price) => set({ price })} keyboardType="decimal-pad" error={error.price} editable={!disabled} />
      <Field label="MRP (₹)" placeholder="Only for a real discount" value={m.originalPrice} onChangeText={(originalPrice) => set({ originalPrice })} keyboardType="decimal-pad" error={error.originalPrice} editable={!disabled} />
      {disabled ? null : <StockPick value={m.stock} onChange={(stock) => set({ stock })} />}
      <Field label="SKU" value={m.sku} onChangeText={(sku) => set({ sku })} autoCorrect={false} editable={!disabled} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' }}>
        {uri ? <Image source={{ uri }} style={{ width: 56, height: 56, borderRadius: radius.sm, backgroundColor: colors.bg }} accessibilityLabel={`${m.label || 'Model'} photo`} /> : <T kind="caption">Shows the main picture.</T>}
        {disabled ? null : <Button label={uri ? 'Change photo' : 'Add photo'} onPress={() => void pick()} />}
        {uri && !disabled ? <Button label="Use main picture" onPress={() => set({ photo: undefined, imageKey: '' })} /> : null}
        {onRemove && !disabled ? <Button label="Remove this new model" onPress={onRemove} /> : null}
      </View>
      {m.saved?.imageKey && m.saved.imageKey !== m.imageKey ? <T kind="caption">The old photo of this model is deleted when you save.</T> : null}
      <Bad text={bad} />
    </Card>
  );
}

function Models({ draft, set, errors, saved, busy }: FieldsProps) {
  const locked = saved ? modelsLocked(saved) : '';
  const bad = modelErrors(draft.models);
  const change = (m: ModelDraft) => set({ models: draft.models.map((x) => (x.key === m.key ? m : x)) });
  return (
    <View style={{ gap: spacing.md }}>
      <Field label="Option name" placeholder="e.g. models" value={draft.attributeName} onChangeText={(attributeName) => set({ attributeName })} editable={!busy && !locked} />
      <T kind="caption">The label shoppers see on the choice, such as “Select model”. The website shows the price as a range until a model is picked.</T>
      {locked ? <T kind="small" style={{ color: colors.warn }}>{locked}</T> : null}
      {draft.models.map((m) => (
        <ModelCard
          key={m.key} m={m} gallery={draft.gallery} error={errors.models ? bad[m.key] : undefined} disabled={busy || !!locked} onChange={change}
          onRemove={m.saved ? undefined : () => set({ models: draft.models.filter((x) => x.key !== m.key) })}
        />
      ))}
      {!draft.models.length ? <T kind="caption">No models yet.</T> : null}
      {locked ? null : <Button label="Add a model" icon="add-circle-outline" disabled={busy} onPress={() => set({ models: [...draft.models, newModel()] })} />}
      {saved && hasModels(saved) ? <T kind="caption">Removing a saved model also deletes its photo, so that is done on RV web. To stop selling one, set it to out of stock.</T> : null}
      <Bad text={errors.models} />
    </View>
  );
}

export function PriceSection(p: FieldsProps) {
  const { draft, set, errors, serverErrors, saved, busy } = p;
  const canSwitch = !saved || !hasModels(saved);
  return (
    <Section title="Price and stock">
      {canSwitch && draft.type !== 'grouped' ? (
        <Segmented value={draft.type} onChange={(type) => set({ type })} options={[{ value: 'simple', label: 'One price' }, { value: 'variable', label: 'Several models' }]} />
      ) : null}
      <Bad text={errors.type} />
      {draft.type === 'variable' ? <Models {...p} /> : (
        <View style={{ gap: spacing.md }}>
          <Field label="Price (₹) *" value={draft.price} onChangeText={(price) => set({ price })} keyboardType="decimal-pad" error={errors.price ?? serverErrors.price} editable={!busy} />
          <Field label="MRP (₹)" placeholder="The higher “was” price, if any" value={draft.originalPrice} onChangeText={(originalPrice) => set({ originalPrice })} keyboardType="decimal-pad" error={errors.originalPrice ?? serverErrors.originalPrice} editable={!busy} />
          <WhenField
            label="Sale ends at (optional)" value={draft.saleEnds} onChange={(saleEnds) => set({ saleEnds })} defaultTime="23:59" error={errors.saleEnds}
            hint="Shows a live countdown on the product page. When it ends, the price goes back to the MRP. Needs an MRP higher than the price."
          />
          {saved && saleRunning(saved) && !draft.saleEnds.date ? <T kind="small" style={{ color: colors.warn }}>The countdown is removed. The price stays as typed above.</T> : null}
          <StockPick value={draft.stock} onChange={(stock) => set({ stock })} />
          <T kind="caption">The website works out offers, totals and what the customer pays. Nothing here is a final price.</T>
        </View>
      )}
    </Section>
  );
}

// ── pictures, brand, categories, vehicles ────────────────────────────────────

export function CatalogueSections({ draft, set, errors, serverErrors, saved, busy }: FieldsProps) {
  const brands = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'brands'], queryFn: () => catalogueApi.brandOptions(), staleTime: PICKER_STALE });
  const cats = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'categories'], queryFn: () => catalogueApi.categories(false), staleTime: PICKER_STALE });
  const [names, setNames] = useState(new Map(knownVehicles(saved).map((v) => [v._id, vehicleLabel(v)])));
  // Plain values: the React Compiler memoizes these.
  const brandOptions: Option[] = (brands.data ?? []).map((b) => ({ id: b.name, label: b.name }));
  const savedBrand = saved?.brand?.trim() ?? '';
  if (savedBrand && !brandOptions.some((o) => o.id === savedBrand)) brandOptions.unshift({ id: savedBrand, label: savedBrand, hint: 'Not in the active brand list, kept as it is' });
  const catNames = new Map((cats.data ?? []).map((c) => [c._id, c.name]));
  const categoryOptions: Option[] = (cats.data ?? []).map((c) => {
    const parent = idOf(c.parent ?? null);
    return { id: c._id, label: c.name, hint: [parent ? `in ${catNames.get(parent) ?? 'a hub'}` : 'Hub', c.isActive === false ? 'switched off' : ''].filter(Boolean).join(' · ') };
  });
  const year = (id: string, patch: { from?: string; to?: string }) => set({ years: { ...draft.years, [id]: { ...(draft.years[id] ?? { from: '', to: '' }), ...patch } } });
  return (
    <>
      <Section title="Pictures">
        <GalleryEditor items={draft.gallery} primaryKey={draft.primaryKey} onChange={(gallery, primaryKey) => set({ gallery, primaryKey })} disabled={busy} error={errors.gallery} />
      </Section>
      <Section title="Brand">
        {brands.error && !brands.data ? <ErrorState message={errorMessage(brands.error)} onRetry={() => void brands.refetch()} /> : (
          <PickList options={brandOptions} selected={draft.brand ? [draft.brand] : []} onChange={(v) => set({ brand: v[0] ?? '' })} single allowNone placeholder="Brand name" />
        )}
      </Section>
      <Section title="Categories *">
        {cats.error && !cats.data ? <ErrorState message={errorMessage(cats.error)} onRetry={() => void cats.refetch()} /> : (
          <PickList options={categoryOptions} selected={draft.categories} onChange={(categories) => set({ categories })} placeholder="Category name" error={errors.categories ?? serverErrors.categories} />
        )}
      </Section>
      <Section title="Fits these vehicles">
        <VehiclePicker
          selected={draft.vehicles} known={knownVehicles(saved)}
          onChange={(vehicles, all) => { setNames(new Map([...names, ...all.map((v) => [v._id, vehicleLabel(v)] as const)])); set({ vehicles }); }}
        />
        {draft.vehicles.length ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="bodyBold">Model years</T>
            <T kind="caption">Leave both empty when the years are not known. Leave the last year empty for “onwards”.</T>
            {draft.vehicles.map((id) => (
              <View key={id} style={{ gap: 4 }}>
                <T kind="small">{names.get(id) ?? 'Vehicle'}</T>
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <View style={{ flex: 1 }}><Field label="First year" placeholder="2016" value={draft.years[id]?.from ?? ''} onChangeText={(from) => year(id, { from })} keyboardType="number-pad" maxLength={4} editable={!busy} /></View>
                  <View style={{ flex: 1 }}><Field label="Last year" placeholder="Onwards" value={draft.years[id]?.to ?? ''} onChangeText={(to) => year(id, { to })} keyboardType="number-pad" maxLength={4} editable={!busy} /></View>
                </View>
              </View>
            ))}
          </View>
        ) : null}
        <Bad text={errors.years} />
      </Section>
    </>
  );
}

// ── the rest ─────────────────────────────────────────────────────────────────

function Lines({ rows, onChange, placeholder, add, busy }: { rows: string[]; onChange: (r: string[]) => void; placeholder: string; add: string; busy: boolean }) {
  return (
    <>
      {rows.map((r, i) => (
        <View key={i} style={{ gap: 4 }}>
          <Field label={`${i + 1}`} placeholder={placeholder} value={r} onChangeText={(t) => onChange(rows.map((x, n) => (n === i ? t : x)))} multiline editable={!busy} />
          <Button label="Remove" disabled={busy} onPress={() => onChange(rows.filter((_, n) => n !== i))} />
        </View>
      ))}
      <Button label={add} icon="add-circle-outline" disabled={busy} onPress={() => onChange([...rows, ''])} />
    </>
  );
}

function Specs({ rows, onChange, busy }: { rows: SpecDraft[]; onChange: (r: SpecDraft[]) => void; busy: boolean }) {
  const edit = (i: number, patch: Partial<SpecDraft>) => onChange(rows.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  return (
    <>
      {rows.map((r, i) => (
        <View key={i} style={{ gap: 4 }}>
          <Field label="Name" placeholder="e.g. Material" value={r.key} onChangeText={(key) => edit(i, { key })} editable={!busy} />
          <Field label="Value" placeholder="e.g. Powder-coated steel" value={r.value} onChangeText={(value) => edit(i, { value })} multiline editable={!busy} />
          <Button label="Remove" disabled={busy} onPress={() => onChange(rows.filter((_, n) => n !== i))} />
        </View>
      ))}
      <Button label="Add a specification" icon="add-circle-outline" disabled={busy} onPress={() => onChange([...rows, { key: '', value: '' }])} />
    </>
  );
}

function Size<S extends SizeDraft>({ value, onChange, busy }: { value: S; onChange: (s: S) => void; busy: boolean }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {SIZE_KEYS.map((k) => (
        <View key={k} style={{ width: '47%' }}>
          <Field label={SIZE_LABELS[k]} value={value[k]} onChangeText={(t) => onChange({ ...value, [k]: t })} keyboardType="decimal-pad" error={sizeError(k, value[k])} editable={!busy} />
        </View>
      ))}
    </View>
  );
}

export function DescriptionSection({ draft, set, errors, serverErrors, saved, busy }: FieldsProps) {
  const { editable } = descriptionForEditing(saved?.description);
  return (
    <Section title={saved ? 'Description' : 'Description *'}>
      {editable ? (
        <>
          <Field label="Description" value={draft.description} onChangeText={(description) => set({ description })} multiline error={errors.description ?? serverErrors.description} editable={!busy} />
          <T kind="caption">Start a line with ## for a heading, or with - for a list. Bold words, links and pictures are added on RV web.</T>
        </>
      ) : (
        <>
          <T kind="small" numberOfLines={8}>{plainText(saved?.description) || 'No description yet.'}</T>
          <T kind="caption">This description has formatting (bold words, links, pictures or a table) that would be lost here, so it can only be read. Change it on RV web.</T>
        </>
      )}
    </Section>
  );
}

export function MoreSections({ draft, set, errors, serverErrors, saved, busy }: FieldsProps) {
  return (
    <>
      <Fold title="Offers page and badges" error={errors.offerStarts || errors.offerEnds ? 'Fix the offer dates.' : undefined}>
        <Toggle label="Featured product" value={draft.isFeatured} onChange={(isFeatured) => set({ isFeatured })} disabled={busy} />
        <Toggle label="Fast moving" value={draft.isFastMoving} onChange={(isFastMoving) => set({ isFastMoving })} disabled={busy} />
        {/* As on RV web, a new product gets these after it is made. */}
        {saved ? <Toggle label="Feature on the offers page" hint="The discount shows by itself when the MRP is higher than the price." value={draft.isOfferFeatured} onChange={(isOfferFeatured) => set({ isOfferFeatured })} disabled={busy} /> : null}
        {draft.isOfferFeatured ? (
          <>
            <WhenField label="Offer starts" value={draft.offerStarts} onChange={(offerStarts) => set({ offerStarts })} error={errors.offerStarts} />
            <WhenField label="Offer ends" value={draft.offerEnds} onChange={(offerEnds) => set({ offerEnds })} defaultTime="23:59" error={errors.offerEnds} />
          </>
        ) : null}
      </Fold>

      <Fold title="Web address, SKU and tags" error={errors.slug ?? serverErrors.slug ?? errors.sku ?? serverErrors.sku}>
        <Field label="Web address (after /products/)" placeholder={slugify(draft.name)} value={draft.slug} onChangeText={(slug) => set({ slug })} autoCapitalize="none" autoCorrect={false} editable={!busy} />
        {saved?.slug && draft.slug.trim() !== saved.slug ? <T kind="small" style={{ color: colors.warn }}>Links people have already shared, and Google, use the old address.</T> : null}
        <Field label="SKU" value={draft.sku} onChangeText={(sku) => set({ sku })} autoCorrect={false} editable={!busy} />
        <Field label="Tags" placeholder="led, light bar, off-road" value={draft.tags} onChangeText={(tags) => set({ tags })} multiline editable={!busy} />
        <T kind="caption">Separate the tags with commas.</T>
      </Fold>

      <Fold title={`Key features (${draft.features.length})`} hint="Format: Title – description. The words before the dash show in bold.">
        <Lines rows={draft.features} onChange={(features) => set({ features })} placeholder="Foam cell technology – less fade on long runs" add="Add a feature" busy={busy} />
      </Fold>
      <Fold title={`Why choose (${draft.whyChoose.length})`} hint="Format: Title – description. The words before the dash show in bold.">
        <Lines rows={draft.whyChoose} onChange={(whyChoose) => set({ whyChoose })} placeholder="Built for touring – strong and comfortable" add="Add a reason" busy={busy} />
      </Fold>
      <Fold title={`Package includes (${draft.packageContents.length})`} hint="What is in the box, one item in each line.">
        <Lines rows={draft.packageContents} onChange={(packageContents) => set({ packageContents })} placeholder="1 x front bumper" add="Add an item" busy={busy} />
      </Fold>
      <Fold title={`Specifications (${draft.specs.length})`} error={errors.specs}>
        <Specs rows={draft.specs} onChange={(specs) => set({ specs })} busy={busy} />
      </Fold>

      <Fold title="Parcel size and packing" error={errors.shippingSize ?? errors.listedSize ?? errors.packingFee}>
        <T kind="bodyBold">Packed box, as sent</T>
        <Size value={draft.shippingSize} onChange={(shippingSize) => set({ shippingSize })} busy={busy} />
        <T kind="bodyBold">The product alone, as listed online</T>
        <Size value={draft.listedSize} onChange={(listedSize) => set({ listedSize })} busy={busy} />
        <Field label="Where the online size is from (link)" placeholder="https://" value={draft.listedSize.sourceUrl} onChangeText={(sourceUrl) => set({ listedSize: { ...draft.listedSize, sourceUrl } })} autoCapitalize="none" autoCorrect={false} error={sourceUrlError(draft.listedSize.sourceUrl)} editable={!busy} />
        <Toggle label="This size is an estimate" value={draft.listedSize.estimated} onChange={(estimated) => set({ listedSize: { ...draft.listedSize, estimated } })} disabled={busy} />
        <T kind="small">Size class</T>
        <FilterSelect label="Size class" allLabel="Automatic: follow the sizes" value={draft.shippingClass} onChange={(v) => set({ shippingClass: v as ProductDraft['shippingClass'] })} options={SIZE_CLASS_OPTIONS} />
        {saved ? <Field label="Packing fee for this product (₹ per unit)" placeholder="Empty = the rate for its size" value={draft.packingFee} onChangeText={(packingFee) => set({ packingFee })} keyboardType="decimal-pad" editable={!busy} /> : null}
      </Fold>

      <Fold title="Returns and cancellation">
        <Toggle label="Can be returned" value={draft.returnable} onChange={(returnable) => set({ returnable })} disabled={busy} />
        {!draft.returnable ? <FilterSelect label="Why it cannot be returned" allLabel="Select a reason" value={draft.nonReturnReason} onChange={(nonReturnReason) => set({ nonReturnReason })} options={RETURN_REASONS} /> : null}
        <Toggle label="Can be cancelled" value={draft.cancellable} onChange={(cancellable) => set({ cancellable })} disabled={busy} />
      </Fold>
    </>
  );
}
