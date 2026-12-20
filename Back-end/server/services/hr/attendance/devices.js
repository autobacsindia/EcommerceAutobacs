/**
 * The phone(s) an employee punches from (models/hr/EmployeeDevice.js).
 *
 *   - The first punch binds the phone.
 *   - A new phone is accepted and becomes the only active one; every change is
 *     in the HR audit log (device.changed) and on the HR panel's Phones card.
 *   - No phone change is ever refused (owner, 2026-12-19). `deviceId` is the
 *     app's INSTALL id, so every reinstall of a new APK looked like a new phone,
 *     and the old "second change in 30 days waits for HR" rule blocked staff
 *     from clocking in. Who is clocking in is proven by the face check, which
 *     runs on every punch; the phone is a record, not a gate.
 *   - Exit revokes every phone (`revokeDevices`, called by the exit flow), and a
 *     revoked employee cannot punch at all (exited staff are refused earlier).
 *   - Phones parked as "waiting for HR" by the old rule simply bind on their
 *     next punch; HR's Approve button still works for them.
 */
import attendanceDeviceRepository from '../../../repositories/hr/attendanceDeviceRepository.js';
import { recordHrAudit } from '../audit.js';
import { fail } from './errors.js';
import { withTx } from './tx.js';

const PLATFORMS = ['ios', 'android'];

export function cleanDevice({ deviceId, platform, deviceModel } = {}) {
  const id = String(deviceId ?? '').trim();
  if (!id || id.length > 100) throw fail('deviceId is required', 400);
  if (!PLATFORMS.includes(platform)) throw fail('platform must be ios or android', 400);
  return { deviceId: id, platform, model: String(deviceModel ?? '').slice(0, 100) };
}

/**
 * Which phone this punch comes from. Returns { kind, commit(session) } where
 * kind is 'known' | 'first' | 'changed'; `commit` writes the binding inside the
 * punch's transaction. Never refuses (see the header).
 */
export async function checkDevice(employee, device, _settings = {}, now = new Date()) {
  const devices = await attendanceDeviceRepository.listForEmployee(employee._id);
  const known = devices.find((d) => d.deviceId === device.deviceId);
  if (known?.active) return { kind: 'known', commit: async () => {} };

  const active = devices.filter((d) => d.active);
  const bind = (kind) => ({
    kind,
    commit: async (session, actor = null) => {
      await attendanceDeviceRepository.upsertActive(employee._id, device.deviceId, {
        platform: device.platform, model: device.model, boundAt: now,
      }, session);
      if (active.length) await attendanceDeviceRepository.deactivateOthers(employee._id, device.deviceId, now, session);
      if (kind === 'changed') {
        await recordHrAudit({
          action: 'device.changed', entity: 'EmployeeDevice', subject: employee._id, actor, session,
          changes: [{ field: 'deviceId', from: active[0]?.deviceId || null, to: device.deviceId }],
        });
      }
    },
  });
  return bind(active.length ? 'changed' : 'first');
}

export const shapeDevice = (d) => ({
  deviceId: d.deviceId,
  platform: d.platform,
  model: d.model || '',
  active: !!d.active,
  pendingApproval: !!d.pendingApproval,
  boundAt: d.boundAt,
  approvedBy: d.approvedBy ? String(d.approvedBy) : null,
  revokedAt: d.revokedAt || null,
});

export async function listDevices(employeeId) {
  return (await attendanceDeviceRepository.listForEmployee(employeeId)).map(shapeDevice);
}

/** HR: approve a parked phone. It becomes the only active phone. */
export async function approveDevice(actor, employee, deviceId, req = null) {
  const d = await attendanceDeviceRepository.find(employee._id, String(deviceId));
  if (!d || !d.pendingApproval) throw fail('No phone is waiting for approval with that id', 404);
  const now = new Date();
  return withTx(async (session) => {
    const row = await attendanceDeviceRepository.upsertActive(employee._id, d.deviceId, {
      platform: d.platform, model: d.model, boundAt: now, approvedBy: actor._id,
    }, session);
    await attendanceDeviceRepository.deactivateOthers(employee._id, d.deviceId, now, session);
    await recordHrAudit({
      action: 'device.approved', entity: 'EmployeeDevice', entityId: row._id, subject: employee._id, actor, req, session,
      changes: [{ field: 'deviceId', from: null, to: d.deviceId }],
    });
    return shapeDevice(row);
  });
}

/**
 * Exit / lost phone: no phone of this employee can punch any more. Joins the
 * caller's transaction. Idempotent. (Exported for the exit flow.)
 */
export async function revokeDevices(employeeId, session = null, { actor = null, reason = 'exit' } = {}) {
  const res = await attendanceDeviceRepository.revokeAll(employeeId, new Date(), session);
  const n = res.modifiedCount ?? res.nModified ?? 0;
  if (n) {
    await recordHrAudit({
      action: 'device.revoked', entity: 'EmployeeDevice', subject: employeeId, actor, reason, session,
      changes: [{ field: 'devices', from: n, to: 0 }],
    });
  }
  return { revoked: n };
}
