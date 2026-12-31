import AuditLog from '../../models/AuditLog.js';

/**
 * Audit rows matching `filter`, once at least `count` of them exist.
 *
 * services/auditLogger.js writes the row without the request waiting for it (auditing
 * must never block or break the audited action), so on a busy machine the row can land
 * after the response. A test that reads once, or sleeps a fixed time, fails by chance.
 *
 * On timeout it returns whatever is there, so a row that is really missing still fails
 * the caller's own assertion.
 */
export async function auditRows(filter, count = 1, timeoutMs = 5000) {
  const until = Date.now() + timeoutMs;
  let rows = await AuditLog.find(filter).lean();
  while (rows.length < count && Date.now() < until) {
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    rows = await AuditLog.find(filter).lean();
  }
  return rows;
}
