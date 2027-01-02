/**
 * Employee profiles (models/hr/EmployeeProfile.js). Data access only — rules and
 * validation live in services/hr/employeeService.js. Encrypted fields are never
 * selected here unless a function says so in its name.
 */
import EmployeeProfile from '../../models/hr/EmployeeProfile.js';

const employeeRepository = {
  findById: (id) => EmployeeProfile.findById(id).lean(),
  findByUser: (userId) => EmployeeProfile.findOne({ user: userId }).lean(),
  /** Which of these logins already have a profile (the login picker shows it). */
  findByUsers: (userIds, select = 'user name employeeCode status') => EmployeeProfile.find({ user: { $in: userIds } }).select(select).lean(),
  /** Name + code + team for a page of rows (one query, never per row). */
  namesByIds: (ids) => EmployeeProfile.find({ _id: { $in: ids } }).select('name employeeCode team').lean(),
  list: (query, { select, sort, limit }) => EmployeeProfile.find(query).select(select).sort(sort).limit(limit).lean(),
  /** Members of `teams` in `statuses` (team-clash check). Rides hr_employee_team_status_name. */
  findTeamMembers: (teams, statuses, limit, session = null) => EmployeeProfile
    .find({ team: { $in: teams }, status: { $in: statuses } }).select('name team').limit(limit).session(session).lean(),
  create: (doc) => EmployeeProfile.create(doc),
  /** CAS update: matches only when `rev` is unchanged; returns the new doc or null. */
  updateIfRev: (id, rev, set, actorId) => EmployeeProfile.findOneAndUpdate(
    { _id: id, rev },
    { $set: { ...set, updatedBy: actorId }, $inc: { rev: 1 } },
    { new: true, runValidators: true },
  ).lean(),
  /**
   * CAS link/unlink of the login. Linking also ticks the 'login' onboarding item
   * in the SAME write (arrayFilters match nothing when the item is absent or done).
   */
  setLoginIfRev: (id, rev, set, actorId, { tickLogin = false, at = new Date(), session = null } = {}) => EmployeeProfile.findOneAndUpdate(
    { _id: id, rev, status: { $ne: 'exited' } },
    {
      $set: {
        ...set,
        updatedBy: actorId,
        ...(tickLogin ? { 'onboarding.$[ob].done': true, 'onboarding.$[ob].doneAt': at, 'onboarding.$[ob].doneBy': actorId } : {}),
      },
      $inc: { rev: 1 },
    },
    { new: true, runValidators: true, session, ...(tickLogin ? { arrayFilters: [{ 'ob.key': 'login', 'ob.done': false }] } : {}) },
  ).lean(),
  /** Phone alert choices. No `rev`: nobody else edits them, and an open profile form must still save. */
  setAlerts: (id, alerts) => EmployeeProfile.updateOne({ _id: id }, { $set: { alerts } }),
  /** When clocking in is not needed, for whoever has this login (becoming or leaving Admin). */
  setNoClock: (id, rev, noClock, session) => EmployeeProfile.findOneAndUpdate(
    { _id: id, rev }, { $set: { noClock }, $inc: { rev: 1 } }, { new: true, runValidators: true, session },
  ).lean(),
  setOnboardingItem: (id, key, done, actorId, at) => EmployeeProfile.findOneAndUpdate(
    { _id: id, 'onboarding.key': key, status: { $ne: 'exited' } },
    {
      $set: {
        'onboarding.$.done': done,
        'onboarding.$.doneAt': done ? at : null,
        'onboarding.$.doneBy': done ? actorId : null,
        updatedBy: actorId,
      },
      $inc: { rev: 1 },
    },
    { new: true },
  ).lean(),
};

export default employeeRepository;
