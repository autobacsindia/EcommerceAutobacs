/**
 * HR history: the append-only log (models/hr/HrAuditLog.js) as a list people can
 * read. Access is decided by the route (HR or admin only).
 */
import mongoose from 'mongoose';
import AppError from '../../utils/AppError.js';
import hrAuditRepository from '../../repositories/hr/hrAuditRepository.js';
import employeeRepository from '../../repositories/hr/employeeRepository.js';
import {
  encodeCursor, decodeCursor, afterClause, sortSpec,
} from '../../utils/listQuery.js';
import { actionText, changeLines, roleText } from './historyText.js';

const PAGE = 25;
const PAGE_MAX = 50;
// One person: hr_audit_subject_created. Everyone: the _id index, which is already
// newest-first and needs no tie-breaker.
const BY_DATE = Object.freeze({ field: 'createdAt', dir: -1, type: 'date' });
const BY_ID = Object.freeze({ field: '_id', dir: -1, type: 'objectId', unique: true });

const shape = (r, names) => {
  const who = r.subject ? names.get(String(r.subject)) : null;
  return {
    id: String(r._id),
    at: r.createdAt,
    action: r.action,
    text: actionText(r.action),
    actorName: r.actorName || 'system',
    actorRole: roleText(r.actorRole),
    employee: r.subject ? { id: String(r.subject), name: who?.name || '(removed)', code: who?.employeeCode || '' } : null,
    reason: r.reason || '',
    changes: changeLines(r.changes),
  };
};

export async function listHrHistory({ employee, cursor, limit } = {}) {
  if (employee !== undefined && !(typeof employee === 'string' && /^[a-f\d]{24}$/i.test(employee))) {
    throw new AppError('Employee not found', 404, { expose: true });
  }
  const size = Math.min(Math.max(Number.parseInt(limit, 10) || PAGE, 1), PAGE_MAX);
  const [name, sort] = employee ? ['person', BY_DATE] : ['all', BY_ID];
  const after = afterClause(sort, decodeCursor(name, sort, cursor));
  const base = employee ? { subject: new mongoose.Types.ObjectId(employee) } : {};
  const rows = await hrAuditRepository.page(after ? { $and: [base, after] } : base, { sort: sortSpec(sort), limit: size + 1 });
  const items = rows.slice(0, size);
  const ids = [...new Set(items.filter((r) => r.subject).map((r) => String(r.subject)))];
  const names = new Map((ids.length ? await employeeRepository.namesByIds(ids) : []).map((e) => [String(e._id), e]));
  return {
    items: items.map((r) => shape(r, names)),
    nextCursor: rows.length > size ? encodeCursor(name, sort, items[items.length - 1]) : null,
  };
}
