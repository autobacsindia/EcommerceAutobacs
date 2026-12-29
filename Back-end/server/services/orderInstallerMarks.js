/**
 * The "Installer needed / found / done" marker for a page of order rows: one read
 * by _id for the whole page. A marker is a hint, never a reason to lose the list,
 * so a failed read leaves the markers out and is logged.
 */
import orderInstallerRepository from '../repositories/orderInstallerRepository.js';

/** @returns {Promise<Map<string, string>>} order id → status (removed ones are absent) */
export async function installerMarks(orderIds) {
  try {
    const rows = await orderInstallerRepository.statusForOrders(orderIds);
    return new Map(rows.map((r) => [String(r._id), r.status]));
  } catch (err) {
    console.error('[order-installer] markers could not be read:', err.message);
    return new Map();
  }
}
