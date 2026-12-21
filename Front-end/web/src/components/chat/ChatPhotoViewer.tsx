'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Download, ExternalLink, X } from 'lucide-react';
import type { ChatMessage } from '@/hooks/queries/useTeamChat';
import { usePrefersReducedMotion } from '@/hooks/useMediaQuery';
import { useSnapPager } from '@/components/products/redesign/gallery/useSnapPager';
import { chatDownloadUrl, dayLabel, timeOf } from './chatUi';

/**
 * Chat photos full screen on the same page: arrows, arrow keys or a swipe move
 * through every photo loaded in this chat (or thread), as in the RV Chats app.
 *
 * Wrap a list of messages in <ChatPhotos>; photos inside it open the viewer.
 * They stay real links, so ctrl/cmd-click still opens a new tab, and a photo
 * drawn outside a <ChatPhotos> simply behaves as that link.
 */
export interface ViewerPhoto {
  key: string;
  url: string;
  name: string;
  by: string;
  at: string;
}

const keyOf = (messageId: string, n: number) => `${messageId}:${n}`;

/** Every photo in these messages, oldest first, as they sit in the chat. */
export function chatPhotosOf(messages: ChatMessage[]): ViewerPhoto[] {
  return messages.flatMap((m) =>
    m.deleted
      ? []
      : (m.attachments ?? [])
          .filter((a) => a.kind === 'image')
          .map((a, n) => ({
            key: keyOf(m.id, n),
            url: a.url,
            name: a.name,
            by: m.kind === 'system' ? 'Autobacs updates' : m.sender?.name ?? '',
            at: m.createdAt,
          })),
  );
}

type OpenPhoto = (messageId: string, n: number) => boolean;
const PhotoContext = createContext<OpenPhoto | null>(null);

/** Click handler for the nth photo of a message. A click meant for a new tab is left to the browser. */
export function useOpenChatPhoto(messageId: string) {
  const open = useContext(PhotoContext);
  return (e: MouseEvent, n: number) => {
    if (!open || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (open(messageId, n)) e.preventDefault();
  };
}

export function ChatPhotos({ messages, children }: { messages: ChatMessage[]; children: ReactNode }) {
  const latest = useRef(messages);
  useEffect(() => { latest.current = messages; }, [messages]);
  // The list is fixed when the viewer opens: a message arriving meanwhile must
  // not shift the photo being looked at.
  const [view, setView] = useState<{ photos: ViewerPhoto[]; index: number } | null>(null);

  const open = useCallback<OpenPhoto>((messageId, n) => {
    const photos = chatPhotosOf(latest.current);
    const index = photos.findIndex((p) => p.key === keyOf(messageId, n));
    if (index < 0) return false;
    setView({ photos, index });
    return true;
  }, []);
  const close = useCallback(() => setView(null), []);
  const go = useCallback(
    (index: number) => setView((v) => (v && index >= 0 && index < v.photos.length ? { ...v, index } : v)),
    [],
  );

  return (
    <PhotoContext.Provider value={open}>
      {children}
      <Viewer photos={view?.photos ?? null} index={view?.index ?? 0} onGo={go} onClose={close} />
    </PhotoContext.Provider>
  );
}

/**
 * A native modal <dialog>, like the product gallery's viewer: it keeps focus
 * inside, gives it back on close, and always sits above the panel. The content
 * mounts one step after the dialog opens so the strip can measure itself.
 */
function Viewer({ photos, index, onGo, onClose }: {
  photos: ViewerPhoto[] | null; index: number; onGo: (index: number) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const [ready, setReady] = useState(false);
  const isOpen = photos !== null;

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (isOpen && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.open = true;
    } else if (!isOpen && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.open = false;
    }
    setReady(isOpen);
  }, [isOpen]);

  // A native listener, not onKeyDown: the thread panel closes on Escape from a
  // listener on the document, and the key must stop here before reaching it.
  useEffect(() => {
    const el = dialog.current;
    if (!el || !isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') onGo(index + 1);
      else if (e.key === 'ArrowLeft') onGo(index - 1);
      else return;
      e.preventDefault();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [isOpen, index, onGo, onClose]);

  return (
    <dialog
      ref={dialog}
      // The browser reports a close a moment later. If another photo was opened by
      // then, that late report must not close it.
      onClose={(e) => { if (!e.currentTarget.open) onClose(); }}
      aria-label="Photo viewer"
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-[#0b0b0c] p-0 text-[#fff] [&:not([open])]:hidden"
    >
      {ready && photos && <ViewerContent photos={photos} index={index} onGo={onGo} onClose={onClose} />}
    </dialog>
  );
}

const TOOL = 'grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#fff] hover:bg-[#ffffff26] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#fff]';

function ViewerContent({ photos, index, onGo, onClose }: {
  photos: ViewerPhoto[]; index: number; onGo: (index: number) => void; onClose: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const [broken, setBroken] = useState<Record<string, true>>({});
  const { scrollerRef } = useSnapPager({ count: photos.length, active: index, onActiveChange: onGo, smooth: !reduceMotion });
  const photo = photos[index];
  const when = useMemo(() => `${dayLabel(photo.at)}, ${timeOf(photo.at)}`, [photo.at]);

  useEffect(() => { closeButton.current?.focus(); }, []);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex shrink-0 items-center gap-1 px-2 py-2 sm:px-4">
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-sm font-semibold">{photo.by || photo.name}</p>
          <p className="truncate text-xs text-[#c9c9cf]">{when} · {photo.name}</p>
        </div>
        {photos.length > 1 && (
          <p className="shrink-0 px-2 text-sm tabular-nums" aria-live="polite">{index + 1} of {photos.length}</p>
        )}
        <a href={photo.url} target="_blank" rel="noopener noreferrer" className={TOOL} aria-label="Open in a new tab" title="Open in a new tab">
          <ExternalLink className="h-5 w-5" aria-hidden="true" />
        </a>
        <a href={chatDownloadUrl(photo.url)} download={photo.name} target="_blank" rel="noopener noreferrer" className={TOOL} aria-label="Download photo" title="Download">
          <Download className="h-5 w-5" aria-hidden="true" />
        </a>
        <button ref={closeButton} type="button" onClick={onClose} className={TOOL} aria-label="Close photo" title="Close">
          <X className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollerRef}
          className="flex h-full snap-x snap-mandatory overflow-x-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {photos.map((p, i) => (
            <div
              key={i} // By position: useSnapPager watches these nodes.
              className="flex h-full w-full shrink-0 snap-center items-center justify-center p-2 sm:px-20 sm:pb-6"
              style={{ touchAction: 'pan-x pinch-zoom' }}
              onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
            >
              {/* Only this photo and its neighbours load: a busy chat holds hundreds. */}
              {Math.abs(i - index) > 1 ? null : broken[p.key] ? (
                <p className="px-6 text-center text-sm text-[#c9c9cf]">This photo could not be loaded. Close it and try again.</p>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={p.url}
                  alt={p.name}
                  draggable={false}
                  onError={() => setBroken((b) => ({ ...b, [p.key]: true }))}
                  className="max-h-full max-w-full object-contain"
                />
              )}
            </div>
          ))}
        </div>
        {index > 0 && (
          <button type="button" onClick={() => onGo(index - 1)} aria-label="Previous photo" className={`${TOOL} absolute left-3 top-1/2 hidden -translate-y-1/2 bg-[#00000080] sm:grid`}>
            <ChevronLeft className="h-7 w-7" aria-hidden="true" />
          </button>
        )}
        {index < photos.length - 1 && (
          <button type="button" onClick={() => onGo(index + 1)} aria-label="Next photo" className={`${TOOL} absolute right-3 top-1/2 hidden -translate-y-1/2 bg-[#00000080] sm:grid`}>
            <ChevronRight className="h-7 w-7" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
