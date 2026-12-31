/**
 * The hours customers are told: 10 AM to 6 PM until 31 December 2026, 9 AM to 5 PM from
 * 1 January 2027 (owner, 2026-12-31). The server is not restarted at midnight, so every
 * text must look the hours up when it is written.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SUPPORT_HOURS, supportHoursAt } from '../config/supportPolicy.js';
import { isWithinSupportHours, supportHoursText } from '../config/supportHours.js';
import { hoursText, instagramPersona, personaFor, storeFacts } from '../config/rexaPersona.js';
import { backText, teamDayLines } from '../config/teamDays.js';
import { addBusinessHours, businessMinutesBetween } from '../utils/businessHours.js';
import { webSystemBlocks } from '../services/rexaWeb/persona.js';
import { firstReplySystem } from '../services/rexa/firstReplyService.js';
import { systemBlocks } from '../services/rexa/replyService.js';
import { instagramChannel } from '../services/instagram/dmChannel.js';
import { AFTER_HOURS_LINES } from '../services/supportEmailService.js';
import { setCompanyDays } from '../config/companyHolidays.js';

const ist = (t) => new Date(`${t}:00+05:30`);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OLD = '10 AM to 6 PM';
const NEW = '9 AM to 5 PM';
const dec = ist('2026-12-31T23:59');
const jan = ist('2027-01-01T00:00');

afterEach(() => setCompanyDays({}));

it('changes at midnight in India', () => {
  expect(supportHoursAt(dec)).toMatchObject({ startHour: 10, endHour: 18 });
  expect(supportHoursAt(jan)).toMatchObject({ startHour: 9, endHour: 17 });
  expect([hoursText(dec), hoursText(jan)]).toEqual([`Monday to Saturday, ${OLD} (India time)`, `Monday to Saturday, ${NEW} (India time)`]);
  expect([supportHoursText(dec), supportHoursText(jan)]).toEqual(['10 am to 6 pm India time, six days a week', '9 am to 5 pm India time, six days a week']);
});

it('open and closed follow the hours of the day', () => {
  expect(isWithinSupportHours(ist('2026-12-31T09:30'))).toBe(false);
  expect(isWithinSupportHours(ist('2026-12-31T17:30'))).toBe(true);
  expect(isWithinSupportHours(ist('2027-01-02T09:00'))).toBe(true);
  expect(isWithinSupportHours(ist('2027-01-02T16:59'))).toBe(true);
  expect(isWithinSupportHours(ist('2027-01-02T17:00'))).toBe(false);
});

it('answer deadlines count each day by its own hours', () => {
  setCompanyDays({ holidays: [{ date: '2027-01-01', name: 'New Year' }] });
  const holidays = ['2027-01-01'];
  // One hour left on 31 December (17:00 to 18:00), then one on 2 January (from 09:00).
  expect(addBusinessHours(ist('2026-12-31T17:00'), 2, holidays)).toEqual(ist('2027-01-02T10:00'));
  expect(businessMinutesBetween(ist('2026-12-31T09:00'), ist('2027-01-02T18:00'), holidays)).toBe(16 * 60);
});

describe('what the AI is told and says', () => {
  const texts = (now) => ({
    website: webSystemBlocks({ signedIn: false, now })[0].text,
    brian: webSystemBlocks({ persona: 'brian', signedIn: false, now })[0].text,
    whatsapp: systemBlocks({ assistantName: 'Rexa', style: 'salesman' }, { teamOpen: false, now }).map((b) => b.text).join('\n'),
    whatsappFirst: firstReplySystem({ teamOpen: false, now }).map((b) => b.text).join('\n'),
    instagram: instagramChannel.systemBlocks({ assistantName: 'Rexa', style: 'salesman' }, { teamOpen: false, now }).map((b) => b.text).join('\n'),
    facts: storeFacts(now), persona: personaFor('Rexa', 'salesman', now), instagramPersona: instagramPersona(now),
  });
  it('no old hours after midnight, in one running server', () => {
    for (const [name, text] of Object.entries(texts(dec))) expect([name, text.includes(OLD), text.includes(NEW)]).toEqual([name, true, false]);
    for (const [name, text] of Object.entries(texts(jan))) expect([name, text.includes(OLD), text.includes(NEW)]).toEqual([name, false, true]);
  });
  it('on the last evening, "when we are back" already gives the new hours', () => {
    const night = ist('2026-12-31T22:30');
    expect(backText(night)).toBe(`Monday to Saturday, ${NEW} (India time)`);
    expect(AFTER_HOURS_LINES.body(night)).toContain('We work 9 am to 5 pm India time');
    setCompanyDays({ holidays: [{ date: '2027-01-01', name: 'New Year' }] });
    expect(backText(night)).toMatch(/^after the holiday, on Saturday,? 2 January from 9 AM$/);
    expect(teamDayLines(false, night).join('\n')).toMatch(/2 January from 9 AM/);
  });
});

it('the website and both apps show the same hours as the server', () => {
  for (const file of ['Front-end/web/src/lib/supportHours.ts', 'Mobile/roavion/src/account/supportHours.ts', 'Mobile/rv-workspace/src/lib/supportHours.ts']) {
    const rows = [...fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/from: '([\d-]+)', startHour: (\d+), endHour: (\d+)/g)]
      .map(([, from, s, e]) => ({ from, startHour: Number(s), endHour: Number(e) }));
    expect([file, rows]).toEqual([file, SUPPORT_HOURS.map((h) => ({ ...h }))]);
  }
});
