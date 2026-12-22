/**
 * "Ask for a review on WhatsApp" on a delivered order (sales team and admin).
 * It sends a REAL message to the customer, once per order, so it asks first and
 * says "sent" only after the server does.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, gtmApi } from '../api';
import { useAccess } from '../auth/session';
import { formatWhen } from '../lib/dates';
import { sentLine, sentOf } from '../lib/reviewWhatsApp';
import { SALES_INBOX_KEY } from '../chats/keys';
import { colors, spacing } from '../theme';
import { Card, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';

export function ReviewWhatsApp({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const allowed = useAccess().salesInbox;
  const key = ['review-whatsapp', orderId];
  const status = useQuery({ queryKey: key, queryFn: () => gtmApi.reviewWhatsApp(orderId), enabled: allowed && !!orderId, retry: false });
  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => gtmApi.sendReviewWhatsApp(orderId),
    // It also counts as an ask on the Reviews tab. After a dropped connection this re-read says whether it went.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: SALES_INBOX_KEY })]),
  });
  const s = status.data;
  if (!allowed || !s?.delivered) return null;
  const sent = sentOf(s, send.data);
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Ask for a review on WhatsApp</T>
      {sent ? (
        <T kind="small" style={{ color: sent.status === 'failed' ? colors.bad : colors.green }}>{sentLine(sent, formatWhen)}</T>
      ) : (
        <>
          <T kind="small">
            Sends the customer one WhatsApp message with a link to review what they bought{s.googleIncluded ? ', and a link to review us on Google' : ''}. It can be sent once per order.
          </T>
          <ConfirmButton label="Send review request" icon="logo-whatsapp" question="Send the review request to the customer on WhatsApp now?" confirmLabel="Yes, send it"
            disabled={!!s.blocked} loading={send.isPending} onConfirm={() => send.mutate()} />
          {s.blocked ? <T kind="small" style={{ color: colors.warn }}>{s.blocked}</T> : null}
        </>
      )}
      {send.data && send.data.outcome !== 'sent' ? (
        <T kind="small" style={send.data.outcome === 'not_sent' ? { color: colors.bad } : undefined}>{send.data.message}</T>
      ) : null}
      {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
    </Card>
  );
}
