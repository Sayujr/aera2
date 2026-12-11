// Minimal Google Drive v3 REST client over fetch. Only what "Send to Google Drive" needs:
// folders, multipart upload (<= 5 MB), resumable upload (> 5 MB), retries with backoff,
// and a per-client cache of folder ids so one run never creates the same folder twice.

import { DriveError } from './errors';

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FIELDS = 'id,name,mimeType,webViewLink';
/** Above this many bytes we use a resumable upload. */
export const MULTIPART_LIMIT = 5 * 1024 * 1024;

export interface DriveFile {
  id: string;
  name: string;
  mimeType?: string;
  webViewLink?: string;
}

export interface UploadParams {
  name: string;
  /** Mime type of `data`, e.g. text/html, application/zip. */
  mimeType: string;
  data: string | Uint8Array;
  parents?: string[];
  /** Ask Drive to convert, e.g. GOOGLE_DOC_MIME to turn HTML into a Google Doc. */
  convertTo?: string;
}

export interface DriveClientOptions {
  /** Returns an access token; `true` means the last one was rejected, get a fresh one. */
  getToken: (forceRefresh?: boolean) => Promise<string>;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** Retries after the first attempt for 429/5xx/network errors. Default 5. */
  maxRetries?: number;
  /** Base backoff delay in ms (doubles each retry, plus jitter). Default 500. */
  baseDelayMs?: number;
  /** Injected for tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Escape a value for a Drive `q` string literal: backslash and single quote. */
export const escapeQuery = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

const enc = new TextEncoder();
const toBytes = (d: string | Uint8Array) => (typeof d === 'string' ? enc.encode(d) : d);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const abortError = () => new DriveError('aborted', 'Cancelled.');

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const RATE_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'sharingRateLimitExceeded']);

async function readError(res: Response): Promise<{ message: string; reason?: string }> {
  try {
    const j = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[]; status?: string } };
    return { message: j.error?.message || `${res.status} ${res.statusText}`, reason: j.error?.errors?.[0]?.reason };
  } catch {
    return { message: `${res.status} ${res.statusText}` };
  }
}

export class DriveClient {
  private readonly opts: Required<Omit<DriveClientOptions, 'signal'>> & { signal?: AbortSignal };
  /** parentId|name -> folder id, for this client's lifetime (one send). */
  private readonly folderCache = new Map<string, Promise<DriveFile>>();

  constructor(opts: DriveClientOptions) {
    this.opts = {
      fetch: opts.fetch ?? ((...a) => globalThis.fetch(...a)),
      maxRetries: opts.maxRetries ?? 5,
      baseDelayMs: opts.baseDelayMs ?? 500,
      sleep: opts.sleep ?? defaultSleep,
      getToken: opts.getToken,
      signal: opts.signal,
    };
  }

  /**
   * fetch with auth, abort, a single token refresh on 401, and exponential backoff on
   * 429 / 5xx / rate-limit 403 / network errors. Returns the OK (or 308) response.
   */
  async request(url: string, init: RequestInit = {}, { ok: okStatuses = [], retry = true }: { ok?: number[]; retry?: boolean } = {}): Promise<Response> {
    const { signal } = this.opts;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw abortError();
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${await this.opts.getToken(false)}`);
      let res: Response;
      try {
        res = await this.opts.fetch(url, { ...init, headers, signal });
      } catch (e) {
        if (signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) throw abortError();
        if (retry && attempt < this.opts.maxRetries) {
          await this.backoff(attempt);
          continue;
        }
        throw new DriveError('network', 'Could not reach Google Drive.', { cause: e });
      }
      if (res.ok || okStatuses.includes(res.status)) return res;

      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await this.opts.getToken(true);
        attempt--; // a token refresh does not count as a retry
        continue;
      }
      const err = await readError(res);
      const retryable = res.status === 429 || res.status >= 500 || (res.status === 403 && !!err.reason && RATE_REASONS.has(err.reason));
      if (retryable && retry && attempt < this.opts.maxRetries) {
        await this.backoff(attempt, res.headers.get('Retry-After'));
        continue;
      }
      if (res.status === 401) throw new DriveError('unauthorized', err.message, { status: 401, reason: err.reason });
      if (retryable) throw new DriveError('rate_limited', err.message, { status: res.status, reason: err.reason });
      if (err.reason === 'storageQuotaExceeded' || err.reason === 'quotaExceeded')
        throw new DriveError('storage_full', err.message, { status: res.status, reason: err.reason });
      throw new DriveError('http', `Google Drive error: ${err.message}`, { status: res.status, reason: err.reason });
    }
  }

  private async backoff(attempt: number, retryAfter?: string | null) {
    let ms = this.opts.baseDelayMs * 2 ** attempt + Math.random() * this.opts.baseDelayMs;
    const ra = retryAfter ? Number(retryAfter) : NaN;
    if (Number.isFinite(ra) && ra >= 0) ms = Math.max(ms, ra * 1000);
    await this.opts.sleep(Math.min(ms, 60_000), this.opts.signal);
  }

  private async json<T>(url: string, init?: RequestInit): Promise<T> {
    return (await (await this.request(url, init)).json()) as T;
  }

  /** Create a folder (always new). `parentId` defaults to My Drive's root. */
  async createFolder(name: string, parentId?: string): Promise<DriveFile> {
    const meta: Record<string, unknown> = { name, mimeType: FOLDER_MIME };
    if (parentId) meta.parents = [parentId];
    const f = await this.json<DriveFile>(`${API}?fields=${FIELDS}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(meta),
    });
    this.folderCache.set(cacheKey(name, parentId), Promise.resolve(f));
    return f;
  }

  /**
   * Find a non-trashed folder by exact name under `parentId` (default: My Drive root), or create it.
   * With the drive.file scope this only finds folders this app created.
   */
  findOrCreateFolder(name: string, parentId?: string): Promise<DriveFile> {
    const key = cacheKey(name, parentId);
    const hit = this.folderCache.get(key);
    if (hit) return hit;
    const p = (async () => {
      const q = `name = '${escapeQuery(name)}' and mimeType = '${FOLDER_MIME}' and '${escapeQuery(parentId || 'root')}' in parents and trashed = false`;
      const url = `${API}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(`files(${FIELDS})`)}&orderBy=createdTime&pageSize=10&spaces=drive`;
      const { files } = await this.json<{ files?: DriveFile[] }>(url);
      if (files && files.length) return files[0];
      const meta: Record<string, unknown> = { name, mimeType: FOLDER_MIME };
      if (parentId) meta.parents = [parentId];
      return this.json<DriveFile>(`${API}?fields=${FIELDS}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(meta),
      });
    })();
    this.folderCache.set(key, p);
    p.catch(() => this.folderCache.delete(key));
    return p;
  }

  /** Upload a file, choosing multipart or resumable by size. */
  upload(params: UploadParams): Promise<DriveFile> {
    const bytes = toBytes(params.data);
    return bytes.length > MULTIPART_LIMIT ? this.uploadResumable({ ...params, data: bytes }) : this.uploadMultipart({ ...params, data: bytes });
  }

  /** One-request multipart/related upload (metadata JSON + content). */
  async uploadMultipart(params: UploadParams): Promise<DriveFile> {
    const boundary = `rs-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const meta = metadata(params);
    const body = concat([
      enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`),
      enc.encode(`--${boundary}\r\nContent-Type: ${params.mimeType}\r\n\r\n`),
      toBytes(params.data),
      enc.encode(`\r\n--${boundary}--`),
    ]);
    return this.json<DriveFile>(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: body as BodyInit,
    });
  }

  /**
   * Resumable upload: start a session, PUT the bytes; if the PUT fails, ask the session how
   * much arrived and send the rest. Used for large .docx / .scriv.zip files.
   */
  async uploadResumable(params: UploadParams): Promise<DriveFile> {
    const bytes = toBytes(params.data);
    const total = bytes.length;
    const start = await this.request(`${UPLOAD}?uploadType=resumable&fields=${FIELDS}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': params.mimeType,
        'X-Upload-Content-Length': String(total),
      },
      body: JSON.stringify(metadata(params)),
    });
    const session = start.headers.get('Location');
    if (!session) throw new DriveError('http', 'Google Drive did not return an upload session.');

    let offset = 0;
    for (let attempt = 0; ; attempt++) {
      if (this.opts.signal?.aborted) throw abortError();
      if (attempt > this.opts.maxRetries) throw new DriveError('network', 'The upload to Google Drive kept stopping part way.');
      try {
        // The session URL is itself the credential; Drive accepts (and ignores) the auth header.
        const res = await this.request(
          session,
          {
            method: 'PUT',
            headers: { 'Content-Range': total ? `bytes ${offset}-${total - 1}/${total}` : 'bytes */0' },
            body: bytes.subarray(offset) as BodyInit,
          },
          // a failed PUT is not simply repeated: we ask the session what arrived first (below)
          { ok: [308], retry: false },
        );
        if (res.status !== 308) return (await res.json()) as DriveFile;
        offset = nextOffset(res, offset);
      } catch (e) {
        // Only resume after a dropped connection, 429 or 5xx; anything else (expired session 404/410, 400, quota) is final.
        const resumable = e instanceof DriveError && (e.code === 'network' || e.status === 429 || (e.status ?? 0) >= 500);
        if (!resumable) throw e;
        if (attempt >= this.opts.maxRetries) throw e;
        await this.backoff(attempt);
        // Ask how many bytes the session has.
        const st = await this.request(session, { method: 'PUT', headers: { 'Content-Range': `bytes */${total}` } }, { ok: [308] });
        if (st.status !== 308) return (await st.json()) as DriveFile;
        offset = nextOffset(st, 0);
      }
    }
  }
}

function nextOffset(res: Response, fallback: number): number {
  const m = res.headers.get('Range')?.match(/bytes=0-(\d+)/);
  return m ? Number(m[1]) + 1 : fallback;
}

const cacheKey = (name: string, parentId?: string) => `${parentId || 'root'}\u0000${name}`;

function metadata(p: UploadParams): Record<string, unknown> {
  const m: Record<string, unknown> = { name: p.name };
  if (p.parents?.length) m.parents = p.parents;
  if (p.convertTo) m.mimeType = p.convertTo;
  return m;
}
