/** What emailHandler answers for an address that has no mailbox behind it. */
export const NO_MAILBOX_ERROR = 'Recipient is an internal company account with no mailbox';

// Thrown on purpose to make BullMQ try again shortly.
const PLANNED_RETRY_ERRORS = new Set(['RetryLater', 'InstagramRetryLater']);

/**
 * Should a failed queue attempt go to Sentry? Every failure is still logged.
 *
 * BullMQ emits `failed` for each attempt, so a planned retry is reported only when
 * no attempt is left: that is when a customer really got no reply.
 */
export function shouldReportJobFailure(job, err) {
  if (err?.message?.includes(NO_MAILBOX_ERROR)) return false;
  if (!job || !PLANNED_RETRY_ERRORS.has(err?.name)) return true;
  return job.attemptsMade >= (job.opts?.attempts ?? 1);
}
