/** Leaves for Google's own sign-in page, and nowhere else. */
export function goToGoogle(url: string) {
  if (!url.startsWith('https://accounts.google.com/')) throw new Error('This is not Google\'s sign-in page.');
  window.location.assign(url);
}
