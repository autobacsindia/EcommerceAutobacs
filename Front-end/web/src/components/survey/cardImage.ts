/**
 * Turns a results card on screen into a PNG, exactly as it looks.
 *
 * Anything marked `data-capture="skip"` (the moving shine) is left out, so the
 * picture never catches it half-way across the photo.
 */
export async function cardToPng(node: HTMLElement, fileBase: string): Promise<File> {
  const { toBlob } = await import('html-to-image');
  const blob = await toBlob(node, {
    pixelRatio: 2,
    cacheBust: true,
    filter: (n) => !(n instanceof HTMLElement && n.dataset.capture === 'skip'),
  });
  if (!blob) throw new Error('Couldn’t make the picture. Please try again.');
  return new File([blob], `${cardFileName(fileBase)}.png`, { type: 'image/png' });
}

/** "Herald" → "herald-year-end-2026". */
export function cardFileName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'card';
  return `${slug}-year-end-2026`;
}

/** Saves a file to the computer/phone through a temporary link. */
export function saveFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
