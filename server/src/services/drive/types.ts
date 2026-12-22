import type { Readable } from 'stream';

export type DriveDriverType =
  | 'google_drive'
  | 'onedrive'
  | 'dropbox'
  | 'aliyundrive'
  | 'baidu_netdisk'
  | 'pan123'
  | 'quark'
  | 's3'
  | 'webdav'
  | 'local'
  | 'openlist';

export const DRIVE_DRIVER_LABELS: Record<DriveDriverType, string> = {
  google_drive: 'Google Drive',
  onedrive: 'Microsoft OneDrive',
  dropbox: 'Dropbox',
  aliyundrive: '阿里云盘',
  baidu_netdisk: '百度网盘',
  pan123: '123云盘',
  quark: '夸克网盘',
  s3: 'S3 / R2 / OSS 对象存储',
  webdav: 'WebDAV 网盘',
  local: '本机存储目录',
  openlist: 'OpenList / AList 实例',
};

export const SECRET_MASK = '••••••••••••••••';

export interface DriveMountRow {
  id: string;
  mount_path: string;
  name: string;
  driver: DriveDriverType;
  remark?: string;
  enabled: number;
  sort_order: number;
  public_visible: number;
  public_download?: number;
  public_upload?: number;
  config: string;
  created_at: string;
  updated_at: string;
}

export interface DriveEntry {
  name: string;
  size: number;
  is_dir: boolean;
  modified: string;
  created?: string;
  thumb?: string;
  type: number;
  driver?: string;
}

export interface DriveFileDetail extends DriveEntry {
  raw_url: string;
  readme?: string;
  provider?: string;
}

export interface DriveSearchHit {
  parent: string;
  name: string;
  is_dir: boolean;
  size: number;
  type: number;
}

export interface DriveListResult {
  content: DriveEntry[];
  total: number;
  readme: string;
  write: boolean;
  provider: string;
}

export interface DriveStreamResult {
  stream: Readable | Buffer;
  contentType: string;
  contentLength?: number;
  statusCode?: number;
  contentRange?: string;
  acceptRanges?: string;
  etag?: string;
  lastModified?: string;
  notModified?: boolean;
  filename: string;
}
