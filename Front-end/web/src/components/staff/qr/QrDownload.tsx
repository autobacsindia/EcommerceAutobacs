'use client';

import { useRef, useState } from 'react';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Download } from 'lucide-react';
import { SITE_URL } from '@/lib/siteUrl';
import { box, btn, input } from './types';

/** The permanent address inside the QR. It holds the campaign and where it was posted, nothing else. */
export const qrLink = (slug: string, source: string) => `${SITE_URL}/q/${slug}?s=${source}`;

/**
 * The QR for one campaign and one place. Each place gets its own QR, which is how the
 * results can say "Instagram: 40, Poster: 12". PNG for posts, SVG for print at any size.
 */
export default function QrDownload({ slug, sources }: { slug: string; sources: { key: string; label: string }[] }) {
  const [source, setSource] = useState(sources[0]?.key ?? 'other');
  const [copied, setCopied] = useState(false);
  const png = useRef<HTMLCanvasElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const link = qrLink(slug, source);

  const save = (href: string, type: string) => {
    const a = document.createElement('a');
    a.href = href; a.download = `autobacs-qr-${slug}-${source}.${type}`; a.click();
  };
  const savePng = () => { if (png.current) save(png.current.toDataURL('image/png'), 'png'); };
  const saveSvg = () => {
    if (!svg.current) return;
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg.current)], { type: 'image/svg+xml' }));
    save(url, 'svg');
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const copy = () => navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {});

  return (
    <section aria-label="QR code" className={box}>
      <h2 className="text-lg font-semibold text-gray-900">QR code</h2>
      <div className="mt-3 flex flex-col gap-5 sm:flex-row">
        <div className="w-44 shrink-0 self-center rounded-xl border border-gray-200 p-2 sm:self-start">
          <QRCodeSVG ref={svg} value={link} size={1024} level="M" marginSize={4} title={`QR code for ${slug}, ${source}`} className="h-auto w-full" />
          <QRCodeCanvas ref={png} value={link} size={1200} level="M" marginSize={4} style={{ display: 'none' }} />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-gray-900">Where will you post it?</span>
            <select value={source} onChange={(e) => setSource(e.target.value)} className={input}>
              {sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          <p className="break-all rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700">{link}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={savePng} className={btn}><Download className="h-4 w-4" /> PNG</button>
            <button type="button" onClick={saveSvg} className={btn}><Download className="h-4 w-4" /> SVG for print</button>
            <button type="button" onClick={copy} className={btn}>{copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}{copied ? 'Copied' : 'Copy link'}</button>
          </div>
          <p className="text-xs leading-relaxed text-gray-500">
            Use a different QR for each place, so the results show which one works. The QR never changes once printed. Scan it with your phone before you post it.
          </p>
        </div>
      </div>
    </section>
  );
}
