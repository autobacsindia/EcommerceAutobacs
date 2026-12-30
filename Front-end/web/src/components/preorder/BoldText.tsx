/** Renders the `**bold**` markup used in lib/legal/preOrderTerms.ts. */
export default function BoldText({ text }: { text: string }) {
  return (
    <>
      {text.split('**').map((part, i) => (i % 2 ? <strong key={i} className="text-ink">{part}</strong> : part))}
    </>
  );
}
