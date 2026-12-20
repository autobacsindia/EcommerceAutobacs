/**
 * Adds employeeName / employeeCode / employeeTeam to a page of shaped rows
 * (HR queues: fix-a-day requests, held punches). One query for the whole page,
 * so a screen never looks names up row by row.
 */
import employeeRepository from '../../../repositories/hr/employeeRepository.js';

export async function withEmployeeNames(items) {
  const ids = [...new Set(items.map((i) => i.employee).filter(Boolean))];
  if (!ids.length) return items;
  const people = new Map((await employeeRepository.namesByIds(ids)).map((e) => [String(e._id), e]));
  return items.map((i) => {
    const e = people.get(String(i.employee));
    return { ...i, employeeName: e?.name || '', employeeCode: e?.employeeCode || '', employeeTeam: e?.team || '' };
  });
}
