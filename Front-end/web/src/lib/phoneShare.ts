/**
 * Whether a "download" button should open the share sheet instead: only on a phone or
 * tablet, where WhatsApp is one tap away. Chrome and Edge on Windows can share files
 * too, and there the button opened a Windows Share box and saved nothing.
 */
export function shouldShareOnPhone(files: File[]): boolean {
  return typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches
    && typeof navigator.share === 'function'
    && !!navigator.canShare?.({ files });
}
