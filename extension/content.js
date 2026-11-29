/**
 * ZenLink 网页内容提取 Content Script
 * 负责在目标网页上下文中高保真提取正文、选中文本与排版结构
 */

(function () {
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

  function convertElementToMarkdown(container) {
    if (!container) return '';

    // 克隆节点避免破坏原网页 DOM
    const clone = container.cloneNode(true);

    // 剔除杂质元素（广告、脚本、样式、导航、评论区等）
    const junkSelectors = [
      'script', 'style', 'noscript', 'nav', 'header', 'footer', 
      'iframe', 'aside', '.sidebar', '.ad', '.advertisement',
      '.pagination', '.pager', '.share-box', '.reward'
    ];
    if (clone === document.body) {
      junkSelectors.push('.comment', '.comments', '#comments');
    }

    junkSelectors.forEach((sel) => {
      clone.querySelectorAll(sel).forEach((el) => el.remove());
    });

    // 遍历有意义的块级节点
    const blocks = clone.querySelectorAll('h1, h2, h3, h4, h5, h6, p, pre, blockquote, ul, ol, div');
    const lines = [];

    if (blocks.length > 0) {
      blocks.forEach((el) => {
        // 只提取叶子块或直接含有文本的块，避免父子 div 重复
        const hasBlockChildren = el.querySelector('h1, h2, h3, h4, h5, h6, p, pre, blockquote, ul, ol');
        if (hasBlockChildren) return;

        const text = (el.innerText || el.textContent || '').trim();
        if (!text) return;

        const tag = el.tagName.toLowerCase();
        if (tag === 'h1') lines.push(`\n# ${text}\n`);
        else if (tag === 'h2') lines.push(`\n## ${text}\n`);
        else if (tag === 'h3') lines.push(`\n### ${text}\n`);
        else if (tag === 'pre') lines.push(`\n\`\`\`\n${text}\n\`\`\`\n`);
        else if (tag === 'blockquote') lines.push(`\n> ${text}\n`);
        else lines.push(`${text}\n`);
      });
    }

    if (lines.length >= 1) {
      return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }

    // 兜底返回 innerText
    return (clone.innerText || clone.textContent || '').trim();
  }

  // 监听来自扩展 Popup / SidePanel / Background 的交互消息
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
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
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(request.text)
          .then(() => sendResponse({ success: true }))
          .catch(() => sendResponse({ success: false }));
      } else {
        sendResponse({ success: false });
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

      /* 悬浮翻译面板卡片 */
      #zenlink-card {
        position: fixed !important;
        display: none;
        flex-direction: column;
        z-index: 2147483647 !important;
        width: 360px;
        max-width: calc(100vw - 24px);
        max-height: min(520px, calc(100vh - 24px)) !important;
        background: #ffffff;
        border-radius: 12px;
        border: 1px solid #e4e4e7;
        box-shadow: 0 16px 36px -4px rgba(0, 0, 0, 0.18), 0 6px 14px rgba(0, 0, 0, 0.08);
        overflow: hidden;
        animation: zenlinkFadeIn 0.16s ease-out;
        box-sizing: border-box !important;
      }
      @media (prefers-color-scheme: dark) {
        #zenlink-card {
          background: #09090b;
          border-color: #27272a;
          box-shadow: 0 16px 40px -4px rgba(0, 0, 0, 0.65), 0 6px 16px rgba(0, 0, 0, 0.4);
          color: #fafafa;
        }
      }

      @keyframes zenlinkFadeIn {
        from { opacity: 0; transform: translateY(6px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }

      /* 顶栏 */
      .zenlink-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 12px;
        background: #fafafa;
        border-bottom: 1px solid #e4e4e7;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-header {
          background: #18181b;
          border-color: #27272a;
        }
      }
      .zenlink-brand {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        font-weight: 600;
        color: #18181b;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-brand {
          color: #fafafa;
        }
      }
      .zenlink-brand svg {
        width: 14px;
        height: 14px;
        fill: currentColor;
      }

      .zenlink-close-btn {
        width: 22px;
        height: 22px;
        border-radius: 6px;
        border: none;
        background: transparent;
        color: #71717a;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 16px;
        line-height: 1;
        transition: all 0.15s;
      }
      .zenlink-close-btn:hover {
        color: #09090b;
        background: #f4f4f5;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-close-btn:hover {
          color: #fafafa;
          background: #27272a;
        }
      }

      /* 正文区 (支持多个引擎结果对比滚动展示) */
      .zenlink-body {
        padding: 10px 12px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
        max-height: calc(min(520px, 100vh - 24px) - 95px) !important;
        box-sizing: border-box !important;
      }
      .zenlink-source-box {
        padding: 6px 8px;
        border-radius: 6px;
        background: #f4f4f5;
        font-size: 11px;
        color: #71717a;
        line-height: 1.4;
        word-break: break-word;
        max-height: 60px;
        overflow-y: auto;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-source-box {
          background: #18181b;
          color: #a1a1aa;
        }
      }

      /* 单个翻译引擎结果卡片 */
      .zenlink-engine-card {
        border-radius: 8px;
        background: #fafafa;
        border: 1px solid #e4e4e7;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-engine-card {
          background: #18181b;
          border-color: #27272a;
        }
      }
      .zenlink-engine-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11px;
        font-weight: 600;
        margin-bottom: 2px;
      }
      .zenlink-engine-tag {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        color: #18181b;
      }
      .zenlink-engine-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: #18181b;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-engine-tag {
          color: #fafafa;
        }
        .zenlink-engine-dot {
          background: #fafafa;
        }
      }
      .zenlink-subcopy-btn {
        border: none;
        background: transparent;
        cursor: pointer;
        font-size: 10px;
        color: #71717a;
        padding: 2px 5px;
        border-radius: 4px;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        transition: all 0.15s;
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
      .zenlink-subcopy-btn svg {
        width: 10px;
        height: 10px;
        fill: currentColor;
      }

      .zenlink-engine-content {
        font-size: 13px;
        line-height: 1.55;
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
        display: flex;
        align-items: center;
        gap: 8px;
        color: #71717a;
        font-size: 12px;
        padding: 6px 0;
      }
      .zenlink-spinner {
        width: 13px;
        height: 13px;
        border: 2px solid #e4e4e7;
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
        padding: 8px 0;
      }
      .zenlink-retry-btn {
        margin-top: 4px;
        display: inline-block;
        padding: 3px 8px;
        font-size: 11px;
        border-radius: 4px;
        border: 1px solid #dc2626;
        background: transparent;
        color: #dc2626;
        cursor: pointer;
      }

      /* 底栏 */
      .zenlink-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 12px;
        background: #fafafa;
        border-top: 1px solid #e4e4e7;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-footer {
          background: #18181b;
          border-color: #27272a;
        }
      }
      .zenlink-target-badge {
        font-size: 10px;
        font-weight: 500;
        padding: 2px 6px;
        border-radius: 4px;
        background: #f4f4f5;
        color: #52525b;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-target-badge {
          background: #27272a;
          color: #d4d4d8;
        }
      }
      .zenlink-action-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 10px;
        border-radius: 6px;
        border: 1px solid #e4e4e7;
        background: #ffffff;
        color: #18181b;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.15s;
      }
      .zenlink-action-btn:hover {
        border-color: #a1a1aa;
        background: #f4f4f5;
      }
      .zenlink-action-btn svg {
        width: 12px;
        height: 12px;
        fill: currentColor;
      }
      @media (prefers-color-scheme: dark) {
        .zenlink-action-btn {
          background: #18181b;
          border-color: #27272a;
          color: #fafafa;
        }
        .zenlink-action-btn:hover {
          border-color: #52525b;
          background: #27272a;
        }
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

    // 悬浮翻译卡片
    const card = document.createElement('div');
    card.id = 'zenlink-card';
    card.className = 'zenlink-font';
    card.innerHTML = `
      <div class="zenlink-header">
        <div class="zenlink-brand">
          <svg viewBox="0 0 24 24"><path d="M12.87 15.07l-2.54-2.51.03-.08c1.74-1.94 2.98-4.17 3.71-6.49H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z"/></svg>
          <span>ZenLink 划词翻译</span>
        </div>
        <button id="zenlink-close-btn" class="zenlink-close-btn" title="关闭 (Esc)">&times;</button>
      </div>
      <div class="zenlink-body">
        <div id="zenlink-source-preview" class="zenlink-source-box"></div>
        <div id="zenlink-results-list" style="display: flex; flex-direction: column; gap: 8px;"></div>
      </div>
      <div class="zenlink-footer">
        <span id="zenlink-lang-badge" class="zenlink-target-badge">目标语言</span>
        <button id="zenlink-copy-all-btn" class="zenlink-action-btn" title="复制全部翻译结果">
          <svg viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
          <span id="zenlink-copy-all-text">复制全部</span>
        </button>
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
            <label class="zenlink-form-label">网页标题</label>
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
    const sourcePreview = shadow.getElementById('zenlink-source-preview');
    const resultsList = shadow.getElementById('zenlink-results-list');
    const langBadge = shadow.getElementById('zenlink-lang-badge');
    const copyAllBtn = shadow.getElementById('zenlink-copy-all-btn');
    const copyAllText = shadow.getElementById('zenlink-copy-all-text');

    // 内部 DOM 引用 (添加书签悬浮卡片)
    const modalCloseBtn = shadow.getElementById('zenlink-modal-close-btn');
    const modalCancelBtn = shadow.getElementById('zenlink-modal-cancel-btn');
    const modalSubmitBtn = shadow.getElementById('zenlink-modal-submit-btn');
    const modalTitleInput = shadow.getElementById('zenlink-bm-title');
    const modalUrlInput = shadow.getElementById('zenlink-bm-url');
    const modalCatSelect = shadow.getElementById('zenlink-bm-category');
    const modalDescInput = shadow.getElementById('zenlink-bm-desc');
    const modalPrivateChk = shadow.getElementById('zenlink-bm-private');
    const modalStatus = shadow.getElementById('zenlink-modal-status');

    let currentSelectedText = '';
    let lastSelectionRect = null;
    let lastResults = [];

    // 本地内存持久化缓存配置，确保划词响应 0 延迟
    let isEnabled = true;
    let activeProviders = ['google'];

    try {
      chrome.storage.local.get(['translationEnabled', 'translationProviders', 'translationProvider'], (stored) => {
        if (chrome.runtime.lastError || !stored) return;
        if (stored.translationEnabled !== undefined) isEnabled = stored.translationEnabled !== false;
        if (Array.isArray(stored.translationProviders) && stored.translationProviders.length > 0) {
          activeProviders = stored.translationProviders;
        } else if (stored.translationProvider) {
          activeProviders = [stored.translationProvider];
        }
      });
    } catch (e) {
      isEnabled = true;
    }

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local') {
          if (changes.translationEnabled !== undefined) {
            isEnabled = changes.translationEnabled.newValue !== false;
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

    // 点击浮动小图标触发翻译卡片
    floatBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      floatBtn.style.display = 'none';

      if (!currentSelectedText || !lastSelectionRect) return;

      const cardWidth = 360;
      const winW = window.innerWidth;
      const winH = window.innerHeight;

      let cardX = lastSelectionRect.left;
      if (cardX + cardWidth > winW - 12) cardX = winW - cardWidth - 12;
      if (cardX < 12) cardX = 12;

      // 预先显示以测量卡片真实渲染高度
      card.style.display = 'flex';
      card.style.visibility = 'hidden';

      const cardHeight = Math.min(card.offsetHeight || 360, winH - 24);
      const spaceBelow = winH - lastSelectionRect.bottom - 12;
      const spaceAbove = lastSelectionRect.top - 12;

      let cardY = lastSelectionRect.bottom + 8;

      // 智能判断翻转至选区上方或贴紧屏幕下边缘
      if (spaceBelow < cardHeight && spaceAbove > spaceBelow) {
        // 上方空间更充足，翻转到选区上方
        cardY = Math.max(12, lastSelectionRect.top - cardHeight - 8);
      } else {
        // 处于下方，若卡片超出视口下界，自动上移留出 12px 安全底距
        if (cardY + cardHeight > winH - 12) {
          cardY = Math.max(12, winH - cardHeight - 12);
        }
      }

      card.style.left = `${Math.round(cardX)}px`;
      card.style.top = `${Math.round(cardY)}px`;
      card.style.visibility = 'visible';

      // 填充原文预览
      sourcePreview.textContent = currentSelectedText;

      executeTranslation(currentSelectedText, activeProviders);
    });

    // 执行多引擎翻译请求
    function executeTranslation(text, providers) {
      const currentProviders = Array.isArray(providers) && providers.length > 0 ? providers : ['google'];

      // 初始化各引擎加载状态骨架卡片
      let listHtml = '';
      currentProviders.forEach((p) => {
        const safeP = escapeText(p);
        listHtml += `
          <div class="zenlink-engine-card" id="zenlink-card-${safeP}">
            <div class="zenlink-engine-header">
              <div class="zenlink-engine-tag">
                <span class="zenlink-engine-dot"></span>
                <span>${escapeText(getProviderName(p))}</span>
              </div>
              <button class="zenlink-subcopy-btn" data-provider="${safeP}" title="复制此结果">
                <svg viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
                <span>复制</span>
              </button>
            </div>
            <div class="zenlink-engine-content" id="zenlink-content-${safeP}">
              <div class="zenlink-loading">
                <div class="zenlink-spinner"></div>
                <span>正在请求翻译...</span>
              </div>
            </div>
          </div>
        `;
      });
      resultsList.innerHTML = listHtml;

      const hasChinese = /[\u4e00-\u9fa5]/.test(text);
      const targetLang = hasChinese ? 'en' : 'zh-CN';
      langBadge.textContent = targetLang === 'zh-CN' ? '译为 中文' : '译为 英文';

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

          // 绑定每个卡片的独立复制按钮
          shadow.querySelectorAll('.zenlink-subcopy-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
              const p = btn.dataset.provider;
              const targetRes = lastResults.find((x) => x.provider === p && x.success);
              if (targetRes && targetRes.translation) {
                navigator.clipboard.writeText(targetRes.translation).then(() => {
                  const label = btn.querySelector('span');
                  if (label) {
                    const old = label.textContent;
                    label.textContent = '已复制 ✓';
                    btn.style.color = '#10b981';
                    setTimeout(() => {
                      label.textContent = old;
                      btn.style.color = '';
                    }, 1500);
                  }
                });
              }
            });
          });

          // 动态防遮挡：当多引擎结果渲染导致卡片变高时，若触及底部则平滑上移
          setTimeout(() => {
            const currentRect = card.getBoundingClientRect();
            if (currentRect.bottom > window.innerHeight - 12) {
              const newTop = Math.max(12, window.innerHeight - currentRect.height - 12);
              card.style.top = `${Math.round(newTop)}px`;
            }
          }, 30);
        }
      );
    }

    function getProviderName(provider) {
      switch (provider) {
        case 'microsoft': return '微软 (Microsoft)';
        case 'baidu': return '百度 (Baidu)';
        case 'ai': return 'ZenLink AI 智能';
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

    // 复制全部翻译结果
    copyAllBtn.addEventListener('click', () => {
      const validResults = lastResults.filter((r) => r.success && r.translation);
      if (validResults.length === 0) return;

      const combinedText = validResults
        .map((r) => `【${getProviderName(r.provider)}】\n${r.translation}`)
        .join('\n\n');

      navigator.clipboard.writeText(combinedText).then(() => {
        copyAllText.textContent = '已复制全部 ✓';
        copyAllBtn.style.color = '#10b981';
        copyAllBtn.style.borderColor = '#10b981';
        setTimeout(() => {
          copyAllText.textContent = '复制全部';
          copyAllBtn.style.color = '';
          copyAllBtn.style.borderColor = '';
        }, 1800);
      });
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
      modalStatus.textContent = '';
      modalStatus.className = 'zenlink-modal-status';
      modalSubmitBtn.disabled = false;
      modalSubmitBtn.textContent = '保存书签';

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
        if (res && res.success) {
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
          modalStatus.textContent = (res && res.error) || '保存失败，请检查登录状态';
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

