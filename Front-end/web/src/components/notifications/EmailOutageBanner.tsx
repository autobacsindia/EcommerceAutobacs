'use client';

/**
 * "Emails are not sending" — shown at the top of every admin page while ZeptoMail
 * is refusing sends for lack of credit (code TM_5001).
 *
 * On 2026-12-10 the credit ran out and nobody noticed for days: every login link,
 * password reset and order email failed, and the only trace was a log line. The
 * backend sets a flag on the first credit-exhausted send and clears it on the next
 * successful one (services/email/creditAlert.js); this reads that flag.
 *
 * Says nothing when the check itself fails: a broken status call must not cry wolf.
 */
import { useQuery } from '@tanstack/react-query';
import { MailWarning } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { formatDateTimeIST } from '@/lib/datetime';

export interface EmailStatus {
  creditExhausted: boolean;
  since: string | null;
  lastFailureAt: string | null;
}

export const EMAIL_STATUS_KEY = ['admin', 'email-status'] as const;

export default function EmailOutageBanner() {
  const { data } = useQuery({
    queryKey: EMAIL_STATUS_KEY,
    queryFn: () => apiClient.get<EmailStatus>('/customer-messages/email-status'),
    // Cheap call; five minutes is quick enough to notice and to see it clear.
    refetchInterval: 5 * 60 * 1000,
    staleTime: 60 * 1000,
    retry: false,
  });

  if (!data?.creditExhausted) return null;

  return (
    <div role="alert" className="mb-4 flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
      <MailWarning className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-semibold">Emails are not sending: ZeptoMail credit exhausted</p>
        <p className="mt-0.5">
          No customer gets login links, password resets or order emails until credit is added.
          {data.since && <> Failing since {formatDateTimeIST(data.since)}.</>}{' '}
          Fix: sign in at zeptomail.zoho.in → Subscription → buy credits. This message goes away by itself after the next email goes out.
        </p>
      </div>
    </div>
  );
}
