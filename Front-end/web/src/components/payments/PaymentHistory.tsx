import { formatDateTimeIST } from '@/lib/datetime';
import type { PaymentEdit, PaymentRequest } from './api';

const ACTION_LABELS: Record<string, string> = {
  // Who acted is shown beside each entry: accounts (who approved) or the admin (who paid).
  submitted: 'Raised', approved: 'Approved', declined: 'Declined',
  on_hold: 'Put on hold', released: 'Hold released', paid: 'Paid', cancelled: 'Cancelled',
  edited: 'Edited', resubmitted: 'Edited and sent again', payment_edited: 'Payment record corrected',
  pay_later: 'Supplier ships now, we pay later', pay_later_undone: '“We pay later” taken back',
};

type Entry = PaymentRequest['history'][number] & { edit?: PaymentEdit };

/** An edit and its history entry are written together, by the same person, moments apart. */
const SAME_EDIT_MS = 5000;

/**
 * Everything that happened to a payment, oldest first. An edit is saved twice by the
 * server — a line in `history` and the old → new values in `edits` — so each pair is
 * shown once, with its values. An edit with no line of its own still gets a place.
 */
export function paymentTimeline(r: Pick<PaymentRequest, 'history' | 'edits'>): Entry[] {
  const time = (at: string) => new Date(at).getTime();
  const left = [...(r.edits ?? [])];
  const rows: Entry[] = r.history.map((h) => {
    if (h.action !== 'edited' && h.action !== 'resubmitted') return h;
    // The reason starts the line's note: that tells an edit from a link change by the same person.
    const i = left.findIndex((e) => e.byName === h.byName && Math.abs(time(e.at) - time(h.at)) <= SAME_EDIT_MS && h.note.startsWith(e.reason.slice(0, 200)));
    return i < 0 ? h : { ...h, edit: left.splice(i, 1)[0] };
  });
  for (const e of left) rows.push({ at: e.at, byName: e.byName, role: e.role, action: 'edited', note: e.reason, edit: e });
  // A stable sort: entries of the same moment keep the order they were saved in.
  return rows.sort((a, b) => time(a.at) - time(b.at));
}

export default function PaymentHistory({ r }: { r: Pick<PaymentRequest, 'history' | 'edits'> }) {
  return (
    <ol className="space-y-2 border-l border-gray-200 pl-4">
      {paymentTimeline(r).map((h, i) => {
        const note = h.edit ? h.edit.reason : h.note;
        return (
          <li key={i} className="text-sm">
            <p className="font-medium text-gray-900">{ACTION_LABELS[h.action] || h.action} <span className="font-normal text-gray-500">· {h.byName}</span></p>
            <p className="text-xs text-gray-500">{formatDateTimeIST(h.at)}</p>
            {note && <p className="text-xs italic text-gray-600">“{note}”</p>}
            {h.edit && h.edit.changes.length > 0 && (
              <ul className="mt-0.5 space-y-0.5 text-xs text-gray-700">
                {h.edit.changes.map((c, j) => (
                  <li key={j} className="break-words">
                    <span className="font-medium">{c.field}:</span> {c.from || '—'} → {c.to || '—'}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}
