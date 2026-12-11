// One error type for everything Google-Drive related, so the UI can switch on `code`
// instead of parsing messages.

export type DriveErrorCode =
  | 'not_configured' // no OAuth client id (env var or settings)
  | 'embedded_webview' // running inside the Tauri Mac app: Google refuses sign-in in embedded web views
  | 'script_load_failed' // could not load https://accounts.google.com/gsi/client (offline, blocker)
  | 'popup_blocked' // the browser blocked the Google sign-in popup
  | 'cancelled' // the user closed the popup or pressed Cancel
  | 'access_denied' // the user refused, or is not a test user while the app is in Testing mode
  | 'scope_denied' // the user unticked the "see, edit, create ... Google Drive files" box
  | 'auth_failed' // any other sign-in failure
  | 'unauthorized' // Drive said 401 even after a fresh token
  | 'rate_limited' // still 429/403-rate-limit after all retries
  | 'storage_full' // the user's Google storage is full
  | 'network' // fetch itself failed (offline)
  | 'http' // any other non-OK Drive response
  | 'aborted' // the AbortSignal fired
  | 'nothing_to_send' // the selection was empty, or only Trash
  | 'export_failed'; // an exporter (html/docx/scriv/zip) threw

export class DriveError extends Error {
  readonly code: DriveErrorCode;
  readonly status?: number;
  /** Google's error `reason`, e.g. "storageQuotaExceeded", when known. */
  readonly reason?: string;
  constructor(code: DriveErrorCode, message: string, extra: { status?: number; reason?: string; cause?: unknown } = {}) {
    super(message, extra.cause !== undefined ? { cause: extra.cause } : undefined);
    this.name = 'DriveError';
    this.code = code;
    this.status = extra.status;
    this.reason = extra.reason;
  }
}

export const isDriveError = (e: unknown): e is DriveError => e instanceof DriveError;

/** What the UI should offer next to the message. */
export type DriveErrorAction = 'setup' | 'retry' | 'sign_in' | 'use_folder' | 'none';

/** Plain-language text for an error, for a toast or dialog. */
export function describeDriveError(e: unknown): { title: string; message: string; action: DriveErrorAction } {
  if (!(e instanceof DriveError)) {
    if (e instanceof DOMException && e.name === 'AbortError') return { title: 'Cancelled', message: 'Sending to Google Drive was stopped.', action: 'none' };
    return { title: 'Could not send to Google Drive', message: e instanceof Error ? e.message : String(e), action: 'retry' };
  }
  switch (e.code) {
    case 'not_configured':
      return { title: 'Google Drive is not set up', message: 'Add a Google OAuth client ID in Settings (see “Google Drive setup” in the docs).', action: 'setup' };
    case 'embedded_webview':
      return {
        title: 'Sign-in is not available in the Mac app',
        message: 'Google does not allow signing in from inside desktop apps. If you use Google Drive for desktop, choose your Google Drive folder instead and Review Studio will save the files there; Drive uploads them for you.',
        action: 'use_folder',
      };
    case 'script_load_failed':
      return { title: 'Could not reach Google', message: 'The Google sign-in script did not load. Check your connection or any content blocker, then try again.', action: 'retry' };
    case 'popup_blocked':
      return { title: 'The sign-in window was blocked', message: 'Allow pop-ups for this site, then click Send to Google Drive again.', action: 'retry' };
    case 'cancelled':
      return { title: 'Sign-in cancelled', message: 'Nothing was sent.', action: 'none' };
    case 'access_denied':
      return { title: 'Google refused access', message: 'If the app is in Testing mode, make sure this Google account is listed as a test user. Otherwise, try signing in again and click Allow.', action: 'sign_in' };
    case 'scope_denied':
      return { title: 'Drive permission not granted', message: 'Review Studio needs permission to create files in your Drive. Sign in again and leave the Google Drive box ticked.', action: 'sign_in' };
    case 'unauthorized':
      return { title: 'Signed out of Google', message: 'Your Google session ended. Sign in again.', action: 'sign_in' };
    case 'rate_limited':
      return { title: 'Google Drive is busy', message: 'Google asked us to slow down. Wait a minute and try again.', action: 'retry' };
    case 'storage_full':
      return { title: 'Your Google storage is full', message: 'Free up space in Google Drive or Gmail, then try again.', action: 'none' };
    case 'network':
      return { title: 'No connection', message: 'Could not reach Google Drive. Check your internet connection and try again.', action: 'retry' };
    case 'aborted':
      return { title: 'Cancelled', message: 'Sending to Google Drive was stopped. Anything already uploaded stays in Drive.', action: 'none' };
    case 'nothing_to_send':
      return { title: 'Nothing to send', message: e.message, action: 'none' };
    case 'export_failed':
      return { title: 'Could not prepare the files', message: e.message, action: 'none' };
    default:
      return { title: 'Could not send to Google Drive', message: e.message, action: 'retry' };
  }
}
