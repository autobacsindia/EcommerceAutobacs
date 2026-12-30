import { remoteVideoUrl } from '../src/calls/media';

const stream = (videoTracks: number) =>
  ({ getVideoTracks: () => Array(videoTracks).fill({ kind: 'video' }), toURL: () => 'stream-1' }) as unknown as MediaStream;

describe('their picture on a video call', () => {
  it('is shown when they send one', () => {
    expect(remoteVideoUrl(stream(1))).toBe('stream-1');
  });

  it('has no video view when they send sound alone (their camera could not start)', () => {
    expect(remoteVideoUrl(stream(0))).toBeNull();
  });

  it('has no video view before anything arrives', () => {
    expect(remoteVideoUrl(null)).toBeNull();
  });
});
