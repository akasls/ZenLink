import { resolve, dirname, posix } from 'path';
import crypto from 'crypto';
import { existsSync, promises as fsPromises } from 'fs';
import {
  PutObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { isSafeUrl, safeFetch, getBoundedResponseText } from '../meta-scraper.js';
import type { DriveMountRow } from './types.js';
import {
  gdriveIdCache,
  clearDriveCaches,
  invalidateDriveListCache,
  normalizePosixPath,
  safeFetchStream,
  safeParseDriveJson,
  guessMimeType,
} from './common.js';
import {
  getGoogleAccessToken,
  resolveGDriveItemByPath,
  getOneDriveEndpoints,
  getOneDriveAccessToken,
  buildOneDriveItemPath,
  createDriveS3Client,
  buildS3Key,
  buildWebDavTargetUrl,
  resolveLocalMountPath,
  resolveOpenListRemoteToken,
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

export async function driverMkdir(mount: DriveMountRow, cfg: Record<string, any>, subPath: string): Promise<void> {
  invalidateDriveListCache(mount.id);
  const cleanSub = normalizePosixPath(subPath);
  const name = posix.basename(cleanSub);
  const parent = posix.dirname(cleanSub);

  if (mount.driver === 'local') {
    const full = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    await fsPromises.mkdir(full, { recursive: true });
    return;
  }
  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const parentItem = await resolveGDriveItemByPath(mount.id, cfg, token, parent);
    if (!parentItem || !parentItem.is_dir) throw new Error('父目录不存在');
    const res = await safeFetch(
      'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentItem.id] }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Google Drive 创建文件夹失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const parentUrlPath = buildOneDriveItemPath(cfg, parent);
    const res = await safeFetch(
      `${graphBase}${parentUrlPath}/children`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'rename' }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`OneDrive 创建文件夹失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const keepKey = `${buildS3Key(prefix, cleanSub, true)}.zenlink_keep`;
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: keepKey, Body: Buffer.alloc(0) }));
    return;
  }
  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const res = await safeFetch(
      'https://api.dropboxapi.com/2/files/create_folder_v2',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: buildDropboxPath(cfg, cleanSub), autorename: false }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Dropbox 创建文件夹失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const parentItem = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, parent);
    if (!parentItem || !parentItem.is_dir) throw new Error('父目录不存在');
    const res = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/create',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, parent_file_id: parentItem.id, name, type: 'folder', check_name_mode: 'auto_rename' }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`阿里云盘创建文件夹失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const body = new URLSearchParams({ path: joinBaiduPath(cfg, cleanSub), size: '0', isdir: '1', rtype: '1' });
    const res = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=create&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (Number(json?.errno) !== 0) throw new Error(`百度网盘创建文件夹失败 (errno=${json?.errno})`);
    return;
  }
  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const parentItem = await resolvePan123ItemByPath(mount.id, cfg, token, parent);
    if (!parentItem || !parentItem.is_dir) throw new Error('父目录不存在');
    const res = await safeFetch(
      'https://open-api.123pan.com/upload/v1/file/mkdir',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, parentID: parentItem.id }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘创建文件夹失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'quark') {
    const parentItem = await resolveQuarkItemByPath(mount.id, cfg, parent);
    if (!parentItem || !parentItem.is_dir) throw new Error('父目录不存在');
    const res = await safeFetch(
      'https://drive-pc.quark.cn/1/clouddrive/file?pr=ucpro&fr=pc',
      {
        method: 'POST',
        headers: { ...getQuarkHeaders(cfg), 'Content-Type': 'application/json' },
        body: JSON.stringify({ pdir_fid: parentItem.fid, file_name: name, dir_path: '', dir_init_lock: false }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘创建文件夹失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, cleanSub);
    const res = await safeFetch(url, { method: 'MKCOL', headers, signal: AbortSignal.timeout(15_000) }, 0);
    if (!res.ok) throw new Error(`WebDAV 创建目录失败 (HTTP ${res.status})`);
    return;
  }
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/mkdir', { path: joinOpenListRemotePath(cfg, cleanSub) });
  if (r.code !== 200) throw new Error(r.message || '新建文件夹失败');
}

export async function driverRename(mount: DriveMountRow, cfg: Record<string, any>, subPath: string, newName: string): Promise<void> {
  invalidateDriveListCache(mount.id);
  const cleanSub = normalizePosixPath(subPath);
  const parent = posix.dirname(cleanSub);
  const targetSub = parent === '/' ? `/${newName}` : `${parent}/${newName}`;

  if (mount.driver === 'local') {
    const src = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    const dst = await resolveLocalMountPath(mount.id, cfg, targetSub);
    await fsPromises.rename(src, dst);
    return;
  }
  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const hit = await resolveGDriveItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit) throw new Error('目标不存在');
    const res = await safeFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(hit.id)}?supportsAllDrives=true`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Google Drive 重命名失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanSub);
    const res = await safeFetch(
      `${graphBase}${itemPath}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`OneDrive 重命名失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const srcKey = buildS3Key(prefix, cleanSub, false);
    const dstKey = buildS3Key(prefix, targetSub, false);
    try {
      await client.send(
        new CopyObjectCommand({
          Bucket: bucket,
          CopySource: `${bucket}/${srcKey.split('/').map(encodeURIComponent).join('/')}`,
          Key: dstKey,
        })
      );
    } catch (err: any) {
      const code = String(err?.name || err?.Code || '');
      if (code === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404) {
        throw new Error('对象存储 (S3/R2) 暂不支持直接重命名目录，仅支持重命名单个文件');
      }
      throw err;
    }
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: srcKey }));
    return;
  }
  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const res = await safeFetch(
      'https://api.dropboxapi.com/2/files/move_v2',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from_path: buildDropboxPath(cfg, cleanSub), to_path: buildDropboxPath(cfg, targetSub) }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Dropbox 重命名失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const hit = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanSub);
    if (!hit) throw new Error('目标不存在');
    const res = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/update',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, file_id: hit.id, name: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`阿里云盘重命名失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const body = new URLSearchParams({
      async: '0',
      filelist: JSON.stringify([{ path: joinBaiduPath(cfg, cleanSub), newname: newName }]),
    });
    const res = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=filemanager&opera=rename&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (Number(json?.errno) !== 0) throw new Error(`百度网盘重命名失败 (errno=${json?.errno})`);
    return;
  }
  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const hit = await resolvePan123ItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit) throw new Error('目标不存在');
    const res = await safeFetch(
      'https://open-api.123pan.com/api/v1/file/name',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: hit.id, fileName: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘重命名失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'quark') {
    const hit = await resolveQuarkItemByPath(mount.id, cfg, cleanSub);
    if (!hit) throw new Error('目标不存在');
    const res = await safeFetch(
      'https://drive-pc.quark.cn/1/clouddrive/file/rename?pr=ucpro&fr=pc',
      {
        method: 'POST',
        headers: { ...getQuarkHeaders(cfg), 'Content-Type': 'application/json' },
        body: JSON.stringify({ fid: hit.fid, file_name: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘重命名失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'webdav') {
    const src = buildWebDavTargetUrl(cfg, cleanSub);
    const dst = buildWebDavTargetUrl(cfg, targetSub);
    const res = await safeFetch(
      src.url,
      { method: 'MOVE', headers: { ...src.headers, Destination: dst.url, Overwrite: 'F' }, signal: AbortSignal.timeout(15_000) },
      0
    );
    if (!res.ok) throw new Error(`WebDAV 重命名失败 (HTTP ${res.status})`);
    return;
  }
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/rename', {
    path: joinOpenListRemotePath(cfg, cleanSub),
    name: newName,
  });
  if (r.code !== 200) throw new Error(r.message || '重命名失败');
}

export async function driverRemove(mount: DriveMountRow, cfg: Record<string, any>, subDir: string, names: string[]): Promise<void> {
  invalidateDriveListCache(mount.id);
  const cleanDir = normalizePosixPath(subDir);
  const joinItem = (n: string) => (cleanDir === '/' ? `/${n}` : `${cleanDir}/${n}`);

  if (mount.driver === 'local') {
    for (const n of names) {
      const full = await resolveLocalMountPath(mount.id, cfg, joinItem(n));
      await fsPromises.rm(full, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
    return;
  }
  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    for (const n of names) {
      const hit = await resolveGDriveItemByPath(mount.id, cfg, token, joinItem(n));
      if (!hit) continue;
      const res = await safeFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(hit.id)}?supportsAllDrives=true`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ trashed: true }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      if (!res.ok) throw new Error(`Google Drive 删除「${n}」失败 (HTTP ${res.status})`);
    }
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    for (const n of names) {
      const itemPath = buildOneDriveItemPath(cfg, joinItem(n));
      const res = await safeFetch(
        `${graphBase}${itemPath}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) },
        0
      );
      if (!res.ok && res.status !== 404) throw new Error(`OneDrive 删除「${n}」失败 (HTTP ${res.status})`);
    }
    return;
  }
  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    for (const n of names) {
      const key = buildS3Key(prefix, joinItem(n), false);
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: `${key}/.zenlink_keep` })).catch(() => {});
    }
    return;
  }
  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    for (const n of names) {
      const res = await safeFetch(
        'https://api.dropboxapi.com/2/files/delete_v2',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: buildDropboxPath(cfg, joinItem(n)) }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      if (!res.ok) throw new Error(`Dropbox 删除「${n}」失败 (HTTP ${res.status})`);
    }
    return;
  }
  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    for (const n of names) {
      const hit = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, joinItem(n));
      if (!hit) continue;
      const res = await safeFetch(
        'https://openapi.alipan.com/adrive/v1.0/openFile/recyclebin/trash',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ drive_id: driveId, file_id: hit.id }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      if (!res.ok) throw new Error(`阿里云盘删除「${n}」失败 (HTTP ${res.status})`);
    }
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const filelist = names.map((n) => joinBaiduPath(cfg, joinItem(n)));
    const body = new URLSearchParams({ async: '0', filelist: JSON.stringify(filelist) });
    const res = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=filemanager&opera=delete&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (Number(json?.errno) !== 0) throw new Error(`百度网盘删除失败 (errno=${json?.errno})`);
    return;
  }
  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const fileIDs: number[] = [];
    for (const n of names) {
      const hit = await resolvePan123ItemByPath(mount.id, cfg, token, joinItem(n));
      if (hit) fileIDs.push(hit.id);
    }
    if (fileIDs.length) {
      const res = await safeFetch(
        'https://open-api.123pan.com/api/v1/file/trash',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIDs }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
      if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘删除失败 (HTTP ${res.status})`);
    }
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'quark') {
    const fids: string[] = [];
    for (const n of names) {
      const hit = await resolveQuarkItemByPath(mount.id, cfg, joinItem(n));
      if (hit) fids.push(hit.fid);
    }
    if (fids.length) {
      const res = await safeFetch(
        'https://drive-pc.quark.cn/1/clouddrive/file/delete?pr=ucpro&fr=pc',
        {
          method: 'POST',
          headers: { ...getQuarkHeaders(cfg), 'Content-Type': 'application/json' },
          body: JSON.stringify({ action_type: 2, filelist: fids, exclude_fids: [] }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
      if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘删除失败 (HTTP ${res.status})`);
    }
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'webdav') {
    for (const n of names) {
      const target = buildWebDavTargetUrl(cfg, joinItem(n));
      const res = await safeFetch(target.url, { method: 'DELETE', headers: target.headers, signal: AbortSignal.timeout(15_000) }, 0);
      if (!res.ok && res.status !== 404) throw new Error(`WebDAV 删除「${n}」失败 (HTTP ${res.status})`);
    }
    return;
  }
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/remove', {
    dir: joinOpenListRemotePath(cfg, cleanDir),
    names,
  });
  if (r.code !== 200) throw new Error(r.message || '删除失败');
}

export async function driverUpload(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subDir: string,
  filename: string,
  buf: Buffer
): Promise<void> {
  invalidateDriveListCache(mount.id);
  const cleanDir = normalizePosixPath(subDir);
  const subFile = cleanDir === '/' ? `/${filename}` : `${cleanDir}/${filename}`;
  const mime = guessMimeType(filename);

  if (mount.driver === 'local') {
    const full = await resolveLocalMountPath(mount.id, cfg, subFile);
    await fsPromises.writeFile(full, buf);
    return;
  }
  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const parentItem = await resolveGDriveItemByPath(mount.id, cfg, token, cleanDir);
    if (!parentItem || !parentItem.is_dir) throw new Error('Google Drive 目标目录不存在');
    const boundary = `zenlink_gd_${Date.now()}`;
    const meta = JSON.stringify({ name: filename, parents: [parentItem.id] });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
      buf,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const res = await safeFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(120_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Google Drive 上传失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, subFile);
    if (buf.length <= 4 * 1024 * 1024) {
      const res = await safeFetch(
        `${graphBase}${itemPath}/content`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': mime },
          body: new Uint8Array(buf),
          signal: AbortSignal.timeout(120_000),
        },
        0
      );
      if (!res.ok) throw new Error(`OneDrive 上传失败 (HTTP ${res.status})`);
      return;
    }
    // >4MB 使用 Graph createUploadSession 分片上传
    const sessRes = await safeFetch(
      `${graphBase}${itemPath}/createUploadSession`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const sessJson = JSON.parse(await getBoundedResponseText(sessRes, 64 * 1024));
    if (!sessRes.ok || !sessJson?.uploadUrl || !isSafeUrl(sessJson.uploadUrl)) {
      throw new Error('创建 OneDrive 上传会话失败');
    }
    const chunkSize = 5 * 1024 * 1024;
    for (let offset = 0; offset < buf.length; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, buf.length);
      const slice = buf.subarray(offset, end);
      const putRes = await safeFetch(
        sessJson.uploadUrl,
        {
          method: 'PUT',
          headers: {
            'Content-Length': String(slice.length),
            'Content-Range': `bytes ${offset}-${end - 1}/${buf.length}`,
          },
          body: new Uint8Array(slice),
          signal: AbortSignal.timeout(120_000),
        },
        0
      );
      if (!putRes.ok && putRes.status !== 202) {
        throw new Error(`OneDrive 分片上传失败 (HTTP ${putRes.status})`);
      }
    }
    return;
  }
  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const key = buildS3Key(prefix, subFile, false);
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buf, ContentType: mime }));
    return;
  }
  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const res = await safeFetch(
      'https://content.dropboxapi.com/2/files/upload',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': dropboxHeaderSafeJson({ path: buildDropboxPath(cfg, subFile), mode: 'overwrite', autorename: false }),
        },
        body: new Uint8Array(buf),
        signal: AbortSignal.timeout(120_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Dropbox 上传失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const parentItem = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanDir);
    if (!parentItem || !parentItem.is_dir) throw new Error('阿里云盘目标目录不存在');
    const createRes = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/create',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          drive_id: driveId,
          parent_file_id: parentItem.id,
          name: filename,
          type: 'file',
          check_name_mode: 'overwrite',
          size: buf.length,
          part_info_list: [{ part_number: 1 }],
        }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const created = JSON.parse(await getBoundedResponseText(createRes, 64 * 1024));
    const uploadUrl = created?.part_info_list?.[0]?.upload_url;
    if (!createRes.ok || !created?.file_id) throw new Error(created?.message || '阿里云盘初始化上传失败');
    if (uploadUrl && isSafeUrl(uploadUrl)) {
      const putRes = await safeFetch(uploadUrl, { method: 'PUT', body: new Uint8Array(buf), signal: AbortSignal.timeout(120_000) }, 0);
      if (!putRes.ok) throw new Error(`阿里云盘分片写入失败 (HTTP ${putRes.status})`);
    }
    const doneRes = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/complete',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, file_id: created.file_id, upload_id: created.upload_id }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    if (!doneRes.ok) throw new Error(`阿里云盘完成上传失败 (HTTP ${doneRes.status})`);
    return;
  }
  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const remotePath = joinBaiduPath(cfg, subFile);
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    const blockList = JSON.stringify([md5]);
    const preBody = new URLSearchParams({ path: remotePath, size: String(buf.length), isdir: '0', autoinit: '1', rtype: '3', block_list: blockList });
    const preRes = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=precreate&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: preBody.toString(),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const preJson = JSON.parse(await getBoundedResponseText(preRes, 64 * 1024));
    if (Number(preJson?.errno) !== 0 || !preJson?.uploadid) throw new Error(`百度网盘预上传失败 (errno=${preJson?.errno})`);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buf)], { type: mime }), filename);
    const upUrl = `https://d.pcs.baidu.com/rest/2.0/pcs/superfile2?method=upload&access_token=${encodeURIComponent(token)}&type=tmpfile&path=${encodeURIComponent(remotePath)}&uploadid=${encodeURIComponent(preJson.uploadid)}&partseq=0`;
    const upRes = await safeFetch(upUrl, { method: 'POST', headers: { 'User-Agent': 'pan.baidu.com' }, body: form, signal: AbortSignal.timeout(120_000) }, 0);
    if (!upRes.ok) throw new Error(`百度网盘分片上传失败 (HTTP ${upRes.status})`);
    const createBody = new URLSearchParams({
      path: remotePath,
      size: String(buf.length),
      isdir: '0',
      rtype: '3',
      uploadid: String(preJson.uploadid),
      block_list: blockList,
    });
    const finRes = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=create&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: createBody.toString(),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const finJson = JSON.parse(await getBoundedResponseText(finRes, 64 * 1024));
    if (Number(finJson?.errno) !== 0) throw new Error(`百度网盘合并文件失败 (errno=${finJson?.errno})`);
    return;
  }
  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const parentItem = await resolvePan123ItemByPath(mount.id, cfg, token, cleanDir);
    if (!parentItem || !parentItem.is_dir) throw new Error('123云盘目标目录不存在');
    const etag = crypto.createHash('md5').update(buf).digest('hex');
    const createRes = await safeFetch(
      'https://open-api.123pan.com/upload/v1/file/create',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentFileID: parentItem.id, filename, etag, size: buf.length, duplicate: 2 }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const created = JSON.parse(await getBoundedResponseText(createRes, 64 * 1024));
    if (!createRes.ok || Number(created?.code) !== 0) throw new Error(created?.message || '123云盘初始化上传失败');
    if (created.data?.reuse) return;
    const preuploadID = String(created.data?.preuploadID || '');
    const urlRes = await safeFetch(
      'https://open-api.123pan.com/upload/v1/file/get_upload_url',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ preuploadID, sliceNo: 1 }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const urlJson = JSON.parse(await getBoundedResponseText(urlRes, 64 * 1024));
    const presignedURL = String(urlJson?.data?.presignedURL || '');
    if (!presignedURL || !isSafeUrl(presignedURL)) throw new Error('获取 123云盘上传链接失败');
    const putRes = await safeFetch(presignedURL, { method: 'PUT', body: new Uint8Array(buf), signal: AbortSignal.timeout(120_000) }, 0);
    if (!putRes.ok) throw new Error(`123云盘分片写入失败 (HTTP ${putRes.status})`);
    const doneRes = await safeFetch(
      'https://open-api.123pan.com/upload/v1/file/upload_complete',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ preuploadID }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const doneJson = JSON.parse(await getBoundedResponseText(doneRes, 64 * 1024));
    if (!doneRes.ok || Number(doneJson?.code) !== 0) throw new Error(doneJson?.message || '123云盘完成上传失败');
    return;
  }
  if (mount.driver === 'quark') {
    throw new Error('夸克网盘当前支持目录浏览、流式预览下载、新建文件夹、重命名与删除，暂不支持网页直传写入');
  }
  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, subFile);
    const res = await safeFetch(
      url,
      {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': mime },
        body: new Uint8Array(buf),
        signal: AbortSignal.timeout(120_000),
      },
      0
    );
    if (!res.ok) throw new Error(`WebDAV 上传失败 (HTTP ${res.status})`);
    return;
  }
  // openlist driver
  const baseUrl = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  const token = await resolveOpenListRemoteToken(mount.id, cfg);
  const headers: Record<string, string> = {
    'File-Path': encodeURIComponent(joinOpenListRemotePath(cfg, subFile)),
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(buf.length),
  };
  if (token) headers.Authorization = token;
  const res = await safeFetch(
    `${baseUrl}/api/fs/put`,
    { method: 'PUT', headers, body: new Uint8Array(buf), signal: AbortSignal.timeout(120_000) },
    0
  );
  const json = JSON.parse(await getBoundedResponseText(res, 256 * 1024));
  if (Number(json?.code ?? res.status) !== 200) throw new Error(json?.message || 'OpenList 上传失败');
}
