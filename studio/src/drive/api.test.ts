import { describe, expect, it, vi } from 'vitest';
import { DriveClient, GOOGLE_DOC_MIME, MULTIPART_LIMIT, escapeQuery } from './api';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function client(handler: (url: string, init: RequestInit) => Response | Promise<Response>, extra: Partial<ConstructorParameters<typeof DriveClient>[0]> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: any, init: any = {}) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  });
  const getToken = vi.fn(async (force?: boolean) => (force ? 'fresh' : 'tok'));
  const sleep = vi.fn(async () => {});
  const c = new DriveClient({ getToken, fetch: fetch as any, sleep, ...extra });
  return { c, calls, fetch, getToken, sleep };
}

const bodyText = (b: unknown) => (typeof b === 'string' ? b : new TextDecoder().decode(b as Uint8Array));

describe('escapeQuery', () => {
  it('escapes quotes and backslashes', () => {
    expect(escapeQuery(`Bob's \\ "draft"`)).toBe(`Bob\\'s \\\\ "draft"`);
  });
});

describe('folders', () => {
  it('finds an existing folder with an escaped, trashed=false query and caches it', async () => {
    const { c, calls } = client(() => json({ files: [{ id: 'F1', name: "Bob's" }] }));
    const a = await c.findOrCreateFolder("Bob's");
    const b = await c.findOrCreateFolder("Bob's");
    expect(a.id).toBe('F1');
    expect(b).toBe(a);
    expect(calls).toHaveLength(1);
    const q = new URL(calls[0].url).searchParams.get('q')!;
    expect(q).toBe(`name = 'Bob\\'s' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false`);
    expect((calls[0].init.headers as Headers).get('Authorization')).toBe('Bearer tok');
  });

  it('creates the folder when none is found', async () => {
    const { c, calls } = client(url => (url.includes('?q=') ? json({ files: [] }) : json({ id: 'NEW', name: 'X', webViewLink: 'https://drive/x' })));
    const f = await c.findOrCreateFolder('X', 'PARENT');
    expect(f.id).toBe('NEW');
    expect(new URL(calls[0].url).searchParams.get('q')).toContain(`'PARENT' in parents`);
    expect(calls[1].init.method).toBe('POST');
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ name: 'X', mimeType: 'application/vnd.google-apps.folder', parents: ['PARENT'] });
    // createFolder results are cached too
    await c.findOrCreateFolder('X', 'PARENT');
    expect(calls).toHaveLength(2);
  });
});

describe('multipart upload', () => {
  it('sends multipart/related with metadata (incl. conversion) and the content', async () => {
    const { c, calls } = client(() => json({ id: 'D', name: 'Doc', webViewLink: 'https://docs/d' }));
    const f = await c.upload({ name: 'Doc', mimeType: 'text/html', data: '<p>Héllo</p>', parents: ['P'], convertTo: GOOGLE_DOC_MIME });
    expect(f.webViewLink).toBe('https://docs/d');
    const { url, init } = calls[0];
    expect(url).toBe('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink');
    const ct = (init.headers as Headers).get('Content-Type')!;
    const boundary = ct.match(/^multipart\/related; boundary=(.+)$/)![1];
    const body = bodyText(init.body);
    const parts = body.split(`--${boundary}`);
    expect(parts[1]).toContain('Content-Type: application/json; charset=UTF-8');
    expect(JSON.parse(parts[1].split('\r\n\r\n')[1])).toEqual({ name: 'Doc', parents: ['P'], mimeType: GOOGLE_DOC_MIME });
    expect(parts[2]).toBe('\r\nContent-Type: text/html\r\n\r\n<p>Héllo</p>\r\n');
    expect(parts[3]).toBe('--');
  });
});

describe('retries and errors', () => {
  it('backs off on 429 and 503, honouring Retry-After', async () => {
    let n = 0;
    const { c, sleep } = client(() => (++n === 1 ? json({ error: { message: 'slow' } }, 429, { 'Retry-After': '3' }) : n === 2 ? json({}, 503) : json({ files: [{ id: 'A', name: 'a' }] })));
    await c.findOrCreateFolder('a');
    expect(sleep).toHaveBeenCalledTimes(2);
    expect((sleep.mock.calls[0] as any)[0]).toBeGreaterThanOrEqual(3000);
    expect((sleep.mock.calls[1] as any)[0]).toBeGreaterThanOrEqual(1000); // 500 * 2^1
  });

  it('retries a 403 rateLimitExceeded but not other 403s', async () => {
    let n = 0;
    const { c } = client(() => (++n === 1 ? json({ error: { message: 'rl', errors: [{ reason: 'userRateLimitExceeded' }] } }, 403) : json({ files: [{ id: 'A', name: 'a' }] })));
    await expect(c.findOrCreateFolder('a')).resolves.toMatchObject({ id: 'A' });
    const { c: c2 } = client(() => json({ error: { message: 'full', errors: [{ reason: 'storageQuotaExceeded' }] } }, 403));
    await expect(c2.createFolder('a')).rejects.toMatchObject({ code: 'storage_full', status: 403 });
  });

  it('gives up with rate_limited after maxRetries', async () => {
    const { c, fetch } = client(() => json({}, 429), { maxRetries: 2 });
    await expect(c.createFolder('a')).rejects.toMatchObject({ code: 'rate_limited' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('refreshes the token once on 401', async () => {
    let n = 0;
    const { c, getToken, calls } = client(() => (++n === 1 ? json({}, 401) : json({ id: 'A', name: 'a' })));
    getToken.mockImplementation(async (force?: boolean) => (force || n >= 1 ? 'fresh' : 'tok'));
    await c.createFolder('a');
    expect(getToken).toHaveBeenCalledWith(true);
    expect((calls[1].init.headers as Headers).get('Authorization')).toBe('Bearer fresh');
  });

  it('turns a second 401 into unauthorized', async () => {
    const { c } = client(() => json({ error: { message: 'Invalid Credentials' } }, 401));
    await expect(c.createFolder('a')).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('retries network errors then reports network', async () => {
    const { c } = client(() => { throw new TypeError('Failed to fetch'); }, { maxRetries: 1 });
    await expect(c.createFolder('a')).rejects.toMatchObject({ code: 'network' });
  });

  it('stops on abort', async () => {
    const ac = new AbortController();
    ac.abort();
    const { c, fetch } = client(() => json({}), { signal: ac.signal });
    await expect(c.createFolder('a')).rejects.toMatchObject({ code: 'aborted' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('resumable upload', () => {
  it('is used above 5 MB and resumes from the Range the session reports', async () => {
    const big = new Uint8Array(MULTIPART_LIMIT + 10).fill(7);
    const total = big.length;
    let puts = 0;
    const { c, calls } = client((url, init) => {
      if (url.includes('uploadType=resumable')) return new Response(null, { status: 200, headers: { Location: 'https://upload.example/session1' } });
      const range = new Headers(init.headers).get('Content-Range');
      puts++;
      if (puts === 1) return json({}, 503); // the first PUT fails...
      if (range === `bytes */${total}`) return new Response(null, { status: 308, headers: { Range: 'bytes=0-999' } });
      return json({ id: 'Z', name: 'b.zip', webViewLink: 'https://drive/z' });
    }, { maxRetries: 2 });
    const f = await c.upload({ name: 'b.zip', mimeType: 'application/zip', data: big, parents: ['P'] });
    expect(f.id).toBe('Z');
    const start = calls[0];
    expect(start.url).toContain('uploadType=resumable');
    expect(new Headers(start.init.headers).get('X-Upload-Content-Length')).toBe(String(total));
    expect(JSON.parse(start.init.body as string)).toEqual({ name: 'b.zip', parents: ['P'] });
    expect(new Headers(calls[1].init.headers).get('Content-Range')).toBe(`bytes 0-${total - 1}/${total}`);
    expect(new Headers(calls[2].init.headers).get('Content-Range')).toBe(`bytes */${total}`);
    const last = calls[3];
    expect(new Headers(last.init.headers).get('Content-Range')).toBe(`bytes 1000-${total - 1}/${total}`);
    expect((last.init.body as Uint8Array).length).toBe(total - 1000);
  });
});
