/** React Query keys for the work sections, shared by lists, details and Home. */
export const SUMMARY_KEY = ['summary'] as const;
export const HOME_KEY = ['home'] as const;
export const INBOX_KEY = ['inbox'] as const;
export const PROBLEMS_KEY = ['problems'] as const;
export const problemKey = (id: string) => ['problem', id] as const;
export const QUOTATIONS_KEY = ['quotations'] as const;
export const quotationKey = (id: string) => ['quotation', id] as const;
export const APPROVALS_KEY = ['approvals'] as const;
export const TEAM_KEY = ['team-overview'] as const;
export const DELAYS_KEY = ['delays'] as const;
export const MY_PAYMENTS_KEY = ['my-payments'] as const;
export const EXPENSE_OPTIONS_KEY = ['expense-options'] as const;
export const ROAV_KEY = ['roav-points'] as const;
export const REVIEWS_KEY = ['google-reviews'] as const;
