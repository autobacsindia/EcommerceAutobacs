/**
 * Who is paid and how, as typed on a payment form: the same fields, checks and
 * payload as RV web (components/payments/BankCodeField, CardFields and the payee
 * part of PaymentRequestForm / EditPaymentRequest). The server checks it again.
 * Nothing here is logged or stored. Tested in tests/payee.test.ts.
 */
export type PayMethod = '' | 'upi' | 'bank' | 'card';
export type BankCodeKind = 'ifsc' | 'swift';
export type CardDetails = { cardType: string; cardNetwork: string; cardLast4: string; cardName: string; cardLabel: string };
export type PayeeDraft = {
  name: string; method: PayMethod; upiId: string; phone: string;
  accountName: string; accountNumber: string; ifsc: string; swift: string; codeKind: BankCodeKind; bankName: string;
  card: CardDetails;
};
type SavedPayee = Partial<Omit<PayeeDraft, 'card' | 'codeKind'>> & Partial<CardDetails>;

export const CARD_TYPES = [{ value: '', label: 'Not said' }, { value: 'credit', label: 'Credit' }, { value: 'debit', label: 'Debit' }] as const;
export const CARD_NETWORKS = [{ value: '', label: 'Not said' }, { value: 'visa', label: 'Visa' }, { value: 'mastercard', label: 'Mastercard' }, { value: 'rupay', label: 'RuPay' }, { value: 'amex', label: 'Amex' }] as const;
export const LAST4_ONLY = 'Only the last 4 digits of the card — never the full card number.';

export function payeeDraft(p?: SavedPayee | null, method: PayMethod = ''): PayeeDraft {
  return {
    name: p?.name || '', method: p?.method ?? method, upiId: p?.upiId || '', phone: p?.phone || '',
    accountName: p?.accountName || '', accountNumber: p?.accountNumber || '', ifsc: p?.ifsc || '', swift: p?.swift || '',
    codeKind: p?.swift ? 'swift' : 'ifsc', bankName: p?.bankName || '',
    card: { cardType: p?.cardType || '', cardNetwork: p?.cardNetwork || '', cardLast4: p?.cardLast4 || '', cardName: p?.cardName || '', cardLabel: p?.cardLabel || '' },
  };
}

/** The server hides an account number from people who may not see it ("XXXX1234"): it can never be sent back as it is. */
export const isMasked = (d: Pick<PayeeDraft, 'accountNumber'>) => /^X+\d{4}$/.test(d.accountNumber);

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const SWIFT = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
const cleanCode = (v: string) => v.replace(/\s+/g, '').toUpperCase();

export function bankCodeProblem(kind: BankCodeKind, value: string): string {
  const v = cleanCode(value);
  if (!v) return '';
  if (kind === 'ifsc') return IFSC.test(v) ? '' : 'An IFSC is 11 characters, like HDFC0001234.';
  return SWIFT.test(v) ? '' : 'A SWIFT code is 8 or 11 letters and digits, like KASITHBK.';
}

/** What the last-4 box keeps after a keystroke or paste. A pasted long number is refused, never cut down or kept. */
export function nextLast4(typed: string): { value: string } | { error: string } {
  const digits = typed.replace(/\D/g, '');
  return digits.length > 4 ? { error: LAST4_ONLY } : { value: digits };
}

/** `optional`: an expense may leave every pay detail to accounts; a supplier's are needed. */
export function payeeProblem(d: PayeeDraft, { optional, hasQr = false }: { optional: boolean; hasQr?: boolean }): string {
  if (!optional && d.name.trim().length < 2) return 'Enter the supplier’s name.';
  if (d.method === 'card' && d.card.cardLast4 && !/^\d{4}$/.test(d.card.cardLast4)) return 'Enter all 4 of the last 4 digits (e.g. 4821).';
  if (d.method === 'bank' && !isMasked(d)) {
    if (!optional && (!d.accountName.trim() || !d.accountNumber.trim() || !d[d.codeKind].trim())) return 'Enter the account holder, the account number and the IFSC or SWIFT code.';
    return bankCodeProblem(d.codeKind, d[d.codeKind]);
  }
  if (!optional && !d.method) return 'Choose UPI or bank transfer.';
  if (!optional && d.method === 'upi' && !d.upiId.trim() && !hasQr) return 'Enter their UPI ID, or attach their payment QR.';
  return '';
}

/** The `payee` field, exactly as RV web sends it. */
export function payeePayload(d: PayeeDraft): Record<string, string> {
  const name = d.name.trim();
  const phone = d.phone.trim();
  if (d.method === 'upi') return { name, method: 'upi', upiId: d.upiId.trim(), phone };
  if (d.method === 'card') {
    const c = d.card;
    return { name, method: 'card', cardType: c.cardType, cardNetwork: c.cardNetwork, cardLast4: c.cardLast4.trim(), cardName: c.cardName.trim(), cardLabel: c.cardLabel.trim() };
  }
  if (d.method === 'bank') {
    const code = cleanCode(d[d.codeKind]);
    return {
      name, method: 'bank', accountName: d.accountName.trim(), accountNumber: d.accountNumber.replace(/\s+/g, ''),
      ...(d.codeKind === 'swift' ? { ifsc: '', swift: code } : { ifsc: code, swift: '' }), bankName: d.bankName.trim(), phone,
    };
  }
  return { name, method: '' };
}
