/**
 * Pure-function tests for the credit-outage re-send script. Importing the script
 * does not connect to Redis or MongoDB: main() only runs on direct invocation.
 */
import {
  parseArgs,
  classifyFailedJobs,
  RESENDABLE_JOBS,
} from '../../../scripts/resend-credit-outage-emails.js';

const since = new Date('2026-12-09T18:00:00Z');
const until = new Date('2026-12-10T12:00:00Z');
const at = (iso) => new Date(iso).getTime();
const CREDIT = 'ZeptoMail send failed: TM_5001 Resource Limit Exhausted.: Credit exhausted';

describe('parseArgs', () => {
  it('is a dry run by default', () => {
    const opts = parseArgs([]);
    expect(opts.apply).toBe(false);
    expect(opts.skipQueue).toBe(false);
    expect(opts.since.toISOString()).toBe('2026-12-09T18:00:00.000Z');
  });

  it('reads --apply, --since and --until', () => {
    const opts = parseArgs(['--apply', '--since=2026-12-09T20:00:00Z', '--until=2026-12-10T06:00:00Z']);
    expect(opts.apply).toBe(true);
    expect(opts.since.toISOString()).toBe('2026-12-09T20:00:00.000Z');
    expect(opts.until.toISOString()).toBe('2026-12-10T06:00:00.000Z');
  });

  it('rejects bad or reversed dates', () => {
    expect(() => parseArgs(['--since=nope'])).toThrow(/valid ISO dates/);
    expect(() => parseArgs(['--since=2026-12-10T00:00:00Z', '--until=2026-12-09T00:00:00Z'])).toThrow();
  });

  it('refuses --apply together with --skip-queue', () => {
    expect(() => parseArgs(['--apply', '--skip-queue'])).toThrow(/needs the queue/);
    expect(parseArgs(['--skip-queue']).skipQueue).toBe(true);
  });
});

describe('classifyFailedJobs', () => {
  const job = (over) => ({
    id: '1',
    name: 'send-review-request',
    failedReason: CREDIT,
    finishedOn: at('2026-12-10T05:14:00Z'),
    data: { orderId: 'order-1', email: 'someone@example.com' },
    ...over,
  });

  it('marks customer order emails that failed for credit as re-sendable', () => {
    const { resend, skip } = classifyFailedJobs([job()], { since, until });
    expect(skip).toEqual([]);
    expect(resend).toEqual([
      { id: '1', name: 'send-review-request', orderId: 'order-1', failedAt: '2026-12-10T05:14:00.000Z' },
    ]);
  });

  it('never puts an email address in the output', () => {
    const { resend } = classifyFailedJobs([job()], { since, until });
    expect(JSON.stringify(resend)).not.toContain('@');
  });

  it('reports internal jobs without re-sending them', () => {
    const { resend, skip } = classifyFailedJobs([job({ id: '2', name: 'pay-later-overdue-alert' })], { since, until });
    expect(resend).toEqual([]);
    expect(skip.map((r) => r.id)).toEqual(['2']);
  });

  it('ignores jobs outside the window and jobs that failed for another reason', () => {
    const jobs = [
      job({ id: 'early', finishedOn: at('2026-12-09T10:00:00Z') }),
      job({ id: 'late', finishedOn: at('2026-12-10T13:00:00Z') }),
      job({ id: 'other', failedReason: 'Order not found' }),
      job({ id: 'notime', finishedOn: undefined, processedOn: undefined, timestamp: undefined }),
    ];
    expect(classifyFailedJobs(jobs, { since, until })).toEqual({ resend: [], skip: [] });
  });

  it('matches the credit error by message as well as by code', () => {
    const { resend } = classifyFailedJobs([job({ failedReason: 'credit exhausted' })], { since, until });
    expect(resend).toHaveLength(1);
  });

  it('only lists customer-facing jobs as re-sendable (no login links or resets)', () => {
    for (const name of RESENDABLE_JOBS) {
      expect(name).not.toMatch(/magic|login|reset|verif/i);
    }
  });
});
