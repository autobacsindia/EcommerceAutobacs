'use client';

import { useRef, useState } from 'react';
import { Download, Send } from 'lucide-react';
import PersonResultCard, { type ResultPerson } from './PersonResultCard';
import ShareCardDialog from './ShareCardDialog';
import { cardToPng, saveFile } from './cardImage';

/** A results card with "Download" and "Share in chat" under it. The buttons are not part of the picture. */
export default function ShareableResultCard(props: {
  person: ResultPerson;
  photo: string;
  role: string;
  accent: string;
  soft: string;
  min: number;
  number?: number;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [sharing, setSharing] = useState(false);

  const makeImage = () => {
    if (!cardRef.current) return Promise.reject(new Error('The card isn’t on screen.'));
    return cardToPng(cardRef.current, props.person.name);
  };

  const download = async () => {
    setSaving(true);
    setError('');
    try {
      saveFile(await makeImage());
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Couldn’t download it. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col">
      <div ref={cardRef} className="flex-1">
        <PersonResultCard {...props} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void download()}
          disabled={saving}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-60"
        >
          <Download className="h-4 w-4" /> {saving ? 'Saving…' : 'Download'}
        </button>
        <button
          type="button"
          onClick={() => setSharing(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold text-[#fff] shadow-sm hover:opacity-90"
          style={{ background: props.accent }}
        >
          <Send className="h-4 w-4" /> Share in chat
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
      {sharing && <ShareCardDialog cardName={props.person.name} makeImage={makeImage} onClose={() => setSharing(false)} />}
    </div>
  );
}
