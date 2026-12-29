import { useState } from 'react';
import { bankCodeProblem, CARD_NETWORKS, CARD_TYPES, isMasked, nextLast4, type PayeeDraft, type PayMethod } from '../lib/payee';
import { Choice } from '../returns/ReturnForms';
import { Field, Segmented, T } from '../ui';

/** How they are paid: UPI, a bank account, or (an expense only) a company card. */
export function PayeeFields({ value: d, onChange, optional, payment = 'payment' }: {
  value: PayeeDraft; onChange: (d: PayeeDraft) => void; optional: boolean; payment?: string;
}) {
  const [refused, setRefused] = useState('');
  const set = (over: Partial<PayeeDraft>) => onChange({ ...d, ...over });
  const methods: { value: PayMethod; label: string }[] = [
    ...(optional ? [{ value: '' as const, label: 'Not given' }] : []),
    { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank' }, ...(optional ? [{ value: 'card' as const, label: 'Card' }] : []),
  ];
  const opt = optional ? ' (optional)' : '';
  return (
    <>
      <T kind="label">How to pay them</T>
      <Segmented value={d.method} onChange={(method) => set({ method })} options={methods} />
      {optional && !d.method ? <T kind="caption">Accounts can fill this in.</T> : null}
      {d.method === 'upi' ? (
        <>
          <Field label={optional ? 'UPI ID (optional)' : 'UPI ID (or attach their QR)'} value={d.upiId} onChangeText={(upiId) => set({ upiId })} autoCapitalize="none" autoCorrect={false} maxLength={100} />
          <Field label="Their phone (optional)" value={d.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" maxLength={20} />
        </>
      ) : null}
      {d.method === 'bank' ? (
        <>
          <Field label={`Account holder name${opt}`} value={d.accountName} onChangeText={(accountName) => set({ accountName })} autoComplete="off" maxLength={120} />
          <Field label={`Account number${opt}`} value={d.accountNumber} onChangeText={(accountNumber) => set({ accountNumber })} keyboardType={d.codeKind === 'swift' ? 'default' : 'number-pad'} autoComplete="off" autoCorrect={false} maxLength={40} />
          {isMasked(d) ? <T kind="caption">The number is hidden from you, so these bank details stay as saved. To change them, type the whole new account number.</T> : null}
          <Segmented value={d.codeKind} onChange={(codeKind) => set({ codeKind })} options={[{ value: 'ifsc', label: 'IFSC (Indian bank)' }, { value: 'swift', label: 'SWIFT (foreign bank)' }]} />
          <Field label={`${d.codeKind === 'swift' ? 'SWIFT code, e.g. KASITHBK' : 'IFSC, e.g. HDFC0001234'}${opt}`} value={d[d.codeKind]} onChangeText={(v) => set({ [d.codeKind]: v })}
            autoCapitalize="characters" autoCorrect={false} maxLength={14} error={bankCodeProblem(d.codeKind, d[d.codeKind]) || undefined} />
          <Field label="Bank name (optional)" value={d.bankName} onChangeText={(bankName) => set({ bankName })} maxLength={80} />
        </>
      ) : null}
      {d.method === 'card' ? (
        <>
          <T kind="small">Card type</T>
          <Choice value={d.card.cardType} onChange={(cardType) => set({ card: { ...d.card, cardType } })} options={CARD_TYPES} />
          <T kind="small">Network</T>
          <Choice value={d.card.cardNetwork} onChange={(cardNetwork) => set({ card: { ...d.card, cardNetwork } })} options={CARD_NETWORKS} />
          <Field label="Last 4 digits only, e.g. 4821" value={d.card.cardLast4} keyboardType="number-pad" autoComplete="off" error={refused || undefined}
            onChangeText={(t) => {
              const next = nextLast4(t);
              if ('error' in next) { setRefused(next.error); return; }
              setRefused('');
              set({ card: { ...d.card, cardLast4: next.value } });
            }} />
          <Field label="Name on card (optional)" value={d.card.cardName} onChangeText={(cardName) => set({ card: { ...d.card, cardName } })} autoComplete="off" maxLength={120} />
          <Field label="Which company card (optional)" value={d.card.cardLabel} onChangeText={(cardLabel) => set({ card: { ...d.card, cardLabel } })} placeholder="HDFC corporate card" maxLength={60} />
          <T kind="caption">Never type the full card number, expiry date or CVV for this {payment}.</T>
        </>
      ) : null}
    </>
  );
}
