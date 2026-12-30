/** What one person sees of the installer journey, and which steps are theirs now. */
import {
  CHECKLIST, POINTS_LABEL, STEPS, STEP_TEAMS, answersOf, blocked, journeyOf, stagesOf, undoable, waiting,
} from './rules.js';

const isAdmin = (u) => u?.role === 'admin';
export const mayStep = (u, step) => isAdmin(u)
  || (u?.role === 'staff' && u.staff?.active === true && (STEP_TEAMS[step] || []).includes(u.staff.team));

/** Lines for the shared history, beside the ones in orderInstallerService.js. */
export const JOURNEY_ACTION = Object.freeze({
  customer: 'Customer confirmed a date',
  customer_changed: 'Customer changed the date',
  ask: 'Asked GTM for another date',
  agree: 'Installer agreed to the date',
  before: 'Checked before dispatch: good',
  before_bad: 'Checked before dispatch: problem found',
  before_skipped: 'No check before dispatch',
  arrived: 'Product delivered to the installer',
  after: 'Checked at the installer: good',
  after_bad: 'Checked at the installer: problem found',
  problem: 'Problem reported',
  resolved_fine: 'Problem closed: the product can be fitted',
  resolved_replaced: 'Problem closed: a replacement is coming',
  fitted: 'Installation completed',
  handover: 'Vehicle delivered to the customer',
  undo_arrived: 'Took back "delivered to the installer"',
  undo_fitted: 'Took back "installation completed"',
  undo_handover: 'Took back "vehicle delivered"',
});

const signed = (x) => (x ? { at: x.at, by: x.byName || 'Staff', note: x.note || '', ...(x.date ? { date: x.date } : {}) } : null);
const photos = (list) => (list || []).map((p) => ({ id: String(p._id), contentType: p.contentType || 'image/jpeg', name: p.name || '' }));
const checkView = (c) => (c ? {
  ...signed(c),
  skipped: c.skipped === true,
  late: c.late === true,
  answers: c.skipped ? [] : CHECKLIST.map(({ key, label, wrong }) => ({ key, label, wrong, ok: answersOf(c)[key] === 'ok' })),
  photos: photos(c.photos),
} : null);
const problemView = (p) => (p ? {
  ...signed(p),
  source: p.source,
  points: POINTS_LABEL[p.points] || POINTS_LABEL.unknown,
  photos: photos(p.photos),
  closed: p.closed ? { ...signed(p.closed), how: p.closed.how } : null,
} : null);
const productView = (x) => ({
  before: checkView(x.before), arrived: signed(x.arrived), after: checkView(x.after), problem: problemView(x.problem),
});

export function journeyView(actor, r, { live, closed }) {
  const j = journeyOf(r);
  const todo = live ? waiting(r) : [];
  const step = (s) => live && mayStep(actor, s) && !blocked(s, r);
  return {
    stages: stagesOf(r, { stopped: closed }),
    stopped: closed,
    waiting: todo.map((w) => ({ ...w, mine: isAdmin(actor) ? false : w.team === actor.staff?.team })),
    checklist: CHECKLIST,
    customer: signed(j.customer),
    ask: signed(j.ask),
    agreed: signed(j.agreed),
    ...productView(j),
    fitted: signed(j.fitted),
    handover: signed(j.handover),
    rounds: (j.rounds || []).slice().reverse().map((x) => ({ why: x.why, at: x.at, installerName: x.installerName || '', ...productView(x) })),
    can: Object.fromEntries(STEPS.map((s) => [s, step(s)])),
    undo: step('undo') ? undoable(j) : null,
  };
}
