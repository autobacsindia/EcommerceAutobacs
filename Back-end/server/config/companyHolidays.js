/**
 * The company's days off and home days, held in memory so that every office clock (the AI's
 * replies, follow-up deadlines, lead alerts, ticket times) can ask without a database read.
 *
 * The list itself is HR's (models/hr/HrHoliday.js). services/hr/companyDays.js copies it here at
 * startup, after every change HR makes, and every few minutes for the other servers. Until the
 * first copy it is empty, and only Sundays and the env lists are days off, as before.
 * Whole-company days only: a holiday for one work site does not close the company.
 */
let holidays = new Map(); // 'YYYY-MM-DD' → name
let homeDays = new Map();

const byDate = (rows) => {
  const out = new Map();
  for (const { date, name } of rows) out.set(date, out.has(date) ? `${out.get(date)} and ${name}` : name);
  return out;
};

/** @param {{ holidays: {date, name}[], homeDays: {date, name}[] }} days */
export function setCompanyDays(days = {}) {
  holidays = byDate(days.holidays || []);
  homeDays = byDate(days.homeDays || []);
}

export const holidayDates = () => holidays.keys();
export const isCompanyHoliday = (ymd) => holidays.has(ymd);
export const holidayName = (ymd) => holidays.get(ymd) || '';
export const isCompanyHomeDay = (ymd) => homeDays.has(ymd) && !holidays.has(ymd);
