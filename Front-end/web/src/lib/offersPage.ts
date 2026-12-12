/** Page size of /offers. Shared by the server page's first-page fetch and the client
 *  hook, so both ask the backend for the same page and the query keys match. Lives
 *  outside the 'use client' hook: a server component importing a value from a client
 *  module gets a client reference, not the number. */
export const OFFERS_PAGE_SIZE = 24;
