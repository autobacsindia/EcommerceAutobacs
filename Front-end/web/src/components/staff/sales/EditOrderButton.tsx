'use client';

/**
 * "Edit" on a GTM seller's order (owner, 2 Jan 2027: a seller edits their own orders).
 *
 * One window, two parts. Delivery details save straight onto the order. Products and
 * prices open the order's quotation, which is where the server re-prices and checks
 * them. What is locked says why and what to do next: the server decides both
 * (services/salesOrderEditState.js) and re-checks every save.
 */
import { useEffect, useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, Pencil, X } from 'lucide-react';
import Link from 'next/link';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { showActionMessage } from '@/components/ui/ActionMessage';
import EditOrderAddress, { type OrderShippingAddress } from '@/components/admin/EditOrderAddress';
import { errorMessage, type SalesOrder } from './types';

type Reply = { order: SalesOrder };

function LockedNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg bg-gray-100 p-3 text-sm text-gray-700">
      <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> <span>{children}</span>
    </p>
  );
}

function asAddress(a: NonNullable<SalesOrder['shippingAddress']>): OrderShippingAddress {
  return {
    ...a,
    fullName: a.fullName ?? '', phone: a.phone ?? '', addressLine1: a.addressLine1 ?? '',
    city: a.city ?? '', state: a.state ?? '', postalCode: a.postalCode ?? '', country: a.country ?? 'India',
  };
}

function EditOrder({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: staffKeys.salesOrder(orderId),
    queryFn: () => apiClient.get<Reply>(`/staff/sales/orders/${encodeURIComponent(orderId)}`),
    staleTime: 0,
  });

  // The form starts from this answer, so never open it on an older cached copy.
  if (q.isPending || !q.isFetchedAfterMount) {
    return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading the order…</p>;
  }
  const edit = q.data?.order.edit;
  if (!q.data || !edit) {
    return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load this order.')}</p>;
  }
  const o = q.data.order;

  const saved = () => {
    showActionMessage({
      id: `sales-order:${orderId}`, title: `Delivery details saved on ${o.orderNumber}`,
      detail: 'The amount did not change. The old details are kept in the order’s history.',
      next: o.status === 'processing' ? 'Procurement uses the new details when packing.' : undefined,
    });
    onClose();
    void queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
    void queryClient.invalidateQueries({ queryKey: staffKeys.quotations() });
  };

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <h4 className="text-sm font-semibold text-gray-900">Products, quantity, price and discount</h4>
        {edit.products.allowed ? (
          <div className="space-y-2 text-sm text-gray-700">
            <p>Nothing is paid yet, so you can change these in the quotation. Saving closes this order and its payment links. The customer accepts the new quotation, and a new order is made.</p>
            <Link href={`/team/sales/quotations/${edit.products.quotationId}/edit`}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50">
              <Pencil className="h-4 w-4" aria-hidden="true" /> Edit products and price
            </Link>
          </div>
        ) : <LockedNote>{edit.products.reason}</LockedNote>}
      </section>

      <section className="space-y-3 border-t border-gray-100 pt-4">
        <h4 className="text-sm font-semibold text-gray-900">Delivery details</h4>
        {edit.delivery.allowed && o.shippingAddress ? (
          <EditOrderAddress<Reply>
            orderId={orderId}
            endpoint={`/staff/sales/orders/${encodeURIComponent(orderId)}/shipping-address`}
            address={asAddress(o.shippingAddress)}
            onSaved={saved}
            onCancel={onClose}
          />
        ) : <LockedNote>{edit.delivery.reason ?? 'This order has no delivery address.'}</LockedNote>}
      </section>

      {edit.changes.length > 0 && (
        <section className="space-y-2 border-t border-gray-100 pt-4">
          <h4 className="text-sm font-semibold text-gray-900">Earlier changes</h4>
          <ul className="space-y-3 text-sm text-gray-700">
            {edit.changes.map((c) => (
              <li key={`${c.at}-${c.by}`}>
                <p className="text-xs text-gray-500">{formatDateTimeIST(c.at)}{c.by ? ` · ${c.by}` : ''} · {c.reason}</p>
                {c.fields.map((f) => (
                  <p key={f.label} className="break-words">{f.label}: <span className="text-gray-500 line-through">{f.from || 'empty'}</span> → {f.to || 'empty'}</p>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function EditWindow({ orderId, orderNumber, onClose }: { orderId: string; orderNumber: string; onClose: () => void }) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 id={titleId} className="text-lg font-bold text-gray-900">Edit order {orderNumber}</h3>
          <button type="button" autoFocus onClick={onClose} aria-label="Close" className="text-gray-500 hover:text-gray-800"><X className="h-5 w-5" /></button>
        </div>
        <EditOrder orderId={orderId} onClose={onClose} />
      </div>
    </div>
  );
}

/** The pencil beside the copy and pin buttons on a row. */
export default function EditOrderButton({ orderId, orderNumber }: { orderId: string; orderNumber: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Edit order ${orderNumber}`} title="Edit this order"
        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900">
        <Pencil className="h-4 w-4" aria-hidden="true" /> Edit
      </button>
      {open && <EditWindow orderId={orderId} orderNumber={orderNumber} onClose={() => setOpen(false)} />}
    </>
  );
}
