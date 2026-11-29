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
  findByUsers: (userIds) => EmployeeProfile.find({ user: { $in: userIds } }).select('user name employeeCode').lean(),
  list: (query, { select, sort, limit }) => EmployeeProfile.find(query).select(select).sort(sort).limit(limit).lean(),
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
  setLoginIfRev: (id, rev, set, actorId, { tickLogin = false, at = new Date() } = {}) => EmployeeProfile.findOneAndUpdate(
    { _id: id, rev, status: { $ne: 'exited' } },
    {
      $set: {
        ...set,
        updatedBy: actorId,
        ...(tickLogin ? { 'onboarding.$[ob].done': true, 'onboarding.$[ob].doneAt': at, 'onboarding.$[ob].doneBy': actorId } : {}),
      },
      $inc: { rev: 1 },
    },
    { new: true, runValidators: true, ...(tickLogin ? { arrayFilters: [{ 'ob.key': 'login', 'ob.done': false }] } : {}) },
  ).lean(),
  /**
   * The employee's own "hide my birthday" switch. A preference, not part of the
   * HR record HR edits under `rev`, so it does NOT bump rev (an HR editor with the
   * profile open is not 409'd by it). Returns the new doc, or null if exited.
   */
  setCelebrationsOptOut: (id, optOut) => EmployeeProfile.findOneAndUpdate(
    { _id: id, status: { $ne: 'exited' } },
    { $set: { celebrationsOptOut: optOut } },
    { new: true },
  ).select('celebrationsOptOut').lean(),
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
