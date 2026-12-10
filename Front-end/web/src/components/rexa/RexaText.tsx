import { Fragment, type ReactNode } from 'react';

/**
 * Rexa's answer text: line breaks, "•" bullets and **bold**. Nothing else — no
 * links and no HTML: the model never writes a link the browser follows (product
 * and order links come from server-built cards).
 */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4
      ? <strong key={i} className="font-semibold text-[#0f1111]">{part.slice(2, -2)}</strong>
      : <Fragment key={i}>{part.replace(/\*\*/g, '')}</Fragment>,
  );
}

export default function RexaText({ text }: { text: string }) {
  const lines = text.replace(/\n{3,}/g, '\n\n').split('\n');
  return (
    <>
      {lines.map((line, i) => {
        const bullet = /^\s*(?:[•*-])\s+/.exec(line);
        if (bullet) {
          return (
            <span key={i} className="flex gap-2 pl-0.5">
              <span aria-hidden="true" className="text-[#d8232a]">•</span>
              <span>{inline(line.slice(bullet[0].length))}</span>
            </span>
          );
        }
        return line.trim() ? <span key={i} className="block">{inline(line)}</span> : <span key={i} className="block h-2" />;
      })}
    </>
  );
}
