/** Make or change a QR campaign (marketing and the admin). The link name is fixed once made: it is inside printed QRs. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, promoApi } from '../api';
import { qrBody, qrDraftOf, qrDraftProblem, slugOf, type QrCampaign, type QrDraft, type QrRules } from '../lib/qrCoupons';
import { Tick } from '../sales/QuotationFormView';
import { QR_KEY } from '../work/keys';
import { colors } from '../theme';
import { Button, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { Section } from '../ui/kit';

export function QrForm({ campaign, rules, onDone, onCancel }: { campaign: QrCampaign | null; rules: QrRules; onDone: (c: QrCampaign) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState<QrDraft>(() => qrDraftOf(campaign, rules));
  const [slugTouched, setSlugTouched] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (patch: Partial<QrDraft>) => { setD((x) => ({ ...x, ...patch })); setProblem(''); };
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => (campaign ? promoApi.updateQr(campaign.id, qrBody(d)) : promoApi.createQr(d.slug, qrBody(d))),
    onSuccess: onDone,
    onSettled: () => qc.invalidateQueries({ queryKey: QR_KEY }),
  });
  const submit = () => { const p = qrDraftProblem(d); setProblem(p); if (!p) save.mutate(); };
  return (
    <Section title={campaign ? 'Change campaign' : 'New campaign'}>
      <Field label="Name (only staff see this)" placeholder="New Year 2027" value={d.name} maxLength={80} onChangeText={(name) => set({ name, ...(campaign || slugTouched ? {} : { slug: slugOf(name) }) })} />
      {campaign ? <T kind="small">Link name: {d.slug}. Fixed, because it is inside your QR codes.</T> : (
        <Field label="Link name (goes inside the QR, cannot be changed later)" value={d.slug} maxLength={40} autoCapitalize="none" autoCorrect={false}
          onChangeText={(v) => { setSlugTouched(true); set({ slug: v.toLowerCase().replace(/[^a-z0-9-]/g, '') }); }} />
      )}
      <DateField label="First day (optional)" value={d.start} onChange={(start) => set({ start })} />
      {d.start ? <Button label="No first day" variant="ghost" onPress={() => set({ start: '' })} /> : null}
      <DateField label="Last day" value={d.end} onChange={(end) => set({ end })} />
      {d.end ? <Button label="No last day" variant="ghost" onPress={() => set({ end: '' })} /> : null}
      <T kind="caption">Every coupon ends at 11:59 PM on the last day. Changing it later does not change coupons already given.</T>
      <Field label="Coupons to give out (it stops at about this number)" value={d.max} keyboardType="number-pad" onChangeText={(v) => set({ max: v.replace(/\D/g, '') })} />
      <Field label="Headline (optional). No percentages." placeholder="There’s a surprise waiting for you." value={d.headline} maxLength={90} onChangeText={(headline) => set({ headline })} />
      <Field label="Send the QR to another page (optional)" placeholder="/products" value={d.destination} autoCapitalize="none" autoCorrect={false} onChangeText={(destination) => set({ destination })} />
      <Tick label="Show a “Generate coupon” button in the home page banner" on={d.home} onChange={(home) => set({ home })} />
      {problem || save.error ? <T kind="small" style={{ color: colors.bad }}>{problem || errorMessage(save.error)}</T> : null}
      <Button label={campaign ? 'Save changes' : 'Create draft'} variant="primary" onPress={submit} loading={save.isPending} />
      <Button label="Cancel" variant="ghost" onPress={onCancel} disabled={save.isPending} />
    </Section>
  );
}
