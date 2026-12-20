import { acceptedType, downloadUrl, fileProblem, fileUrl, isVoice, nextVoiceRate, prettySize, voiceClock } from '../src/lib/files';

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

describe('voice messages', () => {
  test('recorded audio is accepted and recognised; other audio is not', () => {
    expect(acceptedType('audio/mp4')).toBe(true);
    expect(acceptedType('audio/aac')).toBe(true);
    expect(acceptedType('audio/wav')).toBe(false);
    expect(isVoice({ mime: 'audio/mp4' })).toBe(true);
    expect(isVoice({ mime: 'video/mp4' })).toBe(false);
    expect(isVoice({})).toBe(false);
  });

  test('voiceClock shows m:ss', () => {
    expect(voiceClock(0)).toBe('0:00');
    expect(voiceClock(7_400)).toBe('0:07');
    expect(voiceClock(92_000)).toBe('1:32');
    expect(voiceClock(-5)).toBe('0:00');
  });
});

describe('voice message speed', () => {
  test('1× → 1.5× → 2× → back to 1×', () => {
    expect(nextVoiceRate(1)).toBe(1.5);
    expect(nextVoiceRate(1.5)).toBe(2);
    expect(nextVoiceRate(2)).toBe(1);
  });
});
