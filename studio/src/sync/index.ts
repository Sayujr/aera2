// Public API of the folder sync and backup layer.

export type { FolderAdapter, FolderEntry } from './adapter';
export { joinPath, safeName } from './adapter';

export { createMemoryAdapter, type MemoryAdapter, type MemoryAdapterOptions } from './memoryAdapter';

export {
  pickFolder,
  getFolderAccess,
  requestFolderPermission,
  forgetFolder,
  webFolderAdapter,
  isFileSystemAccessSupported,
  type FolderPurpose,
  type FolderStatus,
  type FolderAccess,
} from './webAdapter';

export {
  isTauri,
  tauriFolderAdapter,
  pickFolderTauri,
  getTauriFolder,
  forgetTauriFolder,
  type TauriFolderPurpose,
} from './tauriAdapter';

export {
  syncMirror,
  readSyncState,
  layoutProject,
  renderMirrorFiles,
  renderNode,
  mirrorName,
  summarizeReport,
  MirrorError,
  STATE_PATH,
  REMOVED_DIR,
  type SyncState,
  type SyncEntry,
  type SyncReport,
  type SyncResult,
  type SyncOptions,
} from './mirror';

export {
  writeBackup,
  listBackups,
  pruneBackups,
  planPrune,
  restoreBackup,
  buildBackupZip,
  backupName,
  parseBackupName,
  type BackupInfo,
  type BackupOptions,
  type PrunePolicy,
} from './backup';

export {
  createSyncScheduler,
  rebaseProject,
  type SyncScheduler,
  type SchedulerOptions,
  type SchedulerStatus,
  type SyncPhase,
} from './scheduler';

export { mergeGhosts } from './ghosts';
