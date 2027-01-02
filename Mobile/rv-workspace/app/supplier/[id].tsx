/**
 * Add or edit one supplier — RV web's SupplierForm (procurement and the admin;
 * the server's mayEditSuppliers refuses everyone else):
 *   GET  /suppliers/:id        the one supplier being edited
 *   POST /suppliers            add
 *   PUT  /suppliers/:id        save
 *
 * Bank details: the full account number reaches only people who edit suppliers
 * (the server blanks it for accounts). It lives in this form's state and
 * nowhere else — the read is not kept after the screen closes (gcTime 0), it is
 * never logged, and nothing is written to the phone. Changing where a supplier
 * is paid asks first, in the web's own words.
 *
 * RV web sends no version on a supplier save (the server takes the last save),
 * so the app sends none either; the form always starts from a fresh read.
 * Nothing changes on screen until the server answered; its refusal (a
 * duplicate name, a bad IFSC) is shown in its own words.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, ordersApi, supplyApi, type SupplierFull, type SupplierInput, type SupplierMethod } from '../../src/api';
import {
  bankEdited, EMPTY_SUPPLIER, kindOf, supplierBody, supplierProblem, supplierToInput, type BankCodeKind,
} from '../../src/lib/supply';
import { SUPPLIERS_KEY, SUPPLIER_CREDIT_KEY } from '../../src/work/keys';
import { isRichText, richTextToPlain } from '../../src/lib/richText';
import { colors } from '../../src/theme';
import { Button, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { CityPicker } from '../../src/ui/CityPicker';
import { LOCATIONS_KEY, LocationPicker } from '../../src/ui/LocationPicker';
import { locationProblem, withLocation, type LocationDraft } from '../../src/lib/supplierLocation';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';

const METHODS: { value: SupplierMethod; label: string }[] = [{ value: 'bank', label: 'Bank transfer' }, { value: 'upi', label: 'UPI' }, { value: 'none', label: 'Add later' }];
const CODES: { value: BankCodeKind; label: string }[] = [{ value: 'ifsc', label: 'IFSC (Indian bank)' }, { value: 'swift', label: 'SWIFT (foreign bank)' }];
/** Keep bank details out of the keyboard's suggestions and autofill. */
const PRIVATE = { autoCorrect: false, autoComplete: 'off', importantForAutofill: 'no', textContentType: 'none' } as const;

const BANK_CHANGE = 'You are changing where this supplier is paid. Did you confirm the new details with the supplier by phone? Payments raised in the next 30 days will show a warning to accounts and the admin.';

function Form({ supplier }: { supplier?: SupplierFull }) {
  const qc = useQueryClient();
  const [v, setV] = useState<SupplierInput>(supplier ? supplierToInput(supplier) : EMPTY_SUPPLIER);
  const [kind, setKind] = useState<BankCodeKind>(supplier ? kindOf(supplier.payment) : 'ifsc');
  const [problem, setProblem] = useState('');
  const [where, setWhere] = useState<LocationDraft | null>(supplier?.location ?? null);
  const [placed, setPlaced] = useState(false);
  const lists = useQuery({ queryKey: LOCATIONS_KEY, queryFn: () => supplyApi.supplierLocations(), staleTime: 60 * 60 * 1000 });
  // A server from before locations answers with an error and sends no location: keep its city list.
  const cities = useQuery({ queryKey: ['ships-from-cities'], queryFn: () => ordersApi.shipsFromCities(), staleTime: Infinity, enabled: lists.isError && !where });
  const oldServer = lists.isError && !where && !!cities.data;
  const set = (k: keyof Omit<SupplierInput, 'payment'>) => (text: string) => setV((x) => ({ ...x, [k]: text }));
  const setPay = (k: keyof SupplierInput['payment']) => (text: string) => setV((x) => ({ ...x, payment: { ...x.payment, [k]: text } }));
  const bank = v.payment.method === 'bank';
  const moved = bankEdited(supplier, v, kind);
  // RV web's notes box saves formatting; typing over it here would flatten it, so formatted notes are sent back untouched.
  const formattedNotes = !!supplier && isRichText(supplier.notes);

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => {
      const body = withLocation(supplierBody(v, kind), placed, where);
      return supplier ? supplyApi.updateSupplier(supplier.id, body) : supplyApi.createSupplier(body);
    },
    onSuccess: async (s) => {
      await Promise.all([qc.invalidateQueries({ queryKey: SUPPLIERS_KEY }), qc.invalidateQueries({ queryKey: SUPPLIER_CREDIT_KEY })]);
      showToast({ text: `Saved · ${s.name}`, icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
  });
  const submit = () => {
    const p = supplierProblem(v, kind) || locationProblem(placed, where);
    setProblem(p);
    if (!p) save.mutate();
  };

  return (
    <>
      <Section title={supplier ? `Edit ${supplier.name}` : 'Add a supplier'}>
        <Field label="Supplier name" value={v.name} onChangeText={set('name')} maxLength={120} />
        <Field label="Contact person" value={v.contactPerson} onChangeText={set('contactPerson')} maxLength={120} />
        <Field label="Phone" value={v.phone} onChangeText={set('phone')} maxLength={20} keyboardType="phone-pad" />
        <Field label="Email" value={v.email} onChangeText={set('email')} maxLength={160} keyboardType="email-address" autoCapitalize="none" />
        <Field label="GST number (optional)" value={v.gstin} onChangeText={set('gstin')} maxLength={15} autoCapitalize="characters" />
        <Field label="Address" value={v.address} onChangeText={set('address')} maxLength={500} multiline />
        <T kind="label">Location</T>
        {oldServer ? (
          <CityPicker value={v.shipsFromCity ?? ''} cities={cities.data ?? []} clearLabel="Not set" onPick={(shipsFromCity) => setV((x) => ({ ...x, shipsFromCity }))} />
        ) : (
          <LocationPicker value={where} savedCity={v.shipsFromCity ?? ''} onChange={(l) => { setWhere(l); setPlaced(true); }}
            onClear={() => { setWhere(null); setPlaced(true); setV((x) => ({ ...x, shipsFromCity: '' })); }} />
        )}
      </Section>

      <Section title="How we pay them">
        <Segmented value={v.payment.method} onChange={(method) => setV((x) => ({ ...x, payment: { ...x.payment, method } }))} options={METHODS} />
        {bank ? (
          <>
            <Field label="Account holder name" value={v.payment.accountName} onChangeText={setPay('accountName')} maxLength={120} {...PRIVATE} />
            <Field
              label={kind === 'swift' ? 'Account number / IBAN' : 'Account number'}
              value={v.payment.accountNumber}
              onChangeText={setPay('accountNumber')}
              keyboardType={kind === 'swift' ? 'default' : 'number-pad'}
              autoCapitalize="characters"
              maxLength={40}
              {...PRIVATE}
            />
            <Segmented value={kind} onChange={setKind} options={CODES} />
            <Field
              label={kind === 'swift' ? 'SWIFT code, e.g. KASITHBK' : 'IFSC, e.g. HDFC0001234'}
              value={v.payment[kind]}
              onChangeText={setPay(kind)}
              autoCapitalize="characters"
              maxLength={11}
              {...PRIVATE}
            />
            <Field label="Bank (optional)" value={v.payment.bankName} onChangeText={setPay('bankName')} maxLength={120} {...PRIVATE} />
          </>
        ) : v.payment.method === 'none' ? (
          <T kind="small">Fine for asking prices. Add bank or UPI details before raising a payment to this supplier.</T>
        ) : (
          <Field label="UPI ID (optional — or attach their QR on each payment)" value={v.payment.upiId} onChangeText={setPay('upiId')} autoCapitalize="none" maxLength={120} {...PRIVATE} />
        )}
        {moved ? <T kind="small" style={{ color: colors.warn }}>You are changing where this supplier is paid. Confirm the new details with the supplier by phone first.</T> : null}
      </Section>

      <Section title="Notes">
        {formattedNotes ? (
          <>
            <T kind="small">{richTextToPlain(v.notes)}</T>
            <T kind="caption">These notes are formatted (bold, lists). They are kept as they are — edit them on RV web.</T>
          </>
        ) : (
          <Field label="What they supply, payment terms…" value={v.notes} onChangeText={set('notes')} multiline maxLength={1000} />
        )}
      </Section>

      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {moved ? (
        <ConfirmButton label="Save supplier" question={BANK_CHANGE} confirmLabel="Yes, I confirmed by phone" loading={save.isPending} onConfirm={submit} />
      ) : (
        <Button label="Save supplier" variant="primary" loading={save.isPending} onPress={submit} />
      )}
      <Button label="Cancel" variant="ghost" disabled={save.isPending} onPress={() => router.back()} />
    </>
  );
}

export default function SupplierScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  // Read fresh every time and dropped when the screen closes: the full account number is never kept.
  const q = useQuery({
    queryKey: ['supplier-form', id],
    queryFn: () => supplyApi.supplier(id),
    enabled: !isNew,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });
  const title = isNew ? 'Add supplier' : 'Edit supplier';
  if (isNew) return <Screen><Stack.Screen options={{ title }} /><Form /></Screen>;
  if (q.isPending) return <Screen><Stack.Screen options={{ title }} /><DetailSkeleton /></Screen>;
  if (!q.data) return <Screen><Stack.Screen options={{ title }} /><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  if (!q.data.can.edit) {
    return <Screen><Stack.Screen options={{ title }} /><View><T kind="body">Suppliers are kept by procurement.</T></View></Screen>;
  }
  return <Screen><Stack.Screen options={{ title }} /><Form supplier={q.data} /></Screen>;
}
