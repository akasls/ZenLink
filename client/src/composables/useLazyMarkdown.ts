import { ref, watch, type Ref } from 'vue';

type MarkdownModule = typeof import('@/utils/markdown');

let markdownModPromise: Promise<MarkdownModule> | null = null;
let markdownModCache: MarkdownModule | null = null;

function loadMarkdownModule(): Promise<MarkdownModule> {
  if (!markdownModPromise) {
    markdownModPromise = import('@/utils/markdown').then((mod) => {
      markdownModCache = mod;
      return mod;
    });
  }
  return markdownModPromise;
}

/**
 * 延迟按需加载 85KB+ 的 markdown-it / highlight 渲染包，
 * 避免云盘、闪传等面板在未打开 Markdown 预览时提前解析重型依赖。
 */
export function useLazyMarkdown(source: () => string | null | undefined): {
  html: Ref<string>;
  onCodeCopyClick: (e: MouseEvent) => void;
} {
  const html = ref('');
  let seq = 0;

  watch(
    source,
    (text) => {
      const content = text || '';
      const currentSeq = ++seq;
      if (!content) {
        html.value = '';
        return;
      }
      if (markdownModCache) {
        html.value = markdownModCache.renderMarkdown(content);
        return;
      }
      void loadMarkdownModule().then((mod) => {
        if (currentSeq !== seq) return;
        html.value = mod.renderMarkdown(content);
      });
    },
    { immediate: true }
  );

  function onCodeCopyClick(e: MouseEvent) {
    if (markdownModCache) {
      markdownModCache.handleCodeCopyClick(e);
      return;
    }
    void loadMarkdownModule().then((mod) => mod.handleCodeCopyClick(e));
  }

  return { html, onCodeCopyClick };
}
