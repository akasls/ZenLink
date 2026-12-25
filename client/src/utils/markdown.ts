import { marked } from 'marked';
import DOMPurify from 'dompurify';

// 统一的轻量 Marked 代码块渲染器
const customRenderer = new marked.Renderer();

// 注册安全属性钩子：强制外部链接携带 target="_blank" 与 noopener noreferrer，拦截危险协议
let purifyHookRegistered = false;
if (!purifyHookRegistered && typeof window !== 'undefined') {
  purifyHookRegistered = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = (node.getAttribute('href') || '').trim();
      if (/^(javascript|vbscript|data):/i.test(href)) {
        node.removeAttribute('href');
        node.removeAttribute('target');
        return;
      }
      if (/^https?:\/\//i.test(href) || node.getAttribute('target') === '_blank') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
  });
}

customRenderer.code = function (token: any) {
  const code = typeof token === 'object' && token !== null && 'text' in token ? token.text : (token || '');
  const lang = (typeof token === 'object' && token !== null && 'lang' in token ? token.lang : '') || '';
  const language = (lang || 'text').toLowerCase().trim().replace(/[^a-z0-9_-]/g, '') || 'text';

  const escapedCode = String(code)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const encodedCode = encodeURIComponent(String(code));

  return `
    <div class="code-block-wrapper">
      <button type="button" class="code-floating-copy-btn" data-code="${encodedCode}" title="复制代码">
        <svg class="copy-svg" viewBox="0 0 1024 1024" width="14" height="14">
          <path fill="currentColor" d="M768 832a128 128 0 0 1-128 128H192A128 128 0 0 1 64 832V384a128 128 0 0 1 128-128v64a64 64 0 0 0-64 64v448a64 64 0 0 0 64 64h448a64 64 0 0 0 64-64h64z"/>
          <path fill="currentColor" d="M384 128a64 64 0 0 0-64 64v448a64 64 0 0 0 64 64h448a64 64 0 0 0 64-64V192a64 64 0 0 0-64-64H384zm0-64h448a128 128 0 0 1 128 128v448a128 128 0 0 1-128 128H384a128 128 0 0 1-128-128V192A128 128 0 0 1 384 64z"/>
        </svg>
      </button>
      <pre class="code-pre-surface"><code class="language-${language}">${escapedCode}</code></pre>
    </div>
  `;
};

marked.setOptions({
  breaks: true,
  gfm: true,
  renderer: customRenderer,
});

// 轻量 LRU 缓存：避免流式输出或列表重绘时重复解析同一段历史 Markdown
const MD_CACHE_MAX = 200;
const mdRenderCache = new Map<string, string>();

/**
 * 统一将 Markdown 渲染为安全的 HTML（带 LRU 缓存；流式输出中可传 skipCache 避免污染历史缓存）
 */
export function renderMarkdown(content: string, options?: { skipCache?: boolean }): string {
  if (!content) return '';
  const skipCache = Boolean(options?.skipCache);
  if (!skipCache) {
    const cached = mdRenderCache.get(content);
    if (cached !== undefined) {
      // 刷新 LRU 热度
      mdRenderCache.delete(content);
      mdRenderCache.set(content, cached);
      return cached;
    }
  }
  try {
    const rawHtml = marked.parse(content) as string;
    const clean = DOMPurify.sanitize(rawHtml, {
      ALLOW_DATA_ATTR: false,
      ADD_ATTR: ['target', 'data-code'],
      ADD_TAGS: ['button', 'svg', 'path', 'pre', 'code'],
      FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'textarea', 'select', 'base', 'meta', 'link', 'foreignobject', 'animate', 'set'],
      FORBID_ATTR: ['style', 'srcdoc', 'formaction', 'xlink:href'],
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel):|[/#]|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
    });
    if (!skipCache && content.length <= 80_000) {
      if (mdRenderCache.size >= MD_CACHE_MAX) {
        const oldestKey = mdRenderCache.keys().next().value;
        if (oldestKey !== undefined) mdRenderCache.delete(oldestKey);
      }
      mdRenderCache.set(content, clean);
    }
    return clean;
  } catch (e) {
    console.error('Markdown parse error:', e);
    return String(content)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
}

/**
 * 事件委托：处理全局代码块复制按钮点击
 */
export function handleCodeCopyClick(e: MouseEvent): boolean {
  const target = (e.target as HTMLElement)?.closest('.code-floating-copy-btn') as HTMLElement | null;
  if (target) {
    const encoded = target.getAttribute('data-code');
    if (encoded) {
      let code = '';
      try {
        code = decodeURIComponent(encoded);
      } catch {
        code = encoded;
      }
      navigator.clipboard.writeText(code).then(() => {
        if (!target.dataset.origTitle) {
          target.dataset.origTitle = target.getAttribute('title') || '复制代码';
        }
        const originalTitle = target.dataset.origTitle;
        target.setAttribute('title', '已复制！');
        target.classList.add('copied');
        setTimeout(() => {
          target.setAttribute('title', originalTitle);
          target.classList.remove('copied');
        }, 2000);
      }).catch(() => {});
      return true;
    }
  }
  return false;
}

export default {
  renderMarkdown,
  handleCodeCopyClick,
};
