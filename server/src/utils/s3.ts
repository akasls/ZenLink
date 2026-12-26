import { S3Client, PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';
import dbHelper, { saveDatabase, DATA_DIR } from '../db/index.js';
import { isSafeUrl } from '../services/meta-scraper.js';
import { resolve, dirname, basename, sep } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, mkdirSync, unlinkSync, createReadStream, promises as fsPromises } from 'fs';
import crypto from 'crypto';
import { encryptAtRest, decryptAtRest } from './crypto-at-rest.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = process.env.ZENLINK_DATA_DIR
  ? resolve(DATA_DIR, 'uploads')
  : (existsSync(resolve(__dirname, '../../data/uploads'))
    ? resolve(__dirname, '../../data/uploads')
    : (existsSync(resolve(__dirname, '../../../data/uploads'))
      ? resolve(__dirname, '../../../data/uploads')
      : resolve(__dirname, '../../data/uploads')));

if (!existsSync(UPLOAD_DIR)) {
  mkdirSync(UPLOAD_DIR, { recursive: true });
}

export interface StorageConfig {
  storage_type: 'local' | 'r2';
  r2_account_id?: string;
  r2_access_key_id?: string;
  r2_secret_access_key?: string;
  r2_bucket_name?: string;
  r2_public_domain?: string;
}

const ACCOUNT_ID_REGEX = /^[0-9a-fA-F]{32}$/;
const BUCKET_NAME_REGEX = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/**
 * 校验 Cloudflare R2 配置合法性，严防 SSRF、端口探测与非法路径注入
 */
export function validateR2Settings(cfg: Partial<StorageConfig>): { valid: boolean; error?: string } {
  if (cfg.r2_account_id !== undefined && cfg.r2_account_id !== '') {
    const aid = cfg.r2_account_id.trim();
    if (!ACCOUNT_ID_REGEX.test(aid)) {
      return {
        valid: false,
        error: 'Cloudflare Account ID 格式错误，必须为 32 位十六进制字符串（杜绝非法主机与 SSRF 端口探测）',
      };
    }
  }

  if (cfg.r2_bucket_name !== undefined && cfg.r2_bucket_name !== '') {
    const bucket = cfg.r2_bucket_name.trim();
    if (!BUCKET_NAME_REGEX.test(bucket) || bucket.includes('..')) {
      return {
        valid: false,
        error: '存储桶名称格式错误，必须符合 S3/R2 命名规范且不能包含特殊字符或路径片段',
      };
    }
  }

  if (cfg.r2_public_domain !== undefined && cfg.r2_public_domain.trim() !== '') {
    const domain = cfg.r2_public_domain.trim();
    if (!isSafeUrl(domain)) {
      return {
        valid: false,
        error: 'R2 自定义公开访问域名不合法或属于受保护的私有网段/环回地址',
      };
    }
  }

  return { valid: true };
}

let cachedStorageSettings: StorageConfig | null = null;
const r2ClientCache = new Map<string, S3Client>();
const MAX_R2_CLIENTS = 8;

export function getStorageSettings(): StorageConfig {
  if (cachedStorageSettings) {
    return { ...cachedStorageSettings };
  }
  const rows = dbHelper.all('SELECT key, value FROM storage_settings');
  const config: StorageConfig = {
    storage_type: 'local',
    r2_account_id: '',
    r2_access_key_id: '',
    r2_secret_access_key: '',
    r2_bucket_name: '',
    r2_public_domain: '',
  };

  for (const row of rows) {
    if (row.key in config) {
      (config as any)[row.key] = row.key === 'r2_secret_access_key' ? decryptAtRest(row.value) : row.value;
    }
  }

  cachedStorageSettings = config;
  return { ...config };
}

const ALLOWED_STORAGE_KEYS = new Set([
  'storage_type',
  'r2_account_id',
  'r2_access_key_id',
  'r2_secret_access_key',
  'r2_bucket_name',
  'r2_public_domain',
]);

export function saveStorageSettings(settings: Partial<StorageConfig>): void {
  if (settings.storage_type !== undefined && !['local', 'r2'].includes(settings.storage_type)) {
    throw new Error('不支持的存储驱动类型');
  }
  const validation = validateR2Settings(settings);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  dbHelper.transaction(() => {
    for (const [k, v] of Object.entries(settings)) {
      if (!ALLOWED_STORAGE_KEYS.has(k) || v === undefined) continue;
      // 若提交的是掩码占位符，保留数据库中既有的真实密钥不被覆盖
      if (k === 'r2_secret_access_key' && (String(v) === '••••••••••••••••' || String(v).includes('••••'))) {
        continue;
      }
      const storedVal = k === 'r2_secret_access_key' ? encryptAtRest(String(v)) : String(v);
      dbHelper.run('INSERT OR REPLACE INTO storage_settings (key, value) VALUES (?, ?)', [k, storedVal]);
    }
  });
  cachedStorageSettings = null;
  r2ClientCache.clear();
  saveDatabase();
}

export function getR2Client(customConfig?: Partial<StorageConfig>): S3Client | null {
  const cfg = { ...getStorageSettings(), ...(customConfig || {}) };
  if (!cfg.r2_account_id || !cfg.r2_access_key_id || !cfg.r2_secret_access_key) {
    return null;
  }

  const accountId = cfg.r2_account_id.trim();
  if (!ACCOUNT_ID_REGEX.test(accountId)) {
    return null;
  }

  const endpoint = `https://${accountId.toLowerCase()}.r2.cloudflarestorage.com`;
  try {
    const parsed = new URL(endpoint);
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname !== `${accountId.toLowerCase()}.r2.cloudflarestorage.com` ||
      parsed.port ||
      parsed.pathname !== '/'
    ) {
      return null;
    }
  } catch {
    return null;
  }

  const accessKeyId = cfg.r2_access_key_id.trim();
  const secretAccessKey = cfg.r2_secret_access_key.trim();
  const clientKey = `${endpoint}:${accessKeyId}:${crypto.createHash('sha256').update(secretAccessKey).digest('hex').slice(0, 12)}`;
  const cached = r2ClientCache.get(clientKey);
  if (cached) return cached;

  const client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
  if (r2ClientCache.size >= MAX_R2_CLIENTS) {
    const oldest = r2ClientCache.keys().next().value;
    if (oldest) {
      const oldClient = r2ClientCache.get(oldest);
      r2ClientCache.delete(oldest);
      try { oldClient?.destroy(); } catch {}
    }
  }
  r2ClientCache.set(clientKey, client);
  return client;
}

export async function testR2Connection(customConfig?: Partial<StorageConfig>): Promise<{ success: boolean; message: string }> {
  const saved = getStorageSettings();
  const mergedInput = { ...(customConfig || {}) };
  const isSecretOmittedOrMasked =
    !mergedInput.r2_secret_access_key ||
    mergedInput.r2_secret_access_key === '••••••••••••••••' ||
    String(mergedInput.r2_secret_access_key).includes('••••');
  if (isSecretOmittedOrMasked) {
    // 仅当 Account ID 未变更（或未提供）时允许复用已存 Secret Key，防止将已存密钥发往其他账号端点
    const targetAccountId = (mergedInput.r2_account_id ?? saved.r2_account_id ?? '').trim().toLowerCase();
    const savedAccountId = (saved.r2_account_id ?? '').trim().toLowerCase();
    if (!savedAccountId || targetAccountId === savedAccountId) {
      mergedInput.r2_secret_access_key = saved.r2_secret_access_key;
    } else {
      return { success: false, message: '更改 Cloudflare Account ID 时请重新输入对应的 Secret Access Key' };
    }
  }
  const cfg = { ...saved, ...mergedInput };
  if (!cfg.r2_account_id || !cfg.r2_access_key_id || !cfg.r2_secret_access_key || !cfg.r2_bucket_name) {
    return { success: false, message: '请完整填写 Account ID、Access Key、Secret Key 与存储桶名称' };
  }

  const validation = validateR2Settings(cfg);
  if (!validation.valid) {
    return { success: false, message: validation.error || '配置参数验证失败' };
  }

  const client = getR2Client(cfg);
  if (!client) {
    return { success: false, message: '初始化 R2 客户端失败，请检查配置参数有效性' };
  }

  try {
    const cmd = new ListObjectsV2Command({
      Bucket: cfg.r2_bucket_name.trim(),
      MaxKeys: 1,
    });
    await client.send(cmd, { abortSignal: AbortSignal.timeout(10_000) });
    return { success: true, message: 'Cloudflare R2 存储桶连通性测试成功！' };
  } catch (err: any) {
    const errCode = err?.name || err?.Code || err?.$metadata?.httpStatusCode || 'CONNECTION_ERROR';
    return { success: false, message: `连接 R2 失败 (${String(errCode)})，请检查密钥、Account ID 与存储桶名称` };
  }
}

export async function uploadFileBuffer(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string,
  options?: { keyPrefix?: string }
): Promise<{
  name: string;
  path: string;
  url: string;
  size: number;
  mimeType: string;
  isImage: boolean;
  storage: 'local' | 'r2';
}> {
  const config = getStorageSettings();
  const safeBaseName = basename(originalFilename).replace(/[^a-zA-Z0-9._-]/g, '_') || 'file.bin';
  const rawPrefix = typeof options?.keyPrefix === 'string' ? options.keyPrefix.trim() : '';
  const safePrefix = /^[a-zA-Z0-9_-]{1,32}$/.test(rawPrefix) ? `${rawPrefix}-` : '';
  // 使用密码学安全 UUID 替代递增时间戳，杜绝任何可预测性与暴力枚举漏洞
  const uniqueKey = `${safePrefix}${crypto.randomUUID()}-${safeBaseName}`;
  const isImage = (mimeType || '').startsWith('image/');

  if (config.storage_type === 'r2' && config.r2_bucket_name) {
    const client = getR2Client(config);
    if (client) {
      const SAFE_R2_INLINE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'application/pdf']);
      const safeR2Mime = SAFE_R2_INLINE_MIMES.has(mimeType) ? mimeType : 'application/octet-stream';
      const uploadCmd = new PutObjectCommand({
        Bucket: config.r2_bucket_name.trim(),
        Key: uniqueKey,
        Body: buffer,
        ContentType: safeR2Mime,
        ...(!SAFE_R2_INLINE_MIMES.has(mimeType) ? { ContentDisposition: 'attachment' } : {}),
      });
      await client.send(uploadCmd, { abortSignal: AbortSignal.timeout(30_000) });

      let publicUrl = '';
      if (config.r2_public_domain && config.r2_public_domain.trim()) {
        const domain = config.r2_public_domain.trim().replace(/\/+$/, '');
        publicUrl = `${domain}/${uniqueKey}`;
      } else {
        publicUrl = `/api/notes/raw/${uniqueKey}`;
      }

      return {
        name: originalFilename,
        path: uniqueKey,
        url: publicUrl,
        size: buffer.length,
        mimeType: mimeType || 'application/octet-stream',
        isImage,
        storage: 'r2',
      };
    }
  }

  // 本地存储兜底（异步写盘不阻塞事件循环）
  const localFilePath = resolve(UPLOAD_DIR, uniqueKey);
  await fsPromises.writeFile(localFilePath, buffer);

  return {
    name: originalFilename,
    path: uniqueKey,
    url: `/api/notes/raw/${uniqueKey}`,
    size: buffer.length,
    mimeType: mimeType || 'application/octet-stream',
    isImage,
    storage: 'local',
  };
}

export async function deleteStorageFile(fileKey: string, storage: 'local' | 'r2' = 'local'): Promise<void> {
  if (!fileKey) return;
  const safeKey = basename(fileKey);

  if (storage === 'r2') {
    const config = getStorageSettings();
    const client = getR2Client(config);
    if (client && config.r2_bucket_name) {
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: config.r2_bucket_name.trim(),
            Key: safeKey,
          }),
          { abortSignal: AbortSignal.timeout(10_000) }
        );
      } catch {}
    }
  } else {
    const localFilePath = resolve(UPLOAD_DIR, safeKey);
    if (existsSync(localFilePath)) {
      try {
        unlinkSync(localFilePath);
      } catch {}
    }
  }
}

/**
 * 闪传附件按系统「附件存储驱动设置」落盘（Local: data/clipboard/<key> 或 Cloudflare R2: clipboard/<key>）
 */
export async function saveClipboardAsset(
  storageKey: string,
  buffer: Buffer,
  mimeType: string,
  localDir: string
): Promise<'local' | 'r2'> {
  const safeKey = basename(storageKey);
  const config = getStorageSettings();
  if (config.storage_type === 'r2' && config.r2_bucket_name) {
    const client = getR2Client(config);
    if (client) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.r2_bucket_name.trim(),
          Key: `clipboard/${safeKey}`,
          Body: buffer,
          ContentType: mimeType || 'application/octet-stream',
        }),
        { abortSignal: AbortSignal.timeout(30_000) }
      );
      return 'r2';
    }
  }

  await fsPromises.mkdir(localDir, { recursive: true });
  const targetPath = resolve(localDir, safeKey);
  if (!targetPath.startsWith(localDir + sep)) {
    throw new Error('文件路径非法');
  }
  await fsPromises.writeFile(targetPath, buffer, { mode: 0o600 });
  return 'local';
}

export type ClipboardAssetStreamResult =
  | {
      kind: 'local';
      stream: ReturnType<typeof createReadStream>;
      size: number;
      mtimeMs: number;
      headerBytes: Buffer;
    }
  | {
      kind: 'buffer';
      buffer: Buffer;
      size: number;
    };

/**
 * 异步流式打开闪传附件：本机文件直接返回可读流 + 仅预读前 512B 用于魔数嗅探，避免大文件（最大 20MB）整份载入内存；缺失时回源 R2
 */
export async function openClipboardAssetStream(
  storageKey: string,
  localDir: string
): Promise<ClipboardAssetStreamResult | null> {
  const safeKey = basename(storageKey);
  const localPath = resolve(localDir, safeKey);
  if (localPath.startsWith(localDir + sep)) {
    try {
      const st = await fsPromises.stat(localPath);
      if (st.isFile()) {
        const probeLen = Math.min(512, st.size);
        let headerBytes = Buffer.alloc(0);
        if (probeLen > 0) {
          const fh = await fsPromises.open(localPath, 'r');
          try {
            const probeBuf = Buffer.alloc(probeLen);
            const { bytesRead } = await fh.read(probeBuf, 0, probeLen, 0);
            headerBytes = probeBuf.subarray(0, bytesRead);
          } finally {
            await fh.close();
          }
        }
        return {
          kind: 'local',
          stream: createReadStream(localPath),
          size: st.size,
          mtimeMs: st.mtimeMs,
          headerBytes,
        };
      }
    } catch {}
  }

  const config = getStorageSettings();
  if (config.r2_bucket_name) {
    const client = getR2Client(config);
    if (client) {
      try {
        const res = await client.send(
          new GetObjectCommand({
            Bucket: config.r2_bucket_name.trim(),
            Key: `clipboard/${safeKey}`,
          }),
          { abortSignal: AbortSignal.timeout(30_000) }
        );
        if (res.ContentLength && res.ContentLength > 25 * 1024 * 1024) {
          try { (res.Body as any)?.destroy?.(); } catch {}
          return null;
        }
        if (res.Body) {
          const bytes = await (res.Body as any).transformToByteArray();
          if (bytes.byteLength > 25 * 1024 * 1024) return null;
          const buffer = Buffer.from(bytes);
          return { kind: 'buffer', buffer, size: buffer.length };
        }
      } catch {}
    }
  }
  return null;
}

/**
 * 读取闪传附件（优先检查本地历史文件，缺失时自动回源 Cloudflare R2，切换驱动后旧文件仍可无缝访问）
 */
export async function readClipboardAsset(storageKey: string, localDir: string): Promise<Buffer | null> {
  const safeKey = basename(storageKey);
  const localPath = resolve(localDir, safeKey);
  if (localPath.startsWith(localDir + sep)) {
    try {
      return await fsPromises.readFile(localPath);
    } catch {}
  }

  const config = getStorageSettings();
  if (config.r2_bucket_name) {
    const client = getR2Client(config);
    if (client) {
      try {
        const res = await client.send(
          new GetObjectCommand({
            Bucket: config.r2_bucket_name.trim(),
            Key: `clipboard/${safeKey}`,
          }),
          { abortSignal: AbortSignal.timeout(30_000) }
        );
        if (res.ContentLength && res.ContentLength > 25 * 1024 * 1024) {
          try { (res.Body as any)?.destroy?.(); } catch {}
          return null;
        }
        if (res.Body) {
          const bytes = await (res.Body as any).transformToByteArray();
          if (bytes.byteLength > 25 * 1024 * 1024) return null;
          return Buffer.from(bytes);
        }
      } catch {}
    }
  }
  return null;
}

/**
 * 同步清理本地并异步清理 R2 中的闪传附件
 */
export function deleteClipboardAsset(storageKey: string, localDir: string): void {
  if (!storageKey) return;
  const safeKey = basename(storageKey);
  const localPath = resolve(localDir, safeKey);
  if (localPath.startsWith(localDir + sep) && existsSync(localPath)) {
    try {
      unlinkSync(localPath);
    } catch {}
  }

  const config = getStorageSettings();
  if (config.r2_bucket_name) {
    const client = getR2Client(config);
    if (client) {
      client
        .send(
          new DeleteObjectCommand({
            Bucket: config.r2_bucket_name.trim(),
            Key: `clipboard/${safeKey}`,
          }),
          { abortSignal: AbortSignal.timeout(10_000) }
        )
        .catch(() => {});
    }
  }
}

/**
 * 将全站自动备份快照上传至 Cloudflare R2 的 backups/ 前缀，并按 keepCount 滚动淘汰旧快照
 */
export async function uploadBackupSnapshotToR2(
  filename: string,
  jsonBuffer: Buffer,
  keepCount: number
): Promise<{ uploadedKey: string; pruned: number }> {
  const safeName = basename(filename);
  const config = getStorageSettings();
  if (!config.r2_bucket_name || !config.r2_account_id || !config.r2_access_key_id || !config.r2_secret_access_key) {
    throw new Error('未配置完整的 Cloudflare R2 存储参数，请先在「附件存储」中配置 R2');
  }
  const client = getR2Client(config);
  if (!client) {
    throw new Error('Cloudflare R2 客户端初始化失败');
  }

  const bucket = config.r2_bucket_name.trim();
  const key = `backups/${safeName}`;
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: jsonBuffer,
      ContentType: 'application/json; charset=utf-8',
    }),
    { abortSignal: AbortSignal.timeout(45_000) }
  );

  let pruned = 0;
  try {
    const listRes = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: 'backups/zenlink-auto-',
      }),
      { abortSignal: AbortSignal.timeout(10_000) }
    );
    const items = (listRes.Contents || [])
      .filter((o) => o.Key && /^backups\/zenlink-auto-[0-9A-Za-z_-]+\.json$/.test(o.Key))
      .sort((a, b) => String(b.Key || '').localeCompare(String(a.Key || '')));

    const limit = Math.max(1, Math.min(30, keepCount));
    for (const victim of items.slice(limit)) {
      if (!victim.Key) continue;
      await client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: victim.Key }),
        { abortSignal: AbortSignal.timeout(10_000) }
      );
      pruned++;
    }
  } catch {}

  return { uploadedKey: key, pruned };
}
