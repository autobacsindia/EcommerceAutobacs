/** Query keys for the daily screens (one place, so a write refreshes every view). */
export const dailyKeys = {
  notices: ['notices'] as const,
  noticeSummary: ['noticeSummary'] as const,
  celebrations: ['celebrations'] as const,
  directory: ['directory'] as const,
};
