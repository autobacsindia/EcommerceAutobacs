/**
 * Test stand-ins for browser → storage uploads (src/lib/directUpload.ts):
 * a fake XMLHttpRequest that records each PUT, and the answer our API gives
 * to "…/uploads" (one presigned target per file).
 */
export type Put = { url: string; type: string | null; name: string; size: number };

export function installFakeXHR(status = () => 200): Put[] {
  const puts: Put[] = [];
  class FakeXHR {
    status = 0;
    upload: { onprogress?: (e: unknown) => void } = {};
    onload?: () => void;
    onerror?: () => void;
    private url = '';
    private type: string | null = null;
    open(_m: string, url: string) { this.url = url; }
    setRequestHeader(k: string, v: string) { if (k === 'Content-Type') this.type = v; }
    send(body: File) {
      puts.push({ url: this.url, type: this.type, name: body.name, size: body.size });
      this.upload.onprogress?.({ lengthComputable: true, loaded: body.size, total: body.size });
      this.status = status();
      setTimeout(() => this.onload?.(), 0);
    }
  }
  global.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
  return puts;
}

/** What POST …/uploads answers: key `k<i>-<name>` per file. */
export const uploadTargets = (body: { files: { name: string; type: string }[] }) => ({
  uploads: body.files.map((f, i) => ({ key: `k${i}-${f.name}`, uploadUrl: `https://r2.test/put/k${i}`, contentType: f.type || 'application/octet-stream' })),
});
