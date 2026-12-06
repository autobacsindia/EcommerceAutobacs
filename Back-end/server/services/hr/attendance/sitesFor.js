/**
 * The work sites an employee may clock in at.
 *
 * HR can limit a person to particular sites (`employee.workSites`). When HR
 * has not — the usual case for a small team with one office — the employee
 * may use every active company site. Before this default, an employee with no
 * linked site saw "No work site set" in the app and every punch was judged
 * "outside", even standing in the office.
 *
 * Used by both the app's status screen (map + inside/outside sign) and the
 * punch fence, so the two can never disagree.
 */
import attendanceSetupRepository from '../../../repositories/hr/attendanceSetupRepository.js';

export async function sitesFor(employee) {
  const ids = employee?.workSites || [];
  return ids.length
    ? attendanceSetupRepository.findActiveSitesByIds(ids)
    : attendanceSetupRepository.findAllActiveSites();
}

export default sitesFor;
