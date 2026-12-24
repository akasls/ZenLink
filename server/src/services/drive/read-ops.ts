import { resolve, posix } from 'path';
import { existsSync, promises as fsPromises, createReadStream } from 'fs';
import { Readable } from 'stream';
import {
  ListObjectsV2Command,
  HeadObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { isSafeUrl, safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from '../meta-scraper.js';
import {
  DRIVE_DRIVER_LABELS,
  type DriveMountRow,
  type DriveEntry,
  type DriveFileDetail,
  type DriveSearchHit,
  type DriveListResult,
  type DriveStreamResult,
} from './types.js';
import {
  DRIVE_LIST_CACHE_TTL_MS,
  DRIVE_LIST_CACHE_MAX,
  driveListCache,
  invalidateDriveListCache,
  normalizePosixPath,
  safeFetchStream,
  safeParseDriveJson,
  guessEntryType,
  guessMimeType,
  buildStreamProxyUrl,
} from './common.js';
import {
  getGoogleAccessToken,
  escapeGDriveQuery,
  resolveGDriveItemByPath,
  getOneDriveEndpoints,
  getOneDriveAccessToken,
  buildOneDriveItemPath,
  createDriveS3Client,
  buildS3Key,
  buildWebDavTargetUrl,
  WEBDAV_PROPFIND_BODY,
  parseWebDavPropfindXml,
  resolveLocalMountPath,
  callOpenListInstance,
  joinOpenListRemotePath,
  dropboxHeaderSafeJson,
  buildDropboxPath,
  getDropboxAccessToken,
  getAliyunAccessToken,
  getAliyunDriveId,
  resolveAliyunItemByPath,
  getBaiduAccessToken,
  joinBaiduPath,
  resolveBaiduFileMeta,
  getPan123AccessToken,
  resolvePan123ItemByPath,
  getQuarkHeaders,
  resolveQuarkItemByPath,
} from './auth-helpers.js';

// =========================================================================
// Unified Driver Dispatchers
// =========================================================================

export async function driverList(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subPath: string,
  opts: { page: number; perPage: number; password?: string; refresh?: boolean }
): Promise<DriveListResult> {
  const cleanSub = normalizePosixPath(subPath);
  const useCache = mount.driver !== 'local' && !opts.refresh && !opts.password;
  const cacheKey = `${mount.id}:${cleanSub}:${opts.page}:${opts.perPage}`;

  if (useCache) {
    const cached = driveListCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  } else if (opts.refresh && mount.driver !== 'local') {
    invalidateDriveListCache(mount.id);
  }

  const result = await driverListUncached(mount, cfg, cleanSub, opts);
  if (useCache) {
    const now = Date.now();
    if (driveListCache.size >= DRIVE_LIST_CACHE_MAX) {
      for (const [k, v] of driveListCache.entries()) {
        if (v.expiresAt <= now) driveListCache.delete(k);
      }
      while (driveListCache.size >= DRIVE_LIST_CACHE_MAX) {
        const oldest = driveListCache.keys().next().value;
        if (!oldest) break;
        driveListCache.delete(oldest);
      }
    }
    driveListCache.set(cacheKey, { result, expiresAt: now + DRIVE_LIST_CACHE_TTL_MS });
  }
  return result;
}

async function driverListUncached(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  cleanSub: string,
  opts: { page: number; perPage: number; password?: string; refresh?: boolean }
): Promise<DriveListResult> {

  if (mount.driver === 'local') {
    const fullDir = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    const dirents = await fsPromises.readdir(fullDir, { withFileTypes: true });
    const entries: DriveEntry[] = [];
    for (const d of dirents) {
      if (d.name.startsWith('.zenlink_') || d.isSymbolicLink()) continue;
      try {
        const st = await fsPromises.stat(resolve(fullDir, d.name));
        const isDir = d.isDirectory();
        entries.push({
          name: d.name,
          is_dir: isDir,
          size: isDir ? 0 : st.size,
          modified: st.mtime.toISOString(),
          type: guessEntryType(d.name, isDir),
        });
      } catch {}
    }
    let readme = '';
    const readmeEntry = entries.find((e) => !e.is_dir && /^readme\.md$/i.test(e.name));
    if (readmeEntry && readmeEntry.size <= 128 * 1024) {
      try {
        readme = await fsPromises.readFile(resolve(fullDir, readmeEntry.name), 'utf8');
      } catch {}
    }
    const start = (opts.page - 1) * opts.perPage;
    return {
      content: entries.slice(start, start + opts.perPage),
      total: entries.length,
      readme,
      write: true,
      provider: DRIVE_DRIVER_LABELS.local,
    };
  }

  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const dirItem = await resolveGDriveItemByPath(mount.id, cfg, token, cleanSub);
    if (!dirItem || !dirItem.is_dir) throw new Error('Google Drive 目标目录不存在');
    const q = `'${escapeGDriveQuery(dirItem.id)}' in parents and trashed = false`;
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,modifiedTime,thumbnailLink)&pageSize=${Math.min(opts.perPage, 100)}&orderBy=folder,name&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await safeFetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }, 0);
    const text = await getBoundedResponseText(res, 2 * 1024 * 1024);
    if (!res.ok) throw new Error(`Google Drive 列出目录失败 (HTTP ${res.status})`);
    const json = JSON.parse(text);
    const files = Array.isArray(json.files) ? json.files : [];
    const content: DriveEntry[] = files.map((f: any) => {
      const isDir = f.mimeType === 'application/vnd.google-apps.folder';
      return {
        name: String(f.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        modified: String(f.modifiedTime || ''),
        thumb: String(f.thumbnailLink || ''),
        type: guessEntryType(String(f.name || ''), isDir),
      };
    });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.google_drive };
  }

  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanSub);
    const url = `${graphBase}${itemPath}/children?$top=${Math.min(opts.perPage, 200)}&$expand=thumbnails`;
    const res = await safeFetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }, 0);
    const text = await getBoundedResponseText(res, 2 * 1024 * 1024);
    let json: any = null;
    try { json = JSON.parse(text); } catch {}
    if (!res.ok) throw new Error(json?.error?.message || `OneDrive 列出目录失败 (HTTP ${res.status})`);
    const list = Array.isArray(json?.value) ? json.value : [];
    const content: DriveEntry[] = list.map((f: any) => {
      const isDir = Boolean(f.folder);
      const thumb = f.thumbnails?.[0]?.medium?.url || f.thumbnails?.[0]?.small?.url || '';
      return {
        name: String(f.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        modified: String(f.lastModifiedDateTime || ''),
        thumb: String(thumb),
        type: guessEntryType(String(f.name || ''), isDir),
      };
    });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.onedrive };
  }

  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const s3Prefix = buildS3Key(prefix, cleanSub, true);
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: s3Prefix || undefined,
        Delimiter: '/',
        MaxKeys: Math.min(opts.perPage * 2, 500),
      })
    );
    const entries: DriveEntry[] = [];
    for (const cp of res.CommonPrefixes || []) {
      const p = String(cp.Prefix || '');
      const rel = s3Prefix ? p.slice(s3Prefix.length) : p;
      const name = rel.replace(/\/+$/, '');
      if (name) {
        entries.push({ name, is_dir: true, size: 0, modified: '', type: 1 });
      }
    }
    for (const obj of res.Contents || []) {
      const k = String(obj.Key || '');
      if (!k || k === s3Prefix || k.endsWith('/.zenlink_keep')) continue;
      const rel = s3Prefix ? k.slice(s3Prefix.length) : k;
      if (!rel || rel.includes('/')) continue;
      entries.push({
        name: rel,
        is_dir: false,
        size: Number(obj.Size || 0),
        modified: obj.LastModified ? obj.LastModified.toISOString() : '',
        type: guessEntryType(rel, false),
      });
    }
    const start = (opts.page - 1) * opts.perPage;
    return {
      content: entries.slice(start, start + opts.perPage),
      total: entries.length,
      readme: '',
      write: true,
      provider: DRIVE_DRIVER_LABELS.s3,
    };
  }

  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const dbxPath = buildDropboxPath(cfg, cleanSub);
    const res = await safeFetch(
      'https://api.dropboxapi.com/2/files/list_folder',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dbxPath, limit: Math.min(opts.perPage * 2, 200) }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const text = await getBoundedResponseText(res, 2 * 1024 * 1024);
    let json: any = null;
    try { json = JSON.parse(text); } catch {}
    if (!res.ok) throw new Error(json?.error_summary || `Dropbox 列出目录失败 (HTTP ${res.status})`);
    const entries: DriveEntry[] = (json?.entries || []).map((it: any) => {
      const isDir = it['.tag'] === 'folder';
      return {
        name: String(it.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(it.size || 0),
        modified: String(it.server_modified || it.client_modified || ''),
        type: guessEntryType(String(it.name || ''), isDir),
      };
    });
    const start = (opts.page - 1) * opts.perPage;
    return { content: entries.slice(start, start + opts.perPage), total: entries.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.dropbox };
  }

  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const dir = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanSub);
    if (!dir || !dir.is_dir) throw new Error('阿里云盘目标目录不存在');
    const res = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/list',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, parent_file_id: dir.id, limit: Math.min(opts.perPage, 200) }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 2 * 1024 * 1024));
    if (!res.ok) throw new Error(json?.message || `阿里云盘列出目录失败 (HTTP ${res.status})`);
    const content: DriveEntry[] = (json.items || []).map((it: any) => {
      const isDir = it.type === 'folder';
      return {
        name: String(it.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(it.size || 0),
        modified: String(it.updated_at || ''),
        thumb: String(it.thumbnail || ''),
        type: guessEntryType(String(it.name || ''), isDir),
      };
    });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.aliyundrive };
  }

  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const dir = joinBaiduPath(cfg, cleanSub);
    const start = (opts.page - 1) * opts.perPage;
    const url = `https://pan.baidu.com/rest/2.0/xpan/file?method=list&access_token=${encodeURIComponent(token)}&dir=${encodeURIComponent(dir)}&start=${start}&limit=${Math.min(opts.perPage, 200)}`;
    const res = await safeFetch(url, { headers: { 'User-Agent': 'pan.baidu.com' }, signal: AbortSignal.timeout(20_000) }, 0);
    const json = JSON.parse(await getBoundedResponseText(res, 2 * 1024 * 1024));
    if (Number(json?.errno) !== 0) throw new Error(`百度网盘列出目录失败 (errno=${json?.errno})`);
    const content: DriveEntry[] = (json.list || []).map((it: any) => {
      const isDir = Number(it.isdir) === 1;
      const thumb = it.thumbs?.url2 || it.thumbs?.url1 || '';
      return {
        name: String(it.server_filename || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(it.size || 0),
        modified: it.server_mtime ? new Date(Number(it.server_mtime) * 1000).toISOString() : '',
        thumb: String(thumb),
        type: guessEntryType(String(it.server_filename || ''), isDir),
      };
    });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.baidu_netdisk };
  }

  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const dir = await resolvePan123ItemByPath(mount.id, cfg, token, cleanSub);
    if (!dir || !dir.is_dir) throw new Error('123云盘目标目录不存在');
    const url = `https://open-api.123pan.com/api/v2/file/list?parentFileId=${dir.id}&limit=${Math.min(opts.perPage, 100)}`;
    const res = await safeFetch(
      url,
      { headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform' }, signal: AbortSignal.timeout(20_000) },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 2 * 1024 * 1024));
    if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘列出目录失败 (HTTP ${res.status})`);
    const content: DriveEntry[] = (json.data?.fileList || [])
      .filter((f: any) => !f.trashed)
      .map((f: any) => {
        const isDir = Number(f.type) === 1;
        return {
          name: String(f.filename || ''),
          is_dir: isDir,
          size: isDir ? 0 : Number(f.size || 0),
          modified: String(f.updateAt || f.createAt || ''),
          type: guessEntryType(String(f.filename || ''), isDir),
        };
      });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.pan123 };
  }

  if (mount.driver === 'quark') {
    const dir = await resolveQuarkItemByPath(mount.id, cfg, cleanSub);
    if (!dir || !dir.is_dir) throw new Error('夸克网盘目标目录不存在');
    const headers = getQuarkHeaders(cfg);
    const url = `https://drive-pc.quark.cn/1/clouddrive/file/sort?pr=ucpro&fr=pc&pdir_fid=${encodeURIComponent(dir.fid)}&_page=${opts.page}&_size=${Math.min(opts.perPage, 100)}&_fetch_total=1&_sort=file_type:asc,updated_at:desc`;
    const res = await safeFetch(url, { headers, signal: AbortSignal.timeout(20_000) }, 0);
    const json = JSON.parse(await getBoundedResponseText(res, 2 * 1024 * 1024));
    if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘列出目录失败 (HTTP ${res.status})`);
    const content: DriveEntry[] = (json.data?.list || []).map((f: any) => {
      const isDir = Boolean(f.dir);
      return {
        name: String(f.file_name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        modified: f.updated_at ? new Date(Number(f.updated_at)).toISOString() : '',
        thumb: String(f.preview_url || ''),
        type: guessEntryType(String(f.file_name || ''), isDir),
      };
    });
    return {
      content,
      total: Number(json.metadata?._total ?? content.length),
      readme: '',
      write: true,
      provider: DRIVE_DRIVER_LABELS.quark,
    };
  }

  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, cleanSub);
    const res = await safeFetch(
      url,
      {
        method: 'PROPFIND',
        headers: { ...headers, Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
        body: WEBDAV_PROPFIND_BODY,
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const xml = await getBoundedResponseText(res, 2 * 1024 * 1024);
    if (!res.ok && res.status !== 207) {
      throw new Error(`WebDAV PROPFIND 失败 (HTTP ${res.status})`);
    }
    const entries = parseWebDavPropfindXml(xml, url);
    const start = (opts.page - 1) * opts.perPage;
    return {
      content: entries.slice(start, start + opts.perPage),
      total: entries.length,
      readme: '',
      write: true,
      provider: DRIVE_DRIVER_LABELS.webdav,
    };
  }

  // openlist driver
  const remotePath = joinOpenListRemotePath(cfg, cleanSub);
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/list', {
    path: remotePath,
    password: opts.password || '',
    page: opts.page,
    per_page: opts.perPage,
    refresh: Boolean(opts.refresh),
  });
  if (r.code !== 200) {
    const err: any = new Error(r.message || `OpenList 读取目录失败 (${r.code})`);
    err.statusCode = r.code;
    throw err;
  }
  const baseUrl = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  const rawList = Array.isArray(r.data?.content) ? r.data.content : [];
  const content: DriveEntry[] = rawList.map((it: any) => ({
    name: String(it?.name || ''),
    size: Number(it?.size || 0),
    is_dir: Boolean(it?.is_dir),
    modified: String(it?.modified || ''),
    thumb: it?.thumb && String(it.thumb).startsWith('/') ? `${baseUrl}${it.thumb}` : String(it?.thumb || ''),
    type: Number(it?.type || 0),
  }));
  return {
    content,
    total: Number(r.data?.total ?? content.length),
    readme: String(r.data?.readme || ''),
    write: Boolean(r.data?.write),
    provider: String(r.data?.provider || DRIVE_DRIVER_LABELS.openlist),
  };
}

export async function driverGetFile(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subPath: string,
  virtualFullPath: string,
  password = ''
): Promise<DriveFileDetail> {
  const cleanSub = normalizePosixPath(subPath);
  const name = posix.basename(cleanSub);

  if (mount.driver === 'local') {
    const full = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    const st = await fsPromises.stat(full);
    const isDir = st.isDirectory();
    return {
      name,
      is_dir: isDir,
      size: isDir ? 0 : st.size,
      modified: st.mtime.toISOString(),
      type: guessEntryType(name, isDir),
      raw_url: isDir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.local,
    };
  }

  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const hit = await resolveGDriveItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit) throw new Error('Google Drive 文件不存在');
    return {
      name: hit.name,
      is_dir: hit.is_dir,
      size: hit.size,
      modified: hit.modified,
      thumb: hit.thumb,
      type: guessEntryType(hit.name, hit.is_dir),
      raw_url: hit.is_dir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.google_drive,
    };
  }

  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanSub);
    const res = await safeFetch(
      `${graphBase}${itemPath}`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 256 * 1024));
    if (!res.ok) throw new Error(json?.error?.message || `OneDrive 获取文件失败 (HTTP ${res.status})`);
    const isDir = Boolean(json.folder);
    const directUrl = String(json['@microsoft.graph.downloadUrl'] || '');
    return {
      name: String(json.name || name),
      is_dir: isDir,
      size: isDir ? 0 : Number(json.size || 0),
      modified: String(json.lastModifiedDateTime || ''),
      type: guessEntryType(String(json.name || name), isDir),
      raw_url: isDir ? '' : directUrl || buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.onedrive,
    };
  }

  if (mount.driver === 's3') {
    const { client, bucket, prefix, publicDomain } = await createDriveS3Client(cfg);
    const key = buildS3Key(prefix, cleanSub, false);
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const rawUrl =
      publicDomain && /^https?:\/\//i.test(publicDomain)
        ? `${publicDomain}/${key.split('/').map(encodeURIComponent).join('/')}`
        : buildStreamProxyUrl(virtualFullPath);
    return {
      name,
      is_dir: false,
      size: Number(head.ContentLength || 0),
      modified: head.LastModified ? head.LastModified.toISOString() : '',
      type: guessEntryType(name, false),
      raw_url: rawUrl,
      provider: DRIVE_DRIVER_LABELS.s3,
    };
  }

  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const dbxPath = buildDropboxPath(cfg, cleanSub);
    const metaRes = await safeFetch(
      'https://api.dropboxapi.com/2/files/get_metadata',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dbxPath }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const meta = JSON.parse(await getBoundedResponseText(metaRes, 128 * 1024));
    if (!metaRes.ok) throw new Error(meta?.error_summary || `Dropbox 获取文件失败 (HTTP ${metaRes.status})`);
    const isDir = meta['.tag'] === 'folder';
    let rawUrl = '';
    if (!isDir) {
      const linkRes = await safeFetch(
        'https://api.dropboxapi.com/2/files/get_temporary_link',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: dbxPath }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      ).catch(() => null);
      if (linkRes?.ok) {
        try {
          const linkJson = JSON.parse(await getBoundedResponseText(linkRes, 64 * 1024));
          if (linkJson?.link && isSafeUrl(linkJson.link)) rawUrl = String(linkJson.link);
        } catch {}
      }
      if (!rawUrl) rawUrl = buildStreamProxyUrl(virtualFullPath);
    }
    return {
      name: String(meta.name || name),
      is_dir: isDir,
      size: isDir ? 0 : Number(meta.size || 0),
      modified: String(meta.server_modified || meta.client_modified || ''),
      type: guessEntryType(String(meta.name || name), isDir),
      raw_url: rawUrl,
      provider: DRIVE_DRIVER_LABELS.dropbox,
    };
  }

  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const hit = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanSub);
    if (!hit) throw new Error('阿里云盘文件不存在');
    return {
      name: hit.name,
      is_dir: hit.is_dir,
      size: hit.size,
      modified: hit.modified,
      thumb: hit.thumb,
      type: guessEntryType(hit.name, hit.is_dir),
      raw_url: hit.is_dir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.aliyundrive,
    };
  }

  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const hit = await resolveBaiduFileMeta(token, cfg, cleanSub);
    const isDir = Number(hit.isdir) === 1;
    return {
      name: String(hit.server_filename || name),
      is_dir: isDir,
      size: isDir ? 0 : Number(hit.size || 0),
      modified: hit.server_mtime ? new Date(Number(hit.server_mtime) * 1000).toISOString() : '',
      type: guessEntryType(String(hit.server_filename || name), isDir),
      raw_url: isDir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.baidu_netdisk,
    };
  }

  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const hit = await resolvePan123ItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit) throw new Error('123云盘文件不存在');
    return {
      name: hit.name,
      is_dir: hit.is_dir,
      size: hit.size,
      modified: hit.modified,
      type: guessEntryType(hit.name, hit.is_dir),
      raw_url: hit.is_dir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.pan123,
    };
  }

  if (mount.driver === 'quark') {
    const hit = await resolveQuarkItemByPath(mount.id, cfg, cleanSub);
    if (!hit) throw new Error('夸克网盘文件不存在');
    return {
      name: hit.name,
      is_dir: hit.is_dir,
      size: hit.size,
      modified: hit.modified,
      type: guessEntryType(hit.name, hit.is_dir),
      raw_url: hit.is_dir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.quark,
    };
  }

  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, cleanSub);
    const res = await safeFetch(url, { method: 'HEAD', headers, signal: AbortSignal.timeout(15_000) }, 0);
    if (!res.ok && res.status !== 405) throw new Error(`WebDAV 文件不存在或不可访问 (HTTP ${res.status})`);
    const len = Number(res.headers.get('content-length') || 0);
    const mod = res.headers.get('last-modified') || '';
    return {
      name,
      is_dir: false,
      size: len,
      modified: mod ? new Date(mod).toISOString() : '',
      type: guessEntryType(name, false),
      raw_url: buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.webdav,
    };
  }

  // openlist driver
  const remotePath = joinOpenListRemotePath(cfg, cleanSub);
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/get', { path: remotePath, password });
  if (r.code !== 200 || !r.data) throw new Error(r.message || '获取 OpenList 文件失败');
  const baseUrl = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  const raw = String(r.data.raw_url || '');
  const absRaw = raw.startsWith('/') ? `${baseUrl}${raw}` : raw;
  return {
    name: String(r.data.name || name),
    is_dir: Boolean(r.data.is_dir),
    size: Number(r.data.size || 0),
    modified: String(r.data.modified || ''),
    thumb: r.data.thumb && String(r.data.thumb).startsWith('/') ? `${baseUrl}${r.data.thumb}` : String(r.data.thumb || ''),
    type: Number(r.data.type || 0),
    raw_url: /^https?:\/\//i.test(absRaw) ? absRaw : '',
    provider: String(r.data.provider || DRIVE_DRIVER_LABELS.openlist),
  };
}

export async function driverFetchStream(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subPath: string,
  rangeHeader?: string,
  ifNoneMatch?: string,
  signal?: AbortSignal
): Promise<DriveStreamResult> {
  const cleanSub = normalizePosixPath(subPath);
  const filename = posix.basename(cleanSub);

  if (mount.driver === 'local') {
    const full = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    const st = await fsPromises.stat(full);
    if (!st.isFile()) throw new Error('目标不是文件');
    const mime = guessMimeType(filename);
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const lastModified = st.mtime.toUTCString();
    if (!rangeHeader && ifNoneMatch && ifNoneMatch === etag) {
      return {
        stream: Buffer.alloc(0),
        contentType: mime,
        contentLength: 0,
        statusCode: 304,
        etag,
        lastModified,
        notModified: true,
        filename,
      };
    }
    if (st.size > 0 && rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader)) {
      const [startStr, endStr] = rangeHeader.replace(/^bytes=/i, '').split('-');
      let start = 0;
      let end = st.size - 1;
      if (!startStr && endStr) {
        const suffix = Number(endStr);
        if (Number.isFinite(suffix) && suffix > 0) {
          start = Math.max(0, st.size - suffix);
        }
      } else {
        if (startStr) start = Number(startStr);
        if (endStr) end = Math.min(Number(endStr), st.size - 1);
      }
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < st.size) {
        return {
          stream: createReadStream(full, { start, end }),
          contentType: mime,
          contentLength: end - start + 1,
          statusCode: 206,
          contentRange: `bytes ${start}-${end}/${st.size}`,
          acceptRanges: 'bytes',
          etag,
          lastModified,
          filename,
        };
      }
    }
    return {
      stream: createReadStream(full),
      contentType: mime,
      contentLength: st.size,
      acceptRanges: 'bytes',
      etag,
      lastModified,
      filename,
    };
  }

  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const hit = await resolveGDriveItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit || hit.is_dir) throw new Error('Google Drive 文件不存在');
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(hit.id)}?alt=media&supportsAllDrives=true`,
      { headers },
      0,
      20_000,
      signal
    );
    if (!res.ok && res.status !== 206) throw new Error(`拉取 Google Drive 文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanSub);
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(`${graphBase}${itemPath}/content`, { headers }, 3, 20_000, signal);
    if (!res.ok && res.status !== 206) throw new Error(`拉取 OneDrive 文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const key = buildS3Key(prefix, cleanSub, false);
    const res = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: key, Range: rangeHeader || undefined }),
      signal ? { abortSignal: signal } : undefined
    );
    if (!res.Body) throw new Error('S3 文件体为空');
    return {
      stream: res.Body as Readable,
      contentType: res.ContentType || guessMimeType(filename),
      contentLength: res.ContentLength,
      statusCode: res.ContentRange ? 206 : 200,
      contentRange: res.ContentRange,
      acceptRanges: 'bytes',
      filename,
    };
  }

  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const dbxPath = buildDropboxPath(cfg, cleanSub);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Dropbox-API-Arg': dropboxHeaderSafeJson({ path: dbxPath }),
    };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(
      'https://content.dropboxapi.com/2/files/download',
      { method: 'POST', headers },
      0,
      20_000,
      signal
    );
    if (!res.ok && res.status !== 206) throw new Error(`拉取 Dropbox 文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const hit = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanSub);
    if (!hit || hit.is_dir) throw new Error('阿里云盘文件不存在');
    const dlRes = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/getDownloadUrl',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, file_id: hit.id, expire_sec: 900 }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const dlJson = safeParseDriveJson(dlRes, await getBoundedResponseText(dlRes, 64 * 1024), '阿里云盘');
    const dlUrl = String(dlJson?.url || '');
    if (!dlRes.ok || !dlUrl || !isSafeUrl(dlUrl)) throw new Error(dlJson?.message || '获取阿里云盘下载链接失败');
    const headers: Record<string, string> = {};
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(dlUrl, { headers }, 3, 20_000, signal);
    if (!res.ok && res.status !== 206) throw new Error(`拉取阿里云盘文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const hit = await resolveBaiduFileMeta(token, cfg, cleanSub);
    if (Number(hit.isdir) === 1) throw new Error('目标不是文件');
    const metaUrl = `https://pan.baidu.com/rest/2.0/xpan/multimedia?method=filemetas&access_token=${encodeURIComponent(token)}&fsids=${encodeURIComponent(`[${hit.fs_id}]`)}&dlink=1`;
    const metaRes = await safeFetch(metaUrl, { headers: { 'User-Agent': 'pan.baidu.com' }, signal: AbortSignal.timeout(15_000) }, 0);
    const metaJson = safeParseDriveJson(metaRes, await getBoundedResponseText(metaRes, 64 * 1024), '百度网盘');
    const dlink = String(metaJson?.list?.[0]?.dlink || '');
    if (Number(metaJson?.errno) !== 0 || !dlink || !isSafeUrl(dlink)) throw new Error('获取百度网盘下载链接失败');
    const headers: Record<string, string> = { 'User-Agent': 'pan.baidu.com' };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(`${dlink}&access_token=${encodeURIComponent(token)}`, { headers }, 3, 20_000, signal);
    if (!res.ok && res.status !== 206) throw new Error(`拉取百度网盘文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const hit = await resolvePan123ItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit || hit.is_dir) throw new Error('123云盘文件不存在');
    const dlRes = await safeFetch(
      `https://open-api.123pan.com/api/v1/file/download_info?fileId=${hit.id}`,
      { headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform' }, signal: AbortSignal.timeout(15_000) },
      0
    );
    const dlJson = safeParseDriveJson(dlRes, await getBoundedResponseText(dlRes, 64 * 1024), '123云盘');
    const dlUrl = String(dlJson?.data?.downloadUrl || '');
    if (!dlRes.ok || Number(dlJson?.code) !== 0 || !dlUrl || !isSafeUrl(dlUrl)) {
      throw new Error(dlJson?.message || '获取 123云盘下载链接失败');
    }
    const headers: Record<string, string> = {};
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(dlUrl, { headers }, 3, 20_000, signal);
    if (!res.ok && res.status !== 206) throw new Error(`拉取 123云盘文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'quark') {
    const hit = await resolveQuarkItemByPath(mount.id, cfg, cleanSub);
    if (!hit || hit.is_dir) throw new Error('夸克网盘文件不存在');
    const qHeaders = getQuarkHeaders(cfg);
    const dlRes = await safeFetch(
      'https://drive-pc.quark.cn/1/clouddrive/file/download?pr=ucpro&fr=pc',
      {
        method: 'POST',
        headers: { ...qHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fids: [hit.fid] }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const dlJson = safeParseDriveJson(dlRes, await getBoundedResponseText(dlRes, 64 * 1024), '夸克网盘');
    const dlUrl = String(dlJson?.data?.[0]?.download_url || '');
    if (!dlRes.ok || Number(dlJson?.status) !== 200 || !dlUrl || !isSafeUrl(dlUrl)) {
      throw new Error(dlJson?.message || '获取夸克网盘下载链接失败');
    }
    const headers: Record<string, string> = { ...qHeaders };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(dlUrl, { headers }, 3, 20_000, signal);
    if (!res.ok && res.status !== 206) throw new Error(`拉取夸克网盘文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, cleanSub);
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(url, { headers }, 2, 20_000, signal);
    if (!res.ok && res.status !== 206) throw new Error(`拉取 WebDAV 文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  // openlist fallback
  const detail = await driverGetFile(mount, cfg, cleanSub, `${mount.mount_path}${cleanSub}`);
  if (!detail.raw_url || !isSafeUrl(detail.raw_url)) throw new Error('无安全可用的直链');
  const headers: Record<string, string> = {};
  if (rangeHeader) headers.Range = rangeHeader;
  const res = await safeFetchStream(detail.raw_url, { headers }, 3, 20_000, signal);
  if (!res.ok && res.status !== 206) throw new Error(`拉取文件失败 (HTTP ${res.status})`);
  return {
    stream: Readable.fromWeb(res.body as any),
    contentType: res.headers.get('content-type') || guessMimeType(filename),
    contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
    statusCode: res.status,
    contentRange: res.headers.get('content-range') || undefined,
    acceptRanges: res.headers.get('accept-ranges') || 'bytes',
    filename,
  };
}

export async function driverSearch(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subParent: string,
  keywords: string
): Promise<DriveSearchHit[]> {
  const kw = keywords.trim().toLowerCase();
  const cleanParent = normalizePosixPath(subParent);

  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const q = `name contains '${escapeGDriveQuery(keywords.trim())}' and trashed = false`;
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size)&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await safeFetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }, 0);
    if (!res.ok) return [];
    const json = JSON.parse(await getBoundedResponseText(res, 512 * 1024));
    return (json.files || []).map((f: any) => {
      const isDir = f.mimeType === 'application/vnd.google-apps.folder';
      return {
        parent: mount.mount_path,
        name: String(f.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        type: guessEntryType(String(f.name || ''), isDir),
      };
    });
  }

  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanParent);
    const escaped = encodeURIComponent(keywords.trim().replace(/'/g, "''"));
    const res = await safeFetch(
      `${graphBase}${itemPath}/search(q='${escaped}')?$top=50`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) },
      0
    );
    if (!res.ok) return [];
    const json = JSON.parse(await getBoundedResponseText(res, 512 * 1024));
    return (json.value || []).map((f: any) => {
      const isDir = Boolean(f.folder);
      const rawParent = String(f.parentReference?.path || '').replace(/^\/drive\/root:?/, '') || '/';
      const virtualParent = rawParent === '/' ? mount.mount_path : `${mount.mount_path}${normalizePosixPath(rawParent)}`;
      return {
        parent: virtualParent,
        name: String(f.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        type: guessEntryType(String(f.name || ''), isDir),
      };
    });
  }

  if (mount.driver === 'openlist') {
    const r = await callOpenListInstance(mount.id, cfg, '/api/fs/search', {
      parent: joinOpenListRemotePath(cfg, cleanParent),
      keywords,
      scope: 0,
      page: 1,
      per_page: 50,
    });
    if (r.code !== 200) return [];
    const root = normalizePosixPath(cfg.root_path || '/');
    return (r.data?.content || []).map((it: any) => {
      let p = normalizePosixPath(String(it?.parent || '/'));
      if (root !== '/' && p.startsWith(root)) p = p.slice(root.length) || '/';
      return {
        parent: p === '/' ? mount.mount_path : `${mount.mount_path}${p}`,
        name: String(it?.name || ''),
        is_dir: Boolean(it?.is_dir),
        size: Number(it?.size || 0),
        type: Number(it?.type || 0),
      };
    });
  }

  // local / s3 / webdav: 轻量目录筛选搜索
  const listed = await driverList(mount, cfg, cleanParent, { page: 1, perPage: 200 });
  const parentVirtual = cleanParent === '/' ? mount.mount_path : `${mount.mount_path}${cleanParent}`;
  return listed.content
    .filter((e) => e.name.toLowerCase().includes(kw))
    .map((e) => ({
      parent: parentVirtual,
      name: e.name,
      is_dir: e.is_dir,
      size: e.size,
      type: e.type,
    }));
}


export async function driverFetchSmallText(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subPath: string,
  maxBytes: number
): Promise<{ content: string; truncated: boolean; size: number; name: string }> {
  const streamRes = await driverFetchStream(mount, cfg, subPath);
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;

  if (Buffer.isBuffer(streamRes.stream)) {
    if (streamRes.stream.length > maxBytes) {
      truncated = true;
      chunks.push(streamRes.stream.subarray(0, maxBytes));
    } else {
      chunks.push(streamRes.stream);
    }
    total = streamRes.stream.length;
  } else {
    for await (const chunk of streamRes.stream) {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (total + b.length > maxBytes) {
        const remain = maxBytes - total;
        if (remain > 0) chunks.push(b.subarray(0, remain));
        truncated = true;
        try { streamRes.stream.destroy(); } catch {}
        break;
      }
      chunks.push(b);
      total += b.length;
    }
  }

  const finalBuf = Buffer.concat(chunks);
  if (finalBuf.includes(0)) {
    throw new Error('该文件为二进制内容，不支持文本预览');
  }
  return {
    name: streamRes.filename,
    size: streamRes.contentLength ?? total,
    truncated,
    content: finalBuf.toString('utf8'),
  };
}
