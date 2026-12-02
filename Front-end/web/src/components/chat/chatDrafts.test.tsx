/**
 * Drafts: unsent words survive leaving the conversation, the page, or a reload,
 * like every chat app — and go away once sent.
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import Composer from './Composer';
import {
  DRAFT_TTL_MS, clearDraft, draftKey, readDraft, readDraftFiles, resetDraftMemory, saveDraft, saveDraftFiles, useDraftPreviews,
} from './chatDrafts';
import type { ChatMessage, ChatPerson } from '@/hooks/queries/useTeamChat';

jest.mock('@/hooks/queries/useTeamChat', () => ({ useRecentOrders: () => ({ data: [], isLoading: false }) }));

const amit: ChatPerson = { id: 'amit', name: 'Amit Kumar', role: 'staff', team: 'sales', teamLabel: 'GTM', isHead: false };
const KEY = draftKey('me', 'c1');
const empty = { mentions: [], mentionTeams: [], orders: [], quote: null };

beforeEach(() => {
  localStorage.clear();
  resetDraftMemory();
  jest.useFakeTimers();
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
  // jsdom has no object URLs.
  URL.createObjectURL = jest.fn(() => 'blob:preview');
  URL.revokeObjectURL = jest.fn();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const box = () => screen.getByRole('textbox', { name: 'Message #company' }) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value, selectionStart: value.length, selectionEnd: value.length } });
const mount = (props: Partial<React.ComponentProps<typeof Composer>> = {}) =>
  render(<Composer channelName="#company" people={[amit]} teams={[]} onSend={jest.fn()} draftKey={KEY} {...props} />);

describe('draft storage', () => {
  it('keys drafts per person, conversation and thread', () => {
    expect(draftKey('me', 'c1')).toBe('me:c1');
    expect(draftKey('me', 'c1', 'root9')).toBe('me:c1:t:root9');
    expect(draftKey('', 'c1')).toBe(''); // not signed in yet: nothing is kept
  });

  it('saves, reads back after a "reload", and clears', () => {
    saveDraft(KEY, { ...empty, text: 'half a *thought*' });
    resetDraftMemory(); // a reload: memory gone, storage kept
    expect(readDraft(KEY)?.text).toBe('half a *thought*');
    clearDraft(KEY);
    resetDraftMemory();
    expect(readDraft(KEY)).toBeNull();
  });

  it('an empty draft is removed, not stored', () => {
    saveDraft(KEY, { ...empty, text: 'x' });
    saveDraft(KEY, { ...empty, text: '   ' });
    expect(localStorage.getItem(`roavion-chat-draft:${KEY}`)).toBeNull();
    expect(readDraft(KEY)).toBeNull();
  });

  it('drops drafts older than 30 days', () => {
    saveDraft(KEY, { ...empty, text: 'old' }, 1_000);
    resetDraftMemory();
    expect(readDraft(KEY, 1_000 + DRAFT_TTL_MS + 1)).toBeNull();
    expect(localStorage.getItem(`roavion-chat-draft:${KEY}`)).toBeNull();
  });

  it('ignores a corrupt stored value instead of crashing', () => {
    localStorage.setItem(`roavion-chat-draft:${KEY}`, '{not json');
    expect(readDraft(KEY)).toBeNull();
  });

  it('full or blocked storage never throws — the draft lasts in memory for this tab', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    expect(() => saveDraft(KEY, { ...empty, text: 'still here' })).not.toThrow();
    expect(readDraft(KEY)?.text).toBe('still here');
  });

  it('keeps waiting files in memory only', () => {
    const f = new File(['x'], 'a.png', { type: 'image/png' });
    saveDraftFiles(KEY, [f]);
    expect(readDraftFiles(KEY)).toEqual([f]);
    clearDraft(KEY);
    expect(readDraftFiles(KEY)).toEqual([]);
  });

  it('lists conversations with a draft (not thread drafts) and updates when one is sent', () => {
    saveDraft(KEY, { ...empty, text: 'ship *today*' });
    saveDraft(draftKey('me', 'c1', 'r1'), { ...empty, text: 'in a thread' });
    saveDraft(draftKey('someone-else', 'c2'), { ...empty, text: 'not mine' });
    const { result } = renderHook(() => useDraftPreviews('me'));
    expect([...result.current]).toEqual([['c1', 'ship *today*']]);
    act(() => clearDraft(KEY));
    expect(result.current.size).toBe(0);
  });
});

describe('Composer keeps a draft', () => {
  it('words typed, then leaving the conversation, come back on return', () => {
    const first = mount();
    type('Please check the *invoice* for ');
    first.unmount(); // went to another page
    mount();
    expect(box().value).toBe('Please check the *invoice* for ');
  });

  it('is written after a short pause, so a reload keeps it', () => {
    mount();
    type('typed then reloaded');
    act(() => { jest.advanceTimersByTime(400); });
    resetDraftMemory();
    expect(readDraft(KEY)?.text).toBe('typed then reloaded');
  });

  it('keeps who was @mentioned, so they are still notified when it is sent later', () => {
    const first = mount();
    type('hi @Am');
    fireEvent.click(screen.getByRole('option', { name: /Amit Kumar/ }));
    first.unmount();
    const onSend = jest.fn();
    mount({ onSend });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: 'hi @Amit Kumar', mentions: ['amit'] }));
  });

  it('keeps the quoted message', () => {
    const quote = { id: 'q1', kind: 'user', text: 'the original', sender: amit } as ChatMessage;
    const first = mount({ quote });
    type('agreed');
    first.unmount();
    const onSend = jest.fn();
    mount({ onSend, quote: null });
    expect(screen.getByText('Quoting Amit Kumar')).toBeInTheDocument();
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ quoteId: 'q1' }));
  });

  it('keeps files waiting to be sent while switching conversations', () => {
    const first = mount();
    const file = new File(['x'], 'photo.png', { type: 'image/png' });
    fireEvent.paste(box(), { clipboardData: { files: [file] } });
    first.unmount();
    mount();
    expect(screen.getByText('photo.png')).toBeInTheDocument();
  });

  it('sending clears the draft — leaving and returning shows an empty box', () => {
    const first = mount();
    type('done');
    fireEvent.keyDown(box(), { key: 'Enter' });
    first.unmount();
    expect(readDraft(KEY)).toBeNull();
    mount();
    expect(box().value).toBe('');
  });

  it('each conversation has its own draft', () => {
    const a = mount();
    type('for c1');
    a.unmount();
    const b = mount({ draftKey: draftKey('me', 'c2') });
    expect(box().value).toBe('');
    type('for c2');
    b.unmount();
    mount();
    expect(box().value).toBe('for c1');
  });
});
