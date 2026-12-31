/** Which kind of visit this was (config/journey.js VISIT_TYPES). Pure. */
import { INTEREST_PRODUCTS, REPEAT_EMPTY_SEARCHES, REPEAT_SEARCHES, STAGE, VISIT_TYPE } from '../../config/journey.js';

export function visitType(v) {
  if (v.stage === STAGE.order) return VISIT_TYPE.converted;
  if (v.stage === STAGE.payment) return VISIT_TYPE.payment_left;
  if (v.stage === STAGE.checkout) return VISIT_TYPE.checkout_left;
  // Saw the login page with something in the cart and was never seen logged in. Someone who
  // left for Google's login is not counted here: we may simply not know they came back.
  if (v.stage === STAGE.cart && v.loginSeen && v.login === 'no') return VISIT_TYPE.login_left;
  if (v.stage >= STAGE.cart) return VISIT_TYPE.cart_left;
  if (v.searches.length >= REPEAT_SEARCHES || v.searches.filter((s) => s.n === 0).length >= REPEAT_EMPTY_SEARCHES) {
    return VISIT_TYPE.repeated_search;
  }
  if (v.products.length >= INTEREST_PRODUCTS || v.repeatViews) return VISIT_TYPE.high_interest;
  return VISIT_TYPE.browsing;
}
