/**
 * "Who are you buying for?" on sign-up: Personal or Business, and the company
 * details a business account carries (the website's AccountTypeFields). The GSTIN
 * check is a convenience; the server checks everything again and decides.
 */
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, fs, radius, spacing, type } from '../theme';
import { PressScale } from '../ui';
import { Text } from '../ui/selectable';
import { FieldError } from './AccountParts';
import { COMPANY_NAME_MAX, GST_STATE_BY_CODE, gstinProblem, normalizeGstin, type AccountChoice, type BusinessForm } from './accountTypeRules';
import { Field } from './AuthShell';

const OPTIONS: { value: AccountChoice; label: string; hint: string }[] = [
  { value: 'personal', label: 'Personal', hint: 'For my own car. Website offers and coupons apply.' },
  { value: 'business', label: 'Business', hint: 'For a GST-registered business. Regular prices, GST invoice.' },
];

export function BuyerTypeFields({ choice, onChoice, form, onForm, errors }: {
  choice: AccountChoice | null;
  onChoice: (c: AccountChoice) => void;
  form: BusinessForm;
  onForm: (f: BusinessForm) => void;
  errors: Partial<Record<keyof BusinessForm | 'choice', string>>;
}) {
  const validGstin = !!form.gstin.trim() && !gstinProblem(form.gstin);
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={s.label}>Who are you buying for?</Text>
      <View style={s.options} accessibilityRole="radiogroup">
        {OPTIONS.map((o) => {
          const on = choice === o.value;
          return (
            <PressScale
              key={o.value}
              onPress={() => onChoice(o.value)}
              haptic="selection"
              style={[s.option, on && s.optionOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${o.label}. ${o.hint}`}
            >
              <View style={s.optionHead}>
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={18} color={on ? colors.green : colors.muted} />
                <Text style={s.optionLabel}>{o.label}</Text>
              </View>
              <Text style={s.hint}>{o.hint}</Text>
            </PressScale>
          );
        })}
      </View>
      <FieldError text={errors.choice} />
      {choice === 'business' && (
        <View style={{ marginTop: spacing.md }}>
          <Field label="Company name (as on GST)" icon="business-outline" value={form.legalName} onChangeText={(v) => onForm({ ...form, legalName: v })} maxLength={COMPANY_NAME_MAX} autoCapitalize="words" />
          <FieldError text={errors.legalName} />
          <Field label="GSTIN" icon="document-text-outline" value={form.gstin} onChangeText={(v) => onForm({ ...form, gstin: v })} autoCapitalize="characters" autoCorrect={false} maxLength={20} placeholder="e.g. 27AAPFU0939F1ZV" />
          <FieldError text={errors.gstin} />
          {validGstin && !errors.gstin ? <Text style={s.valid}>Valid GSTIN · {GST_STATE_BY_CODE[normalizeGstin(form.gstin).slice(0, 2)]}</Text> : null}
          <Field label="Trade name (optional)" icon="storefront-outline" value={form.tradeName} onChangeText={(v) => onForm({ ...form, tradeName: v })} maxLength={COMPANY_NAME_MAX} autoCapitalize="words" />
          <FieldError text={errors.tradeName} />
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink2, marginBottom: 6 },
  options: { flexDirection: 'row', gap: spacing.sm },
  option: { flex: 1, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  optionOn: { borderColor: colors.green, backgroundColor: colors.greenFaint },
  optionHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  optionLabel: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  hint: { ...type.caption, color: colors.muted, marginTop: 4 },
  valid: { ...type.small, color: colors.green, marginBottom: spacing.md },
});
