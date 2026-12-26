/** What the customer sent for a bank transfer: each payment when it came in parts, and the screenshots (RV web BankTransferDetails). */
import { useState } from 'react';
import { transferFile, type BankTransfer } from '../api/work';
import { formatDay } from '../lib/dates';
import { rupees } from '../lib/format';
import { Button, T } from '../ui';
import { ProofFile } from '../ui/ProofFile';

export function TransferProof({ t }: { t: BankTransfer }) {
  const [open, setOpen] = useState(false);
  const parts = t.payments ?? [];
  const n = t.files.length;
  return (
    <>
      {parts.length > 1 ? parts.map((p) => <T key={p.reference} kind="small">{rupees(p.amount)} · UTR {p.reference} · {formatDay(p.paidOn.slice(0, 10))}</T>) : null}
      {n ? <Button label={open ? 'Hide' : n > 1 ? `See the ${n} payment screenshots` : 'See the payment screenshot'} variant="ghost" icon="image-outline" onPress={() => setOpen(!open)} /> : <T kind="caption">No payment screenshot was added.</T>}
      {open ? t.files.map((f) => <ProofFile key={f.id} url={transferFile(t.id, f.id)} file={f} />) : null}
    </>
  );
}
