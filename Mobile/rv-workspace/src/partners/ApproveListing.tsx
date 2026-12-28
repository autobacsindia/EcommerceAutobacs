/**
 * Approve a supplier's product (RV web components/procurement/partners/Listings
 * → ReviewBody): link it to a product we already sell, or make a new website
 * product from it.
 *   POST /procurement/partners/listings/:id/approve-link { rev, productId, setPrice, price?, override?, overrideReason? }
 *   POST /procurement/partners/listings/:id/approve-new  { rev, product, price, keepHidden, imageIndexes, drivesStock, override?, overrideReason? }
 *   POST /procurement/partners/listings/:id/quote        { categories, price }   (read only: the server's figures)
 *
 * MONEY PATH — approving puts a price on the live website:
 *   · the phone works out no margin and no suggested price. For a new product it
 *     asks the server (quote) for the figures at the typed price and chosen
 *     category and prints those; for a link it sends the request and shows the
 *     server's refusal, as price reviews do;
 *   · the server refuses a price under the supplier's (BELOW_COST) and one under
 *     the floor without the tick and a reason (BELOW_FLOOR);
 *   · `rev` is the version that was on screen: if the supplier edited meanwhile
 *     the server answers LISTING_CHANGED, nothing goes live, and the listing is
 *     read again;
 *   · it asks first, the button is off while sending, nothing shows as approved
 *     until the server has answered, and then the listing is read again.
 */
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, partnersApi, supplyApi, type PartnerListing, type PartnerProductForm } from '../api';
import { rupees } from '../lib/format';
import {
  OVERRIDE_REASON_MIN, approveLinkBody, approveNewBody, paiseText, pctText, productFormFrom, productFormProblem, togglePhoto, typedPrice,
} from '../lib/partners';
import { AuthImage } from '../tasks/AuthImage';
import { PARTNERS_KEY, partnerListingKey } from '../work/keys';
import { colors, radius, spacing } from '../theme';
import { Button, Card, Field, Segmented, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { useDebounced } from '../ui/useDebounced';
import { CategoryPicker } from './CategoryPicker';
import { Pressable } from '../ui/selectable';

type Mode = 'link' | 'new';
type Choice = { id: string; name: string; sku: string; price: number | null };

function Tick({ value, onChange, label, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={label} />
      <T kind="small" style={{ flex: 1 }}>{label}</T>
    </View>
  );
}

export function ApproveListing({ listing: l, onApproved }: { listing: PartnerListing; onApproved: (message: string) => void }) {
  const qc = useQueryClient();
  const duplicates = l.duplicates ?? [];
  const photos = l.images ?? [];
  const [mode, setMode] = useState<Mode>(duplicates.length ? 'link' : 'new');
  const [form, setForm] = useState<PartnerProductForm>(() => productFormFrom(l));
  const [images, setImages] = useState<number[]>(photos.map((i) => i.index));
  const [keepHidden, setKeepHidden] = useState(false);
  const [drivesStock, setDrivesStock] = useState(true);
  const [linkTo, setLinkTo] = useState<Choice | null>(duplicates[0] ? { id: duplicates[0].id, name: duplicates[0].name, sku: duplicates[0].sku, price: duplicates[0].price } : null);
  const [search, setSearch] = useState('');
  const [setPrice, setSetPrice] = useState(false);
  const [priceText, setPriceText] = useState('');
  const [allow, setAllow] = useState(false);
  const [reason, setReason] = useState('');

  const price = typedPrice(priceText);
  const needsPrice = mode === 'new' || setPrice;
  const set = (patch: Partial<PartnerProductForm>) => setForm({ ...form, ...patch });

  // Search our catalogue (2+ letters), as RV web's link picker does.
  const term = useDebounced(search.trim(), 400);
  const found = useQuery({ queryKey: ['enquiry-products', term], queryFn: () => supplyApi.enquiryProducts(term), enabled: mode === 'link' && term.length >= 2 });
  const options: Choice[] = term.length >= 2
    ? (found.data ?? []).map((p) => ({ id: p.id, name: p.name, sku: p.sku, price: null }))
    : duplicates.map((d) => ({ id: d.id, name: d.name, sku: d.sku, price: d.price }));

  // New product: the SERVER's figures for the chosen category and the typed price. Nothing is worked out here.
  const asked = useDebounced({ categories: form.categories, price }, 500);
  const quote = useQuery({
    queryKey: [...partnerListingKey(l.id), 'quote', l.rev, asked.categories.join(','), asked.price],
    queryFn: () => partnersApi.quoteListing(l.id, { categories: asked.categories, price: asked.price }),
    enabled: mode === 'new',
  });
  const p = mode === 'new' ? quote.data ?? l.pricing : l.pricing;
  // The quote answers for one typed price: only trust its flags while it is for the price in the box.
  const quoteIsCurrent = mode === 'new' && !!quote.data && asked.price === price && price !== null && quote.data.currentPrice === price;
  const quotedBelowCost = quoteIsCurrent && quote.data?.currentBelowCost === true;
  const quotedBelowFloor = quoteIsCurrent && quote.data?.currentBelowFloor === true;

  const approve = useMutation({
    meta: { haptic: true },
    mutationFn: () => (mode === 'new'
      ? partnersApi.approveNew(l.id, approveNewBody(l, form, price as number, { keepHidden, imageIndexes: images, drivesStock, allow, reason }))
      : partnersApi.approveLink(l.id, approveLinkBody(l, (linkTo as Choice).id, { newPrice: setPrice ? price : null, allow, reason }))),
    onSuccess: (r) => {
      // The server's own product, name and price — not what was typed.
      onApproved(mode === 'new'
        ? `Approved. “${r.product?.name ?? form.name}” is ${r.product?.isActive === false ? 'saved but hidden from customers' : 'live on the website'}${r.product ? ` at ${rupees(r.product.price)}` : ''}.`
        : `Approved and linked to “${r.product?.name ?? linkTo?.name ?? 'the product'}”${r.product ? ` at ${rupees(r.product.price)}` : ''}.`);
    },
    // Either way the server's copy is read again (and the lists and counts).
    onSettled: () => qc.invalidateQueries({ queryKey: PARTNERS_KEY }),
  });
  const busy = approve.isPending;
  const code = approve.error instanceof ApiError ? approve.error.code : '';
  const floorRefused = code === 'BELOW_FLOOR';
  const showAllow = floorRefused || allow || quotedBelowFloor;
  const reasonOk = !allow || reason.trim().length >= OVERRIDE_REASON_MIN;

  const formProblem = mode === 'link' ? (linkTo ? '' : 'Choice the product on our website.') : productFormProblem(form);
  const priceProblem = needsPrice && price === null ? 'Enter the selling price in whole rupees.' : '';
  const canApprove = !formProblem && !priceProblem && reasonOk && !quotedBelowCost && !busy;
  const touch = () => approve.reset();

  const question = mode === 'new'
    ? `Create a new website product “${form.name.trim()}” from this supplier’s listing at ${price !== null ? rupees(price) : '…'}? ${keepHidden ? 'It is saved but hidden from customers.' : 'Customers see it straight away.'} The server checks the price first.`
    : `Link this supplier’s listing to “${linkTo?.name ?? '…'}”?${setPrice && price !== null ? ` Its website price changes to ${rupees(price)} — customers see that straight away.` : ' Its website price is not changed.'} The server checks the price first.`;

  return (
    <Section title="Approve">
      <Segmented<Mode> value={mode} onChange={(m) => { setMode(m); touch(); }}
        options={[{ value: 'link', label: 'We already sell this — link', disabled: busy }, { value: 'new', label: 'New product', disabled: busy }]} />

      {mode === 'link' ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Which product on our website is it?</T>
          {duplicates.length > 0 && term.length < 2 ? <T kind="caption">These look like the same item (same part number or a similar name):</T> : null}
          <Field label="Search our products, e.g. Bosch wiper 24" value={search} onChangeText={setSearch} editable={!busy} autoCorrect={false} />
          {found.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(found.error)}</T> : null}
          {options.length === 0 && !found.isFetching ? (
            <T kind="caption">{term.length >= 2 ? 'Nothing found.' : 'No likely matches — search, or approve as a new product.'}</T>
          ) : null}
          {options.map((o) => {
            const on = linkTo?.id === o.id;
            return (
              <Pressable key={o.id} accessibilityRole="radio" accessibilityState={{ selected: on }} disabled={busy} onPress={() => { setLinkTo(o); touch(); }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, borderWidth: 1, borderRadius: radius.sm, borderColor: on ? colors.green : colors.line }}>
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? colors.green : colors.muted} />
                <View style={{ flex: 1 }}>
                  <T kind="bodyBold">{o.name}</T>
                  <T kind="caption">{[o.sku, o.price != null ? rupees(o.price) : ''].filter(Boolean).join(' · ') || '—'}</T>
                </View>
              </Pressable>
            );
          })}
          {linkTo && !options.some((o) => o.id === linkTo.id) ? <T kind="small">Chosen: {linkTo.name}</T> : null}
          <Tick value={setPrice} onChange={(v) => { setSetPrice(v); touch(); }} disabled={busy} label="Also change the price on the website" />
          {!setPrice ? <T kind="caption">The price on the website stays as it is. The server still checks it against this supplier’s price before linking.</T> : null}
        </Card>
      ) : (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">How it will show on our website</T>
          <Field label="Product name" placeholder="e.g. Bosch Aerotwin Wiper Blade 24 inch" value={form.name} onChangeText={(name) => set({ name })} editable={!busy} maxLength={200} />
          <CategoryPicker value={form.categories[0] ?? ''} onChange={(id) => { set({ categories: id ? [id] : [] }); touch(); }} disabled={busy} />
          {l.categoryHint ? <T kind="caption">The supplier said: {l.categoryHint}</T> : null}
          <Field label="Brand" value={form.brand} onChangeText={(brand) => set({ brand })} editable={!busy} maxLength={80} />
          <Field label="SKU / part number" value={form.sku} onChangeText={(sku) => set({ sku })} editable={!busy} maxLength={80} autoCorrect={false} />
          <Field label="Description" value={form.description} onChangeText={(description) => set({ description })} editable={!busy} multiline />
          <Field label="Short line under the name (optional)" placeholder="e.g. Streak-free, fits J-hook arms" value={form.shortDescription}
            onChangeText={(shortDescription) => set({ shortDescription })} editable={!busy} maxLength={200} />
          {form.specifications.length ? (
            <T kind="caption">Goes with it: {form.specifications.map((s) => `${s.key}: ${s.value}`).join(' · ')}</T>
          ) : null}
          {photos.length ? (
            <>
              <T kind="label">Photos to use (copied to the website; the first ticked is the main photo)</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                {photos.map((img) => {
                  const on = images.includes(img.index);
                  return (
                    <Pressable key={img.index} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`Photo ${img.index + 1}`}
                      disabled={busy} onPress={() => setImages(togglePhoto(images, img.index))} style={{ opacity: on ? 1 : 0.4 }}>
                      <AuthImage url={partnersApi.listingImageUrl(l.id, img.index)} style={{ width: 84, height: 84 }} />
                      <View style={{ position: 'absolute', top: 2, right: 2, backgroundColor: colors.card, borderRadius: 12 }}>
                        <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.muted} />
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
          <Tick value={keepHidden} onChange={setKeepHidden} disabled={busy} label="Approve but keep hidden from customers (e.g. to add more photos first)" />
          <Tick value={drivesStock} onChange={setDrivesStock} disabled={busy} label="This supplier sets the stock (their “out of stock” shows on the website)" />
        </Card>
      )}

      {needsPrice ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Price (the server’s figures)</T>
          <T kind="small">Supplier’s price {paiseText(l.costPaise)} + {l.gstPct}% GST</T>
          {mode === 'new' ? (
            <>
              <T kind="small">Our margin rule{form.categories.length ? ' for this category' : ''}: aim {pctText(p.rule?.targetBp)}, never below {pctText(p.rule?.floorBp)}</T>
              <Button label={`Use suggested ${rupees(p.suggestedPrice)}`} disabled={busy} onPress={() => { setPriceText(String(p.suggestedPrice)); touch(); }} />
            </>
          ) : (
            <T kind="caption">{linkTo?.price != null ? `Price on the website now ${rupees(linkTo.price)}. ` : ''}The server checks the new price against this supplier’s price and the product’s own margin rule.</T>
          )}
          <Field
            label="Selling price on the website (₹, with GST, whole rupees)" value={priceText} keyboardType="number-pad" editable={!busy}
            onChangeText={(v) => { setPriceText(v.replace(/[^\d]/g, '')); touch(); }}
            error={priceText.trim() && price === null ? 'Whole rupees only, e.g. 3035' : undefined}
          />
          {mode === 'new' && price !== null ? (
            quoteIsCurrent && quote.data?.currentMarginBp != null ? (
              <T kind="small" style={{ color: quotedBelowFloor || quotedBelowCost ? colors.bad : colors.green }}>Server: margin at {rupees(price)} is {pctText(quote.data.currentMarginBp)}.</T>
            ) : quote.error ? (
              <T kind="small" style={{ color: colors.bad }}>{errorMessage(quote.error)}</T>
            ) : !quoteIsCurrent ? <T kind="caption">Asking the server about {rupees(price)}…</T> : null
          ) : null}
          {quotedBelowCost ? <T kind="small" style={{ color: colors.bad }}>This is below what the supplier charges us. It cannot be saved — raise the price.</T> : null}
          {quotedBelowFloor && !quotedBelowCost ? <T kind="small" style={{ color: colors.warn }}>Below our lowest allowed margin ({pctText(p.rule?.floorBp)}).</T> : null}
        </Card>
      ) : null}

      {showAllow ? (
        <View style={{ gap: spacing.sm }}>
          <Tick value={allow} onChange={setAllow} disabled={busy} label="Sell below the floor anyway" />
          {allow ? (
            <Field label="Why? (kept in the record)" placeholder="e.g. match Amazon price for Diwali" value={reason} onChangeText={setReason} maxLength={300} editable={!busy}
              error={reason.trim() && !reasonOk ? 'A few more words' : undefined} />
          ) : null}
        </View>
      ) : null}

      {formProblem || priceProblem ? <T kind="caption">{formProblem || priceProblem}</T> : null}
      {approve.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(approve.error)}</T> : null}
      {code === 'LISTING_CHANGED' ? <T kind="caption">Their latest version is being loaded — review it again.</T> : null}
      <ConfirmButton
        label={mode === 'new' ? 'Approve as new product' : 'Approve and link'} variant="primary" icon="checkmark-circle-outline"
        confirmLabel="Yes, approve" disabled={!canApprove} loading={busy} question={question} onConfirm={() => approve.mutate()}
      />
    </Section>
  );
}
