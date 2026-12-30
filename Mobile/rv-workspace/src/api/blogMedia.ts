/**
 * Writing for the blog (RV web admin/blog). Marketing team + admin (server
 * adminOrMarketing). Lists, edits and comments of posts are catalogueApi.
 *   POST /media/admin/articles                    a new post
 *   GET  /media/admin/media-items?type=&page=&limit=24 · POST · PUT /:id
 *   GET  /media/stats
 *   POST /uploads/signature { folder: 'articles' | 'media' }
 * Neither POST has a repeat guard: go through lib/sendOnce. No deletes here.
 */
import type { ImageUploadCreds } from '../files/imageUpload';
import type { PostStatus } from './catalogue';
import type { SeoDraft } from '../lib/catalogueForms';
import { ApiError, type Http } from './http';

export type MediaKind = 'image' | 'video';
export type MediaItem = {
  _id: string; type: MediaKind; title: string; description?: string; url: string; thumbnail?: string; album?: string; category?: string; tags?: string[];
  featured?: boolean; status?: PostStatus; duration?: string; createdAt?: string;
};
export type MediaPage = { items: MediaItem[]; page: number; pages: number; total: number };
export type MediaBody = { title: string; url: string; description: string; tags: string[]; featured: boolean; album?: string; category?: string; duration?: string; thumbnail?: string };
export type NewPostBody = {
  type: 'blog'; title: string; excerpt: string; content: string; category: string; tags: string[]; author: string; status: PostStatus; featured: boolean; coverImage: string; seo?: SeoDraft;
};
export type BlogStats = {
  articles?: { total?: number; published?: number; news?: number; blogs?: number };
  media?: { images?: number; videos?: number };
  topArticles?: { _id: string; title: string; type?: string; views?: number }[];
};

export interface BlogMediaApi {
  createPost(body: NewPostBody): Promise<void>;
  media(kind: MediaKind, page: number): Promise<MediaPage>;
  createMedia(kind: MediaKind, body: MediaBody): Promise<void>;
  saveMedia(id: string, body: Partial<MediaBody>): Promise<void>;
  stats(): Promise<BlogStats>;
  uploadTarget(folder: 'articles' | 'media', contentType: string, subId?: string): Promise<ImageUploadCreds>;
}

/** Under the posts' key, so saving a post refreshes the counts too. */
export const BLOG_STATS_KEY = ['catalogue', 'posts', 'stats'] as const;
export const MEDIA_KEY = ['catalogue', 'media'] as const;
const ITEMS = '/media/admin/media-items';

export function createBlogMediaApi(http: Http): BlogMediaApi {
  return {
    async createPost(body) { await http.post('/media/admin/articles', body); },
    async media(kind, page) {
      const r = await http.get<{ data?: MediaItem[]; pagination?: { pages?: number; total?: number } }>(`${ITEMS}?type=${kind}&page=${page}&limit=24`);
      return { items: r.data ?? [], page, pages: r.pagination?.pages ?? 1, total: r.pagination?.total ?? 0 };
    },
    async createMedia(kind, body) { await http.post(ITEMS, { type: kind, ...body }); },
    async saveMedia(id, body) { await http.put(`${ITEMS}/${encodeURIComponent(id)}`, body); },
    stats: async () => (await http.get<{ data?: BlogStats }>('/media/stats')).data ?? {},
    uploadTarget: (folder, contentType, subId) => http.post<ImageUploadCreds>('/uploads/signature', { folder, ...(subId && { subId }), files: [{ contentType }] }),
  };
}

/** Demo: `addPost` puts a new post on the demo posts list. */
export function createMockBlogMediaApi(addPost: (b: NewPostBody) => void): BlogMediaApi {
  const wait = () => new Promise((r) => setTimeout(r, 300));
  const items: MediaItem[] = [
    { _id: 'mi1', type: 'image', title: 'Kochi meet-up', url: 'https://example.test/meet.jpg', album: 'Events', tags: ['meet'], status: 'published', createdAt: new Date().toISOString() },
    { _id: 'mi2', type: 'video', title: 'Fitting a roof rack', url: 'https://www.youtube.com/watch?v=demo', category: 'Tutorials', duration: '3:45', status: 'published', createdAt: new Date().toISOString() },
  ];
  return {
    async createPost(body) { await wait(); addPost(body); },
    async media(kind) { await wait(); const rows = items.filter((m) => m.type === kind); return { items: rows.map((m) => ({ ...m })), page: 1, pages: 1, total: rows.length }; },
    async createMedia(kind, body) { await wait(); items.unshift({ _id: `mi${Date.now()}`, type: kind, status: 'published', createdAt: new Date().toISOString(), ...body }); },
    async saveMedia(id, body) {
      await wait();
      const m = items.find((x) => x._id === id);
      if (!m) throw new ApiError('Media item not found', 404);
      Object.assign(m, body);
    },
    async stats() { await wait(); return { articles: { total: 2, published: 1, news: 0, blogs: 1 }, media: { images: 1, videos: 1 }, topArticles: [{ _id: 'a1', title: 'Five upgrades for a monsoon road trip', type: 'blog', views: 1240 }] }; },
    async uploadTarget() { return { provider: 'mock' }; },
  };
}
