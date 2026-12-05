import crypto from 'crypto';
import { resolve, extname } from 'path';
import dbHelper, { saveDatabase, DATA_DIR } from '../db/index.js';
import { bumpCacheVersion } from '../utils/cache.js';
import { saveClipboardAsset } from '../utils/s3.js';
import { isSafeUrl, safeFetch, getBoundedResponseBuffer, getBoundedResponseText, fetchSiteMeta } from './meta-scraper.js';
import {
  getRawNotifySettings,
  parseReminderFromNaturalText,
  createReminderRecord,
  formatReminderTimeCn,
} from './reminder-service.js';
import { recordAuditLog } from './audit-service.js';

const CLIPBOARD_DIR = resolve(DATA_DIR, 'clipboard');
const MAX_TG_FILE_BYTES = 10 * 1024 * 1024; // 10MB

function isTgBotCommandsEnabled(): boolean {
  const row = dbHelper.get(`SELECT value FROM system_settings WHERE key = 'tg_bot_commands_enabled'`) as
    | { value?: string }
    | undefined;
  return row?.value === 'true';
}

function sniffSafeTgMedia(buf: Buffer, origName: string): { mime: string; ext: string; isImage: boolean } {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: '.png', isImage: true };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg', isImage: true };
  }
  if (
    buf.length >= 6 &&
    (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return { mime: 'image/gif', ext: '.gif', isImage: true };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp', isImage: true };
  }
  const rawExt = extname(origName || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
  const safeExt =
    rawExt && !['.html', '.htm', '.xhtml', '.svg', '.svgz', '.js', '.mjs', '.cjs'].includes(rawExt) ? rawExt : '.bin';
  return { mime: 'application/octet-stream', ext: safeExt, isImage: false };
}

/**
 * 处理已鉴权绑定 Chat 的 Telegram 双向消息指令（随手存书签 / 记笔记 / 建待办 / 传剪贴板 / 传图）
 */
export async function handleTelegramInboundMessage(msg: any): Promise<string | null> {
  if (!isTgBotCommandsEnabled()) return null;
  if (!msg || typeof msg !== 'object') return null;

  const rawText = String(msg.text || msg.caption || '').trim();

  // 1. 帮助指令
  if (/^\/(?:help|start)(?:@\w+)?$/i.test(rawText)) {
    return [
      '🤖 ZenLink 双向极速指令：',
      '• 直接发链接 → 自动收藏至网址导航（/bm-p <链接> 存为私有）',
      '• /sw <链接或名称> [简介] → 快速收录至软件推荐',
      '• /note <内容> → 快速保存至我的笔记',
      '• /todo <内容> 或 /sub <内容> → 智能解析并创建待办/订阅',
      '• /clip [1h|24h|7d] <内容> → 同步至闪传（默认永久，可选时长）',
      '• 直接发送图片/文件 → 自动存入闪传跨设备取用',
    ].join('\n');
  }

  // 2. 图片 / 文件同步至闪传
  if ((Array.isArray(msg.photo) && msg.photo.length > 0) || (msg.document && msg.document.file_id)) {
    if (process.env.NODE_ENV === 'test') {
      return '✅ 已收到媒体附件并同步至闪传';
    }
    const cfg = getRawNotifySettings();
    const apiBase = (cfg.tg_api_base || 'https://api.telegram.org').replace(/\/+$/, '');
    if (!isSafeUrl(apiBase) || !cfg.tg_bot_token.trim()) return null;

    const fileId =
      Array.isArray(msg.photo) && msg.photo.length > 0
        ? msg.photo[msg.photo.length - 1].file_id
        : msg.document.file_id;
    const origName = msg.document?.file_name
      ? String(msg.document.file_name).replace(/[\r\n\\/:*?"<>|]/g, '_').slice(0, 120)
      : 'telegram_photo.jpg';

    try {
      const gfRes = await safeFetch(
        `${apiBase}/bot${cfg.tg_bot_token.trim()}/getFile?file_id=${encodeURIComponent(fileId)}`,
        { method: 'GET', signal: AbortSignal.timeout(10000) },
        0
      );
      const gfText = await getBoundedResponseText(gfRes, 64 * 1024);
      const gfJson = JSON.parse(gfText);
      const filePath = gfJson?.result?.file_path;
      if (!gfJson?.ok || !filePath || String(filePath).includes('..')) {
        return '❌ 拉取 Telegram 文件信息失败';
      }

      const binRes = await safeFetch(
        `${apiBase}/file/bot${cfg.tg_bot_token.trim()}/${filePath}`,
        { method: 'GET', signal: AbortSignal.timeout(20000) },
        0
      );
      if (!binRes.ok) return '❌ 下载 Telegram 文件失败';
      const buf = await getBoundedResponseBuffer(binRes, MAX_TG_FILE_BYTES);
      const { mime, ext, isImage } = sniffSafeTgMedia(buf, origName);

      const id = crypto.randomUUID();
      const storageKey = `${id}${ext}`;
      await saveClipboardAsset(storageKey, buf, mime, CLIPBOARD_DIR);

      dbHelper.run(
        `INSERT INTO clipboard_items (id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at)
         VALUES (?, ?, ?, '', ?, ?, ?, ?, 0, NULL)`,
        [id, isImage ? 'image' : 'file', rawText.slice(0, 100) || origName, origName, storageKey, mime, buf.length]
      );
      saveDatabase();
      recordAuditLog({ action: 'tg_bot_command', status: 'success', actor: 'telegram', detail: `存入闪传文件 ${origName}` });
      return `✅ 已同步至闪传（永久有效）：${origName}`;
    } catch {
      return '❌ 同步媒体至闪传失败（文件过大或网络超时）';
    }
  }

  if (!rawText) return null;

  // 3. /note 快速记笔记
  const noteMatch = rawText.match(/^\/note(?:@\w+)?\s+([\s\S]+)$/i);
  if (noteMatch) {
    const body = noteMatch[1].trim();
    if (!body) return '请提供笔记内容，例如：/note 今天的工作思路...';
    const firstLine = body.split(/\r?\n/)[0].trim();
    const title = firstLine.slice(0, 40) || 'Telegram 速记';
    const res = dbHelper.run(
      `INSERT INTO notes (title, content, tags) VALUES (?, ?, ?)`,
      [title, body, JSON.stringify(['Telegram'])]
    );
    saveDatabase();
    recordAuditLog({ action: 'tg_bot_command', status: 'success', actor: 'telegram', detail: `创建笔记 #${res.lastInsertRowid}` });
    return `📝 已存入我的笔记：${title} (#${res.lastInsertRowid})`;
  }

  // 4. /todo 或 /sub 快速建待办/订阅
  if (/^\/(?:todo|sub|remind|reminder)(?:@\w+)?\s+/i.test(rawText)) {
    const normalized = rawText.replace(/^(\/(?:todo|sub|remind|reminder))@\w+/i, '$1');
    const parsed = parseReminderFromNaturalText(normalized);
    if (!parsed) return '无法识别待办内容，请使用：/todo 明天上午10点提交周报';
    const created = createReminderRecord(parsed);
    const timeStr = created.due_at ? formatReminderTimeCn(created.due_at) : '未指定时间';
    recordAuditLog({ action: 'tg_bot_command', status: 'success', actor: 'telegram', detail: `创建提醒 ${created.title}` });
    return `✅ 已创建${created.type === 'subscription' ? '订阅提醒' : '待办'}：${created.title}（${timeStr}）`;
  }

  // 5. /clip 快速写入闪传（默认永久，支持可选前缀如 /clip 1h 内容、/clip 24h 内容、/clip 7d 内容）
  const clipMatch = rawText.match(/^\/clip(?:@\w+)?\s+([\s\S]+)$/i);
  if (clipMatch) {
    let body = clipMatch[1].trim();
    let expiresAt: string | null = null;
    let ttlLabel = '永久有效';
    const ttlPrefix = body.match(/^(\d{1,3})(m|h|d)\s+([\s\S]+)$/i);
    if (ttlPrefix) {
      const amount = Number(ttlPrefix[1]);
      const unit = ttlPrefix[2].toLowerCase();
      const minutes = unit === 'm' ? amount : unit === 'h' ? amount * 60 : amount * 1440;
      if (minutes >= 5 && minutes <= 30 * 1440) {
        expiresAt = new Date(Date.now() + minutes * 60 * 1000).toISOString();
        ttlLabel = `${amount}${unit} 后销毁`;
        body = ttlPrefix[3].trim();
      }
    }
    const content = body.slice(0, 200_000);
    if (!content) return '请提供要闪传的文本内容';
    const id = crypto.randomUUID();
    const title = content.split(/\r?\n/)[0].slice(0, 40) || 'Telegram 闪传';
    dbHelper.run(
      `INSERT INTO clipboard_items (id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at)
       VALUES (?, 'text', ?, ?, '', '', 'text/markdown', ?, 0, ?)`,
      [id, title, content, Buffer.byteLength(content, 'utf8'), expiresAt]
    );
    saveDatabase();
    recordAuditLog({ action: 'tg_bot_command', status: 'success', actor: 'telegram', detail: `写入闪传文本 (${ttlLabel})` });
    return `⚡ 已同步至闪传（${ttlLabel}）：${title}`;
  }

  // 5.5 /sw 快速收录软件推荐
  const swMatch = rawText.match(/^\/sw(?:@\w+)?\s+([\s\S]+)$/i);
  if (swMatch) {
    const rest = swMatch[1].trim();
    if (!rest) return '请提供软件链接或名称，例如：/sw https://www.voidtools.com/ 极速搜索工具';
    const urlToken = rest.match(/^(https?:\/\/\S+)(?:\s+([\s\S]+))?$/i);
    let swUrl = '';
    let swName = '';
    let swSummary = '';
    if (urlToken) {
      swUrl = urlToken[1].trim();
      if (!isSafeUrl(swUrl)) {
        return '❌ 拒绝收录不安全或内网地址';
      }
      swSummary = (urlToken[2] || '').trim().slice(0, 240);
      if (process.env.NODE_ENV !== 'test') {
        try {
          const meta = await fetchSiteMeta(swUrl);
          if (meta.title) swName = meta.title.split(/\s*[-|–—·:：_｜]\s*/)[0].trim().slice(0, 80);
          if (!swSummary && meta.description) swSummary = meta.description.trim().slice(0, 240);
        } catch {}
      }
      if (!swName) {
        try {
          const u = new URL(swUrl);
          if (/^(?:www\.)?github\.com$/i.test(u.hostname)) {
            const segs = u.pathname.split('/').filter(Boolean);
            swName = segs[1] || u.hostname;
          } else {
            swName = u.hostname.replace(/^www\./i, '');
          }
        } catch {
          swName = swUrl.slice(0, 40);
        }
      }
    } else {
      const firstSpace = rest.search(/\s+/);
      if (firstSpace > 0) {
        swName = rest.slice(0, firstSpace).trim().slice(0, 80);
        swSummary = rest.slice(firstSpace).trim().slice(0, 240);
      } else {
        swName = rest.slice(0, 80);
      }
    }

    const lowerAll = `${swUrl} ${swName} ${swSummary}`.toLowerCase();
    const platforms: string[] = [];
    if (/(chromewebstore|addons\.mozilla|microsoftedge|浏览器插件|扩展)/i.test(lowerAll)) platforms.push('extension');
    if (/(apps\.apple\.com|\bios\b|iphone|ipad|app store)/i.test(lowerAll)) platforms.push('ios');
    if (/(play\.google\.com|android|安卓|apk)/i.test(lowerAll)) platforms.push('android');
    if (platforms.length === 0) platforms.push('pc');

    const maxSort = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM software_items');
    const sortOrder = Number(maxSort?.max_sort || 0) + 1;
    const res = dbHelper.run(
      `INSERT INTO software_items (name, summary, description, platforms, category_id, icon, url, links, images, tags, is_private, sort_order)
       VALUES (?, ?, '', ?, NULL, ?, ?, '[]', '[]', '[]', 0, ?)`,
      [
        swName,
        swSummary,
        JSON.stringify(platforms),
        swUrl ? `/api/favicon?url=${encodeURIComponent(swUrl)}` : '',
        swUrl.slice(0, 2048),
        sortOrder,
      ]
    );
    saveDatabase();
    recordAuditLog({ action: 'tg_bot_command', status: 'success', actor: 'telegram', detail: `收录软件推荐 ${swName} (#${res.lastInsertRowid})` });
    return `📦 已收录至软件推荐：${swName}${swSummary ? ` — ${swSummary.slice(0, 60)}` : ''}`;
  }

  // 6. 直接发链接 或 /bm /bm-p 收藏书签
  const bmCmdMatch = rawText.match(/^\/(bm-p|bm)(?:@\w+)?\s+(https?:\/\/\S+)(?:\s+([\s\S]+))?$/i);
  const plainUrlMatch = !rawText.startsWith('/') ? rawText.match(/^(https?:\/\/\S+)(?:\s+([\s\S]+))?$/i) : null;
  if (bmCmdMatch || plainUrlMatch) {
    const isPrivate = bmCmdMatch ? bmCmdMatch[1].toLowerCase() === 'bm-p' : false;
    const rawUrl = (bmCmdMatch ? bmCmdMatch[2] : plainUrlMatch![1]).trim();
    const manualTitle = (bmCmdMatch ? bmCmdMatch[3] : plainUrlMatch![2])?.trim() || '';

    if (!isSafeUrl(rawUrl)) {
      return '❌ 拒绝收藏不安全或内网地址';
    }

    let finalTitle = manualTitle;
    let finalDesc = '';
    if (!finalTitle && process.env.NODE_ENV !== 'test') {
      try {
        const meta = await fetchSiteMeta(rawUrl);
        finalTitle = (meta.title || '').trim();
        finalDesc = (meta.description || '').trim();
      } catch {}
    }
    if (!finalTitle) {
      try {
        finalTitle = new URL(rawUrl).hostname.replace(/^www\./i, '');
      } catch {
        finalTitle = rawUrl.slice(0, 50);
      }
    }

    const maxSort = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM bookmarks');
    const sortOrder = Number(maxSort?.max_sort || 0) + 1;
    dbHelper.run(
      `INSERT INTO bookmarks (title, description, url, favicon, is_private, sort_order)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        finalTitle.slice(0, 200),
        finalDesc.slice(0, 500),
        rawUrl.slice(0, 2048),
        `/api/favicon?url=${encodeURIComponent(rawUrl)}`,
        isPrivate ? 1 : 0,
        sortOrder,
      ]
    );
    bumpCacheVersion('bookmarks');
    saveDatabase();
    recordAuditLog({ action: 'tg_bot_command', status: 'success', actor: 'telegram', detail: `收藏书签 ${finalTitle}` });
    return `🔖 已收藏至网址导航${isPrivate ? '（私有）' : ''}：${finalTitle}`;
  }

  return null;
}
