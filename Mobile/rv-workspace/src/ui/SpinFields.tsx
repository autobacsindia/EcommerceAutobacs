/**
 * The spin campaign fields RV web shows both when creating a campaign and in
 * its settings: name, window, goodie rate, slices, spins per customer, minimum
 * order and terms. Shared by marketing/spin-new and marketing/spin-campaign.
 */
import { View } from 'react-native';
import type { SpinDraft } from '../lib/marketingOffers';
import { SPINS_PER_CUSTOMER } from '../lib/marketingOffers';
import { spacing } from '../theme';
import { Field, Segmented, T } from './index';
import { WhenField } from './WhenField';

export function SpinFields({ draft, set, errors }: {
  draft: SpinDraft;
  set: (patch: Partial<SpinDraft>) => void;
  errors: Partial<Record<keyof SpinDraft, string>>;
}) {
  return (
    <View style={{ gap: spacing.md }}>
      <Field label="Name *" placeholder="Diwali 2026" value={draft.name} onChangeText={(name) => set({ name })} maxLength={120} error={errors.name} />
      <WhenField label="Starts" value={draft.starts} onChange={(starts) => set({ starts })} error={errors.starts} />
      <WhenField label="Ends" value={draft.ends} onChange={(ends) => set({ ends })} defaultTime="23:59" error={errors.ends} />
      <Field
        label="Real-goodie win rate (%)" value={draft.goodieWinRatePercent} onChangeText={(goodieWinRatePercent) => set({ goodieWinRatePercent })}
        keyboardType="number-pad" error={errors.goodieWinRatePercent}
      />
      <T kind="caption">
        Roughly {draft.goodieWinRatePercent || '…'} in 100 customers win a physical goodie. The rest get your guaranteed fallback prize. 100% = goodies until stock runs out.
      </T>
      <Field label="Slices on the wheel (6–12)" value={draft.segmentCount} onChangeText={(segmentCount) => set({ segmentCount })} keyboardType="number-pad" error={errors.segmentCount} />
      <Field
        label="Minimum order to spin (₹, 0 = no minimum)" value={draft.minOrderRupees} onChangeText={(minOrderRupees) => set({ minOrderRupees })}
        keyboardType="decimal-pad" error={errors.minOrderRupees}
      />
      <T kind="caption">Below this the customer sees no wheel. Per-prize minimums keep the expensive prizes off small orders.</T>
      <View style={{ gap: 4 }}>
        <T kind="small">Spins per customer</T>
        <Segmented value={draft.maxSpins} onChange={(maxSpins) => set({ maxSpins })} options={SPINS_PER_CUSTOMER} />
        <T kind="caption">An order can only ever be spun once regardless. This caps the person; Unlimited = every order earns a spin.</T>
      </View>
      <Field
        label="Terms & conditions (optional)" placeholder="One spin per customer. Prizes subject to availability…" value={draft.terms}
        onChangeText={(terms) => set({ terms })} multiline maxLength={5000} style={{ minHeight: 80, textAlignVertical: 'top' }} error={errors.terms}
      />
    </View>
  );
}
