import { promises as fsPromises } from 'fs';
import { resolve, sep } from 'path';
import dbHelper, {
  DATA_DIR,
  DB_PATH,
  cleanupStaleDbTmpFiles,
  pruneExpiredMaintenanceRecords,
  vacuumDatabase,
} from '../db/index.js';
import { recordAuditLog } from './audit-service.js';
import { recordSystemLog } from './system-log-service.js';

const UPLOADS_DIR = resolve(DATA_DIR, 'uploads');
const IMGBED_DIR = resolve(DATA_DIR, 'imgbed');
const CLIPBOARD_DIR = resolve(DATA_DIR, 'clipboard');
const FAVICONS_DIR = resolve(DATA_DIR, 'favicons');
const FAVICONS_PRIVATE_DIR = resolve(DATA_DIR, 'favicons_private');

export async function scanStorageUsage(orphanMinAgeMs = 60_000) {
  const now = Date.now();
  let dbBytes = 0;
  try {
    dbBytes = (await fsPromises.stat(DB_PATH)).size;
  } catch {}

  const staleTmpPaths: Array<{ path: string; size: number }> = [];
  try {
    const entries = await fsPromises.readdir(DATA_DIR);
    for (const name of entries) {
      if (!name.startsWith('zenlink.db.') || !name.endsWith('.tmp')) continue;
      const full = resolve(DATA_DIR, name);
      try {
        const st = await fsPromises.stat(full);
        if (st.isFile() && now - st.mtimeMs >= 5000) {
          staleTmpPaths.push({ path: full, size: st.size });
        }
      } catch {}
    }
  } catch {}

  const faviconFiles: Array<{ path: string; size: number }> = [];
  for (const dir of [FAVICONS_DIR, FAVICONS_PRIVATE_DIR]) {
    try {
      const entries = await fsPromises.readdir(dir);
      for (const name of entries) {
        if (!name || name === '.gitkeep') continue;
        const full = resolve(dir, name);
        if (!full.startsWith(dir + sep)) continue;
        try {
          const st = await fsPromises.stat(full);
          if (st.isFile()) faviconFiles.push({ path: full, size: st.size });
        } catch {}
      }
    } catch {}
  }

  const referencedUploadNames = new Set<string>();
  const uploadRefRe = /\/([a-zA-Z0-9._%+-]{3,240}\.[a-zA-Z0-9]{1,16})/g;
  const collectUploadRefs = (text: string) => {
    if (!text) return;
    let m: RegExpExecArray | null;
    uploadRefRe.lastIndex = 0;
    while ((m = uploadRefRe.exec(text)) !== null) {
      const raw = m[1];
      referencedUploadNames.add(raw);
      try {
        referencedUploadNames.add(decodeURIComponent(raw));
      } catch {}
    }
  };
  for (const r of dbHelper.all(
    "SELECT content FROM notes WHERE content LIKE '%/api/notes/%' OR content LIKE '%/uploads/%'"
  ) as Array<{ content?: string }>) {
    collectUploadRefs(String(r.content || ''));
  }
  for (const r of dbHelper.all(
    "SELECT content FROM note_revisions WHERE content LIKE '%/api/notes/%' OR content LIKE '%/uploads/%'"
  ) as Array<{ content?: string }>) {
    collectUploadRefs(String(r.content || ''));
  }
  for (const r of dbHelper.all(
    "SELECT content FROM ai_messages WHERE content LIKE '%/api/notes/%' OR content LIKE '%/uploads/%'"
  ) as Array<{ content?: string }>) {
    collectUploadRefs(String(r.content || ''));
  }
  for (const r of dbHelper.all(
    "SELECT value FROM system_settings WHERE key IN ('site_logo', 'search_bg_image')"
  ) as Array<{ value?: string }>) {
    const v = String(r.value || '').trim();
    if (!v) continue;
    collectUploadRefs(v);
    const tail = v.split('/').pop()?.split('?')[0];
    if (tail) {
      referencedUploadNames.add(tail);
      try {
        referencedUploadNames.add(decodeURIComponent(tail));
      } catch {}
    }
  }

  const activeImgbedKeys = new Set<string>(
    (dbHelper.all('SELECT storage_key FROM image_host_items') as Array<{ storage_key?: string }>)
      .map((r) => String(r.storage_key || '').trim())
      .filter(Boolean)
  );
  const activeClipboardKeys = new Set<string>();
  for (const r of dbHelper.all('SELECT storage_key, attachments FROM clipboard_items') as Array<{
    storage_key?: string;
    attachments?: string;
  }>) {
    const sk = String(r.storage_key || '').trim();
    if (sk) activeClipboardKeys.add(sk);
    if (r.attachments) {
      try {
        const arr = JSON.parse(r.attachments);
        if (Array.isArray(arr)) {
          for (const a of arr) {
            const ask = String(a?.storageKey || '').trim();
            if (ask) activeClipboardKeys.add(ask);
          }
        }
      } catch {}
    }
  }

  const scanBucket = async (
    dir: string,
    isReferenced: (filename: string) => boolean
  ): Promise<{
    totalCount: number;
    totalBytes: number;
    orphans: Array<{ path: string; size: number }>;
  }> => {
    let totalCount = 0;
    let totalBytes = 0;
    const orphans: Array<{ path: string; size: number }> = [];
    let entries: string[];
    try {
      entries = await fsPromises.readdir(dir);
    } catch {
      return { totalCount, totalBytes, orphans };
    }
    for (const name of entries) {
      if (!name || name === '.gitkeep') continue;
      const full = resolve(dir, name);
      if (!full.startsWith(dir + sep)) continue;
      try {
        const st = await fsPromises.stat(full);
        if (!st.isFile()) continue;
        totalCount++;
        totalBytes += st.size;
        if (!isReferenced(name) && now - st.mtimeMs >= orphanMinAgeMs) {
          orphans.push({ path: full, size: st.size });
        }
      } catch {}
    }
    return { totalCount, totalBytes, orphans };
  };

  const [uploads, imgbed, clipboard] = await Promise.all([
    scanBucket(
      UPLOADS_DIR,
      (name) => referencedUploadNames.has(name) || referencedUploadNames.has(encodeURIComponent(name))
    ),
    scanBucket(IMGBED_DIR, (name) => activeImgbedKeys.has(name)),
    scanBucket(CLIPBOARD_DIR, (name) => activeClipboardKeys.has(name)),
  ]);

  const sumBytes = (arr: Array<{ size: number }>) => arr.reduce((acc, x) => acc + x.size, 0);

  return {
    dbBytes,
    staleTmp: { count: staleTmpPaths.length, bytes: sumBytes(staleTmpPaths), files: staleTmpPaths },
    favicons: { count: faviconFiles.length, bytes: sumBytes(faviconFiles), files: faviconFiles },
    uploads: {
      totalCount: uploads.totalCount,
      totalBytes: uploads.totalBytes,
      orphanCount: uploads.orphans.length,
      orphanBytes: sumBytes(uploads.orphans),
      orphans: uploads.orphans,
    },
    imgbed: {
      totalCount: imgbed.totalCount,
      totalBytes: imgbed.totalBytes,
      orphanCount: imgbed.orphans.length,
      orphanBytes: sumBytes(imgbed.orphans),
      orphans: imgbed.orphans,
    },
    clipboard: {
      totalCount: clipboard.totalCount,
      totalBytes: clipboard.totalBytes,
      orphanCount: clipboard.orphans.length,
      orphanBytes: sumBytes(clipboard.orphans),
      orphans: clipboard.orphans,
    },
  };
}

export async function executeStorageCleanup(opts: {
  cleanTmp?: boolean;
  cleanOrphans?: boolean;
  cleanFavicons?: boolean;
  vacuumDb?: boolean;
  orphanMinAgeMs?: number;
  tmpMinAgeMs?: number;
  actor?: string;
  ip?: string;
  onlyLogIfRemoved?: boolean;
}) {
  const {
    cleanTmp = true,
    cleanOrphans = true,
    cleanFavicons = false,
    vacuumDb = false,
    orphanMinAgeMs = 60 * 60 * 1000,
    tmpMinAgeMs = 5 * 60 * 1000,
    actor = 'system',
    ip = 'local',
    onlyLogIfRemoved = false,
  } = opts;

  const s = await scanStorageUsage(orphanMinAgeMs);

  let removedCount = 0;
  let freedBytes = 0;

  const safeUnlinkList = async (list: Array<{ path: string; size: number }>) => {
    let count = 0;
    let bytes = 0;
    for (const item of list) {
      try {
        await fsPromises.unlink(item.path);
        count++;
        bytes += item.size;
      } catch {}
    }
    return { count, bytes };
  };

  const detail = {
    tmpRemoved: 0,
    uploadsOrphansRemoved: 0,
    imgbedOrphansRemoved: 0,
    clipboardOrphansRemoved: 0,
    faviconsRemoved: 0,
    prunedSessions: 0,
    prunedNoteShares: 0,
    dbFreedBytes: 0,
  };

  if (cleanTmp) {
    const res = cleanupStaleDbTmpFiles(tmpMinAgeMs);
    detail.tmpRemoved = res.removedCount;
    removedCount += res.removedCount;
    freedBytes += res.freedBytes;
  }

  if (cleanOrphans) {
    const u = await safeUnlinkList(s.uploads.orphans);
    const im = await safeUnlinkList(s.imgbed.orphans);
    const cl = await safeUnlinkList(s.clipboard.orphans);
    detail.uploadsOrphansRemoved = u.count;
    detail.imgbedOrphansRemoved = im.count;
    detail.clipboardOrphansRemoved = cl.count;
    removedCount += u.count + im.count + cl.count;
    freedBytes += u.bytes + im.bytes + cl.bytes;
  }

  if (cleanFavicons) {
    const fav = await safeUnlinkList(s.favicons.files);
    detail.faviconsRemoved = fav.count;
    removedCount += fav.count;
    freedBytes += fav.bytes;
  }

  if (vacuumDb) {
    const pruned = pruneExpiredMaintenanceRecords();
    detail.prunedSessions = pruned.expiredSessions;
    detail.prunedNoteShares = pruned.expiredNoteShares;
    const vac = vacuumDatabase();
    detail.dbFreedBytes = vac.freedBytes;
    freedBytes += vac.freedBytes;
  }

  const totalActionItems = removedCount + detail.prunedSessions + detail.prunedNoteShares;
  if (!onlyLogIfRemoved || totalActionItems > 0 || detail.dbFreedBytes > 0) {
    recordAuditLog({
      action: 'storage_cleanup',
      status: 'success',
      actor,
      ip,
      detail: `清理磁盘文件 ${removedCount} 个${vacuumDb ? `，裁剪过期记录 ${detail.prunedSessions + detail.prunedNoteShares} 条并执行 VACUUM` : ''}，释放 ${(freedBytes / 1024).toFixed(1)} KB`,
    });
  }

  return { removedCount, freedBytes, detail };
}

let storageCleanupInitTimer: ReturnType<typeof setTimeout> | null = null;
let storageCleanupInterval: ReturnType<typeof setInterval> | null = null;

export async function runScheduledStorageCleanup() {
  try {
    const pruned = pruneExpiredMaintenanceRecords();
    const shouldVacuum =
      pruned.expiredSessions > 0 ||
      pruned.expiredNoteShares > 0 ||
      ((await fsPromises.stat(DB_PATH).catch(() => ({ size: 0 }))).size > 5 * 1024 * 1024);

    const res = await executeStorageCleanup({
      cleanTmp: true,
      cleanOrphans: true,
      cleanFavicons: false,
      vacuumDb: false,
      orphanMinAgeMs: 60 * 60 * 1000,
      tmpMinAgeMs: 5 * 60 * 1000,
      actor: 'scheduler',
      ip: '127.0.0.1',
      onlyLogIfRemoved: true,
    });

    let dbFreedBytes = 0;
    if (shouldVacuum) {
      dbFreedBytes = vacuumDatabase().freedBytes;
    }

    const totalPruned = pruned.expiredSessions + pruned.expiredNoteShares;
    if (res.removedCount > 0 || totalPruned > 0 || dbFreedBytes > 0) {
      const msg = `回收文件 ${res.removedCount} 个、过期记录 ${totalPruned} 条（释放 ${((res.freedBytes + dbFreedBytes) / 1024).toFixed(1)} KB）`;
      console.log(`🧹 [自动调度清理] ${msg}`);
      recordSystemLog({
        category: 'runtime',
        level: 'info',
        action: 'storage_cleanup',
        title: '后台自动磁盘与数据库维护完成',
        detail: msg,
      });
    }
    return {
      ...res,
      freedBytes: res.freedBytes + dbFreedBytes,
      detail: {
        ...res.detail,
        prunedSessions: pruned.expiredSessions,
        prunedNoteShares: pruned.expiredNoteShares,
        dbFreedBytes,
      },
    };
  } catch (err: any) {
    console.error('[自动调度清理] 执行异常:', err);
    recordSystemLog({
      category: 'runtime',
      level: 'error',
      action: 'storage_cleanup',
      title: '后台自动磁盘清理异常',
      detail: err?.message || String(err),
    });
    return null;
  }
}

export function startStorageCleanupScheduler(): void {
  stopStorageCleanupScheduler();
  storageCleanupInitTimer = setTimeout(() => {
    storageCleanupInitTimer = null;
    void runScheduledStorageCleanup();
  }, 2 * 60 * 1000);
  if (storageCleanupInitTimer.unref) storageCleanupInitTimer.unref();

  storageCleanupInterval = setInterval(() => {
    void runScheduledStorageCleanup();
  }, 6 * 60 * 60 * 1000);
  if (storageCleanupInterval.unref) storageCleanupInterval.unref();
}

export function stopStorageCleanupScheduler(): void {
  if (storageCleanupInitTimer) {
    clearTimeout(storageCleanupInitTimer);
    storageCleanupInitTimer = null;
  }
  if (storageCleanupInterval) {
    clearInterval(storageCleanupInterval);
    storageCleanupInterval = null;
  }
}
