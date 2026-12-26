/**
 * Pages opened from the top bar or the name card, not the menu. The panels title a page
 * from its menu item, so without this these showed the team or panel name instead.
 */
const OFF_MENU_TITLES: Record<string, string> = {
  '/team/company-calendar': 'Company calendar',
  '/admin/company-calendar': 'Company calendar',
  '/hr/calendar': 'Company calendar',
  '/team/profile': 'My profile',
  '/admin/profile': 'My profile',
};

export const offMenuTitle = (pathname: string): string | undefined => OFF_MENU_TITLES[pathname];
