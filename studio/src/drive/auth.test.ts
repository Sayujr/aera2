import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DRIVE_SCOPE, _resetAuthForTests, configureDriveAuth, driveSignInAvailability, getAccessToken, isConfigured,
  isSignedIn, loadGis, signIn, signOut, type GisTokenResponse, type GisErrorObject,
} from './auth';
import { DriveError } from './errors';

type Cfg = { client_id: string; scope: string; callback: (r: GisTokenResponse) => void; error_callback?: (e: GisErrorObject) => void };

function installGis(behave: (cfg: Cfg, prompt: string | undefined) => void) {
  const calls: { cfg: Cfg; prompt: string | undefined }[] = [];
  const revoke = vi.fn((_t: string, done?: () => void) => done?.());
  (globalThis as any).google = {
    accounts: {
      oauth2: {
        initTokenClient: (cfg: Cfg) => ({
          requestAccessToken: (o?: { prompt?: string }) => {
            calls.push({ cfg, prompt: o?.prompt });
            queueMicrotask(() => behave(cfg, o?.prompt));
          },
        }),
        revoke,
      },
    },
  };
  return { calls, revoke };
}

const grant = (cfg: Cfg, tokenValue = 'tok-1', expires = 3599) =>
  cfg.callback({ access_token: tokenValue, expires_in: expires, scope: `openid ${DRIVE_SCOPE}` });

beforeEach(() => {
  _resetAuthForTests();
  vi.unstubAllEnvs();
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
});
afterEach(() => {
  delete (globalThis as any).google;
  delete (globalThis as any).__TAURI_INTERNALS__;
  delete (globalThis as any).document;
  vi.useRealTimers();
});

describe('configuration', () => {
  it('is not configured without a client id', async () => {
    expect(isConfigured()).toBe(false);
    expect(driveSignInAvailability()).toBe('not_configured');
    await expect(signIn()).rejects.toMatchObject({ code: 'not_configured' });
  });
  it('reads VITE_GOOGLE_CLIENT_ID, and a settings value wins', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'env-id.apps.googleusercontent.com');
    expect(isConfigured()).toBe(true);
    const { calls } = installGis(cfg => grant(cfg));
    configureDriveAuth({ clientId: ' settings-id ' });
    return signIn().then(() => expect(calls[0].cfg.client_id).toBe('settings-id'));
  });
  it('refuses inside the Tauri app with embedded_webview', async () => {
    configureDriveAuth({ clientId: 'x' });
    (globalThis as any).__TAURI_INTERNALS__ = {};
    expect(driveSignInAvailability()).toBe('embedded_webview');
    await expect(getAccessToken()).rejects.toMatchObject({ code: 'embedded_webview' });
  });
});

describe('token flow', () => {
  beforeEach(() => configureDriveAuth({ clientId: 'cid' }));

  it('signs in with drive.file only and reuses the token in memory', async () => {
    const { calls } = installGis(cfg => grant(cfg));
    await signIn();
    expect(calls).toHaveLength(1);
    expect(calls[0].cfg.scope).toBe(DRIVE_SCOPE);
    expect(calls[0].prompt).toBeUndefined();
    expect(isSignedIn()).toBe(true);
    expect(await getAccessToken()).toBe('tok-1');
    expect(calls).toHaveLength(1);
  });

  it('silently re-requests (prompt "") when the token is about to expire', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let i = 0;
    const { calls } = installGis(cfg => grant(cfg, `tok-${++i}`, 3599));
    await signIn();
    vi.setSystemTime(Date.now() + 3599_000 - 30_000); // inside the 60 s margin
    expect(isSignedIn()).toBe(false);
    expect(await getAccessToken()).toBe('tok-2');
    expect(calls[1].prompt).toBe('');
  });

  it('shares one request between concurrent callers', async () => {
    const { calls } = installGis(cfg => grant(cfg));
    const [a, b] = await Promise.all([getAccessToken(), getAccessToken()]);
    expect(a).toBe('tok-1');
    expect(b).toBe('tok-1');
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['popup_failed_to_open', 'popup_blocked'],
    ['popup_closed', 'cancelled'],
    ['unknown', 'auth_failed'],
  ])('maps GIS error %s to %s', async (type, code) => {
    installGis(cfg => cfg.error_callback!({ type }));
    const err = await signIn().catch(e => e);
    expect(err).toBeInstanceOf(DriveError);
    expect(err.code).toBe(code);
  });

  it('maps access_denied and a missing Drive scope', async () => {
    installGis(cfg => cfg.callback({ error: 'access_denied' }));
    await expect(signIn()).rejects.toMatchObject({ code: 'access_denied' });
    installGis(cfg => cfg.callback({ access_token: 't', expires_in: 3599, scope: 'openid email' }));
    await expect(signIn()).rejects.toMatchObject({ code: 'scope_denied' });
  });

  it('signOut revokes the token and forgets it', async () => {
    const { revoke } = installGis(cfg => grant(cfg));
    await signIn();
    await signOut();
    expect(revoke).toHaveBeenCalledWith('tok-1', expect.any(Function));
    expect(isSignedIn()).toBe(false);
  });
});

describe('script loading', () => {
  function fakeDocument() {
    const scripts: any[] = [];
    (globalThis as any).document = {
      createElement: () => ({ remove: vi.fn() }),
      head: { appendChild: (s: any) => scripts.push(s) },
    };
    return scripts;
  }

  it('injects the GIS script once and resolves when it loads', async () => {
    const scripts = fakeDocument();
    const p1 = loadGis();
    const p2 = loadGis();
    expect(scripts).toHaveLength(1);
    expect(scripts[0].src).toBe('https://accounts.google.com/gsi/client');
    const fake = { initTokenClient: vi.fn(), revoke: vi.fn() };
    (globalThis as any).google = { accounts: { oauth2: fake } };
    scripts[0].onload();
    expect(await p1).toBe(fake);
    expect(await p2).toBe(fake);
  });

  it('reports script_load_failed and allows a retry', async () => {
    const scripts = fakeDocument();
    const p = loadGis();
    scripts[0].onerror();
    await expect(p).rejects.toMatchObject({ code: 'script_load_failed' });
    loadGis().catch(() => {});
    expect(scripts).toHaveLength(2);
  });
});
