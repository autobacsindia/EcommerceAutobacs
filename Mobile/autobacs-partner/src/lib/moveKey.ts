/** A new idempotency key: one per change, kept while the same change is retried. */
export const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
