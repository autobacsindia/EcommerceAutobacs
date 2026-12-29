import { useEffect, useRef, useState } from 'react';
import { errorMessage, payDeskApi, type Frame } from '../api';
import type { SlipFields, SlipReadResult, SlipState } from '../lib/payProof';

/**
 * Reads the FIRST attached payment screenshot once, as RV web does; a new first
 * file is read again. A stale answer (the file was removed or swapped while it
 * was being read) is dropped. The server only suggests: nothing is saved here.
 */
export function useSlipReader({ files, excludeId, expectedAmount, onRead }: { files: Frame[]; excludeId?: string; expectedAmount?: number; onRead: (f: SlipFields) => void }) {
  // The answer is kept with the file it belongs to, so an old one never counts for a new file.
  const [answer, setAnswer] = useState<{ uri: string; result: SlipReadResult } | null>(null);
  const onReadRef = useRef(onRead);
  useEffect(() => { onReadRef.current = onRead; });
  const first = files[0];
  const uri = first?.uri ?? null;

  useEffect(() => {
    if (!first || !uri) return undefined;
    let live = true;
    void payDeskApi.readSlip(first, excludeId, expectedAmount)
      .catch((e): SlipReadResult => ({ status: 'failed', message: errorMessage(e) }))
      .then((result) => {
        if (!live) return;
        setAnswer({ uri, result });
        if (result.status === 'read') onReadRef.current(result.fields);
      });
    return () => { live = false; };
    // The file decides when to read again; its uri is its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri]);

  const result = uri && answer?.uri === uri ? answer.result : null;
  const state: SlipState = !uri ? 'idle' : result ? result.status : 'reading';
  const read = result?.status === 'read' ? result : null;
  return {
    state,
    amount: read?.fields.amount ?? null,
    warnings: read?.warnings ?? [],
    message: result && 'message' in result ? result.message : '',
    token: result && 'token' in result ? result.token ?? '' : '',
  };
}
