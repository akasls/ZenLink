export interface NoteTocItem {
  index: number;
  level: 1 | 2 | 3;
  text: string;
}

export function formatDate(iso?: string, nowMs = Date.now()): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') ? iso : iso + 'Z');
  if (Number.isNaN(d.getTime())) return String(iso);
  const diffMs = nowMs - d.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  if (diffMins < 1) return '刚刚';
  if (diffMins < 60) return `${diffMins} 分钟前`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function formatExpiryDate(iso?: string | null, nowMs = Date.now()): string {
  if (!iso) return '永久有效';
  const d = new Date(iso.endsWith('Z') ? iso : iso + 'Z');
  if (Number.isNaN(d.getTime())) return String(iso);
  const diffMs = d.getTime() - nowMs;
  if (diffMs <= 0) return '已过期';
  const pad = (n: number) => String(n).padStart(2, '0');
  const abs = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const diffHours = Math.ceil(diffMs / (1000 * 60 * 60));
  if (diffHours <= 24) return `${abs}（约 ${diffHours} 小时后）`;
  const diffDays = Math.ceil(diffHours / 24);
  return `${abs}（约 ${diffDays} 天后）`;
}

export function escapeHtmlTitle(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function stripMarkdownForExcerpt(content?: string, maxLen = 140): string {
  if (!content) return '无内容';
  return content
    .replace(/[#*`~_>\-\[\]()|!]/g, '')
    .slice(0, maxLen)
    .trim() || '无内容';
}

export function buildNoteExportHtml(title: string, htmlBody: string): string {
  const safeTitle = escapeHtmlTitle(title || '未命名笔记');
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>
body { max-width: 800px; margin: 40px auto; padding: 0 20px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.7; color: #333; }
pre { background: #f6f8fa; padding: 12px; border-radius: 6px; overflow-x: auto; }
blockquote { border-left: 4px solid #18181b; margin: 0; padding-left: 12px; color: #666; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #ddd; padding: 8px 12px; }
</style>
</head>
<body>
<h1>${safeTitle}</h1>
${htmlBody}
</body>
</html>`;
}

export function extractNoteHeadings(md: string): NoteTocItem[] {
  if (!md || !md.trim()) return [];
  const lines = md.split(/\r?\n/);
  const list: NoteTocItem[] = [];
  let inFence = false;
  let fenceChar = '';
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (inFence) continue;
    const hMatch = rawLine.match(/^(#{1,3})\s+(.+?)\s*#*\s*$/);
    if (hMatch) {
      const level = hMatch[1].length as 1 | 2 | 3;
      const cleanText = hMatch[2]
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*_~]/g, '')
        .trim();
      if (cleanText) {
        list.push({ index: list.length, level, text: cleanText });
      }
    }
  }
  return list;
}

export function extractExternalMarkdownImages(md: string, currentOrigin = ''): string[] {
  if (!md) return [];
  const origin = currentOrigin.toLowerCase();
  const re = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/gi;
  const seen = new Set<string>();
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) {
    const rawUrl = m[1];
    if (!rawUrl || seen.has(rawUrl)) continue;
    try {
      const parsed = new URL(rawUrl);
      if (
        origin &&
        parsed.origin.toLowerCase() === origin &&
        (parsed.pathname.startsWith('/api/imgbed/') || parsed.pathname.startsWith('/api/notes/raw/'))
      ) {
        continue;
      }
      seen.add(rawUrl);
      out.push(rawUrl);
    } catch {}
  }
  return out.slice(0, 20);
}

export function computeNoteStats(content: string): { chars: number; words: number; readMinutes: number } {
  const c = content || '';
  const chars = c.length;
  const words = c.trim() ? (c.match(/[\w\d]+|[\u4e00-\u9fa5]/g) || []).length : 0;
  const readMinutes = Math.max(1, Math.ceil(words / 320));
  return { chars, words, readMinutes };
}

export function renderWikiLinksInHtml(html: string): string {
  if (!html) return '';
  // 仅替换非 <pre>/<code>/HTML 标签外的纯文本片段中的 [[笔记标题]]，防止破坏代码或属性
  const parts = html.split(/(<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>|<[^>]+>)/gi);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(/\[\[([^\]\n<>]{1,120})\]\]/g, (_match, rawTitle: string) => {
      const cleanTitle = rawTitle.trim();
      if (!cleanTitle) return _match;
      const safeAttr = cleanTitle.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      return `<button type="button" class="zenlink-wikilink inline-flex items-center gap-0.5 px-1.5 py-0.5 mx-0.5 rounded bg-primary/10 text-primary hover:bg-primary/20 text-[0.9em] font-medium cursor-pointer border-0 align-baseline transition-colors" data-wikilink="${safeAttr}">[[${cleanTitle}]]</button>`;
    });
  }
  return parts.join('');
}

export interface TextEditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export function applyMarkdownWrap(
  text: string,
  start: number,
  end: number,
  prefix: string,
  suffix: string,
  defaultText = '文本'
): TextEditResult {
  const selected = text.substring(start, end);
  const replacement = selected ? `${prefix}${selected}${suffix}` : `${prefix}${defaultText}${suffix}`;
  const value = text.substring(0, start) + replacement + text.substring(end);
  if (!selected) {
    return {
      value,
      selectionStart: start + prefix.length,
      selectionEnd: start + prefix.length + defaultText.length,
    };
  }
  return {
    value,
    selectionStart: start + prefix.length,
    selectionEnd: end + prefix.length,
  };
}

export function applyHeadingTransform(
  text: string,
  start: number,
  end: number,
  level: number
): TextEditResult {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineEndIdx = text.indexOf('\n', end);
  const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;

  const block = text.substring(lineStart, lineEnd);
  const lines = block.split('\n');
  const lvl = Number.isFinite(level) && level > 0 ? Math.min(6, Math.floor(level)) : 0;
  const prefix = lvl > 0 ? '#'.repeat(lvl) + ' ' : '';

  let hasEmptyLine = false;
  const newLines = lines.map((l) => {
    const clean = l.replace(/^#+\s*/, '');
    if (!clean && lvl > 0) {
      hasEmptyLine = true;
      return `${prefix}标题`;
    }
    return prefix + clean;
  });

  const replacement = newLines.join('\n');
  const value = text.substring(0, lineStart) + replacement + text.substring(lineEnd);

  if (hasEmptyLine && lines.length === 1) {
    const selectStart = lineStart + prefix.length;
    return { value, selectionStart: selectStart, selectionEnd: selectStart + 2 };
  }
  if (start === end) {
    const delta = replacement.length - block.length;
    const targetPos = Math.max(lineStart, start + delta);
    return { value, selectionStart: targetPos, selectionEnd: targetPos };
  }
  return { value, selectionStart: lineStart, selectionEnd: lineStart + replacement.length };
}

export function applyBlockPrefixTransform(
  text: string,
  start: number,
  end: number,
  prefix: string
): TextEditResult {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineEndIdx = text.indexOf('\n', end);
  const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;

  const block = text.substring(lineStart, lineEnd);
  const lines = block.split('\n');

  const allPrefixed = lines.every((l) => l.startsWith(prefix));
  let newLines: string[];
  if (allPrefixed) {
    newLines = lines.map((l) => l.slice(prefix.length));
  } else {
    newLines = lines.map((l, idx) => {
      if (prefix.startsWith('#')) {
        return `${prefix}${l.replace(/^#+\s*/, '')}`;
      }
      if (prefix === '1. ') {
        return `${idx + 1}. ${l.replace(/^(\d+\.|\-|\*)\s*/, '')}`;
      }
      return `${prefix}${l.replace(/^(\-|\*|\d+\.)\s*/, '')}`;
    });
  }

  const replacement = newLines.join('\n');
  const value = text.substring(0, lineStart) + replacement + text.substring(lineEnd);

  if (start === end) {
    const delta = replacement.length - block.length;
    const targetPos = Math.max(lineStart, start + delta);
    return { value, selectionStart: targetPos, selectionEnd: targetPos };
  }
  return { value, selectionStart: lineStart, selectionEnd: lineStart + replacement.length };
}

