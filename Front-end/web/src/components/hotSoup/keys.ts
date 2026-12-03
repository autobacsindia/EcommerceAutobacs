/** Query keys for /staff/hot-soup/*: one `invalidateQueries({ queryKey: soupKeys.all })` refreshes all of them. */
export const soupKeys = {
  all: ['hot-soup'] as const,
  mine: () => [...soupKeys.all, 'me'] as const,
  board: (params: Record<string, string>) => [...soupKeys.all, 'board', params] as const,
  trend: (params: Record<string, string>) => [...soupKeys.all, 'trend', params] as const,
};
