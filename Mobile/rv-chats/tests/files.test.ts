import { downloadUrl, fileProblem, fileUrl, prettySize } from '../src/lib/files';

test('attachment paths resolve against the API host; full URLs are kept', () => {
  expect(fileUrl('https://api.autobacsindia.com/api/v1', '/api/v1/chat/channels/x/files/a.pdf')).toBe('https://api.autobacsindia.com/api/v1/chat/channels/x/files/a.pdf');
  expect(fileUrl('http://10.0.0.5:8080/api/v1', '/api/v1/chat/channels/x/files/a.pdf')).toBe('http://10.0.0.5:8080/api/v1/chat/channels/x/files/a.pdf');
  expect(fileUrl('https://api.x/api/v1', 'https://res.cloudinary.com/a.jpg')).toBe('https://res.cloudinary.com/a.jpg');
  expect(downloadUrl('/api/v1/chat/channels/x/files/a.pdf')).toBe('/api/v1/chat/channels/x/files/a.pdf?download=1');
});

test('only what the server accepts, within its size limits', () => {
  expect(fileProblem({ name: 'a.jpg', mime: 'image/jpeg', size: 1000 })).toBeNull();
  expect(fileProblem({ name: 'a.heic', mime: 'image/heic' })).toMatch(/can't be sent/);
  expect(fileProblem({ name: 'a.exe', mime: 'application/x-msdownload' })).toMatch(/can't be sent/);
  expect(fileProblem({ name: 'big.pdf', mime: 'application/pdf', size: 11 * 1024 * 1024 })).toMatch(/too big/);
  expect(fileProblem({ name: 'clip.mp4', mime: 'video/mp4', size: 30 * 1024 * 1024 })).toBeNull();
  expect(fileProblem({ name: 'long.mp4', mime: 'video/mp4', size: 41 * 1024 * 1024 })).toMatch(/40 MB/);
  expect(prettySize(1536)).toBe('2 KB');
});
