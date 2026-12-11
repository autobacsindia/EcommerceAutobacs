'use client';

import { useContext } from 'react';
import Link from 'next/link';
import AuthContext from '@/context/AuthContext';
import EntityLink from '@/components/ui/EntityLink';
import { approvalQueueHref, viewerOf } from '@/lib/entityLinks';
import { ImageIcon } from 'lucide-react';
import { fileHref, STATUS_TONE, type OrderPayment } from './api';

type PaymentRef = Pick<OrderPayment, 'id' | 'number' | 'status' | 'statusLabel'>;

/**
 * The payment's number: opens it on this person's Payments page (every team has
 * one), focused on it. Plain text only when there is no viewer (tests, previews).
 */
export function PaymentNumber({ r }: { r: Pick<PaymentRef, 'id' | 'number'> }) {
  return <EntityLink type="payment" id={r.id} value={r.number} label="Payment number" copy={false} linkClassName="font-medium" />;
}

/**
 * Its status pill. "Waiting for accounts approval" opens the approval queue on this
 * payment — for accounts and the admin, who decide it; for anyone else it stays a pill.
 */
export function PaymentStatusPill({ r }: { r: Pick<PaymentRef, 'id' | 'status' | 'statusLabel'> }) {
  const viewer = viewerOf(useContext(AuthContext)?.user);
  const href = r.status === 'submitted' ? approvalQueueHref(viewer, r.id) : null;
  const pill = `rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[r.status]}`;
  if (!href) return <span className={pill}>{r.statusLabel}</span>;
  return (
    <Link href={href} title="Open it in Waiting for approval" className={`${pill} underline decoration-current/40 underline-offset-2 hover:decoration-current`}>
      {r.statusLabel}
    </Link>
  );
}

/**
 * "Screenshot" links beside a payment's Receipt, so its proof opens from the order
 * without going to the Payments page. Nothing at all when there is none (or this
 * person may not open it — the server leaves `proofs` empty then).
 */
export function PaymentProofLinks({ r }: { r: Pick<OrderPayment, 'id' | 'number' | 'proofs'> }) {
  const proofs = r.proofs ?? [];
  if (!proofs.length) return null;
  return (
    <>
      {proofs.map((f, i) => (
        <a key={f.id} href={fileHref(r.id, f.id)} target="_blank" rel="noopener noreferrer"
          aria-label={`Payment screenshot${proofs.length > 1 ? ` ${i + 1}` : ''} for ${r.number}`}
          className="inline-flex items-center gap-1 text-xs text-gray-600 hover:underline">
          <ImageIcon className="h-3.5 w-3.5" /> Screenshot{proofs.length > 1 ? ` ${i + 1}` : ''}{f.contentType === 'application/pdf' ? ' (PDF)' : ''}
        </a>
      ))}
    </>
  );
}
