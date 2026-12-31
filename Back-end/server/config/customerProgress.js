/**
 * Customer progress updates — every number in one place (services/orderProgressService.js).
 *
 * The milestones between "order confirmed" and "shipped" (preparing, packed, courier
 * booked) and the one gentle "still on it" note when a step runs long.
 *
 *   CUSTOMER_PROGRESS_UPDATES      on | off (default on). off = no milestone or
 *                                  reassurance message is queued or sent; the order
 *                                  page timeline still shows.
 *   CUSTOMER_REASSURE_OFFICE_DAYS  office days a pre-dispatch step may run with no
 *                                  news before the customer gets ONE "still on it"
 *                                  note for that step (default 2).
 *   CUSTOMER_REASSURE_MAX_AGE_DAYS a step older than this (calendar days) gets no
 *                                  note at all (default 14). Stops the first run
 *                                  after deploy from writing to long-stuck backlog —
 *                                  those need a person, not an automatic email.
 *   CUSTOMER_PREPARING_DELAY_MIN   minutes between the stock decision and the
 *                                  "being prepared" message (default 20). An item
 *                                  shipped within that time skips it: the shipped
 *                                  email already says more.
 *   CUSTOMER_ON_THE_ROAD           on | off (default on). off = no "on the road" email
 *                                  after dispatch; everything above keeps working.
 *                                  CUSTOMER_PROGRESS_UPDATES=off stops it too.
 *   CUSTOMER_ON_THE_ROAD_OFFICE_DAYS  office days a shipped parcel may go quiet before
 *                                  the customer gets a note, and between notes (default 2).
 *   CUSTOMER_ON_THE_ROAD_MAX       notes per parcel, at most (default 3).
 *   CUSTOMER_ON_THE_ROAD_MAX_AGE_DAYS  a parcel shipped longer ago than this (calendar
 *                                  days) gets no note (default 14): it needs a person.
 *   CUSTOMER_NO_EXTRA_PAYMENT      off (default) | a date, YYYY-MM-DD. The "please do not
 *                                  pay the delivery agent" message just before delivery,
 *                                  for parcels shipped on or after that day (India). A
 *                                  date and not "on", so switching it on can never write
 *                                  to parcels already on the road. Anything else = off.
 *                                  CUSTOMER_PROGRESS_UPDATES=off stops it too.
 *   CUSTOMER_PROGRESS_CRON         sweep schedule (default every 15 min); it runs in
 *                                  office time only (the follow-up engine's office
 *                                  hours and STAFF_HOLIDAYS).
 */
import { loadFollowUpConfig, OFFICE_DAY_MIN } from './followUp.js';
import { parseEtaDay } from '../utils/parcelEta.js';

const DEFAULTS = Object.freeze({
  reassureOfficeDays: 2,
  reassureMaxAgeDays: 14,
  preparingDelayMin: 20,
  roadOfficeDays: 2,
  roadMaxPerParcel: 3,
  roadMaxAgeDays: 14,
  cron: '*/15 * * * *',
  // The sweep reads processing orders placed in this many days, newest first,
  // 100 at a time, at most 3000 per run.
  scanWindowDays: 45,
  // Shipped orders are read by the date they were PLACED (the indexed field), so the
  // window leaves room for a slow supplier before the parcel's own age limit applies.
  roadScanWindowDays: 120,
  // A parcel shipped longer ago than this is not read for "do not pay the delivery agent"
  // (a delivery date may be set up to 60 days ahead, utils/parcelEta.js).
  noExtraPaymentMaxAgeDays: 75,
  pageSize: 100,
  maxOrders: 3000,
});

/** One office day in minutes, from the office hours in force. */
const officeDayMinutes = (office) => (office.startMinute == null ? OFFICE_DAY_MIN : Math.max(60, office.endMinute - office.startMinute));

const num = (raw, min, max, fallback) => {
  if (raw == null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

/** The first moment (India) of the start day, or null = switched off. */
export function noExtraPaymentStart(env = process.env) {
  const day = parseEtaDay(env.CUSTOMER_NO_EXTRA_PAYMENT);
  return day ? new Date(`${day}T00:00:00+05:30`) : null;
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ enabled: boolean, reassureAfterMin: number, reassureMaxAgeMs: number,
 *   roadEnabled: boolean, roadAfterMin: number, roadMaxPerParcel: number,
 *   roadMaxAgeMs: number, roadScanWindowMs: number,
 *   noExtraPaymentFrom: Date|null, noExtraPaymentMaxAgeMs: number,
 *   preparingDelayMs: number, cron: string, scanWindowMs: number, pageSize: number,
 *   maxOrders: number, office: object }}
 */
export function loadCustomerProgressConfig(env = process.env) {
  const office = loadFollowUpConfig(env, () => {}).office;
  const enabled = String(env.CUSTOMER_PROGRESS_UPDATES || 'on').trim().toLowerCase() !== 'off';
  const days = num(env.CUSTOMER_REASSURE_OFFICE_DAYS, 1, 10, DEFAULTS.reassureOfficeDays);
  const roadDays = num(env.CUSTOMER_ON_THE_ROAD_OFFICE_DAYS, 1, 10, DEFAULTS.roadOfficeDays);
  return {
    enabled,
    roadEnabled: String(env.CUSTOMER_ON_THE_ROAD || 'on').trim().toLowerCase() !== 'off',
    roadAfterMin: Math.round(roadDays * officeDayMinutes(office)),
    roadMaxPerParcel: Math.floor(num(env.CUSTOMER_ON_THE_ROAD_MAX, 1, 5, DEFAULTS.roadMaxPerParcel)),
    roadMaxAgeMs: num(env.CUSTOMER_ON_THE_ROAD_MAX_AGE_DAYS, 1, 60, DEFAULTS.roadMaxAgeDays) * 24 * 60 * 60 * 1000,
    roadScanWindowMs: DEFAULTS.roadScanWindowDays * 24 * 60 * 60 * 1000,
    noExtraPaymentFrom: enabled ? noExtraPaymentStart(env) : null,
    noExtraPaymentMaxAgeMs: DEFAULTS.noExtraPaymentMaxAgeDays * 24 * 60 * 60 * 1000,
    reassureAfterMin: Math.round(days * officeDayMinutes(office)),
    reassureMaxAgeMs: num(env.CUSTOMER_REASSURE_MAX_AGE_DAYS, 1, 60, DEFAULTS.reassureMaxAgeDays) * 24 * 60 * 60 * 1000,
    preparingDelayMs: num(env.CUSTOMER_PREPARING_DELAY_MIN, 0, 240, DEFAULTS.preparingDelayMin) * 60 * 1000,
    cron: String(env.CUSTOMER_PROGRESS_CRON || '').trim() || DEFAULTS.cron,
    scanWindowMs: DEFAULTS.scanWindowDays * 24 * 60 * 60 * 1000,
    pageSize: DEFAULTS.pageSize,
    maxOrders: DEFAULTS.maxOrders,
    office,
  };
}

export default { loadCustomerProgressConfig };
