/**
 * The Google sign-in return link (rvworkspace://auth/google?…) is read by the
 * sign-in screen from the browser sheet, not by the router. app/+native-intent.ts
 * already sends it home; this screen is the safety net for any path that still
 * reaches the router, so nobody ever lands on "Unmatched route".
 */
import { Redirect } from 'expo-router';

export default function GoogleReturn() {
  return <Redirect href="/" />;
}
