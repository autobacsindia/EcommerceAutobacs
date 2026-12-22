import { isSurveyPath } from '@/components/survey/surveyPath';

const under = (path: string, ...roots: string[]) => roots.some((r) => path === r || path.startsWith(`${r}/`));

/** Staff screens are not the shop: whoever is there is not a visitor. */
export const isCountedPath = (path: string) =>
  !under(path, '/admin', '/team', '/hr', '/staff-invite') && !isSurveyPath(path);

/**
 * Where the site-wide pill may sit. Not while paying or in the cart (nothing competes
 * with finishing the order), and not on a product page, which shows its own count and
 * whose bottom edge on phones belongs to the buy bar.
 */
export const showsSitePill = (path: string) =>
  isCountedPath(path) &&
  !under(path, '/cart', '/checkout', '/careers', '/login', '/register') &&
  !/^\/products\/(?!search(\/|$))[^/]+/.test(path);
