/** The rows of a Custom payment, shared by the expense form and its edit form. The figures shown are a preview; the server works the total out itself. */
import type { Dispatch, SetStateAction } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { autoRoundOff, emptyRow, rupeesInWords, rupeesText, type CustomDraft, type CustomOptions, type CustomRowDraft, type figures } from '../lib/customPayment';
import { colors, radius, spacing } from '../theme';
import { Button, Card, Chip, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { Pressable } from '../ui/selectable';

export function ChipPick<V extends string>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V | ''; onChange: (v: V) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{
              paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1,
              borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
            }}
          >
            <T kind="small" style={{ color: on ? colors.green : colors.ink }}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

function RowEditor({
  row, n, gstRates, onChange, onRemove, amount,
}: { row: CustomRowDraft; n: number; gstRates: number[]; onChange: (r: CustomRowDraft) => void; onRemove?: () => void; amount: string | null }) {
  const set = (k: keyof CustomRowDraft) => (v: string) => onChange({ ...row, [k]: v });
  return (
    <View style={{ gap: spacing.sm, paddingVertical: spacing.sm, borderTopWidth: n > 1 ? 1 : 0, borderTopColor: colors.line }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T kind="label">Item {n}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          {amount ? <T kind="bodyBold">{amount}</T> : null}
          {onRemove ? (
            <Pressable onPress={onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove item ${n}`}>
              <Ionicons name="trash-outline" size={18} color={colors.bad} />
            </Pressable>
          ) : null}
        </View>
      </View>
      <Field label="What it is for" value={row.description} onChangeText={set('description')} maxLength={200} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><Field label="Qty" value={row.qty} onChangeText={set('qty')} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 2 }}><Field label="Rate ₹" value={row.rate} onChangeText={set('rate')} keyboardType="decimal-pad" /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><Field label="Discount ₹" value={row.discount} onChangeText={set('discount')} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="GST %" value={row.gstPct} onChangeText={set('gstPct')} keyboardType="decimal-pad" placeholder={gstRates.join(' / ')} /></View>
      </View>
    </View>
  );
}

export function CustomFields({ draft, onChange, custom, figs }: {
  draft: CustomDraft; onChange: Dispatch<SetStateAction<CustomDraft>>; custom: CustomOptions; figs: ReturnType<typeof figures>;
}) {
  const setRow = (i: number) => (r: CustomRowDraft) => onChange((d) => ({ ...d, rows: d.rows.map((x, j) => (j === i ? r : x)) }));
  return (
        <Card style={{ gap: spacing.sm }}>
          <T kind="label">Custom payment</T>
          <DateField label="Date paid" value={draft.on} onChange={(on) => onChange((d) => ({ ...d, on }))} />
          <T kind="small">Payment mode</T>
          <ChipPick options={custom.modes} value={draft.mode} onChange={(mode) => onChange((d) => ({ ...d, mode }))} />
          {draft.mode === 'other' ? (
            <Field label="How was it paid?" value={draft.modeOther} onChangeText={(modeOther) => onChange((d) => ({ ...d, modeOther }))} maxLength={60} />
          ) : null}
          <Field label="Category name (e.g. Office repair)" value={draft.label} onChangeText={(label) => onChange((d) => ({ ...d, label }))} maxLength={60} />
          {custom.labels.length && !draft.label ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {custom.labels.slice(0, 6).map((l) => (
                <Pressable key={l} onPress={() => onChange((d) => ({ ...d, label: l }))} accessibilityRole="button" accessibilityLabel={`Use ${l}`}>
                  <Chip label={l} tone="grey" />
                </Pressable>
              ))}
            </View>
          ) : null}
          {draft.rows.map((r, i) => (
            <RowEditor
              key={r.key}
              row={r}
              n={i + 1}
              gstRates={custom.gstRates}
              amount={figs.rows[i] ? rupeesText(figs.rows[i]!.totalPaise) : null}
              onChange={setRow(i)}
              onRemove={draft.rows.length > 1 ? () => onChange((d) => ({ ...d, rows: d.rows.filter((_, j) => j !== i) })) : undefined}
            />
          ))}
          {draft.rows.length < custom.maxRows ? (
            <Button label="Add an item" icon="add-outline" onPress={() => onChange((d) => ({ ...d, rows: [...d.rows, emptyRow()] }))} />
          ) : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <Field label="Extra (+) / deduction (−) ₹" value={draft.extra} onChangeText={(extra) => onChange((d) => ({ ...d, extra }))} keyboardType="numbers-and-punctuation" />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Name it (Delivery, TDS)" value={draft.extraLabel} onChangeText={(extraLabel) => onChange((d) => ({ ...d, extraLabel }))} maxLength={40} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}>
              <Field label="Round-off ₹" value={draft.roundOff} onChangeText={(roundOff) => onChange((d) => ({ ...d, roundOff }))} keyboardType="numbers-and-punctuation" />
            </View>
            <Button label="Round it" onPress={() => onChange((d) => ({ ...d, roundOff: autoRoundOff(d) }))} style={{ flex: 1 }} />
          </View>
          <View style={{ backgroundColor: colors.bg, borderRadius: radius.md, padding: spacing.md, gap: 4 }}>
            <Line label="Subtotal" value={rupeesText(figs.subtotalPaise)} />
            {figs.discountPaise ? <Line label="Discount" value={`−${rupeesText(figs.discountPaise)}`} /> : null}
            {figs.gstPaise ? <Line label="GST" value={rupeesText(figs.gstPaise)} /> : null}
            {figs.extraPaise ? <Line label={draft.extraLabel || 'Extra'} value={rupeesText(figs.extraPaise)} /> : null}
            {figs.roundOffPaise ? <Line label="Round-off" value={rupeesText(figs.roundOffPaise)} /> : null}
            <Line label="Total" value={rupeesText(figs.totalPaise)} bold />
            {figs.totalPaise > 0 ? <T kind="caption">{rupeesInWords(figs.totalPaise)}</T> : null}
            <T kind="caption">Accounts’ system checks this total again before it is saved.</T>
          </View>
        </Card>
  );
}

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
      <T kind={bold ? 'bodyBold' : 'small'}>{label}</T>
      <T kind={bold ? 'bodyBold' : 'small'}>{value}</T>
    </View>
  );
}
