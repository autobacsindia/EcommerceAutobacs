/**
 * The installer journey as the CUSTOMER sees it (owner, 2026-12-30: "Yes, plain stages"):
 * a few plain lines on their order page and on the public Track page.
 *
 * Only a key, plain words and done / now / later ever leave. Never the installer, a date,
 * a note, a photo, a staff name or the history, and never that a product had a problem:
 * while one is open the customer sees the product still being checked. The Track page opens with
 * a tracking number alone, so nothing here may say who or where.
 *
 * Reads only, and decoration only: a failed read shows nothing, never a failed order page.
 */
import orderInstallerRepository from '../../repositories/orderInstallerRepository.js';
import { INSTALLER_STATUS } from '../../models/OrderInstallerRequest.js';
import { journeyOn } from './switch.js';
import { isOldDone, stagesOf } from './rules.js';

/** Our stage → the customer's words: [finished, not finished]. In the order they read. */
const LINES = Object.freeze([
  ['found', 'finding', 'Installer found', 'Finding an installer for you'],
  ['availability_confirmed', 'availability_pending', 'Your available date is noted', 'Agreeing a date with you'],
  ['delivered_to_installer', 'delivered_to_installer', 'Product delivered to the installer', 'Getting the product to the installer'],
  ['verification', 'verification', 'Product checked', 'Checking the product'],
  ['scheduled', 'scheduled', 'Installation scheduled', 'Scheduling the installation'],
  ['completed', 'completed', 'Installation completed', 'Installing your product'],
  ['vehicle_delivered', 'vehicle_delivered', 'Vehicle returned to you', 'Returning your vehicle'],
]);

/** Pure: the lines for one record. Finished steps, the ones under way, and the rest. */
export function customerLines(record) {
  const state = Object.fromEntries(stagesOf(record).map((s) => [s.key, s.state]));
  return LINES.map(([key, working, finished, open]) => {
    const done = state[key] === 'done';
    return { key, label: done ? finished : open, state: (done && 'done') || (['now', 'problem'].includes(state[working]) ? 'now' : 'later') };
  });
}

const CLOSED = new Set(['cancelled', 'returned']);

/** The customer's lines for one order, or null: no installer asked for, switched off, not started, or called off. */
export async function installationForCustomer(order) {
  try {
    if (!order?.workflow?.enteredAt || CLOSED.has(order.status)) return null;
    const record = await orderInstallerRepository.findByOrder(order._id);
    if (!record || record.status === INSTALLER_STATUS.REMOVED || isOldDone(record)) return null;
    return await journeyOn(record) ? customerLines(record) : null;
  } catch (err) {
    console.error(`[InstallerJourney] customer stages for ${order?._id}: ${err?.message}`);
    return null;
  }
}
