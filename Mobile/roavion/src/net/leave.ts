/**
 * Leaving a screen, one way everywhere.
 *
 * `goBack`: a screen opened from a notification or a link has nothing behind it;
 * back then goes Home instead of doing nothing.
 *
 * `finishTo`: after signing in (or sending a return) go to the page the customer
 * came from. `replace` put a second copy of it on top of the first, so Back
 * showed the same page again. `dismissTo` goes back to the copy already there,
 * and opens the page only when there is none.
 */
interface Nav {
  canGoBack(): boolean;
  back(): void;
  replace(href: never): void;
  dismissTo(href: never): void;
}

export function goBack(router: Nav): void {
  if (router.canGoBack()) router.back();
  else router.replace('/' as never);
}

export function finishTo(router: Nav, next?: string | null): void {
  if (next) router.dismissTo(next as never);
  else goBack(router);
}
