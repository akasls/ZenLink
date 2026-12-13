<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import {
  Plus,
  Trash2,
  Download,
  Copy,
  Bold,
  Italic,
  Heading2,
  Code,
  List,
  Quote,
  Columns2,
  Eye,
} from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

interface MdDoc {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
}

const authStore = useAuthStore();
const mobileSidebarOpen = ref(false);
const viewMode = ref<'split' | 'preview'>('split');
const editorRef = ref<HTMLTextAreaElement | null>(null);

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

function getStorageKey() {
  return authStore.isLoggedIn ? 'zl_md_docs_v1' : 'zl_md_docs_guest_v1';
}

function nowLabel() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function defaultDocs(): MdDoc[] {
  return [
    {
      id: 'md-welcome',
      title: '欢迎使用 Markdown 工坊',
      content: `# 欢迎使用 Markdown 工坊\n\n支持 **双栏实时预览**、快捷排版工具栏与一键导出。\n\n## 常用语法示例\n\n- 支持列表与任务清单\n- 支持 \`行内代码\` 与多行代码块\n- 支持表格、引用与标题层级\n\n> 提示：所有草稿自动保存在浏览器本地，访客与管理员独立隔离。\n\n\`\`\`ts\nconst greeting = 'Hello ZenLink OS';\nconsole.log(greeting);\n\`\`\``,
      updatedAt: nowLabel(),
    },
  ];
}

function loadDocs(): MdDoc[] {
  try {
    const raw = localStorage.getItem(getStorageKey());
    if (!raw) return defaultDocs();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : defaultDocs();
  } catch {
    return defaultDocs();
  }
}

const docs = ref<MdDoc[]>(loadDocs());
const activeId = ref<string>(docs.value[0]?.id || '');

function persist() {
  try {
    localStorage.setItem(getStorageKey(), JSON.stringify(docs.value));
  } catch {}
}

watch(
  () => authStore.isLoggedIn,
  () => {
    docs.value = loadDocs();
    activeId.value = docs.value[0]?.id || '';
  }
);

const activeDoc = computed<MdDoc | null>(
  () => docs.value.find((d) => d.id === activeId.value) || docs.value[0] || null
);

const renderedHtml = computed(() => {
  const src = activeDoc.value?.content || '';
  const html = marked.parse(src, { async: false, breaks: true, gfm: true }) as string;
  return DOMPurify.sanitize(html);
});

const charCount = computed(() => (activeDoc.value?.content || '').replace(/\s/g, '').length);

function createDoc() {
  const doc: MdDoc = {
    id: `md-${Date.now()}`,
    title: '未命名文档',
    content: '# 未命名文档\n\n开始书写你的想法...',
    updatedAt: nowLabel(),
  };
  docs.value.unshift(doc);
  activeId.value = doc.id;
  persist();
  mobileSidebarOpen.value = false;
}

function deleteDoc(id: string) {
  docs.value = docs.value.filter((d) => d.id !== id);
  if (docs.value.length === 0) {
    docs.value = defaultDocs();
  }
  if (activeId.value === id) {
    activeId.value = docs.value[0]?.id || '';
  }
  persist();
  toast.success('已删除文档');
}

function onContentInput() {
  if (!activeDoc.value) return;
  activeDoc.value.updatedAt = nowLabel();
  const firstHeading = activeDoc.value.content
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (firstHeading) {
    activeDoc.value.title = firstHeading.replace(/^#+\s*/, '').slice(0, 32) || '未命名文档';
  }
  persist();
}

function insertSyntax(before: string, after = '', placeholder = '文本') {
  const el = editorRef.value;
  const doc = activeDoc.value;
  if (!el || !doc) return;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const selected = doc.content.slice(start, end) || placeholder;
  doc.content = doc.content.slice(0, start) + before + selected + after + doc.content.slice(end);
  onContentInput();
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(start + before.length, start + before.length + selected.length);
  });
}

function exportFile(type: 'md' | 'html') {
  const doc = activeDoc.value;
  if (!doc) return;
  const content =
    type === 'md'
      ? doc.content
      : `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${doc.title}</title><style>body{max-width:760px;margin:40px auto;padding:0 20px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;line-height:1.7;color:#18181b}pre{background:#0f172a;color:#f8fafc;padding:14px;border-radius:10px;overflow:auto}code{font-family:ui-monospace,monospace}</style></head><body>${renderedHtml.value}</body></html>`;
  const blob = new Blob([content], { type: type === 'md' ? 'text/markdown' : 'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${doc.title || 'document'}.${type}`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success(`已导出 .${type} 文件`);
}

async function copyMarkdown() {
  if (!activeDoc.value) return;
  try {
    await navigator.clipboard.writeText(activeDoc.value.content);
    toast.success('已复制 Markdown 原文');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[232px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="p-3">
        <button
          type="button"
          class="w-full h-9 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          @click="createDoc"
        >
          <Plus class="size-3.5" />新建文档
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
        <div
          v-for="doc in docs"
          :key="doc.id"
          class="group flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl transition-colors cursor-pointer"
          :class="
            activeDoc?.id === doc.id
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-muted/60 text-foreground'
          "
          @click="activeId = doc.id; mobileSidebarOpen = false"
        >
          <div class="min-w-0 flex-1">
            <div class="text-xs font-medium truncate">{{ doc.title }}</div>
            <div class="text-[10px] opacity-65 mt-0.5">{{ doc.updatedAt }}</div>
          </div>
          <button
            type="button"
            class="size-6 rounded-lg flex items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-black/15 transition-opacity cursor-pointer shrink-0"
            title="删除"
            @click.stop="deleteDoc(doc.id)"
          >
            <Trash2 class="size-3" />
          </button>
        </div>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Dual-Pane Editor -->
    <main v-if="activeDoc" class="flex-1 min-w-0 flex flex-col overflow-hidden">
      <!-- Toolbar -->
      <div class="px-4 py-2 border-b border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-1">
          <button type="button" class="size-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer" title="加粗" @click="insertSyntax('**', '**', '加粗文字')"><Bold class="size-3.5" /></button>
          <button type="button" class="size-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer" title="斜体" @click="insertSyntax('*', '*', '斜体文字')"><Italic class="size-3.5" /></button>
          <button type="button" class="size-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer" title="二级标题" @click="insertSyntax('\n## ', '', '标题')"><Heading2 class="size-3.5" /></button>
          <button type="button" class="size-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer" title="代码块" @click="insertSyntax('\n```\n', '\n```\n', 'code')"><Code class="size-3.5" /></button>
          <button type="button" class="size-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer" title="列表" @click="insertSyntax('\n- ', '', '列表项')"><List class="size-3.5" /></button>
          <button type="button" class="size-7 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer" title="引用" @click="insertSyntax('\n> ', '', '引用内容')"><Quote class="size-3.5" /></button>
        </div>

        <div class="flex items-center gap-1.5">
          <span class="text-[11px] text-muted-foreground tabular-nums mr-1">{{ charCount }} 字</span>
          <button
            type="button"
            class="h-7 px-2.5 rounded-lg bg-muted/60 hover:bg-muted text-xs inline-flex items-center gap-1 cursor-pointer"
            @click="viewMode = viewMode === 'split' ? 'preview' : 'split'"
          >
            <Eye v-if="viewMode === 'split'" class="size-3.5" />
            <Columns2 v-else class="size-3.5" />
            <span>{{ viewMode === 'split' ? '纯预览' : '双栏' }}</span>
          </button>
          <button type="button" class="h-7 px-2.5 rounded-lg bg-muted/60 hover:bg-muted text-xs inline-flex items-center gap-1 cursor-pointer" @click="copyMarkdown">
            <Copy class="size-3.5" />复制
          </button>
          <button type="button" class="h-7 px-2.5 rounded-lg bg-primary text-primary-foreground text-xs inline-flex items-center gap-1 cursor-pointer" @click="exportFile('md')">
            <Download class="size-3.5" />MD
          </button>
          <button type="button" class="h-7 px-2.5 rounded-lg bg-muted/60 hover:bg-muted text-xs inline-flex items-center gap-1 cursor-pointer" @click="exportFile('html')">
            HTML
          </button>
        </div>
      </div>

      <!-- Panes -->
      <div class="flex-1 min-h-0 grid" :class="viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'">
        <textarea
          v-if="viewMode === 'split'"
          ref="editorRef"
          v-model="activeDoc.content"
          placeholder="使用 Markdown 书写..."
          class="w-full h-full p-5 bg-transparent border-b lg:border-b-0 lg:border-r border-border/60 font-mono text-xs sm:text-[13px] leading-relaxed outline-none resize-none"
          @input="onContentInput"
        />
        <div
          class="h-full overflow-y-auto p-5 sm:p-7 ai-markdown-body text-sm leading-relaxed"
          v-html="renderedHtml"
        />
      </div>
    </main>
  </div>
</template>
