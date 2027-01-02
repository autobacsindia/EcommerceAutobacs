import cron from 'node-cron';
import crypto from 'crypto';
import { getRedisClient } from './redisClient.js';
import importJobRepository from '../repositories/importJobRepository.js';
import { runWordPressSync } from './wordpressSyncService.js';
import { expireEndedSales } from './productSaleService.js';
import { expireStaleQuotations } from './salesQuotationService.js';
import { runFrequentSweeps, runDailySweeps } from './leadSweepService.js';
import { runScheduledMetaLeadSync } from './metaLeadSync.js';
import { runScheduledSheetWrite } from './metaLeadSheetWriter.js';
import { runDeadlineSweep } from './metaLeadDeadlineService.js';
import { runCalendarReminders } from './salesCalendar/reminders.js';
import { runCompanyNotices, runCompanyReminders } from './companyCalendar/notices.js';
import { runLeadAutoAssignSweep } from './leadAutoAssign/index.js';
import { runSalesNudges } from './gtmSales/nudges.js';
import { reconcileStuckPayments, reconcileSalesLinks } from './paymentReconciliationService.js';
import { sweepPayLater } from './payLaterService.js';
import { sweepPreOrders } from './preOrderStaffService.js';
import { closeUnpaidOnOrders } from './onOrderService.js';
import { recheckRefunds as recheckPreOrderRefunds } from './preOrderRefundService.js';
import { sweepOpenRefunds } from './refundSweepService.js';
import { recomputeSalesScores } from './salesScoreService.js';
import { checkInboundLiveness, sweepSlaBreaches, requeueStuckInbound } from './supportHealthService.js';
import { getNotificationsQueue, enqueueVariantGeneration, variantJobId } from '../queue/queues.js';
import { findOriginalsMissingVariants } from './storage/variantSweep.js';
import { storageProvider } from '../config/storage.js';
import { sweepStuckConversions } from './reelConvertService.js';
import { reelConversionEnabled } from '../config/reels.js';
import { postStuckDigests } from './chatStuckDigest.js';
import { sweepCalls } from './chatCallService.js';
import { sendOverdueReport } from './overdueReportService.js';
import { runDailyReminders, reminderCron } from './projectReminderService.js';
import { remindOverdue as remindOverdueSupplierBills } from './supplierBillService.js';
import { postEtaReminders } from './parcelEtaReminders.js';
import { runSweep as runIncentiveSweep } from './incentives/ledgerService.js';
import { closePreviousMonth as closeIncentiveMonth } from './incentives/monthService.js';
import { runFollowUpSweep } from './followUp/sweep.js';
import { runSoupSweep } from './hotSoup/sweep.js';
import { runSoupSummary } from './hotSoup/summary.js';
import { loadHotSoupConfig, summaryMinute } from '../config/hotSoup.js';
import { runCustomerProgressSweep } from './orderProgressService.js';
import { loadCustomerProgressConfig } from '../config/customerProgress.js';
import { loadFollowUpConfig, DEFAULT_OFFICE } from '../config/followUp.js';
import { isOfficeTime } from './followUp/officeClock.js';
import { isStepAfterOpening } from '../config/officeHours.js';
import { updateWeeklyVisitors, weeklyVisitorsEnabled } from './presence/weeklyVisitors.js';
import { closeVisits } from './journey/closeVisits.js';
import { saveDays } from './journey/reportService.js';
import { runTaskAlertSweep } from './taskAlertService.js';
import { loadTaskAlertConfig } from '../config/taskAlerts.js';

// Delete the lock only if it still holds our token. Returns 1 when released.
const RELEASE_IF_OWNER = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

class CronService {
  constructor() {
    this.scheduledTasks = [];

    this.redis = getRedisClient();
  }

  /**
   * Run fn inside a Redis distributed lock.
   * - If the lock is already held by another instance, logs and returns immediately.
   * - Releases the lock in a finally block so a crash cannot permanently block future runs.
   * - Releases ONLY its own lock: the value is a random token and the release is a
   *   compare-and-delete. A run that outlives its TTL (say the 3-hour WordPress
   *   sync) used to DEL whatever was there — the other replica's fresh lock — so
   *   a third run could start beside the second (audit 2026-12-21).
   * - Falls back to running fn directly when Redis is unavailable (single-instance safe).
   */
  async withDistributedLock(lockKey, ttlSeconds, fn) {
    if (!this.redis) {
      return fn();
    }

    const token = crypto.randomUUID();
    const acquired = await this.redis.set(lockKey, token, 'NX', 'EX', ttlSeconds).catch(() => null);
    if (!acquired) {
      console.log(`[CronService] Lock '${lockKey}' held by another instance — skipping this run`);
      return;
    }

    try {
      return await fn();
    } finally {
      await this.redis
        .eval(RELEASE_IF_OWNER, 1, lockKey, token)
        .then((released) => {
          if (!released) {
            console.warn(`[CronService] Lock '${lockKey}' expired before the run finished (TTL ${ttlSeconds}s) — left the current holder's lock alone`);
          }
        })
        .catch((err) => console.warn(`[CronService] Failed to release lock '${lockKey}':`, err.message));
    }
  }

  /**
   * Initialize all cron jobs
   */
  initializeCronJobs() {
    if (process.env.NODE_ENV !== 'test') {
      console.log('Initializing cron jobs...');
    }

    this.scheduleWordPressSync();
    this.scheduleSaleExpiry();
    this.scheduleQuotationExpiry();
    this.scheduleLeadSweeps();
    this.scheduleMetaLeadSync();
    this.schedulePaymentReconciliation();
    this.scheduleRefundCheck();
    this.scheduleSalesScoreRefresh();
    this.scheduleSupportHealth();
    this.scheduleCareersMediaRetention();
    this.scheduleAffiliateMaturation();
    this.scheduleVariantSweep();
    this.scheduleReelConversionSweep();
    this.scheduleChatStuckDigest();
    this.scheduleOverdueReport();
    this.scheduleProjectReminders();
    this.scheduleSupplierBillReminders();
    this.scheduleEtaReminders();
    this.schedulePushCleanup();
    this.scheduleIncentives();
    this.scheduleCallSweep();
    this.scheduleJourney();
    this.scheduleWeeklyVisitors();
    this.scheduleFollowUpSweep();
    this.scheduleHotSoup();
    this.scheduleTaskAlerts();
    this.scheduleLeaverTasks();
    this.scheduleLeaverAccess();
    this.scheduleGoogleConnections();
    this.scheduleCustomerProgress();
    import('./hr/attendance/cronJobs.js').then((m) => m.scheduleHrAttendanceJobs(this)).catch((err) => console.error('[CronService] HR attendance jobs NOT scheduled:', err.message));
    import('./hr/leave/cronJobs.js').then((m) => m.scheduleHrLeaveJobs(this)).catch((err) => console.error('[CronService] HR leave grants NOT scheduled:', err.message));
    import('./hr/notify/cronJobs.js').then((m) => m.scheduleHrPushJobs(this)).catch((err) => console.error('[CronService] HR push jobs NOT scheduled:', err.message));
    import('./releaseSlots/trigger.js').then((m) => m.scheduleReleaseSlotTriggers(this)).catch((err) => console.error('[CronService] Release-slot trigger NOT scheduled:', err.message));
    import('./releaseSlots/alertWatcher.js').then((m) => m.scheduleReleaseAlertWatcher(this)).catch((err) => console.error('[CronService] Release alert watcher NOT scheduled:', err.message));
    import('./supplierPortal/cronJobs.js').then((m) => m.schedulePartnerPushJobs(this)).catch((err) => console.error('[CronService] Partner push sweep NOT scheduled:', err.message));

    if (process.env.NODE_ENV !== 'test') {
      console.log('Cron jobs initialized');
    }
  }

  /**
   * Careers media retention sweep — deletes the video answers and CV of
   * applications rejected more than CAREERS_MEDIA_RETENTION_DAYS ago. The
   * application record, decision and admin notes are kept; only the media goes.
   *
   * ── OFF BY DEFAULT, on purpose ──────────────────────────────────────────────
   * This job PERMANENTLY deletes applicants' personal data — Cloudinary backup
   * is not enabled on this account, so there is no restore. A destructive job
   * that switches itself on the moment the code deploys is the wrong default:
   * whoever ships an unrelated change should not silently start erasing PII on a
   * timer they did not know existed. Set CAREERS_MEDIA_RETENTION_ENABLED=true
   * deliberately, after running the script by hand and reading its dry run.
   *
   * The sweep itself is idempotent and safe to re-run: `mediaPurgedAt` marks
   * completed rows, a partial delete leaves the refs intact so the next pass
   * retries, and any application whose retention clock cannot be determined is
   * skipped rather than purged.
   */
  /**
   * Move matured affiliate commissions pending → approved.
   *
   * A CRON rather than an event, because the trigger is the passage of time: nothing
   * happens on day 4 of the return window for something to hook onto. The work is cheap
   * because `post-order-delivered` stamps `maturesAt`, so this is an indexed range scan
   * rather than a walk of every pending row.
   *
   * OFF by default (AFFILIATE_COMMISSION_ENABLED), matching the house convention for
   * anything that moves money — the same reason the careers retention sweep above is
   * opt-in. The distributed lock means several Railway instances cannot each approve the
   * same batch; the compare-and-set inside the sweep means even that could not
   * double-approve a row.
   */
  scheduleAffiliateMaturation() {
    if (String(process.env.AFFILIATE_COMMISSION_ENABLED).toLowerCase() !== 'true') {
      if (process.env.NODE_ENV !== 'test') {
        console.log('[CronService] Affiliate commission maturation DISABLED (set AFFILIATE_COMMISSION_ENABLED=true to enable)');
      }
      return;
    }
    const schedule = process.env.AFFILIATE_MATURATION_CRON || '0 4 * * *'; // 04:00 IST daily
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid AFFILIATE_MATURATION_CRON "${schedule}" — maturation sweep NOT scheduled`);
      return;
    }
    try {
      const task = cron.schedule(schedule, () =>
        this.withDistributedLock('cron:lock:affiliateMaturation', 30 * 60, async () => {
          const { default: affiliateCommissionService } = await import('./affiliateCommissionService.js');
          return affiliateCommissionService.sweepMaturity()
            .then((result) => {
              console.log(`[CronService] Affiliate maturation: approved ${result.approved}, skipped ${result.skipped} of ${result.examined}`);
              return result;
            })
            .catch(err =>
              console.error('[CronService] Affiliate maturation sweep failed:', err.message)
            );
        }),
        { scheduled: true, timezone: process.env.WP_SYNC_TZ || 'Asia/Kolkata' }
      );
      this.scheduledTasks.push({
        name: 'affiliateMaturation',
        task,
        schedule,
        description: 'Approve affiliate commissions whose delivery + return window has closed',
      });
      if (process.env.NODE_ENV !== 'test') {
        console.log(`[CronService] Affiliate commission maturation scheduled: "${schedule}"`);
      }
    } catch (error) {
      console.error('[CronService] Failed to schedule affiliate maturation:', error.message);
    }
  }

  scheduleCareersMediaRetention() {
    if (String(process.env.CAREERS_MEDIA_RETENTION_ENABLED).toLowerCase() !== 'true') {
      if (process.env.NODE_ENV !== 'test') {
        console.log('[CronService] Careers media retention sweep DISABLED (set CAREERS_MEDIA_RETENTION_ENABLED=true to enable)');
      }
      return;
    }
    const schedule = process.env.CAREERS_MEDIA_RETENTION_CRON || '30 3 * * *'; // 03:30 IST daily
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid CAREERS_MEDIA_RETENTION_CRON "${schedule}" — retention sweep NOT scheduled`);
      return;
    }
    try {
      const task = cron.schedule(schedule, () =>
        this.withDistributedLock('cron:lock:careersMediaRetention', 600, async () => {
          const { runCareersMediaRetention } = await import('./careersRetentionRunner.js');
          return runCareersMediaRetention().catch(err =>
            console.error('[CronService] Careers media retention sweep failed:', err.message)
          );
        }),
        { scheduled: true, timezone: process.env.WP_SYNC_TZ || 'Asia/Kolkata' }
      );
      this.scheduledTasks.push({
        name: 'careersMediaRetention',
        task,
        schedule,
        description: 'Delete rejected applicants\' video/CV media past the retention window',
      });
      if (process.env.NODE_ENV !== 'test') {
        console.log(`[CronService] Careers media retention sweep scheduled: "${schedule}"`);
      }
    } catch (error) {
      console.error('[CronService] Failed to schedule careers media retention sweep:', error.message);
    }
  }

  /**
   * Support pipeline health sweep.
   *
   * Three jobs in one pass, all idempotent:
   *   • inbound liveness  — alert if the support pipe has gone silent
   *   • SLA breach sweep  — the net under the BullMQ delayed timers, which live
   *                         in Redis and vanish on a flush
   *   • stuck-inbound requeue — retry emails captured while Redis was down
   *
   * Every 15 minutes by default. Frequent enough that a broken inbound webhook
   * is caught within a quarter hour; cheap enough that it costs nothing when
   * everything is fine (three indexed queries).
   */
  scheduleSupportHealth() {
    const schedule = process.env.SUPPORT_HEALTH_CRON || '*/15 * * * *';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid SUPPORT_HEALTH_CRON "${schedule}" — support health sweep NOT scheduled`);
      return;
    }

    try {
      const task = cron.schedule(schedule, () =>
        this.withDistributedLock('cron:lock:supportHealth', 5 * 60, async () => {
          // Each guarded separately so one failure never suppresses the others —
          // a Postmark outage must not also stop the SLA sweep from running.
          await checkInboundLiveness().catch(err =>
            console.error('[CronService] Inbound liveness check failed:', err.message)
          );
          await sweepSlaBreaches().catch(err =>
            console.error('[CronService] SLA breach sweep failed:', err.message)
          );
          await requeueStuckInbound((name, data) =>
            getNotificationsQueue().add(name, data, {
              attempts: 5,
              backoff: { type: 'exponential', delay: 5000 },
              removeOnComplete: true,
            })
          ).catch(err =>
            console.error('[CronService] Stuck-inbound requeue failed:', err.message)
          );
        }),
        { scheduled: true, timezone: process.env.WP_SYNC_TZ || 'Asia/Kolkata' }
      );

      this.scheduledTasks.push({
        name: 'supportHealth',
        task,
        schedule,
        description: 'Support: inbound liveness, SLA breach sweep, stuck-email requeue',
      });

      if (process.env.NODE_ENV !== 'test') {
        console.log(`[CronService] Support health sweep scheduled: "${schedule}"`);
      }
    } catch (err) {
      console.error('[CronService] Failed to schedule support health sweep:', err.message);
    }
  }

  /**
   * Sweep expired time-boxed sales (Product.saleEndsAt) and normalize their
   * stored prices. Runs every minute by default — pricingService is already
   * exact-to-the-second at read time, so this is purely for index/UI
   * consistency. Lock-guarded so overlapping replicas don't double-run; the
   * underlying sweep is idempotent regardless.
   */
  /**
   * Stamp `expiredAt` on open sales quotations past their "valid until" date
   * (salesQuotationService.expireStaleQuotations). Idempotent and open-only, so a
   * missed or doubled run is harmless; the chase list and hot soup filter on
   * validUntil themselves, so a late stamp never shows a dead quote as live.
   */
  scheduleQuotationExpiry() {
    const schedule = process.env.QUOTATION_EXPIRY_CRON || '7 * * * *'; // hourly, :07
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid QUOTATION_EXPIRY_CRON "${schedule}" — quotation expiry NOT scheduled`);
      return;
    }
    try {
      const task = cron.schedule(schedule, () =>
        this.withDistributedLock('cron:lock:quotationExpiry', 300, () =>
          expireStaleQuotations()
            .then(({ expired }) => {
              if (expired) console.log(`[CronService] Quotation expiry: ${expired} quotation(s) marked expired`);
            })
            .catch(err => console.error('[CronService] Quotation expiry failed:', err.message))
        ),
        { scheduled: true, timezone: 'Asia/Kolkata' }
      );
      this.scheduledTasks.push({ name: 'quotationExpiry', task, schedule, description: 'Mark open sales quotations past validUntil as expired' });
    } catch (error) {
      console.error('[CronService] Failed to schedule quotation expiry:', error.message);
    }
  }

  scheduleSaleExpiry() {
    const schedule = process.env.SALE_EXPIRY_CRON || '* * * * *'; // every minute
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid SALE_EXPIRY_CRON "${schedule}" — sale-expiry sweep NOT scheduled`);
      return;
    }
    try {
      const task = cron.schedule(schedule, () =>
        this.withDistributedLock('cron:lock:saleExpiry', 55, () =>
          expireEndedSales().catch(err =>
            console.error('[CronService] Sale-expiry sweep failed:', err.message)
          )
        ),
        { scheduled: true, timezone: process.env.WP_SYNC_TZ || 'Asia/Kolkata' }
      );
      this.scheduledTasks.push({
        name: 'saleExpiry',
        task,
        schedule,
        description: 'Revert expired time-boxed product sales',
      });
      if (process.env.NODE_ENV !== 'test') {
        console.log(`[CronService] Sale-expiry sweep scheduled: "${schedule}"`);
      }
    } catch (error) {
      console.error('[CronService] Failed to schedule sale-expiry sweep:', error.message);
    }
  }

  /** Sales lead sheet → Meta leads tab. Does nothing until its two settings exist. */
  scheduleMetaLeadSync() {
    const schedule = process.env.META_LEADS_SYNC_CRON || '*/5 * * * *';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid META_LEADS_SYNC_CRON "${schedule}" — Meta leads sync NOT scheduled`);
      return;
    }
    // Read the sheet, then write back anything the panel changed that has not
    // reached it yet (the queue job normally has; this is the safety net).
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:metaLeadSync', 240, async () => {
        await runScheduledMetaLeadSync();
        await runScheduledSheetWrite();
      }),
      { scheduled: true, timezone: process.env.WP_SYNC_TZ || 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'metaLeadSync', task, schedule, description: 'Sales lead Google Sheet <-> Meta leads tab' });

    // Follow-up reminders (10 min before) and overdue escalations. Every minute,
    // lock-guarded; each message is claimed per deadline, so a double run sends once.
    const deadlines = cron.schedule('* * * * *', () =>
      this.withDistributedLock('cron:lock:metaLeadDeadlines', 55, () => runDeadlineSweep()),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'metaLeadDeadlines', task: deadlines, schedule: '* * * * *', description: 'Meta lead follow-up reminders and overdue alerts' });

    // Sales calendar reminders. Every minute, lock-guarded; each one is claimed before it is sent.
    const calendar = cron.schedule('* * * * *', () =>
      this.withDistributedLock('cron:lock:calendarReminders', 55, () => runCalendarReminders()),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'calendarReminders', task: calendar, schedule: '* * * * *', description: 'Sales calendar: event reminders' });

    // Company calendar: notices of changes and reminders. Every minute, lock-guarded; both are claimed before sending.
    const companyCal = cron.schedule('* * * * *', () =>
      this.withDistributedLock('cron:lock:companyCalendar', 55, async () => { await runCompanyNotices(); await runCompanyReminders(); }),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'companyCalendar', task: companyCal, schedule: '* * * * *', description: 'Company calendar: notices and reminders' });

    // New Website + Meta leads to the next salesperson in turn (services/leadAutoAssign).
    // Every minute, lock-guarded; every hand-out is a compare-and-set, so a double run is harmless.
    const autoAssign = cron.schedule('* * * * *', () =>
      this.withDistributedLock('cron:lock:leadAutoAssign', 55, () => runLeadAutoAssignSweep()),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'leadAutoAssign', task: autoAssign, schedule: '* * * * *', description: 'Hand new Website and Meta leads to the next salesperson' });

    // GTM: no sale for 3 workdays, and the month-end countdown (services/gtmSales/nudges.js).
    // Every 15 minutes, in that day's office hours only, lock-guarded; each reminder is claimed, so it goes out once.
    const nudges = cron.schedule('*/15 * * * 1-6', () => (isOfficeTime(new Date(), DEFAULT_OFFICE)
      ? this.withDistributedLock('cron:lock:salesNudges', 600, () => runSalesNudges()) : undefined),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'salesNudges', task: nudges, schedule: '*/15 * * * 1-6', description: 'GTM: no-sale and month-end reminders' });
  }

  /**
   * Schedule the Sales-CRM reconciliation sweeps: a frequent one (abandoned
   * checkouts + stale follow-up flagging) and a daily one (dormant users). Both
   * are lock-guarded so overlapping replicas don't double-run, and idempotent
   * regardless. Schedules are env-tunable; each sweep is best-effort.
   */
  scheduleLeadSweeps() {
    const frequent = process.env.LEAD_SWEEP_CRON || '15 * * * *';       // hourly at :15
    const daily = process.env.LEAD_DORMANT_SWEEP_CRON || '30 3 * * *';  // 03:30 daily
    const tz = process.env.WP_SYNC_TZ || 'Asia/Kolkata';

    if (cron.validate(frequent)) {
      const task = cron.schedule(frequent, () =>
        this.withDistributedLock('cron:lock:leadSweepFrequent', 55, () =>
          runFrequentSweeps().catch(err =>
            console.error('[CronService] Lead frequent sweep failed:', err.message)
          )
        ),
        { scheduled: true, timezone: tz }
      );
      this.scheduledTasks.push({ name: 'leadSweepFrequent', task, schedule: frequent, description: 'CRM: abandoned checkouts + stale follow-ups; releases abandoned checkout holds' });
    } else {
      console.error(`[CronService] Invalid LEAD_SWEEP_CRON "${frequent}" — frequent lead sweep NOT scheduled`);
    }

    if (cron.validate(daily)) {
      const task = cron.schedule(daily, () =>
        this.withDistributedLock('cron:lock:leadSweepDaily', 3600, () =>
          runDailySweeps().catch(err =>
            console.error('[CronService] Lead daily sweep failed:', err.message)
          )
        ),
        { scheduled: true, timezone: tz }
      );
      this.scheduledTasks.push({ name: 'leadSweepDaily', task, schedule: daily, description: 'CRM: dormant-user leads' });
    } else {
      console.error(`[CronService] Invalid LEAD_DORMANT_SWEEP_CRON "${daily}" — daily lead sweep NOT scheduled`);
    }

    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Lead sweeps scheduled: frequent "${frequent}", daily "${daily}"`);
    }
  }

  /**
   * Schedule the payment reconciliation sweep — the safety net for a missed or
   * misconfigured Razorpay webhook. Reconciles orders captured at the gateway but
   * still stuck in `awaiting_payment`, driving them through the same idempotent
   * success path the webhook uses. Lock-guarded so replicas don't double-run;
   * best-effort and idempotent regardless. Skipped when Razorpay isn't configured
   * (e.g. local/dev without keys) so the constructor throw never breaks boot.
   */
  /**
   * Nightly image-variant catch-up: originals the upload-time media job never
   * rendered get handed back to it (see services/storage/variantSweep.js).
   * Off-peak, bounded per night, and the media worker's own low concurrency does
   * the encoding — so it cannot crowd out the API the way a bulk run would.
   * Skipped unless images live on R2 and a queue Redis is configured.
   */
  /**
   * Morning stuck-order digest in team chat (services/chatStuckDigest.js): one
   * post per team listing orders that have waited too long at its step.
   * 09:30 IST, Monday–Saturday (the working week). Read-only over a bounded,
   * indexed scan, and keyed per team per day, so a double run posts once.
   */
  scheduleCallSweep() {
    // Team-chat calls (services/chatCallService.js): end rings nobody answered and
    // calls whose browser went silent. Each instance also times its own rings;
    // this catches the ones an instance was holding when it restarted.
    // Idempotent (conditional updates), lock-guarded so replicas don't overlap.
    const task = cron.schedule('* * * * *', () =>
      this.withDistributedLock('cron:lock:chatCallSweep', 50, () =>
        sweepCalls().catch(err => console.error('[CronService] Call sweep failed:', err.message))
      ),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'chatCallSweep', task, schedule: '* * * * *', description: 'Team chat: end unanswered and abandoned calls' });
  }

  /** The site badge's "visited in the last 7 days", from Google Analytics. Off until GA4_PROPERTY_ID is set. */
  scheduleWeeklyVisitors() {
    if (!weeklyVisitorsEnabled()) return;
    const schedule = '20 * * * *';
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:weeklyVisitors', 300, () =>
        updateWeeklyVisitors().catch(err => console.error('[CronService] Weekly visitors not updated:', err.message))
      ),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'weeklyVisitors', task, schedule, description: 'Site badge: people in the last 7 days, from Google Analytics' });
  }

  /**
   * Customer behaviour: visits quiet for 30 minutes become one record each
   * (services/journey/closeVisits.js). Runs with the switch off too, so visits already
   * under way are finished; with none waiting it is one small Redis read.
   */
  scheduleJourney() {
    const task = cron.schedule('* * * * *', () =>
      this.withDistributedLock('cron:lock:journeyClose', 55, () =>
        closeVisits().catch(err => console.error('[CronService] Closing visits failed:', err.message))
      ),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    const daily = cron.schedule('40 3 * * *', () =>
      this.withDistributedLock('cron:lock:journeyDays', 1800, () =>
        saveDays().catch(err => console.error('[CronService] Saving daily behaviour totals failed:', err.message))
      ),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'journeyDays', task: daily, schedule: '40 3 * * *', description: 'Customer behaviour: save the totals of the last three days' });
    this.scheduledTasks.push({ name: 'journeyClose', task, schedule: '* * * * *', description: 'Customer behaviour: save finished website visits' });
  }

  /**
   * The morning project reminder (services/projectReminderService.js) for
   * everyone on a project: 09:30 IST (PROJECT_REMINDER_HOUR/_MINUTE, or a full
   * PROJECT_REMINDER_CRON). Sundays and holidays are skipped inside the run.
   * Once per person per day by construction — the unique
   * (user, day) row and its pending → sending claim — so the lock only saves a
   * second replica the work; a doubled or restarted run sends nothing more.
   */
  scheduleProjectReminders() {
    const schedule = process.env.PROJECT_REMINDER_CRON || reminderCron();
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid PROJECT_REMINDER_CRON "${schedule}" — project reminders NOT scheduled`);
      return;
    }
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:projectReminders', 15 * 60, () =>
        runDailyReminders()
          .then((r) => console.log(r.quiet
            ? `[CronService] Project reminders ${r.day}: quiet day (Sunday/holiday), none sent`
            : `[CronService] Project reminders ${r.day}: ${r.people} people, ${r.withWork} with work, ${r.sent} notified, ${r.skipped} already saw it, ${r.already} already done, ${r.failed} failed`))
          .catch(err => console.error('[CronService] Project reminders failed:', err.message))
      ),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({
      name: 'projectReminders',
      task,
      schedule,
      description: 'Pop-up + notification: each project person\'s overdue, due and near work',
    });
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Project reminders scheduled: "${schedule}"`);
    }
  }

  /**
   * "We owe suppliers": one team-chat message a day (at office opening, or
   * SUPPLIER_BILL_REMINDER_CRON) listing supplier bills past due and not fully
   * paid. Posted once per day by construction (the chat key is the day), so the
   * lock only saves a second replica the work.
   */
  scheduleSupplierBillReminders() {
    const fixed = process.env.SUPPLIER_BILL_REMINDER_CRON;
    const schedule = fixed || '*/5 * * * 1-6';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid SUPPLIER_BILL_REMINDER_CRON "${schedule}" — supplier bill reminders NOT scheduled`);
      return;
    }
    const task = cron.schedule(schedule, () => (!fixed && !isStepAfterOpening(new Date(), 0) ? undefined :
      this.withDistributedLock('cron:lock:supplierBillReminders', 10 * 60, () =>
        remindOverdueSupplierBills()
          .then((r) => console.log(`[CronService] Supplier bills ${r.day}: ${r.overdue} overdue${r.posted ? ', reminder posted' : ''}`))
          .catch((err) => console.error('[CronService] Supplier bill reminders failed:', err.message))
      )),
      { scheduled: true, timezone: 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({ name: 'supplierBillReminders', task, schedule, description: 'Team chat: supplier bills past due and not fully paid' });
    if (process.env.NODE_ENV !== 'test') console.log(`[CronService] Supplier bill reminders scheduled: "${schedule}"`);
  }

  /**
   * Order follow-up engine (services/followUp/sweep.js): every 5 minutes, office
   * time only (FOLLOWUP_OFFICE_*; holidays from STAFF_HOLIDAYS). FOLLOWUP_MODE
   * off | shadow | live (default shadow: records, sends nothing). Lock-guarded so
   * replicas do not overlap; each ladder level is also claimed per delay row, so
   * even a double run sends once. FOLLOWUP_CRON overrides the schedule.
   *
   * TODO(follow-up piece B): call runCourierSync() from services/courier before
   * the sweep once that export lands — not wired here on purpose.
   */
  scheduleFollowUpSweep() {
    const schedule = process.env.FOLLOWUP_CRON || '*/5 * * * *';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid FOLLOWUP_CRON "${schedule}" — follow-up sweep NOT scheduled`);
      return;
    }
    const task = cron.schedule(schedule, () => {
      const cfg = loadFollowUpConfig();
      if (cfg.mode === 'off' || !isOfficeTime(new Date(), cfg.office)) return undefined;
      return this.withDistributedLock('cron:lock:followUpSweep', 4 * 60 + 30, () =>
        runFollowUpSweep().catch(err =>
          console.error('[CronService] Follow-up sweep failed:', err.message)
        )
      );
    }, { scheduled: true, timezone: 'Asia/Kolkata' });
    this.scheduledTasks.push({
      name: 'followUpSweep',
      task,
      schedule,
      description: 'Order follow-ups: deadlines, reminders and escalations (office time)',
    });
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Follow-up sweep scheduled: "${schedule}" (mode ${loadFollowUpConfig().mode})`);
    }
  }

  /**
   * Hot soup (services/hotSoup/*): every other department's waiting work on the
   * order follow-up ladder, and the end-of-day summary.
   *
   *   sweep    every 5 minutes in office time, 2 minutes after the order sweep
   *            (HOTSOUP_CRON overrides). Own lock: never shares the order
   *            sweep's time budget. HOTSOUP_MODE off | shadow | live (unset →
   *            FOLLOWUP_MODE).
   *   summary  checked every minute; runs once per office day at HOTSOUP_SUMMARY_AT
   *            (default half an hour before closing). Holidays and days off are skipped inside
   *            runSoupSummary; one line per person per day (unique Inbox key),
   *            so a replica or a retry sends nothing twice.
   */
  scheduleHotSoup() {
    const schedule = process.env.HOTSOUP_CRON || '2-59/5 * * * *';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid HOTSOUP_CRON "${schedule}" — hot soup sweep NOT scheduled`);
    } else {
      const task = cron.schedule(schedule, () => {
        const cfg = loadHotSoupConfig();
        if (cfg.mode === 'off' || !isOfficeTime(new Date(), cfg.office)) return undefined;
        return this.withDistributedLock('cron:lock:hotSoupSweep', 4 * 60 + 30, () =>
          runSoupSweep().catch(err => console.error('[CronService] Hot soup sweep failed:', err.message))
        );
      }, { scheduled: true, timezone: 'Asia/Kolkata' });
      this.scheduledTasks.push({ name: 'hotSoupSweep', task, schedule, description: 'Hot soup: every department\'s waiting work on the follow-up ladder (office time)' });
    }
    const summary = cron.schedule('* * * * *', () => {
      const cfg = loadHotSoupConfig();
      if (cfg.mode === 'off' || !cfg.summaryEnabled) return undefined;
      const now = Date.now();
      const ist = new Date(now + 330 * 60000);
      if (ist.getUTCHours() * 60 + ist.getUTCMinutes() !== summaryMinute(cfg, now)) return undefined;
      return this.withDistributedLock('cron:lock:hotSoupSummary', 10 * 60, () =>
        runSoupSummary().catch(err => console.error('[CronService] Hot soup summary failed:', err.message))
      );
    }, { scheduled: true, timezone: 'Asia/Kolkata' });
    this.scheduledTasks.push({ name: 'hotSoupSummary', task: summary, schedule: '* * * * *', description: 'Hot soup: one end-of-day summary per person who holds anything (half an hour before closing, office days)' });
  }

  /**
   * Hourly in the working day: open tasks of people who have left go to whoever takes
   * over (services/staffLeaverTasks.js). LEAVER_TASKS=off stops it.
   */
  scheduleLeaverTasks() {
    const schedule = '12 9-19 * * 1-6';
    const task = cron.schedule(schedule, () => {
      if (process.env.LEAVER_TASKS === 'off') return undefined;
      return this.withDistributedLock('cron:lock:leaverTasks', 10 * 60, () =>
        import('./staffLeaverTasks.js').then((m) => m.releaseLeaverTasks())
          .then((r) => { if (r.moved.length || r.failed) console.log(`[CronService] Leavers' tasks: ${r.moved.length} moved, ${r.failed} failed`); })
          .catch((err) => console.error('[CronService] Leavers\' tasks failed:', err.message))
      );
    }, { scheduled: true, timezone: 'Asia/Kolkata' });
    this.scheduledTasks.push({ name: 'leaverTasks', task, schedule, description: 'Open tasks of people who have left go to their replacement, team head or team' });
  }

  /**
   * Just after midnight, every day: staff access of people whose last day was yesterday
   * ends (services/staffLeaverAccess.js). The later runs only retry. A last day typed
   * wrongly can so be corrected until midnight. LEAVER_ACCESS=off stops it.
   */
  scheduleLeaverAccess() {
    const schedule = '5 0-5 * * *';
    const task = cron.schedule(schedule, () => {
      if (process.env.LEAVER_ACCESS === 'off') return undefined;
      return this.withDistributedLock('cron:lock:leaverAccess', 10 * 60, () =>
        import('./staffLeaverAccess.js').then((m) => m.endLeaversAccess())
          .then((r) => { if (r.removed || r.failed) console.log(`[CronService] Leavers' access: ${r.removed} removed, ${r.failed} failed`); })
          .catch((err) => console.error('[CronService] Leavers\' access failed:', err.message))
      );
    }, { scheduled: true, timezone: 'Asia/Kolkata' });
    this.scheduledTasks.push({ name: 'leaverAccess', task, schedule, description: 'Staff access ends the day after someone\'s last day' });
  }

  /** Every six hours: does each connected department Google account still work? No account connected = nothing to do. */
  scheduleGoogleConnections() {
    const schedule = '40 */6 * * *';
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:googleConnections', 10 * 60, () =>
        import('./googleConnections/health.js').then((m) => m.checkGoogleConnections())
          .then((r) => { if (r.failed) console.warn(`[CronService] Google accounts: ${r.ok} fine, ${r.failed} not`); })
          .catch((err) => console.error('[CronService] Google account check failed:', err.message))
      ), { scheduled: true, timezone: 'Asia/Kolkata' });
    this.scheduledTasks.push({ name: 'googleConnections', task, schedule, description: 'Checks the connected department Google accounts' });
  }

  /**
   * Customer progress updates (services/orderProgressService.js): every 15 minutes,
   * office time only, so a "still on it" note never lands at night. Lock-guarded;
   * each message is keyed on the order too, so a double run sends once.
   * CUSTOMER_PROGRESS_UPDATES=off stops it; CUSTOMER_PROGRESS_CRON overrides the schedule.
   */
  scheduleCustomerProgress() {
    const { cron: schedule } = loadCustomerProgressConfig();
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid CUSTOMER_PROGRESS_CRON "${schedule}" — customer progress updates NOT scheduled`);
      return;
    }
    const task = cron.schedule(schedule, () => {
      const cfg = loadCustomerProgressConfig();
      if (!cfg.enabled || !isOfficeTime(new Date(), cfg.office)) return undefined;
      return this.withDistributedLock('cron:lock:customerProgress', 10 * 60, () =>
        runCustomerProgressSweep({ cfg }).catch(err =>
          console.error('[CronService] Customer progress sweep failed:', err.message)
        )
      );
    }, { scheduled: true, timezone: 'Asia/Kolkata' });
    this.scheduledTasks.push({
      name: 'customerProgress',
      task,
      schedule,
      description: 'Customers: preparing / packed / courier booked, one "still on it" note per slow step, and "on the road" notes after dispatch (office time)',
    });
  }

  /**
   * Task deadline alerts (services/taskAlertService.js): every 5 minutes, office
   * time only. TASK_ALERTS_MODE off | shadow | live (default live — a level more
   * than a day old is claimed silently, so the first run does not fire a burst).
   * Lock-guarded, and each level is claimed on the task, so a double run sends once.
   */
  scheduleTaskAlerts() {
    const schedule = process.env.TASK_ALERTS_CRON || '*/5 * * * *';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid TASK_ALERTS_CRON "${schedule}" — task deadline alerts NOT scheduled`);
      return;
    }
    const task = cron.schedule(schedule, () => {
      const cfg = loadTaskAlertConfig();
      if (cfg.mode === 'off' || !isOfficeTime(new Date(), cfg.office)) return undefined;
      return this.withDistributedLock('cron:lock:taskAlerts', 4 * 60 + 30, () =>
        runTaskAlertSweep().catch(err =>
          console.error('[CronService] Task deadline alerts failed:', err.message)
        )
      );
    }, { scheduled: true, timezone: 'Asia/Kolkata' });
    this.scheduledTasks.push({
      name: 'taskAlerts',
      task,
      schedule,
      description: 'Task deadlines: "X left", late, then heads and admins (office time)',
    });
  }

  scheduleChatStuckDigest() {
    const schedule = process.env.CHAT_DIGEST_CRON || '30 9 * * 1-6';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid CHAT_DIGEST_CRON "${schedule}" — chat digest NOT scheduled`);
      return;
    }
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:chatStuckDigest', 15 * 60, () =>
        postStuckDigests().catch(err =>
          console.error('[CronService] Chat stuck-order digest failed:', err.message)
        )
      ),
      { scheduled: true, timezone: process.env.CHAT_DIGEST_TZ || 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({
      name: 'chatStuckDigest',
      task,
      schedule,
      description: 'Team chat: morning digest of orders stuck at each team\'s step',
    });
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Chat stuck-order digest scheduled: "${schedule}"`);
    }
  }

  /**
   * Morning "Overdue orders" email (services/overdueReportService.js): the whole
   * report to OVERDUE_REPORT_TO (info@), each team's section to its head and
   * members. 09:00 IST Monday–Saturday, before the 09:30 stand-up.
   *
   * Once per day across replicas: the run lock stops two at the same moment, and
   * a per-day marker (kept 36 h) stops a second run later the same day — a
   * restart near 09:00 must not email everyone twice.
   */
  scheduleOverdueReport() {
    const schedule = process.env.OVERDUE_REPORT_CRON || '0 9 * * 1-6';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid OVERDUE_REPORT_CRON "${schedule}" — overdue email NOT scheduled`);
      return;
    }
    const tz = process.env.OVERDUE_REPORT_TZ || 'Asia/Kolkata';
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:overdueReport', 15 * 60, () => this.runOverdueReportOnce()),
      { scheduled: true, timezone: tz }
    );
    this.scheduledTasks.push({
      name: 'overdueReport',
      task,
      schedule,
      description: 'Email: morning overdue-orders report to info@ and each team',
    });
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Overdue-orders email scheduled: "${schedule}"`);
    }
  }

  /**
   * Roav Points (services/incentives/): the ledger sweep every 10 minutes, and the
   * month close at 00:05 IST daily (it locks last month once, on the 1st, and is a
   * no-op after). Both share one lock so a close never runs mid-sweep. Each is
   * idempotent on its own, so a missed or doubled run is harmless.
   * INCENTIVES_ENABLED=false turns both off.
   */
  scheduleIncentives() {
    if (String(process.env.INCENTIVES_ENABLED).toLowerCase() === 'false') {
      if (process.env.NODE_ENV !== 'test') console.log('[CronService] Roav Points DISABLED (INCENTIVES_ENABLED=false)');
      return;
    }
    const tz = 'Asia/Kolkata';
    const sweepSchedule = process.env.INCENTIVES_SWEEP_CRON || '*/10 * * * *';
    const closeSchedule = process.env.INCENTIVES_CLOSE_CRON || '5 0 * * *';
    if (!cron.validate(sweepSchedule) || !cron.validate(closeSchedule)) {
      console.error('[CronService] Invalid INCENTIVES_*_CRON — Roav Points NOT scheduled');
      return;
    }
    const sweep = cron.schedule(sweepSchedule, () =>
      this.withDistributedLock('cron:lock:incentives', 15 * 60, async () => {
        try {
          const r = await runIncentiveSweep();
          if (r.earned || r.reversed || r.failed) console.log(`[CronService] Roav Points sweep: ${JSON.stringify(r)}`);
        } catch (err) {
          console.error('[CronService] Roav Points sweep failed:', err.message);
        }
      }),
      { scheduled: true, timezone: tz }
    );
    const close = cron.schedule(closeSchedule, () =>
      this.withDistributedLock('cron:lock:incentives', 15 * 60, async () => {
        try {
          await runIncentiveSweep(); // last rows in before the snapshot
          const m = await closeIncentiveMonth();
          if (m) console.log(`[CronService] Roav Points month ${m.month} locked for review`);
        } catch (err) {
          console.error('[CronService] Roav Points month close failed:', err.message);
        }
      }),
      { scheduled: true, timezone: tz }
    );
    this.scheduledTasks.push(
      { name: 'incentiveSweep', task: sweep, schedule: sweepSchedule, description: 'Roav Points: ledger from verified payments and returns' },
      { name: 'incentiveClose', task: close, schedule: closeSchedule, description: 'Roav Points: lock last month for review' },
    );
  }

  /** One send per IST day (see scheduleOverdueReport). Never throws. */
  async runOverdueReportOnce(now = Date.now()) {
    const day = new Date(now + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const marker = `cron:done:overdueReport:${day}`;
    try {
      if (this.redis) {
        const first = await this.redis.set(marker, '1', 'NX', 'EX', 36 * 60 * 60).catch(() => 'OK');
        if (!first) {
          console.log(`[CronService] Overdue-orders email already sent for ${day} — skipping`);
          return null;
        }
      }
      const result = await sendOverdueReport(now);
      console.log(`[CronService] Overdue-orders email: total=${result.total} summarySent=${result.summarySent} teams=${JSON.stringify(result.teams)}`);
      return result;
    } catch (err) {
      console.error('[CronService] Overdue-orders email failed:', err.message);
      // Let a later run today try again.
      if (this.redis) await this.redis.del(marker).catch(() => {});
      return null;
    }
  }

  /**
   * Team chat reminders for parcels on (or past) their expected delivery date
   * (services/parcelEtaReminders.js). 09:00 IST Monday–Saturday, like the
   * overdue email. Same once-a-day guard: the run lock stops two replicas at the
   * same moment, a per-day marker stops a second scan later the same day — and
   * each post's own idempotency key would stop a duplicate even without them.
   */
  scheduleEtaReminders() {
    const schedule = process.env.ETA_REMINDER_CRON || '0 9 * * 1-6';
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid ETA_REMINDER_CRON "${schedule}" — delivery-date reminders NOT scheduled`);
      return;
    }
    const tz = process.env.ETA_REMINDER_TZ || 'Asia/Kolkata';
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:etaReminders', 15 * 60, () => this.runEtaRemindersOnce()),
      { scheduled: true, timezone: tz }
    );
    this.scheduledTasks.push({
      name: 'etaReminders',
      task,
      schedule,
      description: 'Team chat: reminders for parcels due (or overdue) on their expected delivery date',
    });
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Delivery-date reminders scheduled: "${schedule}"`);
    }
  }

  /**
   * Pop-up devices nobody has opened the panel on for 60 days (pushService.STALE_DAYS).
   * Harmless to repeat or to run on several instances at once (one deleteMany), and a
   * device still in use re-adds itself when the panel next opens on it.
   */
  schedulePushCleanup() {
    const schedule = process.env.PUSH_CLEANUP_CRON || '20 4 * * *'; // 04:20 IST daily
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid PUSH_CLEANUP_CRON "${schedule}" — pop-up device clean-up NOT scheduled`);
      return;
    }
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:pushCleanup', 10 * 60, () => this.runPushCleanupOnce()),
      { scheduled: true, timezone: process.env.WP_SYNC_TZ || 'Asia/Kolkata' }
    );
    this.scheduledTasks.push({
      name: 'pushCleanup',
      task,
      schedule,
      description: 'Remove pop-up (push) devices not seen for 60 days',
    });
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Pop-up device clean-up scheduled: "${schedule}"`);
    }
  }

  async runPushCleanupOnce(now = Date.now()) {
    const { removeStaleDevices } = await import('./pushService.js');
    const result = await removeStaleDevices(now);
    console.log(`[CronService] Pop-up device clean-up: removed ${result.removed}`);
    // Customer app phones not re-registered for appPushService.STALE_DAYS.
    const appPush = await import('./appPush/appPushService.js');
    const app = await appPush.removeStaleDevices(now);
    console.log(`[CronService] App phone clean-up: removed ${app.removed}`);
    // RV Chats staff phones not re-registered for chatPhonePush.STALE_DAYS.
    const chatPhones = await import('./chatPhonePush.js');
    const chat = await chatPhones.removeStaleDevices(now);
    console.log(`[CronService] Chat phone clean-up: removed ${chat.removed}`);
    // RV Workspace staff phones not re-registered for workspacePush.STALE_DAYS.
    const wsPhones = await import('./workspacePush/index.js');
    const ws = await wsPhones.removeStaleDevices(now);
    console.log(`[CronService] Workspace phone clean-up: removed ${ws.removed}`);
    return { ...result, appRemoved: app.removed, chatRemoved: chat.removed, workspaceRemoved: ws.removed };
  }

  /** One scan per IST day (see scheduleEtaReminders). Never throws. */
  async runEtaRemindersOnce(now = Date.now()) {
    const day = new Date(now + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const marker = `cron:done:etaReminders:${day}`;
    try {
      if (this.redis) {
        const first = await this.redis.set(marker, '1', 'NX', 'EX', 36 * 60 * 60).catch(() => 'OK');
        if (!first) {
          console.log(`[CronService] Delivery-date reminders already sent for ${day} — skipping`);
          return null;
        }
      }
      const result = await postEtaReminders(now);
      console.log(`[CronService] Delivery-date reminders: due=${result.due} posted=${result.posted} failed=${result.failed}${result.missing ? ` no-date=${result.missing} nudged=${result.nudged}` : ""}`);
      // Some did not post: let a later run today post those (the rest are not repeated).
      if (result.failed && this.redis) await this.redis.del(marker).catch(() => {});
      return result;
    } catch (err) {
      console.error('[CronService] Delivery-date reminders failed:', err.message);
      if (this.redis) await this.redis.del(marker).catch(() => {});
      return null;
    }
  }

  /** Reels: re-queue (or give up on) videos stuck in "processing". */
  scheduleReelConversionSweep() {
    if (storageProvider() !== 'r2' || !reelConversionEnabled()) return;
    const schedule = '*/10 * * * *';
    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:reelConversionSweep', 5 * 60, async () => {
        try {
          const res = await sweepStuckConversions();
          if (res.stuck) console.log(`[CronService] Reel conversion sweep: ${res.stuck} stuck, ${res.requeued} re-queued, ${res.failed} given up`);
        } catch (err) {
          console.error('[CronService] Reel conversion sweep failed:', err.message);
        }
      })
    );
    this.scheduledTasks.push({
      name: 'reelConversionSweep',
      task,
      schedule,
      description: 'Reels: re-queue videos stuck in processing, give up after 3 hours',
    });
  }

  scheduleVariantSweep() {
    if (storageProvider() !== 'r2' || (!process.env.REDIS_URL && !process.env.QUEUE_REDIS_URL)) return;
    const schedule = process.env.VARIANT_SWEEP_CRON || '30 21 * * *'; // 21:30 UTC = 03:00 IST
    const limit = Number(process.env.VARIANT_SWEEP_LIMIT) || 300;

    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid VARIANT_SWEEP_CRON "${schedule}" — variant sweep NOT scheduled`);
      return;
    }

    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:variantSweep', 60 * 60, async () => {
        try {
          const { scanned, missingTotal, missing } = await findOriginalsMissingVariants({ limit });
          const day = new Date().toISOString().slice(0, 10);
          // Spread the night's work out: one new job every 3 s on top of the
          // worker's concurrency cap.
          missing.forEach((key, i) => enqueueVariantGeneration(key, { delayMs: i * 3000, jobId: variantJobId(key, 'sweep', day) }));
          console.log(`[CronService] Variant sweep: ${scanned} originals scanned, ${missingTotal} without variants, ${missing.length} queued`);
        } catch (err) {
          console.error('[CronService] Variant sweep failed:', err.message);
        }
      })
    );
    this.scheduledTasks.push({
      name: 'variantSweep',
      task,
      schedule,
      description: 'Images: render variants for any originals the upload-time job missed',
    });
  }

  /**
   * Nightly recompute of Product.salesScore — the commercial signal in search
   * ranking. Off-peak by default: it rewrites documents, which drives the change
   * stream that keeps the Atlas index current.
   */
  scheduleSalesScoreRefresh() {
    const schedule = process.env.SALES_SCORE_CRON || '30 2 * * *'; // 02:30 daily

    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid SALES_SCORE_CRON "${schedule}" — sales-score refresh NOT scheduled`);
      return;
    }

    const task = cron.schedule(schedule, () =>
      // Locked like every other job: two instances recomputing at once would do
      // identical work and double the write churn on the change stream.
      this.withDistributedLock('cron:lock:salesScore', 30 * 60, () =>
        recomputeSalesScores()
          .then((r) => console.log(`[CronService] Sales scores refreshed: ${r.scored} scored, ${r.cleared} cleared`))
          .catch((err) => console.error('[CronService] Sales-score refresh failed:', err.message))
      )
    );
    this.scheduledTasks.push({
      name: 'salesScoreRefresh',
      task,
      schedule,
      description: 'Search: recompute time-decayed trailing-sales ranking signal',
    });

    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Sales-score refresh scheduled: "${schedule}"`);
    }
  }

  /**
   * Refunds: ask Razorpay about every unfinished refund, so a refund made by hand in the
   * Razorpay dashboard (or one whose webhook never came) is recorded without anyone
   * pressing "Check Razorpay". Read-only at Razorpay — see refundSweepService.
   */
  scheduleRefundCheck() {
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      if (process.env.NODE_ENV !== 'test') {
        console.log('[CronService] Razorpay not configured — refund check NOT scheduled');
      }
      return;
    }

    const schedule = process.env.REFUND_CHECK_CRON || '7,37 * * * *'; // every 30 min, off the hour

    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid REFUND_CHECK_CRON "${schedule}" — refund check NOT scheduled`);
      return;
    }

    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:refundCheck', 20 * 60, () =>
        sweepOpenRefunds()
          .then((r) => {
            if (r.recorded || r.settled || r.unmatched || r.failed) {
              console.log('[CronService] Refund check:', JSON.stringify(r));
            }
          })
          .catch(err => console.error('[CronService] Refund check failed:', err.message))
      )
    );
    this.scheduledTasks.push({
      name: 'refundCheck',
      task,
      schedule,
      description: 'Refunds: record what Razorpay shows for unfinished refunds',
    });

    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Refund check scheduled: "${schedule}"`);
    }
  }

  schedulePaymentReconciliation() {
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      if (process.env.NODE_ENV !== 'test') {
        console.log('[CronService] Razorpay not configured — payment reconciliation sweep NOT scheduled');
      }
      return;
    }

    const schedule = process.env.PAYMENT_RECONCILE_CRON || '*/10 * * * *'; // every 10 min

    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid PAYMENT_RECONCILE_CRON "${schedule}" — reconciliation sweep NOT scheduled`);
      return;
    }

    const task = cron.schedule(schedule, () =>
      this.withDistributedLock('cron:lock:paymentReconcile', 5 * 60, () =>
        reconcileStuckPayments()
          .catch(err => console.error('[CronService] Payment reconciliation sweep failed:', err.message))
          // GTM payment links (parts + older single links) in the same locked run.
          .then(() => reconcileSalesLinks())
          .catch(err => console.error('[CronService] Sales link reconciliation failed:', err.message))
          // "Ship before payment": missed captures, links after dispatch, overdue chasing.
          .then(() => sweepPayLater())
          .catch(err => console.error('[CronService] Pay-later sweep failed:', err.message))
          // Pre-orders: lost emails, balance reminders, overdue balances waiting for a decision.
          .then(() => sweepPreOrders())
          .then(() => closeUnpaidOnOrders())
          .catch(err => console.error('[CronService] Pre-order sweep failed:', err.message))
          .then(() => recheckPreOrderRefunds())
          .catch(err => console.error('[CronService] Pre-order refund check failed:', err.message))
      )
    );
    this.scheduledTasks.push({
      name: 'paymentReconcile',
      task,
      schedule,
      description: 'Payments: reconcile stuck awaiting_payment orders against Razorpay',
    });

    if (process.env.NODE_ENV !== 'test') {
      console.log(`[CronService] Payment reconciliation scheduled: "${schedule}"`);
    }
  }

  /**
   * Schedule the WordPress → MongoDB sync.
   *
   * TRANSITIONAL: keeps Mongo in step with WordPress while WP is still the place
   * content is edited. Once WP is decommissioned, delete this job + the service.
   *
   * Safety:
   *   • OFF unless WP_SYNC_ENABLED=true — never auto-writes to prod by surprise.
   *   • schedule from WP_SYNC_CRON (default every 6h); timezone Asia/Kolkata.
   *   • runs inside a Redis distributed lock so overlapping replicas don't double-run.
   *   • the sync itself is idempotent + non-destructive (upsert only).
   */
  scheduleWordPressSync() {
    if (process.env.WP_SYNC_ENABLED !== 'true') {
      if (process.env.NODE_ENV !== 'test') {
        console.log('[CronService] WordPress sync cron disabled (set WP_SYNC_ENABLED=true to enable)');
      }
      return;
    }
    const schedule = process.env.WP_SYNC_CRON || '0 */6 * * *'; // every 6 hours
    if (!cron.validate(schedule)) {
      console.error(`[CronService] Invalid WP_SYNC_CRON "${schedule}" — WordPress sync NOT scheduled`);
      return;
    }
    try {
      const task = cron.schedule(schedule, () =>
        this.withDistributedLock('cron:lock:wordpressSync', 3 * 3600, () => this.executeWordPressSync()),
        { scheduled: true, timezone: process.env.WP_SYNC_TZ || 'Asia/Kolkata' }
      );
      this.scheduledTasks.push({
        name: 'wordpressSync',
        task,
        schedule,
        description: 'WordPress → MongoDB sync (transitional)',
      });
      console.log(`[CronService] WordPress sync scheduled: "${schedule}"`);
    } catch (error) {
      console.error('[CronService] Failed to schedule WordPress sync:', error.message);
    }
  }

  /**
   * Run one WordPress → MongoDB sync, tracked as an ImportJob for observability.
   * Returns { success, stats }. Never throws — failures are recorded, not fatal.
   */
  async executeWordPressSync() {
    const jobId = `wp-sync-${Date.now()}`;
    let job = null;
    try {
      job = await importJobRepository.create({ jobId, source: 'scheduled', status: 'running', startedAt: new Date() });
    } catch (err) {
      console.warn('[CronService] Could not create ImportJob record:', err.message);
    }
    console.log(`[CronService] WordPress sync started (job ${jobId})`);
    try {
      const withImages = process.env.WP_SYNC_IMAGES !== 'false';
      const { ok, stats, durationMs } = await runWordPressSync({ dryRun: false, withImages, logger: console });
      if (job) {
        job.status = 'completed';
        job.completedAt = new Date();
        job.totalProducts = stats.products.fetched;
        job.processedProducts = stats.products.inserted + stats.products.updated;
        job.importedProducts = stats.products.inserted + stats.products.updated;
        job.failedProducts = stats.products.failed + stats.categories.failed;
        job.progress = 100;
        if (!ok) job.errorMessage = 'Verification incomplete (un-migrated images remain) — re-run will retry';
        await job.save().catch(() => {});
      }
      console.log(`[CronService] WordPress sync ${ok ? 'completed' : 'completed with warnings'} in ${(durationMs / 1000).toFixed(1)}s`);
      return { success: ok, stats };
    } catch (err) {
      console.error('[CronService] WordPress sync failed:', err.message);
      if (job) {
        job.status = 'failed';
        job.failedAt = new Date();
        job.errorMessage = err.message;
        await job.save().catch(() => {});
      }
      return { success: false, error: err.message };
    }
  }

  /**
   * Stop all scheduled tasks
   */
  shutdown() {
    if (process.env.NODE_ENV !== 'test') {
      console.log('Stopping all cron jobs...');
    }
    this.scheduledTasks.forEach(item => {
      if (item.task) {
        item.task.stop();
      }
    });
    this.scheduledTasks = [];
    if (process.env.NODE_ENV !== 'test') {
      console.log('All cron jobs stopped');
    }
  }

  /**
   * Get all scheduled tasks
   * @returns {Array} List of scheduled tasks
   */
  getScheduledTasks() {
    return this.scheduledTasks;
  }

  /**
   * Cancel a scheduled task
   * @param {String} taskName - Name of the task to cancel
   * @returns {Object} Result of cancellation
   */
  cancelScheduledTask(taskName) {
    try {
      const taskIndex = this.scheduledTasks.findIndex(t => t.name === taskName);
      
      if (taskIndex === -1) {
        return {
          success: false,
          message: 'Task not found'
        };
      }
      
      const task = this.scheduledTasks[taskIndex];
      task.task.stop();
      
      this.scheduledTasks.splice(taskIndex, 1);
      
      return {
        success: true,
        message: 'Task cancelled successfully'
      };
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }
}

export default CronService;