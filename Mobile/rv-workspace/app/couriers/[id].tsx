/**
 * Add or edit one courier partner — RV web's SupplierForm as CourierPartners uses it:
 *   GET  /courier-partners/:id            the partner, read fresh (never kept: gcTime 0)
 *   POST /courier-partners                add (procurement, operations, the admin)
 *   PUT  /courier-partners/:id            save, with "why the change" (accounts must give one)
 *   POST /courier-partners/:id/qr         their payment QR picture, after the save
 * Accounts never sees the full account number: an empty box keeps the saved one
 * (the server does the same). A saved partner whose QR upload failed is not
 * created twice: Save again only sends the picture. Changing where a partner is
 * paid asks first, in RV web's words.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, opsApi, type Frame } from '../../src/api';
import { opsPaths } from '../../src/api/ops';
import {
  courierBankEdited, courierBody, courierProblem, courierToInput, EMPTY_COURIER, hiddenAccount,
  type CourierInput, type CourierMethod, type CourierPartner,
} from '../../src/lib/couriers';
import { kindOf, type BankCodeKind } from '../../src/lib/supply';
import { isRichText, richTextToPlain } from '../../src/lib/richText';
import { AuthImage } from '../../src/tasks/AuthImage';
import { COURIERS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { ChoosePhotoButton } from '../../src/ui/Attachments';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';

const METHODS: { value: CourierMethod; label: string }[] = [
  { value: 'bank', label: 'Bank' }, { value: 'upi', label: 'UPI' }, { value: 'qr', label: 'QR code' }, { value: 'none', label: 'Add later' },
];
const CODES: { value: BankCodeKind; label: string }[] = [{ value: 'ifsc', label: 'IFSC (Indian bank)' }, { value: 'swift', label: 'SWIFT (foreign bank)' }];
/** Keep bank details out of the keyboard's suggestions and autofill. */
const PRIVATE = { autoCorrect: false, autoComplete: 'off', importantForAutofill: 'no', textContentType: 'none' } as const;
const BANK_CHANGE = 'You are changing where this courier partner is paid. Did you confirm the new details with them by phone? Payments raised in the next 30 days will show a warning to accounts and the admin.';

function Form({ partner }: { partner?: CourierPartner }) {
  const qc = useQueryClient();
  const [v, setV] = useState<CourierInput>(partner ? { ...courierToInput(partner), reason: '' } : EMPTY_COURIER);
  const [kind, setKind] = useState<BankCodeKind>(partner ? kindOf(partner.payment) : 'ifsc');
  const [qr, setQr] = useState<Frame | null>(null);
  const [problem, setProblem] = useState('');
  // Saved, but the QR picture did not upload: "Save" again only sends the picture.
  const [savedId, setSavedId] = useState(partner?.id ?? '');
  const [savedOnce, setSavedOnce] = useState(false);
  const set = (k: 'name' | 'contactPerson' | 'phone' | 'email' | 'gstin' | 'address' | 'notes' | 'reason') => (text: string) => setV((x) => ({ ...x, [k]: text }));
  const setPay = (k: keyof CourierInput['payment']) => (text: string) => setV((x) => ({ ...x, payment: { ...x.payment, [k]: text } }));
  const method = v.payment.method;
  const hidden = hiddenAccount(partner);
  const moved = courierBankEdited(partner, v, kind, !!qr);
  const formattedNotes = !!partner && isRichText(partner.notes);

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      let saved: CourierPartner | null = null;
      let id = savedId;
      if (!savedOnce) {
        saved = await opsApi.saveCourier(courierBody(v, kind, !!partner), partner?.id);
        id = saved.id;
        setSavedId(id);
      }
      if (method === 'qr' && qr) {
        try {
          saved = await opsApi.uploadCourierQr(id, qr, partner ? (v.reason ?? '') : '');
        } catch (e) {
          setSavedOnce(true);
          throw new Error(`Saved, but the QR picture did not upload: ${errorMessage(e)}. Press Save again to retry the picture.`);
        }
      }
      return saved;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: COURIERS_KEY }),
    onSuccess: (p) => {
      showToast({ text: `Saved · ${p?.name ?? v.name}`, icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
  });
  const submit = () => {
    const p = courierProblem(v, kind, { editing: partner ?? null, hasNewQr: !!qr });
    setProblem(p);
    if (!p) save.mutate();
  };

  return (
    <>
      <Section title={partner ? `Edit ${partner.name}` : 'Add a courier partner'}>
        <Field label="Courier partner name" value={v.name} onChangeText={set('name')} maxLength={120} />
        <Field label="Contact person" value={v.contactPerson} onChangeText={set('contactPerson')} maxLength={120} />
        <Field label="Phone" value={v.phone} onChangeText={set('phone')} maxLength={20} keyboardType="phone-pad" />
        <Field label="Email" value={v.email} onChangeText={set('email')} maxLength={160} keyboardType="email-address" autoCapitalize="none" />
        <Field label="GST number (optional)" value={v.gstin} onChangeText={set('gstin')} maxLength={15} autoCapitalize="characters" />
        <Field label="Address" value={v.address} onChangeText={set('address')} maxLength={500} multiline />
      </Section>

      <Section title="How we pay them">
        <Segmented value={method} onChange={(m) => setV((x) => ({ ...x, payment: { ...x.payment, method: m } }))} options={METHODS} />
        {method === 'bank' ? (
          <>
            <Field label="Account holder name" value={v.payment.accountName} onChangeText={setPay('accountName')} maxLength={120} {...PRIVATE} />
            <Field
              label={kind === 'swift' ? 'Account number / IBAN' : 'Account number'}
              value={v.payment.accountNumber}
              onChangeText={setPay('accountNumber')}
              placeholder={hidden ? `Saved: ${partner?.payment.accountMasked} — leave empty to keep it` : undefined}
              keyboardType={kind === 'swift' ? 'default' : 'number-pad'}
              autoCapitalize="characters"
              maxLength={40}
              {...PRIVATE}
            />
            <Segmented value={kind} onChange={setKind} options={CODES} />
            <Field label={kind === 'swift' ? 'SWIFT code, e.g. KASITHBK' : 'IFSC, e.g. HDFC0001234'} value={v.payment[kind]} onChangeText={setPay(kind)} autoCapitalize="characters" maxLength={11} {...PRIVATE} />
            <Field label="Bank (optional)" value={v.payment.bankName} onChangeText={setPay('bankName')} maxLength={120} {...PRIVATE} />
          </>
        ) : method === 'qr' ? (
          <View style={{ gap: spacing.sm }}>
            {qr ? <AuthImage url={qr.uri} style={{ width: 160, height: 160 }} /> : partner?.payment.hasQr ? (
              <AuthImage url={opsPaths.courierQrFile(partner.id, partner.updatedAt || '')} style={{ width: 160, height: 160 }} />
            ) : null}
            <ChoosePhotoButton label={qr || partner?.payment.hasQr ? 'Change QR picture' : 'Choose their QR picture'} onPhoto={setQr} onProblem={setProblem} disabled={save.isPending} />
            <T kind="small">A photo or screenshot of their payment QR. Every payment recorded for them carries it, so the admin can scan and pay.</T>
          </View>
        ) : method === 'none' ? (
          <T kind="small">Payments can still be recorded; add bank or UPI details before the admin pays them together.</T>
        ) : (
          <Field label="UPI ID (optional — or attach their QR on each payment)" value={v.payment.upiId} onChangeText={setPay('upiId')} autoCapitalize="none" maxLength={120} {...PRIVATE} />
        )}
        {moved ? <T kind="small" style={{ color: colors.warn }}>You are changing where this courier partner is paid. Confirm the new details with them by phone first.</T> : null}
      </Section>

      <Section title="Notes">
        {formattedNotes ? (
          <>
            <T kind="small">{richTextToPlain(v.notes)}</T>
            <T kind="caption">These notes are formatted (bold, lists). They are kept as they are — edit them on RV web.</T>
          </>
        ) : (
          <Field label="Areas they cover, payment terms…" value={v.notes} onChangeText={set('notes')} multiline maxLength={1000} />
        )}
      </Section>

      {partner ? (
        <Field label="Why the change" value={v.reason ?? ''} onChangeText={set('reason')} maxLength={500} placeholder="e.g. phone number changed — confirmed with them" />
      ) : null}

      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {moved && !savedOnce ? (
        <ConfirmButton label="Save courier partner" question={BANK_CHANGE} confirmLabel="Yes, I confirmed by phone" loading={save.isPending} onConfirm={submit} />
      ) : (
        <Button label={savedOnce ? 'Retry the QR picture' : 'Save courier partner'} variant="primary" loading={save.isPending} onPress={submit} />
      )}
      <Button label="Cancel" variant="ghost" disabled={save.isPending} onPress={() => router.back()} />
    </>
  );
}

export default function CourierScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  // Read fresh every time and dropped when the screen closes: the full account number is never kept.
  const q = useQuery({
    queryKey: ['courier-form', id],
    queryFn: () => opsApi.courier(id),
    enabled: !isNew,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });
  const title = isNew ? 'Add courier partner' : 'Edit courier partner';
  if (isNew) return <Screen><Stack.Screen options={{ title }} /><Form /></Screen>;
  if (q.isPending) return <Screen><Stack.Screen options={{ title }} /><DetailSkeleton /></Screen>;
  if (!q.data) return <Screen><Stack.Screen options={{ title }} /><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  if (!q.data.can.edit) {
    return <Screen><Stack.Screen options={{ title }} /><T>Courier partners are kept by procurement and operations.</T></Screen>;
  }
  return <Screen><Stack.Screen options={{ title }} /><Form partner={q.data} /></Screen>;
}
