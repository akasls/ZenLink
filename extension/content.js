/**
 * ZenLink 网页内容提取 Content Script
 * 负责在目标网页上下文中高保真提取正文、选中文本与排版结构
 */

(function () {
  // 严格幂等守卫：防止按需 executeScript 重复注入导致监听器或 DOM 节点叠加
  if (window.__zenlinkContentLoaded) return;
  window.__zenlinkContentLoaded = true;

  function extractPageContent() {
    // 1. 优先提取用户鼠标划选的高亮文本
    const selection = window.getSelection ? window.getSelection().toString().trim() : '';
    if (selection && selection.length > 5) {
      return {
        type: 'selection',
        content: selection,
        title: document.title || '',
        url: window.location.href,
      };
    }

    // 2. 论坛、博客、新闻等主流文章正文容器匹配
    const contentSelectors = [
      '.post-content',      // NodeSeek、Discuz、V2EX、Typecho 等论坛与博客
      '.post-message',      // 经典论坛楼主正文
      '.topic-content',     // V2EX、Ruby-China 等
      'article',            // 标准 HTML5 文章
      '.article-content',
      '.entry-content',
      '#article-content',
      '.markdown-body',     // GitHub、掘金等
      '.rich_media_content',// 微信公众号
      '.content-body',
      '.news-content',
      'main',
      '#content',
      '.content'
    ];

    let targetElement = null;
    for (const selector of contentSelectors) {
      const el = document.querySelector(selector);
      if (el) {
        const text = (el.innerText || el.textContent || '').trim();
        // 只要含有有意义的文本内容（> 10 字符），即可作为目标正文容器
        if (text.length > 10) {
          targetElement = el;
          break;
        }
      }
    }

    if (!targetElement) {
      targetElement = document.body;
    }

    // 3. 将元素内容转换为结构化的 Markdown / 纯文本
    const textContent = convertElementToMarkdown(targetElement);

    return {
      type: 'article',
      content: textContent,
      title: document.title || '',
      url: window.location.href,
    };
  }

  function resolveAbsoluteHttpUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:') || trimmed.startsWith('blob:')) {
      return '';
    }
    try {
      const u = new URL(trimmed, window.location.href);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.href;
      }
    } catch {}
    return '';
  }

  function extractImageSrc(imgEl) {
    if (!imgEl) return '';
    const candidates = [
      imgEl.getAttribute('data-src'),
      imgEl.getAttribute('data-original'),
      imgEl.getAttribute('data-actualsrc'),
      imgEl.getAttribute('data-lazy-src'),
      imgEl.currentSrc,
      imgEl.getAttribute('src'),
    ];
    for (const c of candidates) {
      const resolved = resolveAbsoluteHttpUrl(c);
      if (resolved) return resolved;
    }
    return '';
  }

  function serializeInlineNode(node) {
    if (!node) return '';
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.nodeValue || '').replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    if (tag === 'img') {
      const w = Number(node.getAttribute('width') || node.naturalWidth || 0);
      const h = Number(node.getAttribute('height') || node.naturalHeight || 0);
      if ((w > 0 && w < 24) || (h > 0 && h < 24)) return '';
      const src = extractImageSrc(node);
      if (!src) return '';
      const alt = (node.getAttribute('alt') || '图片').replace(/[\[\]\r\n]/g, ' ').trim() || '图片';
      return `\n\n![${alt}](${src})\n\n`;
    }
    if (tag === 'code') {
      const codeTxt = (node.textContent || '').trim();
      return codeTxt ? `\`${codeTxt.replace(/`/g, '\\`')}\`` : '';
    }
    const inner = Array.from(node.childNodes).map(serializeInlineNode).join('');
    if (tag === 'strong' || tag === 'b') {
      const t = inner.trim();
      return t ? `**${t}**` : '';
    }
    if (tag === 'em' || tag === 'i') {
      const t = inner.trim();
      return t ? `*${t}*` : '';
    }
    if (tag === 'del' || tag === 's') {
      const t = inner.trim();
      return t ? `~~${t}~~` : '';
    }
    if (tag === 'a') {
      const href = resolveAbsoluteHttpUrl(node.getAttribute('href'));
      const label = inner.trim();
      if (!label) return '';
      if (!href || label.includes('![')) return label;
      return `[${label}](${href})`;
    }
    return inner;
  }

  function serializeBlockNode(node) {
    if (!node) return '';
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.nodeValue || '').replace(/\s+/g, ' ').trim();
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'svg', 'button', 'input', 'select', 'textarea', 'form'].includes(tag)) {
      return '';
    }
    if (tag === 'hr') return '\n---\n';
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const txt = Array.from(node.childNodes).map(serializeInlineNode).join('').replace(/\s+/g, ' ').trim();
      return txt ? `\n${'#'.repeat(level)} ${txt}\n` : '';
    }
    if (tag === 'pre') {
      const codeEl = node.querySelector('code');
      const rawCode = (codeEl ? codeEl.textContent : node.textContent) || '';
      const cleanCode = rawCode.replace(/^\n+|\n+$/g, '');
      if (!cleanCode.trim()) return '';
      const cls = `${codeEl?.className || ''} ${node.className || ''}`;
      const langMatch = cls.match(/(?:language-|lang-)([a-z0-9_+#-]+)/i);
      const lang = langMatch ? langMatch[1].toLowerCase() : '';
      return `\n\`\`\`${lang}\n${cleanCode}\n\`\`\`\n`;
    }
    if (tag === 'blockquote') {
      const inner = Array.from(node.childNodes)
        .map(serializeBlockNode)
        .filter(Boolean)
        .join('\n')
        .trim();
      if (!inner) return '';
      return '\n' + inner.split('\n').map((line) => `> ${line}`).join('\n') + '\n';
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(node.children).filter((ch) => ch.tagName && ch.tagName.toLowerCase() === 'li');
      if (!items.length) return '';
      const lines = items
        .map((li, idx) => {
          const text = Array.from(li.childNodes).map(serializeInlineNode).join('').replace(/\s+/g, ' ').trim();
          if (!text) return '';
          return tag === 'ol' ? `${idx + 1}. ${text}` : `- ${text}`;
        })
        .filter(Boolean);
      return lines.length ? `\n${lines.join('\n')}\n` : '';
    }
    if (tag === 'table') {
      const rows = Array.from(node.querySelectorAll('tr')).slice(0, 40);
      if (!rows.length) return '';
      const mdRows = rows.map((tr) =>
        Array.from(tr.children).map((cell) =>
          (cell.textContent || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
        )
      ).filter((r) => r.some(Boolean));
      if (!mdRows.length) return '';
      const colCount = Math.max(...mdRows.map((r) => r.length));
      const pad = (r) => Array.from({ length: colCount }, (_, i) => r[i] || '');
      const header = `| ${pad(mdRows[0]).join(' | ')} |`;
      const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
      const body = mdRows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`);
      return `\n${[header, sep, ...body].join('\n')}\n`;
    }
    if (tag === 'img') {
      return serializeInlineNode(node).trim();
    }
    if (tag === 'p' || tag === 'figure' || tag === 'figcaption') {
      const txt = Array.from(node.childNodes).map(serializeInlineNode).join('').replace(/[ \t]+/g, ' ').trim();
      return txt ? `${txt}\n` : '';
    }

    // 容器节点（div / section / article / main）：递归提取子节点
    const hasBlockChild = Array.from(node.children).some((ch) =>
      ['div', 'section', 'article', 'main', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'ul', 'ol', 'table', 'figure', 'hr'].includes(
        ch.tagName.toLowerCase()
      )
    );
    if (hasBlockChild) {
      return Array.from(node.childNodes)
        .map(serializeBlockNode)
        .filter(Boolean)
        .join('\n');
    }
    const inlineTxt = Array.from(node.childNodes).map(serializeInlineNode).join('').replace(/[ \t]+/g, ' ').trim();
    return inlineTxt ? `${inlineTxt}\n` : '';
  }

  function convertElementToMarkdown(container) {
    if (!container) return '';

    // 克隆节点避免破坏原网页 DOM
    const clone = container.cloneNode(true);

    // 剔除杂质元素（广告、脚本、样式、导航、评论区等）
    const junkSelectors = [
      'script', 'style', 'noscript', 'nav', 'header', 'footer',
      'iframe', 'aside', '.sidebar', '.ad', '.advertisement',
      '.pagination', '.pager', '.share-box', '.reward', '.toc', '.table-of-contents'
    ];
    if (container === document.body) {
      junkSelectors.push('.comment', '.comments', '#comments');
    }

    junkSelectors.forEach((sel) => {
      clone.querySelectorAll(sel).forEach((el) => el.remove());
    });

    const md = serializeBlockNode(clone)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (md.length >= 10) {
      return md;
    }

    // 兜底返回 innerText
    return (clone.innerText || clone.textContent || '').trim();
  }

  // 监听来自扩展 Popup / SidePanel / Background 的交互消息
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!sender || sender.id !== chrome.runtime.id) {
      return;
    }
    if (request && request.action === 'CLIP_PAGE_CONTENT') {
      try {
        const data = extractPageContent();
        sendResponse({ success: true, data });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
      return true;
    }

    if (request && request.action === 'COPY_TEXT_TO_CLIPBOARD' && typeof request.text === 'string') {
      const fallbackCopy = (text) => {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
          (document.body || document.documentElement).appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          ta.remove();
          return Boolean(ok);
        } catch {
          return false;
        }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(request.text)
          .then(() => sendResponse({ success: true }))
          .catch(() => sendResponse({ success: fallbackCopy(request.text) }));
      } else {
        sendResponse({ success: fallbackCopy(request.text) });
      }
      return true;
    }

    if (request && request.action === 'SHOW_INPAGE_ADD_BOOKMARK') {
      if (typeof window.__zenlinkShowBookmarkModal === 'function') {
        window.__zenlinkShowBookmarkModal(request.data);
        sendResponse({ success: true });
      } else {
        setTimeout(() => {
          if (typeof window.__zenlinkShowBookmarkModal === 'function') {
            window.__zenlinkShowBookmarkModal(request.data);
          }
        }, 60);
        sendResponse({ success: true });
      }
      return true;
    }
  });

  // ==================== 网页划词翻译浮层交互 ====================
  initFloatingTranslation();

  function initFloatingTranslation() {
    if (document.getElementById('zenlink-translate-root')) return;

    // 创建宿主节点并挂载 Shadow DOM，隔绝宿主网页所有 CSS 样式干扰
    const host = document.createElement('div');
    host.id = 'zenlink-translate-root';
    host.style.cssText = 'all: initial !important; display: block !important; position: static !important;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      }
      * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
      }
      .zenlink-font {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        color: #09090b;
        font-size: 13px;
        line-height: 1.5;
        letter-spacing: -0.01em;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-font {
          color: #fafafa;
        }
      }

      /* 悬浮小图标徽标（对齐主站 Zinc 极简炭黑体系） */
      #zenlink-float-btn {
        position: fixed !important;
        display: none;
        align-items: center !important;
        justify-content: center !important;
        z-index: 2147483647 !important;
        width: 28px !important;
        height: 28px !important;
        border-radius: 50% !important;
        background: #18181b !important;
        color: #fafafa !important;
        border: 1.5px solid rgba(255, 255, 255, 0.9) !important;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28), 0 2px 6px rgba(0, 0, 0, 0.16) !important;
        cursor: pointer !important;
        outline: none !important;
        transition: transform 0.16s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.16s ease, background 0.15s ease !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      #zenlink-float-btn:hover {
        background: #27272a !important;
        transform: scale(1.14) !important;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.36), 0 3px 8px rgba(0, 0, 0, 0.2) !important;
      }
      #zenlink-float-btn svg {
        width: 15px !important;
        height: 15px !important;
        fill: #fafafa !important;
        display: block !important;
        margin: auto !important;
      }
      @media (prefers-color-scheme: dark) {
        #zenlink-float-btn {
          background: #fafafa !important;
          color: #18181b !important;
          border-color: #27272a !important;
        }
        #zenlink-float-btn:hover {
          background: #e4e4e7 !important;
        }
        #zenlink-float-btn svg {
          fill: #18181b !important;
        }
      }

      /* 悬浮翻译面板卡片（极简自适应宽高，短词紧凑小巧，长文平滑扩展滚动） */
      #zenlink-card {
        position: fixed !important;
        display: none;
        flex-direction: column;
        z-index: 2147483647 !important;
        width: fit-content;
        min-width: 148px;
        max-width: min(360px, calc(100vw - 24px));
        max-height: min(380px, calc(100vh - 24px)) !important;
        background: #ffffff;
        border-radius: 10px;
        border: 1px solid #e4e4e7;
        box-shadow: 0 10px 28px -6px rgba(0, 0, 0, 0.16), 0 4px 10px rgba(0, 0, 0, 0.06);
        overflow: hidden;
        animation: zenlinkFadeIn 0.14s ease-out;
        box-sizing: border-box !important;
      }
      @media (prefers-color-scheme: dark) {
        #zenlink-card {
          background: #111113;
          border-color: #27272a;
          box-shadow: 0 12px 32px -6px rgba(0, 0, 0, 0.65), 0 4px 12px rgba(0, 0, 0, 0.4);
          color: #fafafa;
        }
      }

      @keyframes zenlinkFadeIn {
        from { opacity: 0; transform: translateY(4px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }

      /* 极简顶栏（仅保留小巧译向标记与复制/关闭图标） */
      .zenlink-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 5px 8px 4px 10px;
        border-bottom: 1px solid rgba(228, 228, 231, 0.65);
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-header {
          border-color: rgba(39, 39, 42, 0.85);
        }
      }
      .zenlink-brand {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 10.5px;
        font-weight: 500;
        color: #71717a;
        white-space: nowrap;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-brand {
          color: #a1a1aa;
        }
      }
      .zenlink-header-actions {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
      }
      .zenlink-icon-btn,
      .zenlink-close-btn {
        width: 20px;
        height: 20px;
        border-radius: 5px;
        border: none;
        background: transparent;
        color: #71717a;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 14px;
        line-height: 1;
        padding: 0;
        transition: color 0.14s, background 0.14s;
      }
      .zenlink-icon-btn svg {
        width: 12px;
        height: 12px;
        fill: currentColor;
      }
      .zenlink-icon-btn:hover,
      .zenlink-close-btn:hover {
        color: #09090b;
        background: #f4f4f5;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-icon-btn:hover,
        .zenlink-close-btn:hover {
          color: #fafafa;
          background: #27272a;
        }
      }

      /* 正文区：紧凑自适应，长文本平滑滚动 */
      .zenlink-body {
        padding: 8px 11px 9px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 6px;
        max-height: calc(min(380px, 100vh - 24px) - 34px) !important;
        box-sizing: border-box !important;
      }

      /* 引擎结果条目（单引擎无冗余壳子，多引擎细分割线分隔） */
      .zenlink-engine-item {
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .zenlink-engine-item + .zenlink-engine-item {
        padding-top: 6px;
        border-top: 1px solid rgba(228, 228, 231, 0.75);
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-engine-item + .zenlink-engine-item {
          border-color: rgba(39, 39, 42, 0.85);
        }
      }
      .zenlink-engine-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 10px;
        font-weight: 600;
        color: #71717a;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-engine-header {
          color: #a1a1aa;
        }
      }
      .zenlink-subcopy-btn {
        border: none;
        background: transparent;
        cursor: pointer;
        font-size: 10px;
        color: #71717a;
        padding: 1px 4px;
        border-radius: 4px;
        display: inline-flex;
        align-items: center;
        gap: 2px;
        transition: color 0.14s, background 0.14s;
      }
      .zenlink-subcopy-btn:hover {
        color: #09090b;
        background: #f4f4f5;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-subcopy-btn:hover {
          color: #fafafa;
          background: #27272a;
        }
      }

      .zenlink-engine-content {
        font-size: 13px;
        line-height: 1.5;
        color: #09090b;
        word-break: break-word;
        user-select: text;
        white-space: pre-wrap;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-engine-content {
          color: #f4f4f5;
        }
      }

      .zenlink-loading {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        color: #71717a;
        font-size: 12px;
        white-space: nowrap;
      }
      .zenlink-spinner {
        width: 12px;
        height: 12px;
        border: 1.8px solid #e4e4e7;
        border-top-color: #18181b;
        border-radius: 50%;
        animation: zenlinkSpin 0.7s linear infinite;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-spinner {
          border-color: #27272a;
          border-top-color: #fafafa;
        }
      }
      @keyframes zenlinkSpin {
        to { transform: rotate(360deg); }
      }

      .zenlink-error {
        color: #dc2626;
        font-size: 12px;
        line-height: 1.4;
      }
      .zenlink-retry-btn {
        margin-top: 4px;
        display: inline-block;
        padding: 2px 7px;
        font-size: 11px;
        border-radius: 4px;
        border: 1px solid #dc2626;
        background: transparent;
        color: #dc2626;
        cursor: pointer;
      }

      /* 页面内悬浮添加书签模态框 */
      #zenlink-modal-overlay {
        position: fixed !important;
        top: 0 !important;
        left: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        background: rgba(9, 9, 11, 0.5) !important;
        backdrop-filter: blur(4px) !important;
        -webkit-backdrop-filter: blur(4px) !important;
        z-index: 2147483647 !important;
        display: none;
        align-items: center !important;
        justify-content: center !important;
        animation: zenlinkFadeIn 0.16s ease-out;
        box-sizing: border-box !important;
      }

      #zenlink-modal-card {
        width: 440px !important;
        max-width: calc(100vw - 32px) !important;
        background: #ffffff !important;
        border-radius: 14px !important;
        box-shadow: 0 24px 60px -10px rgba(0, 0, 0, 0.28), 0 8px 20px rgba(0, 0, 0, 0.1) !important;
        border: 1px solid #e4e4e7 !important;
        overflow: hidden !important;
        display: flex !important;
        flex-direction: column !important;
        animation: zenlinkScaleUp 0.18s cubic-bezier(0.16, 1, 0.3, 1) !important;
        color: #09090b !important;
        box-sizing: border-box !important;
      }

      @media (prefers-color-scheme: dark) {
        #zenlink-modal-card {
          background: #09090b !important;
          border-color: #27272a !important;
          color: #fafafa !important;
          box-shadow: 0 24px 60px -10px rgba(0, 0, 0, 0.72), 0 8px 20px rgba(0, 0, 0, 0.45) !important;
        }
      }

      @keyframes zenlinkScaleUp {
        from { opacity: 0; transform: scale(0.96) translateY(6px); }
        to { opacity: 1; transform: scale(1) translateY(0); }
      }

      .zenlink-modal-header {
        padding: 13px 18px !important;
        border-bottom: 1px solid #e4e4e7 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        background: #fafafa !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-modal-header {
          background: #18181b !important;
          border-color: #27272a !important;
        }
      }
      .zenlink-modal-title {
        display: flex !important;
        align-items: center !important;
        gap: 8px !important;
        font-size: 14px !important;
        font-weight: 700 !important;
        letter-spacing: -0.01em !important;
      }
      .zenlink-modal-title svg {
        width: 17px !important;
        height: 17px !important;
        fill: #18181b !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-modal-title svg {
          fill: #fafafa !important;
        }
      }
      .zenlink-modal-body {
        padding: 16px 18px !important;
        display: flex !important;
        flex-direction: column !important;
        gap: 12px !important;
        max-height: calc(100vh - 180px) !important;
        overflow-y: auto !important;
      }
      .zenlink-form-item {
        display: flex !important;
        flex-direction: column !important;
        gap: 5px !important;
      }
      .zenlink-form-label-row {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 8px !important;
      }
      .zenlink-ai-parse-btn {
        display: inline-flex !important;
        align-items: center !important;
        gap: 4px !important;
        padding: 2px 8px !important;
        border-radius: 6px !important;
        border: 1px solid #e4e4e7 !important;
        background: #f4f4f5 !important;
        color: #18181b !important;
        font-size: 11px !important;
        font-weight: 600 !important;
        cursor: pointer !important;
        transition: background 0.15s, opacity 0.15s !important;
      }
      .zenlink-ai-parse-btn:hover:not(:disabled) {
        background: #e4e4e7 !important;
      }
      .zenlink-ai-parse-btn:disabled {
        opacity: 0.6 !important;
        cursor: not-allowed !important;
      }
      .zenlink-ai-parse-btn svg {
        width: 12px !important;
        height: 12px !important;
        fill: currentColor !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-ai-parse-btn {
          border-color: #27272a !important;
          background: #27272a !important;
          color: #fafafa !important;
        }
        .zenlink-ai-parse-btn:hover:not(:disabled) {
          background: #3f3f46 !important;
        }
      }
      .zenlink-form-label {
        font-size: 11px !important;
        font-weight: 600 !important;
        color: #71717a !important;
        text-transform: uppercase !important;
        letter-spacing: 0.4px !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-form-label {
          color: #a1a1aa !important;
        }
      }
      .zenlink-modal-input,
      .zenlink-modal-select,
      .zenlink-modal-textarea {
        width: 100% !important;
        box-sizing: border-box !important;
        padding: 8px 11px !important;
        border-radius: 8px !important;
        border: 1px solid #e4e4e7 !important;
        background: #f4f4f5 !important;
        color: inherit !important;
        font-size: 12.5px !important;
        outline: none !important;
        font-family: inherit !important;
        transition: border-color 0.15s, box-shadow 0.15s !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-modal-input,
        .zenlink-modal-select,
        .zenlink-modal-textarea {
          border-color: #27272a !important;
          background: #18181b !important;
        }
      }
      .zenlink-modal-input:focus,
      .zenlink-modal-select:focus,
      .zenlink-modal-textarea:focus {
        border-color: #18181b !important;
        box-shadow: 0 0 0 2px rgba(24, 24, 27, 0.12) !important;
        background: transparent !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-modal-input:focus,
        .zenlink-modal-select:focus,
        .zenlink-modal-textarea:focus {
          border-color: #d4d4d8 !important;
          box-shadow: 0 0 0 2px rgba(250, 250, 250, 0.14) !important;
        }
      }
      .zenlink-modal-textarea {
        resize: vertical !important;
        min-height: 54px !important;
      }
      .zenlink-checkbox-row {
        display: flex !important;
        align-items: center !important;
        gap: 7px !important;
        font-size: 12px !important;
        cursor: pointer !important;
        user-select: none !important;
        color: #71717a !important;
        margin-top: 2px !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-checkbox-row {
          color: #a1a1aa !important;
        }
      }
      .zenlink-checkbox-row input {
        accent-color: #18181b !important;
        width: 14px !important;
        height: 14px !important;
        cursor: pointer !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-checkbox-row input {
          accent-color: #fafafa !important;
        }
      }
      .zenlink-modal-footer {
        padding: 12px 18px !important;
        border-top: 1px solid #e4e4e7 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        background: #fafafa !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-modal-footer {
          border-color: #27272a !important;
          background: #18181b !important;
        }
      }
      .zenlink-modal-status {
        font-size: 11.5px !important;
        color: #71717a !important;
        flex: 1 !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
        padding-right: 8px !important;
      }
      .zenlink-modal-status.success {
        color: #10b981 !important;
        font-weight: 600 !important;
      }
      .zenlink-modal-status.error {
        color: #dc2626 !important;
        font-weight: 600 !important;
      }
      .zenlink-modal-btns {
        display: flex !important;
        align-items: center !important;
        gap: 8px !important;
      }
      .zenlink-btn-cancel {
        padding: 6px 14px !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        border: 1px solid #e4e4e7 !important;
        background: transparent !important;
        color: inherit !important;
        border-radius: 6px !important;
        cursor: pointer !important;
        transition: background 0.15s !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-btn-cancel {
          border-color: #27272a !important;
        }
      }
      .zenlink-btn-cancel:hover {
        background: rgba(0, 0, 0, 0.05) !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-btn-cancel:hover {
          background: rgba(255, 255, 255, 0.08) !important;
        }
      }
      .zenlink-btn-submit {
        padding: 6px 16px !important;
        font-size: 12px !important;
        font-weight: 600 !important;
        border: none !important;
        background: #18181b !important;
        color: #fafafa !important;
        border-radius: 6px !important;
        cursor: pointer !important;
        transition: background 0.15s, transform 0.1s !important;
      }
      .zenlink-btn-submit:hover {
        background: #27272a !important;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-btn-submit {
          background: #fafafa !important;
          color: #18181b !important;
        }
        .zenlink-btn-submit:hover {
          background: #e4e4e7 !important;
        }
      }
      .zenlink-btn-submit:disabled {
        opacity: 0.65 !important;
        cursor: not-allowed !important;
      }
    `;

    // 悬浮按钮
    const floatBtn = document.createElement('button');
    floatBtn.id = 'zenlink-float-btn';
    floatBtn.title = 'ZenLink 划词翻译';
    floatBtn.innerHTML = `
      <svg viewBox="0 0 24 24">
        <path d="M12.87 15.07l-2.54-2.51.03-.08c1.74-1.94 2.98-4.17 3.71-6.49H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z"/>
      </svg>
    `;

    // 悬浮翻译卡片（极简版：去重原文与冗长底栏，短文本紧凑小巧，长文自动扩展）
    const card = document.createElement('div');
    card.id = 'zenlink-card';
    card.className = 'zenlink-font';
    card.innerHTML = `
      <div class="zenlink-header">
        <span id="zenlink-lang-badge" class="zenlink-brand">译文</span>
        <div class="zenlink-header-actions">
          <button id="zenlink-copy-all-btn" class="zenlink-icon-btn" title="复制译文">
            <svg viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
          </button>
          <button id="zenlink-close-btn" class="zenlink-close-btn" title="关闭 (Esc)">&times;</button>
        </div>
      </div>
      <div class="zenlink-body">
        <div id="zenlink-results-list" style="display: flex; flex-direction: column; gap: 6px;"></div>
      </div>
    `;

    // 页面内悬浮添加书签模态框
    const modalOverlay = document.createElement('div');
    modalOverlay.id = 'zenlink-modal-overlay';
    modalOverlay.className = 'zenlink-font';
    modalOverlay.innerHTML = `
      <div id="zenlink-modal-card">
        <div class="zenlink-modal-header">
          <div class="zenlink-modal-title">
            <svg viewBox="0 0 24 24"><path d="M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z"/></svg>
            <span>添加网页到书签</span>
          </div>
          <button id="zenlink-modal-close-btn" class="zenlink-close-btn" title="关闭 (Esc)">&times;</button>
        </div>
        <div class="zenlink-modal-body">
          <div class="zenlink-form-item">
            <div class="zenlink-form-label-row">
              <label class="zenlink-form-label">网页标题</label>
              <button type="button" id="zenlink-modal-ai-btn" class="zenlink-ai-parse-btn" title="调用服务端 AI 自动提炼精准标题、简介与图标">
                <svg viewBox="0 0 24 24"><path d="M7.5 5.6L5 7l1.4-2.5L5 2l2.5 1.4L10 2l-1.4 2.5L10 7 7.5 5.6zm12 9.8L17 14l1.4 2.5L17 19l2.5-1.4L22 19l-1.4-2.5L22 14l-2.5 1.4zM22 2l-2.5 1.4L17 2l1.4 2.5L17 7l2.5-1.4L22 7l-1.4-2.5L22 2zm-7.63 5.29c-.39-.39-1.02-.39-1.41 0L1.29 18.96c-.39.39-.39 1.02 0 1.41l2.34 2.34c.39.39 1.02.39 1.41 0L16.7 11.05c.39-.39.39-1.02 0-1.41l-2.33-2.35z"/></svg>
                <span id="zenlink-modal-ai-text">AI 智能解析</span>
              </button>
            </div>
            <input type="text" id="zenlink-bm-title" class="zenlink-modal-input" placeholder="输入书签标题..." />
          </div>
          <div class="zenlink-form-item">
            <label class="zenlink-form-label">网页网址</label>
            <input type="text" id="zenlink-bm-url" class="zenlink-modal-input" placeholder="https://..." />
          </div>
          <div class="zenlink-form-item">
            <label class="zenlink-form-label">所属分类</label>
            <select id="zenlink-bm-category" class="zenlink-modal-select">
              <option value="">默认分类 (未归类)</option>
            </select>
          </div>
          <div class="zenlink-form-item">
            <label class="zenlink-form-label">简介备注 (选填)</label>
            <textarea id="zenlink-bm-desc" class="zenlink-modal-textarea" placeholder="填写网站简介或收藏备注..."></textarea>
          </div>
          <div class="zenlink-form-item">
            <label class="zenlink-checkbox-row">
              <input type="checkbox" id="zenlink-bm-private" />
              <span>设为私密书签 (仅自己登录可见)</span>
            </label>
          </div>
        </div>
        <div class="zenlink-modal-footer">
          <div id="zenlink-modal-status" class="zenlink-modal-status"></div>
          <div class="zenlink-modal-btns">
            <button id="zenlink-modal-cancel-btn" class="zenlink-btn-cancel">取消</button>
            <button id="zenlink-modal-submit-btn" class="zenlink-btn-submit">保存书签</button>
          </div>
        </div>
      </div>
    `;

    shadow.appendChild(style);
    shadow.appendChild(floatBtn);
    shadow.appendChild(card);
    shadow.appendChild(modalOverlay);
    (document.body || document.documentElement).appendChild(host);

    // 内部 DOM 引用 (划词翻译)
    const closeBtn = shadow.getElementById('zenlink-close-btn');
    const resultsList = shadow.getElementById('zenlink-results-list');
    const langBadge = shadow.getElementById('zenlink-lang-badge');
    const copyAllBtn = shadow.getElementById('zenlink-copy-all-btn');

    // 内部 DOM 引用 (添加书签悬浮卡片)
    const modalCloseBtn = shadow.getElementById('zenlink-modal-close-btn');
    const modalCancelBtn = shadow.getElementById('zenlink-modal-cancel-btn');
    const modalSubmitBtn = shadow.getElementById('zenlink-modal-submit-btn');
    const modalAiBtn = shadow.getElementById('zenlink-modal-ai-btn');
    const modalAiText = shadow.getElementById('zenlink-modal-ai-text');
    const modalTitleInput = shadow.getElementById('zenlink-bm-title');
    const modalUrlInput = shadow.getElementById('zenlink-bm-url');
    const modalCatSelect = shadow.getElementById('zenlink-bm-category');
    const modalDescInput = shadow.getElementById('zenlink-bm-desc');
    const modalPrivateChk = shadow.getElementById('zenlink-bm-private');
    const modalStatus = shadow.getElementById('zenlink-modal-status');

    let currentSelectedText = '';
    let lastSelectionRect = null;
    let lastResults = [];

    // 本地内存持久化缓存配置，确保划词响应 0 延迟（默认关闭，仅在用户主动开启划词翻译后激活）
    let isEnabled = false;
    let activeProviders = ['google'];

    try {
      chrome.storage.local.get(['translationEnabled', 'translationProviders', 'translationProvider'], (stored) => {
        if (chrome.runtime.lastError || !stored) return;
        isEnabled = stored.translationEnabled === true;
        if (Array.isArray(stored.translationProviders) && stored.translationProviders.length > 0) {
          activeProviders = stored.translationProviders;
        } else if (stored.translationProvider) {
          activeProviders = [stored.translationProvider];
        }
      });
    } catch (e) {
      isEnabled = false;
    }

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local') {
          if (changes.translationEnabled !== undefined) {
            isEnabled = changes.translationEnabled.newValue === true;
            if (!isEnabled) {
              floatBtn.style.display = 'none';
              card.style.display = 'none';
            }
          }
          if (changes.translationProviders) {
            activeProviders = changes.translationProviders.newValue || ['google'];
          } else if (changes.translationProvider) {
            activeProviders = [changes.translationProvider.newValue || 'google'];
          }
        }
      });
    } catch (e) {}

    // 提取当前划选文本及准确的视口矩形
    function getSelectedTextAndRect() {
      // 1. 尝试从活动输入框中获取
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
        const start = activeEl.selectionStart;
        const end = activeEl.selectionEnd;
        if (typeof start === 'number' && typeof end === 'number' && end > start) {
          const text = activeEl.value.substring(start, end).trim();
          if (text) {
            const rect = activeEl.getBoundingClientRect();
            return { text, rect };
          }
        }
      }

      // 2. 网页常规 DOM 文本划选
      const selection = window.getSelection ? window.getSelection() : null;
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;

      const text = selection.toString().trim();
      if (!text) return null;

      const range = selection.getRangeAt(0);
      let rect = range.getBoundingClientRect();

      // 若 getBoundingClientRect 为空，降级提取切片矩形
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        const rects = range.getClientRects();
        if (rects && rects.length > 0) {
          rect = rects[rects.length - 1]; // 优先取末尾矩形
        }
      }

      if (!rect || (rect.width === 0 && rect.height === 0)) return null;

      return { text, rect };
    }

    // 检查并展示选中文本后的悬浮微标
    function handleSelectionCheck() {
      if (!isEnabled) {
        floatBtn.style.display = 'none';
        return;
      }

      const res = getSelectedTextAndRect();
      if (!res || !res.text || res.text.length > 3500) {
        floatBtn.style.display = 'none';
        return;
      }

      currentSelectedText = res.text;
      lastSelectionRect = res.rect;

      // 使用 position: fixed 视口像素坐标，无惧页面滚动与嵌套
      let btnX = res.rect.right + 6;
      let btnY = res.rect.bottom + 6;

      const winW = window.innerWidth;
      const winH = window.innerHeight;

      // 屏幕边缘防护
      if (btnX + 34 > winW) btnX = winW - 38;
      if (btnY + 34 > winH) btnY = Math.max(6, res.rect.top - 36);

      floatBtn.style.left = `${Math.max(6, Math.round(btnX))}px`;
      floatBtn.style.top = `${Math.max(6, Math.round(btnY))}px`;
      floatBtn.style.display = 'flex';
    }

    // 在捕获阶段 (Capture: true) 监听，免疫任何网页框架 stopPropagation 阻断
    window.addEventListener('mouseup', (e) => {
      if (e.composedPath && e.composedPath().includes(host)) return;
      setTimeout(handleSelectionCheck, 20);
    }, true);

    window.addEventListener('keyup', (e) => {
      if (e.composedPath && e.composedPath().includes(host)) return;
      if (e.key === 'Shift' || (e.key && e.key.startsWith('Arrow'))) {
        setTimeout(handleSelectionCheck, 20);
      }
    }, true);

    // 网页点击收起浮层 (必须在捕获阶段监听)
    window.addEventListener('mousedown', (e) => {
      if (e.composedPath && e.composedPath().includes(host)) return;
      floatBtn.style.display = 'none';
      card.style.display = 'none';
    }, true);

    // 防止点击自身图标时触发全局 mousedown 清除选区
    floatBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    card.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });

    // 按实际自适应渲染尺寸重新定位卡片，确保不超出屏幕四边
    function repositionCard() {
      if (!lastSelectionRect || card.style.display === 'none') return;
      const winW = window.innerWidth;
      const winH = window.innerHeight;
      const rect = card.getBoundingClientRect();
      const cardW = rect.width || 180;
      const cardH = Math.min(rect.height || 80, winH - 24);

      let cardX = lastSelectionRect.left;
      if (cardX + cardW > winW - 12) cardX = winW - cardW - 12;
      if (cardX < 12) cardX = 12;

      const spaceBelow = winH - lastSelectionRect.bottom - 12;
      const spaceAbove = lastSelectionRect.top - 12;
      let cardY = lastSelectionRect.bottom + 8;

      if (spaceBelow < cardH && spaceAbove > spaceBelow) {
        cardY = Math.max(12, lastSelectionRect.top - cardH - 8);
      } else if (cardY + cardH > winH - 12) {
        cardY = Math.max(12, winH - cardH - 12);
      }

      card.style.left = `${Math.round(cardX)}px`;
      card.style.top = `${Math.round(cardY)}px`;
    }

    // 点击浮动小图标触发翻译卡片
    floatBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      floatBtn.style.display = 'none';

      if (!currentSelectedText || !lastSelectionRect) return;

      card.style.display = 'flex';
      card.style.visibility = 'hidden';

      executeTranslation(currentSelectedText, activeProviders);

      repositionCard();
      card.style.visibility = 'visible';
    });

    // 执行多引擎翻译请求
    function executeTranslation(text, providers) {
      const currentProviders = Array.isArray(providers) && providers.length > 0 ? providers : ['google'];
      const isMulti = currentProviders.length > 1;

      // 初始化紧凑加载状态（单引擎隐藏引擎头，界面极简）
      let listHtml = '';
      currentProviders.forEach((p) => {
        const safeP = escapeText(p);
        listHtml += `
          <div class="zenlink-engine-item" id="zenlink-card-${safeP}">
            ${isMulti ? `
              <div class="zenlink-engine-header">
                <span>${escapeText(getProviderName(p))}</span>
                <button class="zenlink-subcopy-btn" data-provider="${safeP}" title="复制此结果">复制</button>
              </div>
            ` : ''}
            <div class="zenlink-engine-content" id="zenlink-content-${safeP}">
              <div class="zenlink-loading">
                <div class="zenlink-spinner"></div>
                <span>翻译中...</span>
              </div>
            </div>
          </div>
        `;
      });
      resultsList.innerHTML = listHtml;

      const hasChinese = /[\u4e00-\u9fa5]/.test(text);
      const targetLang = hasChinese ? 'en' : 'zh-CN';
      langBadge.textContent = isMulti
        ? (targetLang === 'zh-CN' ? '译为中文' : '译为英文')
        : `${getProviderShortName(currentProviders[0])} · ${targetLang === 'zh-CN' ? '中文' : '英文'}`;

      chrome.runtime.sendMessage(
        {
          action: 'TRANSLATE_TEXT',
          text,
          providers: currentProviders,
          targetLang,
        },
        (response) => {
          if (chrome.runtime.lastError || !response || !response.success) {
            const errMsg = (response && response.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || '翻译请求失败';
            resultsList.innerHTML = `
              <div class="zenlink-error">
                <div>⚠️ ${escapeText(errMsg)}</div>
                <button class="zenlink-retry-btn" id="zenlink-btn-retry">重试</button>
              </div>
            `;
            const retryBtn = shadow.getElementById('zenlink-btn-retry');
            if (retryBtn) {
              retryBtn.addEventListener('click', () => executeTranslation(text, currentProviders));
            }
            requestAnimationFrame(repositionCard);
            return;
          }

          const results = response.results || [];
          lastResults = results;

          results.forEach((r) => {
            const contentEl = shadow.getElementById(`zenlink-content-${r.provider}`);
            if (!contentEl) return;

            if (r.success) {
              contentEl.textContent = r.translation;
            } else {
              contentEl.innerHTML = `<span style="color:#ef4444; font-size:11px;">⚠️ ${escapeText(r.error || '翻译失败')}</span>`;
            }
          });

          // 多引擎独立复制按钮绑定
          shadow.querySelectorAll('.zenlink-subcopy-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
              const p = btn.dataset.provider;
              const targetRes = lastResults.find((x) => x.provider === p && x.success);
              if (targetRes && targetRes.translation) {
                navigator.clipboard.writeText(targetRes.translation).then(() => {
                  const old = btn.textContent;
                  btn.textContent = '已复制';
                  btn.style.color = '#10b981';
                  setTimeout(() => {
                    btn.textContent = old;
                    btn.style.color = '';
                  }, 1400);
                }).catch(() => {});
              }
            });
          });

          // 译文渲染后根据最新自适应宽高重新防遮挡定位
          requestAnimationFrame(repositionCard);
        }
      );
    }

    function getProviderShortName(provider) {
      switch (provider) {
        case 'microsoft': return '微软';
        case 'baidu': return '百度';
        case 'ai': return 'AI';
        case 'google':
        default: return '谷歌';
      }
    }

    function getProviderName(provider) {
      switch (provider) {
        case 'microsoft': return '微软 (Microsoft)';
        case 'baidu': return '百度 (Baidu)';
        case 'ai': return 'ZenLink AI';
        case 'google':
        default: return '谷歌 (Google)';
      }
    }

    function escapeText(str) {
      return String(str || '').replace(/[&<>"']/g, (m) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      }[m]));
    }

    // 顶栏一键复制（单引擎直复纯译文，多引擎合并复制）
    copyAllBtn.addEventListener('click', () => {
      const validResults = lastResults.filter((r) => r.success && r.translation);
      if (validResults.length === 0) return;

      const combinedText = validResults.length === 1
        ? validResults[0].translation
        : validResults.map((r) => `【${getProviderName(r.provider)}】\n${r.translation}`).join('\n\n');

      navigator.clipboard.writeText(combinedText).then(() => {
        copyAllBtn.style.color = '#10b981';
        copyAllBtn.title = '已复制 ✓';
        setTimeout(() => {
          copyAllBtn.style.color = '';
          copyAllBtn.title = '复制译文';
        }, 1500);
      }).catch(() => {});
    });

    // 关闭卡片
    closeBtn.addEventListener('click', () => {
      card.style.display = 'none';
      floatBtn.style.display = 'none';
    });

    // ==================== 页面内悬浮添加书签交互逻辑 ====================
    let currentBookmarkFavicon = '';

    window.__zenlinkShowBookmarkModal = async function (data) {
      if (!data) return;
      currentBookmarkFavicon = data.favicon || '';
      modalTitleInput.value = data.title || '';
      modalUrlInput.value = data.url || '';
      modalDescInput.value = data.description || '';
      modalPrivateChk.checked = false;
      if (data.permissionWarning) {
        modalStatus.textContent = data.permissionWarning;
        modalStatus.className = 'zenlink-modal-status error';
      } else {
        modalStatus.textContent = '';
        modalStatus.className = 'zenlink-modal-status';
      }
      modalSubmitBtn.disabled = false;
      modalSubmitBtn.textContent = '保存书签';
      if (modalAiBtn) modalAiBtn.disabled = false;
      if (modalAiText) modalAiText.textContent = 'AI 智能解析';

      // 动态填充分类下拉列表
      try {
        const stored = await chrome.storage.local.get(['cachedCategories']);
        const cats = Array.isArray(stored.cachedCategories) ? stored.cachedCategories : [];
        let opts = '<option value="">默认分类 (未归类)</option>';
        const tops = cats.filter((c) => !c.parent_id || c.parent_id === 0 || c.parent_id === '0');
        tops.forEach((top) => {
          opts += `<option value="${Number(top.id)}">📁 ${escapeText(top.name)}</option>`;
          const subs = cats.filter((c) => String(c.parent_id) === String(top.id));
          subs.forEach((sub) => {
            opts += `<option value="${Number(sub.id)}">&nbsp;&nbsp;&nbsp;&nbsp;└ 📄 ${escapeText(sub.name)}</option>`;
          });
        });
        modalCatSelect.innerHTML = opts;
      } catch (e) {
        modalCatSelect.innerHTML = '<option value="">默认分类 (未归类)</option>';
      }

      modalOverlay.style.display = 'flex';
      setTimeout(() => {
        modalTitleInput.focus();
        modalTitleInput.select();
      }, 50);
    };

    function closeBookmarkModal() {
      modalOverlay.style.display = 'none';
    }

    modalCloseBtn.addEventListener('click', closeBookmarkModal);
    modalCancelBtn.addEventListener('click', closeBookmarkModal);

    if (modalAiBtn) {
      modalAiBtn.addEventListener('click', () => {
        const targetUrl = modalUrlInput.value.trim();
        if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
          modalStatus.className = 'zenlink-modal-status error';
          modalStatus.textContent = '请先输入有效的 http(s) 网址';
          return;
        }
        modalAiBtn.disabled = true;
        if (modalAiText) modalAiText.textContent = '解析中...';
        modalStatus.className = 'zenlink-modal-status';
        modalStatus.textContent = '正在调用 AI / 元信息解析...';

        chrome.runtime.sendMessage(
          { action: 'API_FETCH_BOOKMARK_META', url: targetUrl },
          (res) => {
            modalAiBtn.disabled = false;
            if (modalAiText) modalAiText.textContent = 'AI 智能解析';
            if (chrome.runtime.lastError || !res || !res.success) {
              modalStatus.className = 'zenlink-modal-status error';
              modalStatus.textContent = (res && res.error) || '解析失败，请手动填写';
              return;
            }
            const meta = res.meta || {};
            if (meta.title) modalTitleInput.value = meta.title;
            if (meta.description) modalDescInput.value = meta.description;
            if (meta.favicon) currentBookmarkFavicon = meta.favicon;
            modalStatus.className = 'zenlink-modal-status success';
            modalStatus.textContent = res.aiUsed ? '✨ AI 已提炼精准标题与简介' : '已自动抓取网站元信息';
          }
        );
      });
    }
    // 仅当按下和松开均在遮罩背景上时才关闭，防止在输入框内划选文字拖出卡片边界误关闭
    let modalMouseDownOnOverlay = false;
    modalOverlay.addEventListener('mousedown', (e) => {
      modalMouseDownOnOverlay = e.target === modalOverlay;
    });
    modalOverlay.addEventListener('click', (e) => {
      if (e.target === modalOverlay && modalMouseDownOnOverlay) closeBookmarkModal();
      modalMouseDownOnOverlay = false;
    });

    modalSubmitBtn.addEventListener('click', async () => {
      const title = modalTitleInput.value.trim();
      const url = modalUrlInput.value.trim();
      const categoryId = modalCatSelect.value ? Number(modalCatSelect.value) : null;
      const description = modalDescInput.value.trim();
      const isPrivate = modalPrivateChk.checked;

      if (!title || !url) {
        modalStatus.className = 'zenlink-modal-status error';
        modalStatus.textContent = '请填写标题与网址';
        return;
      }
      if (!/^https?:\/\//i.test(url)) {
        modalStatus.className = 'zenlink-modal-status error';
        modalStatus.textContent = '仅支持 http:// 或 https:// 网址';
        return;
      }

      modalSubmitBtn.disabled = true;
      modalSubmitBtn.textContent = '保存中...';
      modalStatus.className = 'zenlink-modal-status';
      modalStatus.textContent = '正在提交至服务端...';

      chrome.runtime.sendMessage({
        action: 'API_ADD_BOOKMARK',
        payload: {
          title,
          url,
          categoryId,
          description,
          favicon: currentBookmarkFavicon,
          isPrivate,
        },
      }, (res) => {
        if (!chrome.runtime.lastError && res && res.success) {
          modalStatus.className = 'zenlink-modal-status success';
          modalStatus.textContent = '✅ 书签已成功保存！';
          modalSubmitBtn.textContent = '已保存 ✓';
          setTimeout(() => {
            closeBookmarkModal();
          }, 800);
        } else {
          modalSubmitBtn.disabled = false;
          modalSubmitBtn.textContent = '保存书签';
          modalStatus.className = 'zenlink-modal-status error';
          modalStatus.textContent =
            (res && res.error) ||
            (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
            '保存失败，请检查登录状态与域名授权';
        }
      });
    });

    // ESC 按键快捷关闭浮层与模态框
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        floatBtn.style.display = 'none';
        card.style.display = 'none';
        closeBookmarkModal();
      }
    });
  }
})();

