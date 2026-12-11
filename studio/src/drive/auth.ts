// Google sign-in for Drive, using the Google Identity Services (GIS) token model.
// https://developers.google.com/identity/oauth2/web/guides/use-token-model
//
// - Scope is drive.file only: the app sees and changes only files it created itself.
// - The access token lives in memory (never localStorage). It lasts about an hour; when it
//   runs out we ask GIS again with prompt '' which, for a user who already agreed, returns a
//   new token without a consent screen (a popup opens and closes by itself).
// - GIS opens a popup, so the first request must happen during a click. Call
//   preloadGoogleSignIn() when the Send dialog opens so the script is ready by the click.

import { DriveError } from './errors';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

/** Renew this long before Google's stated expiry. */
const EXPIRY_MARGIN_MS = 60_000;
const SCRIPT_TIMEOUT_MS = 20_000;

// ---- minimal GIS typings (only what we use) ----
export interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}
export interface GisErrorObject {
  type: 'popup_failed_to_open' | 'popup_closed' | 'unknown' | string;
  message?: string;
}
interface GisTokenClient {
  requestAccessToken(overrides?: { prompt?: string; login_hint?: string }): void;
}
export interface GisOauth2 {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    prompt?: string;
    callback: (resp: GisTokenResponse) => void;
    error_callback?: (err: GisErrorObject) => void;
  }): GisTokenClient;
  revoke(token: string, done?: () => void): void;
}

// ---- state ----
let settingsClientId: string | undefined;
let token: { value: string; expiresAt: number } | null = null;
let hasConsented = false; // the user agreed at least once in this page session
let inflight: Promise<string> | null = null;
let gisPromise: Promise<GisOauth2> | null = null;
const listeners = new Set<(signedIn: boolean) => void>();

const notify = () => listeners.forEach(fn => fn(isSignedIn()));

/** Pass the client id saved in the app's settings (wins over VITE_GOOGLE_CLIENT_ID). Empty/undefined clears it. */
export function configureDriveAuth(opts: { clientId?: string | null }): void {
  const id = opts.clientId?.trim();
  if (id !== settingsClientId) {
    settingsClientId = id || undefined;
    token = null;
    hasConsented = false;
    notify();
  }
}

export function getClientId(): string | undefined {
  if (settingsClientId) return settingsClientId;
  // Written literally so Vite can substitute it at build time.
  const env = import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined;
  return env?.trim() || undefined;
}

/** True when an OAuth client id is available. */
export function isConfigured(): boolean {
  return !!getClientId();
}

/** True inside the Tauri app (macOS WKWebView), where Google blocks OAuth sign-in. */
export function isEmbeddedApp(): boolean {
  const g = globalThis as Record<string, unknown>;
  return '__TAURI_INTERNALS__' in g || '__TAURI__' in g;
}

/** Whether the Drive (web) route can be used at all here. The UI can use this to pick a default. */
export function driveSignInAvailability(): 'ok' | 'not_configured' | 'embedded_webview' {
  if (isEmbeddedApp()) return 'embedded_webview';
  if (!isConfigured()) return 'not_configured';
  return 'ok';
}

export function isSignedIn(): boolean {
  return !!token && token.expiresAt - EXPIRY_MARGIN_MS > Date.now();
}

/** Subscribe to sign-in changes. Returns an unsubscribe function. */
export function onAuthChange(fn: (signedIn: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function assertUsable(): string {
  if (isEmbeddedApp())
    throw new DriveError('embedded_webview', 'Google does not allow sign-in inside the Mac app. Use the Google Drive for desktop folder instead.');
  const id = getClientId();
  if (!id) throw new DriveError('not_configured', 'No Google OAuth client ID is set (VITE_GOOGLE_CLIENT_ID or Settings).');
  return id;
}

/** Load the GIS script once, on demand. */
export function loadGis(): Promise<GisOauth2> {
  const existing = (globalThis as { google?: { accounts?: { oauth2?: GisOauth2 } } }).google?.accounts?.oauth2;
  if (existing) return Promise.resolve(existing);
  if (gisPromise) return gisPromise;
  if (typeof document === 'undefined')
    return Promise.reject(new DriveError('script_load_failed', 'Google sign-in needs a browser page.'));
  gisPromise = new Promise<GisOauth2>((resolve, reject) => {
    const fail = (msg: string) => {
      gisPromise = null;
      script.remove();
      reject(new DriveError('script_load_failed', msg));
    };
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    const timer = setTimeout(() => fail('Timed out loading the Google sign-in script.'), SCRIPT_TIMEOUT_MS);
    script.onload = () => {
      clearTimeout(timer);
      const g = (globalThis as { google?: { accounts?: { oauth2?: GisOauth2 } } }).google?.accounts?.oauth2;
      if (g) resolve(g);
      else fail('The Google sign-in script loaded but did not start.');
    };
    script.onerror = () => {
      clearTimeout(timer);
      fail('Could not load the Google sign-in script.');
    };
    document.head.appendChild(script);
  });
  return gisPromise;
}

/** Start loading the Google script early (e.g. when the Send dialog opens). Never throws. */
export function preloadGoogleSignIn(): void {
  if (driveSignInAvailability() === 'ok') loadGis().catch(() => {});
}

function requestToken(clientId: string, gis: GisOauth2, prompt: string | undefined): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const client = gis.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: resp => {
        if (resp.error || !resp.access_token) {
          const code = resp.error === 'access_denied' ? 'access_denied' : 'auth_failed';
          reject(new DriveError(code, resp.error_description || resp.error || 'Google did not return an access token.', { reason: resp.error }));
          return;
        }
        // With granular consent the user can untick the Drive box and still "Allow".
        const granted = (resp.scope || '').split(/\s+/);
        if (!granted.includes(DRIVE_SCOPE)) {
          reject(new DriveError('scope_denied', 'Permission to create files in Google Drive was not granted.'));
          return;
        }
        const secs = Number(resp.expires_in) || 3599;
        token = { value: resp.access_token, expiresAt: Date.now() + secs * 1000 };
        hasConsented = true;
        notify();
        resolve(resp.access_token);
      },
      error_callback: err => {
        if (err.type === 'popup_failed_to_open')
          reject(new DriveError('popup_blocked', 'The browser blocked the Google sign-in window.'));
        else if (err.type === 'popup_closed') reject(new DriveError('cancelled', 'The Google sign-in window was closed.'));
        else reject(new DriveError('auth_failed', err.message || 'Google sign-in failed.'));
      },
    });
    client.requestAccessToken(prompt === undefined ? undefined : { prompt });
  });
}

/**
 * A valid access token. Reuses the in-memory token while it has more than a minute left;
 * otherwise asks Google (silently with prompt '' if the user already agreed this session,
 * else with the normal consent popup). Concurrent callers share one request.
 */
export async function getAccessToken(opts: { forceRefresh?: boolean } = {}): Promise<string> {
  const clientId = assertUsable();
  if (!opts.forceRefresh && token && isSignedIn()) return token.value;
  if (opts.forceRefresh) token = null;
  if (inflight) return inflight;
  inflight = (async () => {
    const gis = await loadGis();
    return requestToken(clientId, gis, hasConsented ? '' : undefined);
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Interactive sign-in. Call from a click handler. */
export async function signIn(): Promise<void> {
  await getAccessToken();
}

/** Revoke the token with Google and forget it. Never throws. */
export async function signOut(): Promise<void> {
  const t = token?.value;
  token = null;
  hasConsented = false;
  notify();
  if (!t) return;
  try {
    const gis = await loadGis();
    await new Promise<void>(resolve => gis.revoke(t, () => resolve()));
  } catch {
    /* the token expires on its own within an hour */
  }
}

/** Test helper: forget all module state. */
export function _resetAuthForTests(): void {
  settingsClientId = undefined;
  token = null;
  hasConsented = false;
  inflight = null;
  gisPromise = null;
  listeners.clear();
}
