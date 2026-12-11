// Public API of the Google Drive layer.
export {
  DRIVE_SCOPE,
  configureDriveAuth,
  driveSignInAvailability,
  getAccessToken,
  isConfigured,
  isEmbeddedApp,
  isSignedIn,
  onAuthChange,
  preloadGoogleSignIn,
  signIn,
  signOut,
} from './auth';
export { DriveClient, escapeQuery, FOLDER_MIME, GOOGLE_DOC_MIME, type DriveFile, type UploadParams, type DriveClientOptions } from './api';
export { DriveError, describeDriveError, isDriveError, type DriveErrorCode, type DriveErrorAction } from './errors';
export { sendToDrive, DEFAULT_ROOT_FOLDER, type SendOptions, type SendResult } from './send';
export type { SendMode } from './plan';
export {
  sendToDriveFolder,
  suggestDriveDesktopPath,
  looksLikeDriveFolder,
  DRIVE_DESKTOP_TEXT,
  DRIVE_WEB_TEXT,
  type FolderSendOptions,
  type FolderSendResult,
} from './desktopFolder';
