// 网盘驱动统一入口（已按职责拆分为 services/drive/{types,common,auth-helpers,read-ops,write-ops}.ts）
export {
  type DriveDriverType,
  DRIVE_DRIVER_LABELS,
  SECRET_MASK,
  type DriveMountRow,
  type DriveEntry,
  type DriveFileDetail,
  type DriveSearchHit,
  type DriveListResult,
  type DriveStreamResult,
} from './drive/types.js';

export {
  invalidateDriveListCache,
  clearDriveCaches,
  normalizePosixPath,
  normalizeMountPath,
  parseMountConfig,
  serializeMountConfigEncrypted,
  maskMountConfig,
  mergeMountConfigWithExisting,
  guessEntryType,
  guessMimeType,
  validateDriveMountConfig,
  exchangeOAuthCodeForRefreshToken,
} from './drive/common.js';

export {
  driverList,
  driverGetFile,
  driverFetchStream,
  driverSearch,
  driverFetchSmallText,
} from './drive/read-ops.js';

export {
  driverMkdir,
  driverRename,
  driverRemove,
  driverUpload,
} from './drive/write-ops.js';
