/**
 * Writing blog posts, and the blog's photos and videos (RV web admin/blog).
 * Pure, tested in tests/blog.test.ts.
 *
 * A post's body is HTML from RV web's editor. The phone writes plain lines and
 * turns them into the HTML that editor would have saved (lib/richText). A saved
 * body opens for editing ONLY when lines → HTML gives back exactly what is
 * saved; anything else (bold, links, pictures) stays read-only.
 */
import type { MediaBody, MediaItem, MediaKind, NewPostBody } from '../api/blogMedia';
import { EMPTY_SEO, seoErrors, seoPayload, type Errors, type SeoDraft } from './catalogueForms';
import { isRichText, linesToRich, notesForEditing } from './richText';

export const MAX_EXCERPT = 500;
export const FORMAT_HINT = 'Start a line with ## for a heading, or with - for a list. Links, bold text and pictures inside the post are added on RV web.';

export const tagList = (s: string) => s.split(',').map((t) => t.trim()).filter(Boolean);

/** A saved body in the phone's box, or null when editing it here would lose something. */
export function bodyForEditing(content: string | null | undefined): string | null {
  const saved = content ?? '';
  if (!saved.trim()) return '';
  if (!isRichText(saved)) return null; // not from the editor: the website may be reading it as HTML
  const n = notesForEditing(saved);
  return n.editable ? n.text : null;
}
/** A new post: the empty lines people leave between paragraphs are spacing, not paragraphs. */
export const newBody = (text: string) => linesToRich(text.split('\n').filter((l) => l.trim()).join('\n'));

export type NewPost = {
  title: string; excerpt: string; text: string; category: string; tags: string; author: string; status: 'draft' | 'published'; featured: boolean; coverImage: string; seo: SeoDraft;
};
export const EMPTY_POST: NewPost = { title: '', excerpt: '', text: '', category: '', tags: '', author: '', status: 'draft', featured: false, coverImage: '', seo: EMPTY_SEO };

export function newPostErrors(d: NewPost): Errors<'title' | 'text' | 'excerpt' | 'seo'> {
  const e: Errors<'title' | 'text' | 'excerpt' | 'seo'> = {};
  if (!d.title.trim()) e.title = 'Give the post a title.';
  if (!d.text.trim()) e.text = 'Please write some content for the post.';
  if (d.excerpt.trim().length > MAX_EXCERPT) e.excerpt = `At most ${MAX_EXCERPT} characters.`;
  const seo = Object.values(seoErrors(d.seo))[0];
  if (seo) e.seo = seo;
  return e;
}
export function newPostBody(d: NewPost): NewPostBody {
  const seo = seoPayload(d.seo, null);
  return {
    type: 'blog', title: d.title.trim(), excerpt: d.excerpt.trim(), content: newBody(d.text), category: d.category.trim(), tags: tagList(d.tags), author: d.author.trim(),
    status: d.status, featured: d.featured, coverImage: d.coverImage, ...(seo && { seo }),
  };
}

/** RV web filters the loaded posts by title. */
export const matchesPost = (p: { title: string; author?: string }, words: string) => {
  const w = words.trim().toLowerCase();
  return !w || [p.title, p.author ?? ''].some((v) => v.toLowerCase().includes(w));
};

// ── photos and videos ────────────────────────────────────────────────────────

/** `group` is a photo's album or a video's category. */
export type MediaDraft = { title: string; url: string; thumbnail: string; group: string; duration: string; description: string; tags: string; featured: boolean };
export const EMPTY_MEDIA: MediaDraft = { title: '', url: '', thumbnail: '', group: '', duration: '', description: '', tags: '', featured: false };
export const mediaDraftOf = (m: MediaItem): MediaDraft => ({
  title: m.title ?? '', url: m.url ?? '', thumbnail: m.thumbnail ?? '', group: (m.type === 'image' ? m.album : m.category) ?? '', duration: m.duration ?? '',
  description: m.description ?? '', tags: (m.tags ?? []).join(', '), featured: !!m.featured,
});
export function mediaErrors(kind: MediaKind, d: MediaDraft): Errors<'title' | 'url'> {
  const e: Errors<'title' | 'url'> = {};
  if (!d.title.trim()) e.title = 'Give it a title.';
  if (!d.url.trim()) e.url = kind === 'image' ? 'Please choose a photo.' : 'Paste the video’s address.';
  else if (kind === 'video' && !/^https?:\/\/\S+$/i.test(d.url.trim())) e.url = 'The address must start with https://.';
  return e;
}
export function mediaBody(kind: MediaKind, d: MediaDraft): MediaBody {
  return {
    title: d.title.trim(), url: d.url.trim(), description: d.description.trim(), tags: tagList(d.tags), featured: d.featured,
    ...(kind === 'image' ? { album: d.group.trim() } : { category: d.group.trim(), duration: d.duration.trim(), thumbnail: d.thumbnail }),
  };
}
/** Only what changed, so a save never puts back an older value of another box. Null when nothing did. */
export function mediaChanges(kind: MediaKind, d: MediaDraft, saved: MediaItem): Partial<MediaBody> | null {
  const [now, was] = [mediaBody(kind, d), mediaBody(kind, mediaDraftOf(saved))];
  const out = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k as keyof MediaBody])));
  return Object.keys(out).length ? out : null;
}
