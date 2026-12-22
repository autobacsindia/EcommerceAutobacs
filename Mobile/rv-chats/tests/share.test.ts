/** Something shared into RV Chats from another app (src/share, plugins/withShareIn.js). */
import type { LocalFile } from '../src/api/types';
import { MAX_FILES, MAX_VIDEO_BYTES } from '../src/lib/files';
import { draftKey, draftRev, getDraft, loadDrafts, placeDraft, setDraft } from '../src/lib/drafts';
import { chatIsUnder, checkFiles, describeShare, fitDraft, isSharePath, joinText, sharedFile, sharedText } from '../src/share/shared';
import { redirectSystemPath } from '../app/+native-intent';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { addShareIn } = require('../plugins/withShareIn');

const file = (name: string, size = 10, mime = 'image/jpeg'): LocalFile => ({ uri: `file:///c/${name}`, name, mime, size });

describe('the link that opens the app', () => {
  test('a share is not a screen: start normally when closed, stay put when open', () => {
    for (const path of ['rvchats://expo-sharing', 'expo-sharing', '/expo-sharing?x=1']) {
      expect(isSharePath(path)).toBe(true);
      expect(redirectSystemPath({ path, initial: true })).toBe('/');
      expect(redirectSystemPath({ path, initial: false })).toBeNull();
    }
  });
  test('the Google return and ordinary links still work', () => {
    expect(redirectSystemPath({ path: 'rvchats://auth/google?code=1', initial: true })).toBe('/login');
    expect(redirectSystemPath({ path: '/chat/abc', initial: false })).toBe('/chat/abc');
    expect(isSharePath('/expo-sharing-tips')).toBe(false);
    expect(isSharePath(undefined)).toBe(false);
  });
});

describe('what was shared', () => {
  test('words and links are kept as they were', () => {
    expect(sharedText([{ value: ' https://a.in/x?q=1 ', shareType: 'url' }, { value: 'hello', shareType: 'text' }, { value: 'content://1', shareType: 'image' }])).toBe('https://a.in/x?q=1\nhello');
  });
  test('a file: a usable address, a name with an ending, its real type', () => {
    expect(sharedFile({ value: 'content://1', shareType: 'image', mimeType: 'image/*', contentMimeType: 'image/jpeg', contentUri: 'file:/data/c/1000012', originalName: '1000012', contentSize: 5 }))
      .toEqual({ uri: 'file:///data/c/1000012', name: '1000012.jpg', mime: 'image/jpeg', size: 5 });
    expect(sharedFile({ value: 'x', shareType: 'file', mimeType: 'application/octet-stream', contentMimeType: null, contentUri: 'file:///d/Rates.dwg', originalName: 'Rates.dwg', contentSize: null }))
      .toEqual({ uri: 'file:///d/Rates.dwg', name: 'Rates.dwg', mime: 'application/octet-stream' });
    expect(sharedFile({ value: 'x', shareType: 'video', contentMimeType: 'video/mp4', contentUri: 'file:///d/unknown', originalName: 'unknown' })?.name).toBe('video.mp4');
    expect(sharedFile({ value: 'x', shareType: 'image', contentUri: null })).toBeNull();
  });
  test('a file over the limit is left out with a reason, the rest stay', () => {
    const { ok, problems } = checkFiles([file('a.jpg'), file('big.mp4', MAX_VIDEO_BYTES + 1, 'video/mp4')]);
    expect(ok.map((f) => f.name)).toEqual(['a.jpg']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('big.mp4');
  });
  test('files already waiting in that chat count towards one message’s limit', () => {
    const had = Array.from({ length: MAX_FILES - 1 }, (_, i) => file(`h${i}.jpg`));
    const { fit, problems } = fitDraft(had, [file('a.jpg'), file('b.jpg')]);
    expect(fit.map((f) => f.name)).toEqual(['a.jpg']);
    expect(problems[0]).toContain(String(MAX_FILES));
    expect(fitDraft([], [file('a.jpg')]).problems).toEqual([]);
  });
  test('one line about it', () => {
    expect(describeShare('hello', [])).toBe('hello');
    expect(describeShare('', [file('a.pdf', 1, 'application/pdf')])).toBe('a.pdf');
    expect(describeShare('', [file('a.jpg'), file('b.jpg')])).toBe('2 photos');
    expect(describeShare('', [file('a.jpg'), file('b.pdf', 1, 'application/pdf')])).toBe('2 files');
  });
});

describe('into the chat’s typing box', () => {
  test('words already typed are kept, and an open box is told to start again', async () => {
    await loadDrafts();
    const key = draftKey('anu', 'c1');
    setDraft(key, { text: 'See this', files: [], mentions: [] });
    const rev = draftRev(key);
    placeDraft(key, { text: joinText('See this', 'https://a.in'), files: [file('a.jpg')], mentions: [] });
    expect(getDraft(key)).toMatchObject({ text: 'See this\nhttps://a.in', files: [{ name: 'a.jpg' }] });
    expect(draftRev(key)).toBe(rev + 1);
    expect(draftRev(draftKey('ravi', 'c1'))).toBe(0); // another account's box is untouched
  });
  test('joining', () => {
    expect(joinText('', 'x')).toBe('x');
    expect(joinText('  ', 'x')).toBe('x');
    expect(joinText('typed ', '')).toBe('typed ');
  });
  test('goes back to the chat when it is right underneath, not to its Order updates', () => {
    const share = { name: 'share' };
    expect(chatIsUnder([{ name: '(tabs)' }, { name: 'chat/[id]', params: { id: 'c1' } }, share], 'c1')).toBe(true);
    expect(chatIsUnder([{ name: 'chat/[id]', params: { id: 'c1', view: 'updates' } }, share], 'c1')).toBe(false);
    expect(chatIsUnder([{ name: 'chat/[id]', params: { id: 'c2' } }, share], 'c1')).toBe(false);
    expect(chatIsUnder([share], 'c1')).toBe(false);
    expect(chatIsUnder(undefined, 'c1')).toBe(false);
  });
});

describe('withShareIn (Android build)', () => {
  const activity = `package in.autobacs.rvchats

import android.os.Bundle

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }
}
`;
  test('tidies the share before expo-sharing sees it, once', () => {
    const out = addShareIn(activity) as string;
    expect(out).toContain('import android.content.Intent\n');
    expect(out).toMatch(/setIntent\(tidyShare\(intent\)\)\n\s*super\.onCreate\(null\)/);
    expect(out).toContain('super.onNewIntent(tidyShare(intent))');
    expect(addShareIn(out)).toBe(out);
  });
  test('stops the build when MainActivity has changed shape, instead of dropping it quietly', () => {
    expect(() => addShareIn('class Other {}')).toThrow(/withShareIn/);
    expect(() => addShareIn(activity.replace('super.onCreate(null)', ''))).toThrow(/create not found/);
  });
});
