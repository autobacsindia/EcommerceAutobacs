/**
 * How a closed lead reads on the lists, the same for website and Meta leads. Pure.
 * Leads closed before Resolve existed have no `resolution`: their reason is the text
 * (or the "Not interested") that closed them, and who did it is in the history.
 */
import { RESOLVE_REASONS } from '../config/leadConstants.js';

export function resolvedView(resolution, { fallbackReason = null, fallbackText = '', fallbackAt = null } = {}) {
  const reason = resolution?.reason ?? fallbackReason;
  return {
    at: resolution?.at ?? fallbackAt ?? null,
    by: resolution?.byName || null,
    reason,
    label: RESOLVE_REASONS[reason] ?? 'Closed',
    note: resolution ? (resolution.note || '') : fallbackText,
  };
}
