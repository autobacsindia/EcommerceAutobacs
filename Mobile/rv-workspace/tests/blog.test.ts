import { createBlogMediaApi, type MediaItem } from '../src/api/blogMedia';
import { ApiError, type Http } from '../src/api/http';
import { bodyForEditing, EMPTY_POST, matchesPost, mediaBody, mediaChanges, mediaDraftOf, mediaErrors, newBody, newPostBody, newPostErrors } from '../src/lib/blogForms';
import { linesToRich } from '../src/lib/richText';
import { createSendGuard } from '../src/lib/sendOnce';

describe('a post’s body never loses formatting', () => {
  test('opens for editing only when it goes back exactly as saved', () => {
    const plain = '<h2>Wipers</h2><p>Rain &amp; dust.</p><ul><li><p>Front</p></li><li><p>Rear</p></li></ul>';
    const text = bodyForEditing(plain);
    expect(text).toBe('## Wipers\nRain & dust.\n• Front\n• Rear');
    expect(linesToRich(text!)).toBe(plain);
  });
  test.each([
    '<p>With <strong>bold</strong></p>', '<p><a href="https://x.in">link</a></p>', '<p>One</p><img src="https://x.in/a.jpg">', '<p style="text-align: center">Middle</p>',
    '<div>Old import</div>', '<img src="a.jpg">', 'Plain words with <b>a tag</b>', 'Plain words',
  ])('stays read-only: %s', (html) => expect(bodyForEditing(html)).toBeNull());
  test('an empty body can be written', () => expect([bodyForEditing(''), bodyForEditing(null)]).toEqual(['', '']));
});

test('a new post: typed text cannot become a tag, and blank lines are only spacing', () => {
  expect(newBody('Hello\n\n<script>x</script> & more\n\n- a\n- b')).toBe('<p>Hello</p><p>&lt;script&gt;x&lt;/script&gt; &amp; more</p><ul><li><p>a</p></li><li><p>b</p></li></ul>');
  const d = { ...EMPTY_POST, title: ' T ', text: 'Body', tags: 'a, ,b' };
  expect(newPostBody(d)).toEqual({ type: 'blog', title: 'T', excerpt: '', content: '<p>Body</p>', category: '', tags: ['a', 'b'], author: '', status: 'draft', featured: false, coverImage: '' });
  expect(newPostBody({ ...d, seo: { ...d.seo, metaTitle: 'M' } }).seo?.metaTitle).toBe('M');
  expect(newPostErrors(EMPTY_POST)).toEqual({ title: 'Give the post a title.', text: 'Please write some content for the post.' });
  expect(newPostErrors({ ...d, excerpt: 'x'.repeat(501) })).toEqual({ excerpt: 'At most 500 characters.' });
  expect(newPostErrors(d)).toEqual({});
});

test('search looks at the title and the author', () => {
  const p = { title: 'Monsoon Tips', author: 'Asha' };
  expect([matchesPost(p, 'monsoon'), matchesPost(p, 'ash'), matchesPost(p, 'thar'), matchesPost(p, ' ')]).toEqual([true, true, false, true]);
});

describe('photos and videos', () => {
  const video: MediaItem = { _id: 'v', type: 'video', title: 'Rack', url: 'https://youtu.be/x', category: 'Tutorials', duration: '3:45', tags: ['a'] };
  test('what must be filled in', () => {
    expect(mediaErrors('image', mediaDraftOf({ ...video, type: 'image', title: '', url: '' }))).toEqual({ title: 'Give it a title.', url: 'Please choose a photo.' });
    expect(mediaErrors('video', { ...mediaDraftOf(video), url: 'youtu.be/x' })).toEqual({ url: 'The address must start with https://.' });
    expect(mediaErrors('video', mediaDraftOf(video))).toEqual({});
  });
  test('a photo has an album, a video a category and duration; an edit sends only what changed', () => {
    expect(mediaBody('image', { ...mediaDraftOf(video), group: 'Events' })).toEqual({ title: 'Rack', url: 'https://youtu.be/x', description: '', tags: ['a'], featured: false, album: 'Events' });
    expect(mediaChanges('video', mediaDraftOf(video), video)).toBeNull();
    expect(mediaChanges('video', { ...mediaDraftOf(video), group: 'Promos', featured: true }, video)).toEqual({ category: 'Promos', featured: true });
  });
});

test('the requests are RV web’s', async () => {
  const calls: unknown[] = [];
  const on = (m: string) => async (path: string, body?: unknown) => { calls.push([m, path, body]); return {}; };
  const api = createBlogMediaApi({ get: on('GET'), post: on('POST'), put: on('PUT') } as unknown as Http);
  await expect(api.media('video', 2)).resolves.toEqual({ items: [], page: 2, pages: 1, total: 0 });
  await expect(api.stats()).resolves.toEqual({});
  await api.saveMedia('a/1', { title: 'T' });
  await api.uploadTarget('media', 'image/jpeg', 'm1');
  await api.uploadTarget('articles', 'image/png');
  expect(calls).toEqual([
    ['GET', '/media/admin/media-items?type=video&page=2&limit=24', undefined],
    ['GET', '/media/stats', undefined],
    ['PUT', '/media/admin/media-items/a%2F1', { title: 'T' }],
    ['POST', '/uploads/signature', { folder: 'media', subId: 'm1', files: [{ contentType: 'image/jpeg' }] }],
    ['POST', '/uploads/signature', { folder: 'articles', files: [{ contentType: 'image/png' }] }],
  ]);
});

test('a new post is made once when pressed twice, and once when the first answer is lost', async () => {
  const posts = [{ _id: 'old', title: 'T' }];
  let answer = false;
  const post = jest.fn(async () => { posts.push({ _id: `n${posts.length}`, title: 'T' }); if (!answer) throw new ApiError('lost', 0, 'TIMEOUT'); return {}; });
  const api = createBlogMediaApi({ post } as unknown as Http);
  const guard = createSendGuard();
  const press = () => guard.run({ key: 'new-post', what: 'T', send: () => api.createPost(newPostBody({ ...EMPTY_POST, title: 'T', text: 'b' })), list: async () => posts.filter((p) => p.title === 'T').map((p) => p._id) });
  await expect(Promise.all([press(), press()])).resolves.toEqual(['found', 'busy']);
  answer = true;
  expect(post).toHaveBeenCalledTimes(1);
});
