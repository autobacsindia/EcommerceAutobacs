/**
 * Files that run something when opened: programs, installers and scripts. Chat
 * shares them like any other file, but asks before the download.
 * Same list in RV Chats (Mobile/rv-chats/src/lib/files.ts).
 */
const RISKY = /\.(exe|msi|msix|appx|com|scr|pif|cpl|bat|cmd|ps1|psm1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|hta|reg|lnk|jar|apk|apks|xapk|aab|ipa|dmg|pkg|app|command|sh|bash|deb|rpm|appimage|iso|img)$/i;

export const isRiskyFile = (name: string): boolean => RISKY.test(name.trim());

export const riskyWarning = (name: string): string =>
  `"${name}" is a program or script. It can harm your computer if it is not genuine.\n\nDownload it only if you know who made it and were expecting it.`;

/** onClick for a download link: a risky file downloads only after a yes. */
export const confirmRisky = (name: string) => (e: { preventDefault: () => void }) => {
  if (isRiskyFile(name) && !window.confirm(riskyWarning(name))) e.preventDefault();
};
