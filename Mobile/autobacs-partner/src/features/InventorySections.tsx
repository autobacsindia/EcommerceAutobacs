/**
 * The extra parts of the product form that make the app the supplier's own
 * inventory: codes and tax, which cars it fits, MRP and warranty, size and
 * weight, and variants. Strings only; lib/inventoryForm turns them into API fields.
 */
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { InventoryErrors, InventoryForm } from '../lib/inventoryForm';
import { colors, radius, spacing, themed } from '../theme';
import { Button, Field, Section, T } from '../ui';
import { BarcodeField } from './BarcodeField';
import { Pressable } from '../ui/selectable';

const MAX_FITMENT = 50;
const MAX_VARIANTS = 20;
const digits = (n: number) => (v: string) => v.replace(/\D/g, '').slice(0, n);

export function InventorySections({ form, onChange, errors, isNew }: {
  form: InventoryForm;
  onChange: (f: InventoryForm | ((old: InventoryForm) => InventoryForm)) => void;
  errors: InventoryErrors;
  isNew: boolean;
}) {
  const set = <K extends keyof InventoryForm>(k: K, clean?: (v: string) => string) => (v: string) =>
    onChange((f) => ({ ...f, [k]: clean ? clean(v) : v }));

  return (
    <>
      <Section title="Codes and tax" hint="Your own codes, so you can find it fast. HSN is the GST code on your bill.">
        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          <Field label="SKU (your code)" value={form.sku} onChangeText={set('sku')} error={errors.sku} autoCapitalize="characters" maxLength={60} containerStyle={{ flex: 1 }} placeholder="BP-CITY-F" />
          <Field label="HSN code" value={form.hsnCode} onChangeText={set('hsnCode', digits(8))} error={errors.hsnCode} keyboardType="number-pad" containerStyle={{ flex: 1 }} placeholder="8708" />
        </View>
        <BarcodeField value={form.barcode} onChange={set('barcode')} error={errors.barcode} />
      </Section>

      <Section title="Fits these cars" hint="One box per car. Leave a year empty if it fits every year.">
        {form.fitment.map((row, i) => {
          const put = (patch: Partial<typeof row>) => onChange((f) => ({ ...f, fitment: f.fitment.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
          return (
            <View key={i} style={styles.car}>
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Field label="Make" value={row.make} onChangeText={(v) => put({ make: v })} placeholder="Honda" maxLength={40} containerStyle={{ flex: 1, marginBottom: spacing.sm }} />
                <Field label="Model" value={row.model} onChangeText={(v) => put({ model: v })} placeholder="City" maxLength={60} containerStyle={{ flex: 1, marginBottom: spacing.sm }} />
              </View>
              <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
                <Field label="From year" value={row.yearFrom} onChangeText={(v) => put({ yearFrom: digits(4)(v) })} placeholder="any" keyboardType="number-pad" containerStyle={{ flex: 1, marginBottom: 0 }} />
                <Field label="To year" value={row.yearTo} onChangeText={(v) => put({ yearTo: digits(4)(v) })} placeholder="any" keyboardType="number-pad" containerStyle={{ flex: 1, marginBottom: 0 }} />
                <Pressable onPress={() => onChange((f) => ({ ...f, fitment: f.fitment.filter((_, j) => j !== i) }))} style={{ padding: 10 }} accessibilityLabel={`Remove ${row.make || 'car'}`} hitSlop={6}>
                  <Ionicons name="trash-outline" size={20} color={colors.muted} />
                </Pressable>
              </View>
            </View>
          );
        })}
        {errors.fitment ? <T kind="caption" style={{ color: colors.red, marginBottom: spacing.sm }}>{errors.fitment}</T> : null}
        {form.fitment.length < MAX_FITMENT ? (
          <Button small variant="ghost" icon="add" label="Add a car" style={{ alignSelf: 'flex-start' }}
            onPress={() => onChange((f) => ({ ...f, fitment: [...f.fitment, { make: '', model: '', yearFrom: '', yearTo: '' }] }))} />
        ) : null}
      </Section>

      <Section title="MRP and warranty">
        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          <Field label="MRP on the box" value={form.mrp} onChangeText={set('mrp')} error={errors.mrp} keyboardType="decimal-pad" prefix="₹" placeholder="3499" containerStyle={{ flex: 1 }} />
          <Field label="Warranty (months)" value={form.warrantyMonths} onChangeText={set('warrantyMonths', digits(3))} error={errors.warrantyMonths} keyboardType="number-pad" placeholder="12" containerStyle={{ flex: 1 }} />
        </View>
        <Field label="Warranty details" value={form.warrantyNote} onChangeText={set('warrantyNote')} maxLength={200} placeholder="Replacement against manufacturing defects" containerStyle={{ marginBottom: 0 }} />
      </Section>

      <Section title="Size and weight" hint="Packed, for shipping.">
        <Field label="Weight (grams)" value={form.weightGrams} onChangeText={set('weightGrams', digits(7))} error={errors.weightGrams} keyboardType="number-pad" placeholder="1200" />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Field label="Length (mm)" value={form.lengthMm} onChangeText={set('lengthMm', digits(5))} error={errors.lengthMm} keyboardType="number-pad" containerStyle={{ flex: 1, marginBottom: 0 }} />
          <Field label="Width (mm)" value={form.widthMm} onChangeText={set('widthMm', digits(5))} error={errors.widthMm} keyboardType="number-pad" containerStyle={{ flex: 1, marginBottom: 0 }} />
          <Field label="Height (mm)" value={form.heightMm} onChangeText={set('heightMm', digits(5))} error={errors.heightMm} keyboardType="number-pad" containerStyle={{ flex: 1, marginBottom: 0 }} />
        </View>
      </Section>

      <Section title="Variants" hint="Sizes, colours or packs of this product. Each keeps its own code and stock. Leave the cost empty if it is the same as below.">
        {form.variants.map((v, i) => (
          <View key={v.id ?? `new-${i}`} style={styles.variant}>
          <View style={{ flexDirection: 'row', gap: spacing.xs, alignItems: 'flex-start' }}>
            <Field label={i === 0 ? 'Name' : ' '} value={v.name} onChangeText={(t) => onChange((f) => ({ ...f, variants: f.variants.map((x, j) => (j === i ? { ...x, name: t } : x)) }))} placeholder="16 inch" maxLength={80} containerStyle={{ flex: 1.3 }}
              hint={v.qty !== undefined ? `${v.qty} in stock` : undefined} />
            <Field label={i === 0 ? 'SKU' : ' '} value={v.sku} onChangeText={(t) => onChange((f) => ({ ...f, variants: f.variants.map((x, j) => (j === i ? { ...x, sku: t } : x)) }))} autoCapitalize="characters" maxLength={60} containerStyle={{ flex: 1 }} />
            <Field label={i === 0 ? 'Cost' : ' '} value={v.cost} onChangeText={(t) => onChange((f) => ({ ...f, variants: f.variants.map((x, j) => (j === i ? { ...x, cost: t } : x)) }))} keyboardType="decimal-pad" prefix="₹" placeholder="same" containerStyle={{ flex: 1 }} />
            <Pressable onPress={() => onChange((f) => ({ ...f, variants: f.variants.filter((_, j) => j !== i) }))} style={{ marginTop: 34, padding: 2 }} accessibilityLabel={`Remove variant ${v.name}`} hitSlop={6}>
              <Ionicons name="remove-circle-outline" size={22} color={colors.muted} />
            </Pressable>
          </View>
          <BarcodeField compact label={`Barcode${v.name ? ` · ${v.name}` : ''}`} value={v.barcode ?? ''}
            onChange={(t) => onChange((f) => ({ ...f, variants: f.variants.map((x, j) => (j === i ? { ...x, barcode: t } : x)) }))} />
          </View>
        ))}
        {errors.variants ? <T kind="caption" style={{ color: colors.red, marginBottom: spacing.sm }}>{errors.variants}</T> : null}
        {form.variants.length < MAX_VARIANTS ? (
          <Button small variant="ghost" icon="add" label="Add a variant" style={{ alignSelf: 'flex-start' }}
            onPress={() => onChange((f) => ({ ...f, variants: [...f.variants, { name: '', sku: '', barcode: '', cost: '' }] }))} />
        ) : null}
        {isNew ? null : <T kind="caption">A variant that still has stock cannot be removed — set it to 0 first.</T>}
      </Section>
    </>
  );
}

const styles = themed(() => ({
  variant: { borderBottomWidth: 1, borderColor: colors.line, paddingBottom: spacing.sm, marginBottom: spacing.sm },
  car: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.sm, marginBottom: spacing.sm },
}));
