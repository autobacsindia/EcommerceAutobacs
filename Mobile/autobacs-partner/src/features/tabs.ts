/**
 * A screen that lives inside the tab navigator but has NO button in the tab bar
 * (Profile: opened from the button on Home and from account-review pushes).
 *
 * Do NOT use `href: null` for this. Since expo-router 58 it marks the screen
 * `hidden`, and a hidden tab REDIRECTS AWAY — Profile (and with it Sign out)
 * became unreachable. Hiding only the button keeps the route.
 */
export const HIDDEN_TAB_BUTTON = {
  tabBarButton: () => null,
  tabBarItemStyle: { display: 'none' as const },
};
