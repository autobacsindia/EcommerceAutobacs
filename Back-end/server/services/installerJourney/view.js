/** What one person sees of the installer journey, and which steps are theirs now. */
import {
  CHECKLIST, POINTS_LABEL, STEPS, answersOf, blocked, journeyOf, stagesOf, stepTeams, undoable, waiting,
} from './rules.js';

const isAdmin = (u) => u?.role === 'admin';
export const mayStep = (u, step, r) => isAdmin(u)
  || (u?.role === 'staff' && u.staff?.active === true && (step === 'release' ? u.staff.isHead === true : stepTeams(step, r).includes(u.staff.team)));

/** Lines for the shared history, beside the ones in orderInstallerService.js. */
export const JOURNEY_ACTION = Object.freeze({
  customer: 'Customer confirmed a date',
  customer_changed: 'Customer changed the date',
  ask: 'Asked GTM for another date',
  agree: 'Installer agreed to the date',
  before: 'Checked before dispatch: good',
  before_bad: 'Checked before dispatch: problem found',
  before_skipped: 'No check before dispatch',
  release: 'Allowed the product to go to the garage',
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

/** On an order in the life cycle the first check is made when the product reaches us. */
const LIFE_CYCLE_ACTION = Object.freeze({ before: 'Checked when it reached us: good', before_bad: 'Checked when it reached us: problem found' });
export const journeyAction = (action, r) => (r?.lifeCycle && LIFE_CYCLE_ACTION[action]) || JOURNEY_ACTION[action];
const REACHED_US_BAD = 'It was already like this when it reached us: the supplier or the courier.';

const signed = (x) => (x ? { at: x.at, by: x.byName || 'Staff', note: x.note || '', ...(x.date ? { date: x.date } : {}) } : null);
const photos = (list) => (list || []).map((p) => ({ id: String(p._id), contentType: p.contentType || 'image/jpeg', name: p.name || '' }));
const checkView = (c) => (c ? {
  ...signed(c),
  skipped: c.skipped === true,
  late: c.late === true,
  answers: c.skipped ? [] : CHECKLIST.map(({ key, label, wrong }) => ({ key, label, wrong, ok: answersOf(c)[key] === 'ok' })),
  photos: photos(c.photos),
} : null);
const problemView = (p, lifeCycle) => (p ? {
  ...signed(p),
  source: p.source,
  points: (lifeCycle && p.points === 'before_dispatch' && REACHED_US_BAD) || POINTS_LABEL[p.points] || POINTS_LABEL.unknown,
  photos: photos(p.photos),
  closed: p.closed ? { ...signed(p.closed), how: p.closed.how } : null,
} : null);
const productView = (x, r) => ({
  before: checkView(x.before), release: signed(x.release), arrived: signed(x.arrived), after: checkView(x.after), problem: problemView(x.problem, r.lifeCycle),
});

export function journeyView(actor, r, { live, closed }) {
  const j = journeyOf(r);
  const todo = live ? waiting(r) : [];
  const step = (s) => live && mayStep(actor, s, r) && !blocked(s, r);
  return {
    /** The product is checked when it reaches us, and waits for that before going to the garage. */
    lifeCycle: r.lifeCycle === true,
    stages: stagesOf(r, { stopped: closed }),
    stopped: closed,
    waiting: todo.map((w) => ({ ...w, mine: isAdmin(actor) ? false : w.team === actor.staff?.team })),
    checklist: CHECKLIST,
    customer: signed(j.customer),
    ask: signed(j.ask),
    agreed: signed(j.agreed),
    ...productView(j, r),
    fitted: signed(j.fitted),
    handover: signed(j.handover),
    rounds: (j.rounds || []).slice().reverse().map((x) => ({ why: x.why, at: x.at, installerName: x.installerName || '', ...productView(x, r) })),
    can: Object.fromEntries(STEPS.map((s) => [s, step(s)])),
    undo: step('undo') ? undoable(j) : null,
  };
}
