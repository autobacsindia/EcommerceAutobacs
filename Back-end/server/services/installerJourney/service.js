/**
 * The steps of the installer journey after the mark and the installer's details
 * (services/orderInstallerService.js). What may happen when is rules.js; who may do it is
 * STEP_TEAMS there. This file cleans what was typed, keeps the photos, and saves.
 *
 * One save = one compare-and-set on `rev`, so an old screen is refused and never merged.
 * Each form carries its own `requestId`: the same form arriving twice (a double tap, a
 * retry after a lost answer) is answered with the saved record and changes nothing.
 *
 * It never writes the order: payment, dispatch, status and address stay as they are.
 */
import crypto from 'crypto';
import orderInstallerRepository from '../../repositories/orderInstallerRepository.js';
import { INSTALLER_STATUS as S } from '../../models/OrderInstallerRequest.js';
import { istDay } from '../../utils/parcelEta.js';
import { checkAttachments } from '../storage/attachmentCheck.js';
import { storeAll } from '../storage/storeAll.js';
import { deletePrivateAsset, putPrivateAsset, readPrivateAsset } from '../storage/privateUploads.js';
import {
  CHANGED, MAX_NOTE, audit, cleanText, entry, fail, isActive, isFittingDay, isLiveForOperations, loadActive, loadOrder, revOf, textOf, view,
} from '../orderInstallerService.js';
import { tellTeams } from './alerts.js';
import { queueCustomerMessage } from './customerMessage.js';
import { CHECKLIST, MAX_ROUNDS, STEPS, blocked, journeyOf, newRound, pointsTo, undoable } from './rules.js';
import { journeyOn } from './switch.js';
import { mayStep } from './view.js';

const FOLDER = 'installer-checks'; // a PRIVATE prefix (storage/assetScope.js)
const MAX_PHOTOS = 8;
const REQUEST_ID = /^[\w-]{8,64}$/;
const SHIPPED = new Set(['shipped', 'delivered']);

// ── What was typed ─────────────────────────────────────────────────────────

const noteOf = (input) => cleanText(input.note, MAX_NOTE, 'note');
function needNote(input, message) {
  const note = noteOf(input);
  if (!note) throw fail(message, 400);
  return note;
}

function dayOf(raw, { from = null, to = null, early = '', late = '' } = {}) {
  const day = textOf(raw);
  if (!isFittingDay(day)) throw fail('Choose a real date.', 400);
  if (from && day < from) throw fail(early, 400);
  if (to && day > to) throw fail(late, 400);
  return day;
}
const pastDay = (raw, today, from = null, early = '') => dayOf(raw || today, { from, early, to: today, late: 'That date is still to come. Choose today or an earlier day.' });

/** Every line of the checklist answered, or nothing is saved: a blank is not "good". */
function answersFrom(raw) {
  let given = raw;
  if (typeof raw === 'string') {
    try { given = JSON.parse(raw); } catch { given = null; }
  }
  const answers = {};
  for (const { key, label } of CHECKLIST) {
    const a = given && typeof given === 'object' ? given[key] : null;
    if (a !== 'ok' && a !== 'problem') throw fail(`Answer every line of the checklist. Missing: ${label}.`, 400);
    answers[key] = a;
  }
  return answers;
}

/** A check with a problem needs a photo and words; a good one needs a photo, or words saying why there is none. */
function checkFrom(input, ctx) {
  const answers = answersFrom(input.answers);
  const bad = Object.values(answers).includes('problem');
  const note = noteOf(input);
  if (bad && !note) throw fail('Write what is wrong with the product.', 400);
  if (bad && !ctx.files.length) throw fail('Add at least one photo of the problem.', 400);
  if (!bad && !ctx.files.length && !note) throw fail('Add a photo of the product, or write why there is none.', 400);
  return { ...ctx.sign(note), answers, photos: ctx.photos };
}
const isBad = (c) => Object.values(c.answers || {}).includes('problem');
const words = (c) => [CHECKLIST.filter(({ key }) => c.answers?.[key] === 'problem').map(({ wrong }) => wrong).join(', '), c.note].filter(Boolean).join(' · ');

// ── The steps ──────────────────────────────────────────────────────────────
// Each answers { journey?, set?, action, note } — what changes — or throws in plain words.

const withDay = (r, date) => (r.installer ? { installer: { ...r.installer, date } } : {});

const DO = {
  customer({ r, j, input, sign, today }) {
    const date = dayOf(input.date, { from: today, early: 'That day has passed. Choose today or a later day.' });
    const next = { ...j, customer: { ...sign(noteOf(input)), date }, ask: null };
    const moved = j.customer && j.customer.date !== date;
    // Another day needs the installer's yes again; the same day keeps it.
    if (moved || !j.customer) next.agreed = null;
    return {
      journey: next, set: next.agreed ? {} : withDay(r, ''), action: moved ? 'customer_changed' : 'customer',
      note: [moved ? `${j.customer.date} → ${date}` : date, noteOf(input)].filter(Boolean).join(' · '),
    };
  },
  ask({ r, j, input, sign }) {
    const note = needNote(input, 'Write why another date is needed, so GTM can tell the customer.');
    return { journey: { ...j, customer: null, agreed: null, ask: sign(note) }, set: withDay(r, ''), action: 'ask', note: [j.customer.date, note].join(' · ') };
  },
  agree({ r, j, input, sign, today }) {
    const { date } = j.customer;
    // The day on the screen the person said yes to, not one that changed under them.
    if (textOf(input.date) !== date) throw fail(CHANGED, 409);
    if (date < today) throw fail('That date has passed. Ask GTM for another one.', 409);
    return { journey: { ...j, agreed: { ...sign(noteOf(input)), date } }, set: withDay(r, date), action: 'agree', note: [date, noteOf(input)].filter(Boolean).join(' · ') };
  },
  before({ order, r, j, input, sign, files, photos }) {
    if (r.lifeCycle && textOf(input.skipped) === 'true') throw fail('Check the product first, or ask a team head or an admin to let it go without the check.', 403);
    if (textOf(input.skipped) === 'true' || j.arrived) { // already there: only the reason can be written now
      const note = needNote(input, 'Write why the product was not checked before dispatch.');
      return { journey: { ...j, before: { ...sign(note), skipped: true, photos: [] } }, action: 'before_skipped', note };
    }
    const c = { ...checkFrom(input, { files, photos, sign }), late: !r.lifeCycle && SHIPPED.has(order.status) };
    return checked(j, 'before', c, sign);
  },
  release({ j, input, sign }) {
    const note = needNote(input, 'Write why the product may go to the garage now.');
    return { journey: { ...j, release: sign(note) }, action: 'release', note };
  },
  arrived({ j, input, sign, today }) {
    const date = pastDay(input.date, today);
    return { journey: { ...j, arrived: { ...sign(noteOf(input)), date } }, action: 'arrived', note: [date, noteOf(input)].filter(Boolean).join(' · ') };
  },
  after({ j, input, sign, files, photos }) {
    return checked(j, 'after', checkFrom(input, { files, photos, sign }), sign);
  },
  problem({ j, input, sign, files, photos }) {
    const note = needNote(input, 'Write what is wrong.');
    if (!files.length) throw fail('Add at least one photo of the problem.', 400);
    return { journey: { ...j, problem: { ...sign(note), source: 'later', points: pointsTo('later', j), photos, closed: null } }, action: 'problem', note };
  },
  resolve({ r, j, input, sign, now }) {
    const how = textOf(input.how);
    if (!['replaced', 'fine'].includes(how)) throw fail('Choose how the problem was settled.', 400);
    const note = needNote(input, 'Write what was decided, and with whom.');
    const closed = { ...j, problem: { ...j.problem, closed: { ...sign(note), how } } };
    if (how === 'fine') return { journey: closed, action: 'resolved_fine', note };
    const fresh = newRound(closed, r, 'replaced', now);
    // Already fitted: the replacement has to be fitted too, on a new day.
    const again = j.fitted ? { fitted: null, customer: null, agreed: null } : {};
    return {
      journey: { ...fresh, ...again }, set: j.fitted ? { status: S.FOUND, ...withDay(r, '') } : {}, action: 'resolved_replaced', note,
    };
  },
  fitted({ j, input, sign, today }) {
    const date = pastDay(input.date, today, j.arrived.date, 'The product reached the installer after that day. Check the date.');
    return { journey: { ...j, fitted: { ...sign(noteOf(input)), date } }, set: { status: S.DONE }, action: 'fitted', note: [date, noteOf(input)].filter(Boolean).join(' · ') };
  },
  handover({ j, input, sign, today }) {
    const date = pastDay(input.date, today, j.fitted.date, 'The installation was completed after that day. Check the date.');
    return { journey: { ...j, handover: { ...sign(noteOf(input)), date } }, action: 'handover', note: [date, noteOf(input)].filter(Boolean).join(' · ') };
  },
  undo({ j, input }) {
    const what = undoable(j);
    if (textOf(input.what) !== what) throw fail(CHANGED, 409);
    const note = needNote(input, 'Write why this is being taken back.');
    return { journey: { ...j, [what]: null }, set: what === 'fitted' ? { status: S.FOUND } : {}, action: `undo_${what}`, note };
  },
};

/** Save a check; anything wrong opens the problem that holds the installation. */
function checked(j, key, c, sign) {
  const next = { ...j, [key]: c };
  if (!isBad(c)) return { journey: next, action: key, note: c.note };
  next.problem = { ...sign(words(c).slice(0, MAX_NOTE)), source: key, points: pointsTo(key, next), photos: c.photos, closed: null };
  return { journey: next, action: `${key}_bad`, note: words(c) };
}

// ── Photos ─────────────────────────────────────────────────────────────────

const resourceType = (ref) => (ref.contentType === 'application/pdf' ? 'raw' : 'image');
const removePhoto = (ref) => deletePrivateAsset({ publicId: ref.publicId, resourceType: resourceType(ref), provider: ref.provider });

const keepPhotos = (checkedFiles, orderId) => storeAll(checkedFiles, async ({ file, contentType, ext, name }) => {
  const ref = await putPrivateAsset({
    buffer: file.buffer, folder: FOLDER, basename: `check-${orderId}-${crypto.randomBytes(8).toString('hex')}.${ext}`, contentType, cloudinaryPrivate: true,
  });
  return { publicId: ref.publicId, provider: ref.provider, url: ref.url || undefined, contentType, name };
}, removePhoto);

async function fetchBuffer(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Photo fetch failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** One photo, for anyone who may see this record — never a public link. */
export async function getPhoto(actor, orderId, photoId) {
  const order = await loadOrder(actor, orderId);
  const j = journeyOf(await orderInstallerRepository.findByOrder(order._id));
  const all = [j, ...(j.rounds || [])].flatMap((x) => [x.before, x.after, x.problem]).flatMap((x) => x?.photos || []);
  const ref = all.find((p) => String(p._id) === String(photoId));
  if (!ref) throw fail('Photo not found.', 404);
  return { buffer: await readPrivateAsset(ref, fetchBuffer), contentType: ref.contentType || 'image/jpeg', name: ref.name || '' };
}

// ── Saving ─────────────────────────────────────────────────────────────────

const WITH_PHOTOS = new Set(['before', 'after', 'problem']);

export async function takeStep(actor, orderId, step, input = {}, files = [], req = null) {
  if (!STEPS.includes(step)) throw fail('Unknown step.', 404);
  const { order, current } = await loadActive(actor, orderId);
  if (!await journeyOn(current)) throw fail('The installer journey is not switched on yet.', 409);
  if (!mayStep(actor, step, current)) throw fail('This step belongs to another team.', 403);
  const requestId = textOf(input.requestId);
  if (!REQUEST_ID.test(requestId)) throw fail('Please reload the page and try again.', 400);
  const saved = (r) => isActive(r) && journeyOf(r).lastRequest === requestId;
  if (saved(current)) return view(actor, order, current);
  if (current.rev !== revOf(input.rev)) throw fail(CHANGED, 409);
  if (!isLiveForOperations(order)) throw fail('This order is not paid yet, or it was cancelled or returned.', 409);
  const j = journeyOf(current);
  const why = blocked(step, current);
  if (why) throw fail(why, 409);

  const now = new Date();
  const sign = (note = '') => ({ at: now, by: actor._id, byName: actor.name || '', note });
  const checkedFiles = WITH_PHOTOS.has(step) ? checkAttachments(files, { allowPdf: false, max: MAX_PHOTOS, noun: 'photo' }) : [];
  const run = (photos) => DO[step]({ order, r: current, j, input, sign, now, today: istDay(now), files: checkedFiles, photos });
  run([]); // everything typed is checked before a single photo is stored
  const photos = checkedFiles.length ? await keepPhotos(checkedFiles, order._id) : [];
  const { journey, set = {}, action, note } = run(photos);

  let after = null;
  try {
    after = await orderInstallerRepository.update(order._id, current.rev, {
      ...set, updatedByName: actor.name || '',
      journey: { ...journey, rounds: (journey.rounds || []).slice(-MAX_ROUNDS), lastRequest: requestId },
    }, entry(actor, action, note));
  } finally {
    if (!after) await Promise.all(photos.map((p) => removePhoto(p).catch(() => {})));
  }
  if (!after) {
    const latest = await orderInstallerRepository.findByOrder(order._id);
    if (saved(latest)) return view(actor, order, latest);
    throw fail(CHANGED, 409);
  }
  audit(req, order, action, { status: after.status });
  void tellTeams({ actor, order, before: current, after, live: true });
  void queueCustomerMessage(order._id, current, after);
  return view(actor, order, after);
}
