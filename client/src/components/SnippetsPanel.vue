<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { snippetsApi, type SnippetItem, type NextermSourceSettings } from '@/api';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Terminal,
  Search,
  Copy,
  Check,
  Pin,
  Pencil,
  Trash2,
  Recycle,
  RotateCcw,
  Loader2,
  Sliders,
  Link2,
  RefreshCw,
  Code2,
  Sparkles,
  Wand2,
  ExternalLink,
  ChevronDown,
  X,
} from 'lucide-vue-next';

export type SnippetCategoryFilter = 'all' | SnippetItem['category'];
export type SnippetNextermFilter = 'all' | 'script' | 'snippet';

const siteStore = useSiteStore();

const props = withDefaults(
  defineProps<{
    active?: boolean;
  }>(),
  {
    active: false,
  }
);

const emit = defineEmits<{
  stateChange: [state: {
    total: number;
    categoryFilter: SnippetCategoryFilter;
    nextermFilter: SnippetNextermFilter;
    categoryCounts: Record<SnippetCategoryFilter, number>;
    nextermScriptCount: number;
    nextermSnippetCount: number;
  }];
}>();

const CATEGORY_OPTIONS: Array<{ value: 'command' | 'code' | 'prompt'; label: string; icon: any }> = [
  { value: 'command', label: '脚本与命令', icon: Terminal },
  { value: 'code', label: '代码与配置', icon: Code2 },
  { value: 'prompt', label: 'AI 提示词', icon: Sparkles },
];

function normalizeDisplayCategory(cat: SnippetItem['category']): 'command' | 'code' | 'prompt' {
  if (cat === 'command' || cat === 'prompt') return cat;
  return 'code';
}

const LANGUAGE_OPTIONS = ['bash', 'sh', 'zsh', 'powershell', 'cmd', 'python', 'javascript', 'typescript', 'sql', 'yaml', 'json', 'dockerfile', 'nginx', 'markdown', 'text'];

const snippets = ref<SnippetItem[]>([]);
const trashCount = ref(0);
const loading = ref(false);
const searchQuery = ref('');
const categoryFilter = ref<SnippetCategoryFilter>('all');
const nextermFilter = ref<SnippetNextermFilter>('all');
const selectedId = ref<string | null>(null);
const showDetailDialog = ref(false);
const copiedId = ref('');

// 参数动态填充状态
const varValues = reactive<Record<string, string>>({});

// 新建 / 编辑弹窗
const showEditor = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);
const showMoreOptions = ref(true);
const aiPrompt = ref('');
const aiLoadingMode = ref<'' | 'generate' | 'optimize' | 'nexterm'>('');

const AI_QUICK_EXAMPLES = [
  { label: '备份 MySQL', prompt: '写一个定时备份 MySQL 数据库并保留最近 7 天备份的 Bash 脚本，数据库名与目录支持变量参数' },
  { label: '一键更新系统', prompt: '写一个更新 Debian/Ubuntu 系统软件并清理缓存的安全运维脚本' },
  { label: '清理 Docker 垃圾', prompt: '写一个安全清理未使用 Docker 镜像、容器与构建缓存并输出释放空间的命令脚本' },
];

const editorForm = reactive<{
  title: string;
  category: SnippetItem['category'];
  language: string;
  description: string;
  content: string;
  tagsText: string;
  is_pinned: boolean;
  nexterm_type: 'auto' | 'snippet' | 'script' | 'none';
  os_filter: string;
}>({
  title: '',
  category: 'command',
  language: 'bash',
  description: '',
  content: '',
  tagsText: '',
  is_pinned: false,
  nexterm_type: 'auto',
  os_filter: '',
});

// 回收站弹窗
const showTrashDialog = ref(false);
const loadingTrash = ref(false);
const trashItems = ref<SnippetItem[]>([]);
const trashRetentionDays = ref(siteStore.trashRetentionDays || 30);

// Nexterm 接入弹窗（仅提供 ZenLink → Nexterm 订阅源，无外部导入）
const showNextermDialog = ref(false);
const loadingNexterm = ref(false);
const savingNexterm = ref(false);
const nextermCfg = ref<NextermSourceSettings | null>(null);

const nextermFullSourceUrl = computed(() => {
  if (!nextermCfg.value?.sourcePath) return '';
  if (typeof window === 'undefined') return nextermCfg.value.sourcePath;
  return `${window.location.origin}${nextermCfg.value.sourcePath}`;
});

function getCategoryLabel(cat: SnippetItem['category']): string {
  const norm = normalizeDisplayCategory(cat);
  return CATEGORY_OPTIONS.find((c) => c.value === norm)?.label || '代码与配置';
}

interface ParsedParam {
  key: string;
  defaultVal: string;
}

function extractParams(content: string): ParsedParam[] {
  const re = /\{\{\s*([a-zA-Z0-9_\u4e00-\u9fa5.-]+)(?::([^}]*))?\s*\}\}/g;
  const seen = new Set<string>();
  const out: ParsedParam[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const key = m[1];
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ key, defaultVal: (m[2] ?? '').trim() });
    }
  }
  return out;
}

function renderWithParams(content: string, vals: Record<string, string>): string {
  return content.replace(/\{\{\s*([a-zA-Z0-9_\u4e00-\u9fa5.-]+)(?::([^}]*))?\s*\}\}/g, (_all, key, defVal) => {
    const v = vals[key];
    if (v !== undefined && v !== '') return v;
    return (defVal ?? '').trim() || `{{${key}}}`;
  });
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const categoryCounts = computed<Record<SnippetCategoryFilter, number>>(() => {
  const counts: Record<SnippetCategoryFilter, number> = {
    all: snippets.value.length,
    command: 0,
    code: 0,
    prompt: 0,
    sql: 0,
    config: 0,
    other: 0,
  };
  for (const s of snippets.value) {
    const norm = normalizeDisplayCategory(s.category);
    counts[norm]++;
  }
  return counts;
});

const nextermCounts = computed(() => {
  let script = 0;
  let snippet = 0;
  for (const s of snippets.value) {
    if (s.nexterm_effective_kind === 'script') script++;
    else if (s.nexterm_effective_kind === 'snippet') snippet++;
  }
  return { script, snippet };
});

const filteredSnippets = computed(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  return snippets.value.filter((s) => {
    if (categoryFilter.value !== 'all' && normalizeDisplayCategory(s.category) !== normalizeDisplayCategory(categoryFilter.value)) {
      return false;
    }
    if (nextermFilter.value !== 'all' && s.nexterm_effective_kind !== nextermFilter.value) return false;
    if (!kw) return true;
    return (
      s.title.toLowerCase().includes(kw) ||
      s.description.toLowerCase().includes(kw) ||
      s.content.toLowerCase().includes(kw) ||
      (s.os_filter || '').toLowerCase().includes(kw) ||
      (s.tags || []).some((t) => t.toLowerCase().includes(kw))
    );
  });
});

const currentViewTitle = computed(() => {
  if (nextermFilter.value === 'script') return 'Nexterm 脚本';
  if (nextermFilter.value === 'snippet') return 'Nexterm 片段';
  if (categoryFilter.value === 'all') return '全部片段';
  return getCategoryLabel(categoryFilter.value);
});

const activeSnippet = computed(() => {
  if (!selectedId.value) return null;
  return snippets.value.find((s) => s.id === selectedId.value) || null;
});

const activeParams = computed(() => (activeSnippet.value ? extractParams(activeSnippet.value.content) : []));
const renderedActiveContent = computed(() =>
  activeSnippet.value ? renderWithParams(activeSnippet.value.content, varValues) : ''
);

watch(activeSnippet, (snip) => {
  for (const k of Object.keys(varValues)) delete varValues[k];
  if (!snip) return;
  for (const p of extractParams(snip.content)) {
    varValues[p.key] = p.defaultVal;
  }
});

function emitState() {
  emit('stateChange', {
    total: snippets.value.length,
    categoryFilter: categoryFilter.value,
    nextermFilter: nextermFilter.value,
    categoryCounts: categoryCounts.value,
    nextermScriptCount: nextermCounts.value.script,
    nextermSnippetCount: nextermCounts.value.snippet,
  });
}

async function loadSnippets() {
  loading.value = true;
  try {
    const { data } = await snippetsApi.getAll();
    snippets.value = data.snippets || [];
    if (typeof data.trashCount === 'number') {
      trashCount.value = data.trashCount;
    }
    emitState();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载代码片段库失败');
  } finally {
    loading.value = false;
  }
}

async function copyText(text: string, label = '内容', key = '') {
  try {
    await navigator.clipboard.writeText(text);
    if (key) {
      copiedId.value = key;
      setTimeout(() => {
        if (copiedId.value === key) copiedId.value = '';
      }, 1500);
    }
    toast.success(`已复制${label}`);
  } catch {
    toast.error('复制失败，请检查剪贴板权限');
  }
}

function openCreate() {
  editingId.value = null;
  editorForm.title = '';
  editorForm.category =
    categoryFilter.value !== 'all' ? normalizeDisplayCategory(categoryFilter.value) : 'command';
  editorForm.language = editorForm.category === 'prompt' ? 'markdown' : editorForm.category === 'code' ? 'yaml' : 'bash';
  editorForm.description = '';
  editorForm.content = '';
  editorForm.tagsText = '';
  editorForm.is_pinned = false;
  editorForm.nexterm_type = 'auto';
  editorForm.os_filter = '';
  aiPrompt.value = '';
  showMoreOptions.value = true;
  showEditor.value = true;
}

function openEdit(snip: SnippetItem) {
  editingId.value = snip.id;
  editorForm.title = snip.title;
  editorForm.category = normalizeDisplayCategory(snip.category);
  editorForm.language = snip.language || 'bash';
  editorForm.description = snip.description || '';
  editorForm.content = snip.content;
  editorForm.tagsText = (snip.tags || []).join(', ');
  editorForm.is_pinned = Boolean(snip.is_pinned);
  editorForm.nexterm_type = snip.nexterm_type || 'auto';
  editorForm.os_filter = snip.os_filter || '';
  aiPrompt.value = '';
  showMoreOptions.value = true;
  showEditor.value = true;
}

function openDetail(item: SnippetItem) {
  selectedId.value = item.id;
  showDetailDialog.value = true;
}

function quickCopySnippet(item: SnippetItem) {
  const params = extractParams(item.content);
  const hasRequiredEmpty = params.some((p) => !p.defaultVal);
  if (hasRequiredEmpty) {
    openDetail(item);
    return;
  }
  copyText(renderWithParams(item.content, {}), '片段内容', item.id);
}

function insertDirectiveTemplate(tpl: string) {
  editorForm.content = editorForm.content ? `${editorForm.content}\n${tpl}` : tpl;
}

async function runAiAssist(mode: 'generate' | 'optimize' | 'nexterm') {
  if (aiLoadingMode.value) return;
  if (mode === 'generate' && !aiPrompt.value.trim()) {
    toast.warning('请先输入想生成的脚本或命令描述');
    return;
  }
  if ((mode === 'optimize' || mode === 'nexterm') && !editorForm.content.trim() && !aiPrompt.value.trim()) {
    toast.warning('请先填写脚本内容或输入需求描述');
    return;
  }

  aiLoadingMode.value = mode;
  try {
    const { data } = await snippetsApi.aiAssist({
      mode,
      prompt: aiPrompt.value.trim(),
      content: editorForm.content,
      title: editorForm.title.trim(),
      category: editorForm.category,
      language: editorForm.language,
    });
    const res = data.result;
    if (res.content) editorForm.content = res.content;
    if (res.title && (!editorForm.title.trim() || mode === 'generate')) editorForm.title = res.title;
    if (res.description && (!editorForm.description.trim() || mode === 'generate')) editorForm.description = res.description;
    if (res.language && LANGUAGE_OPTIONS.includes(res.language.toLowerCase())) {
      editorForm.language = res.language.toLowerCase();
    }
    if (res.category) {
      editorForm.category = normalizeDisplayCategory(res.category);
    }
    if (res.os_filter && !editorForm.os_filter.trim()) {
      editorForm.os_filter = res.os_filter;
    }
    if (res.nexterm_type) {
      editorForm.nexterm_type = res.nexterm_type;
    }
    const modeLabel = mode === 'generate' ? '生成' : mode === 'nexterm' ? '转换为 Nexterm 脚本' : '优化';
    toast.success(`AI 已完成${modeLabel}（${data.model}）`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || 'AI 脚本助手调用失败');
  } finally {
    aiLoadingMode.value = '';
  }
}

async function handleSaveSnippet() {
  if (!editorForm.title.trim()) {
    toast.warning('请输入片段标题');
    return;
  }
  if (!editorForm.content.trim()) {
    toast.warning('请输入片段或脚本内容');
    return;
  }
  const tags = editorForm.tagsText
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 20);
  saving.value = true;
  try {
    const payload = {
      title: editorForm.title.trim(),
      category: editorForm.category,
      language: editorForm.language || 'bash',
      description: editorForm.description.trim(),
      content: editorForm.content,
      tags,
      is_pinned: editorForm.is_pinned,
      nexterm_type: editorForm.nexterm_type,
      os_filter: editorForm.os_filter.trim(),
    };
    if (editingId.value) {
      await snippetsApi.update(editingId.value, payload);
      toast.success('片段已更新');
    } else {
      const { data } = await snippetsApi.create(payload);
      selectedId.value = data.snippet.id;
      toast.success('片段已创建');
    }
    showEditor.value = false;
    await loadSnippets();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存片段失败');
  } finally {
    saving.value = false;
  }
}

async function togglePin(snip: SnippetItem) {
  try {
    await snippetsApi.update(snip.id, { is_pinned: !snip.is_pinned });
    await loadSnippets();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '操作失败');
  }
}

async function handleDelete(snip: SnippetItem) {
  const ok = await confirmDialog({
    title: '移入回收站',
    message: `确定将「${snip.title}」移入回收站吗？可在 ${siteStore.trashRetentionDays || 30} 天内随时恢复。`,
    confirmText: '移入回收站',
    destructive: true,
  });
  if (!ok) return;
  try {
    await snippetsApi.remove(snip.id);
    if (selectedId.value === snip.id) {
      selectedId.value = null;
      showDetailDialog.value = false;
    }
    toast.success('已移入回收站');
    await loadSnippets();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

// ==================== 片段回收站 ====================

async function openTrashModal() {
  showTrashDialog.value = true;
  loadingTrash.value = true;
  try {
    const { data } = await snippetsApi.getTrash();
    trashItems.value = data.snippets || [];
    trashCount.value = trashItems.value.length;
    if (data.retentionDays) trashRetentionDays.value = data.retentionDays;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载回收站失败');
  } finally {
    loadingTrash.value = false;
  }
}

async function handleRestoreTrash(snip: SnippetItem) {
  try {
    await snippetsApi.restore(snip.id);
    trashItems.value = trashItems.value.filter((i) => i.id !== snip.id);
    trashCount.value = trashItems.value.length;
    toast.success(`已恢复「${snip.title}」`);
    await loadSnippets();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '恢复失败');
  }
}

async function handlePermanentDelete(snip: SnippetItem) {
  const ok = await confirmDialog({
    title: '彻底删除片段',
    message: `确定彻底删除「${snip.title}」吗？此操作不可恢复。`,
    confirmText: '彻底删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await snippetsApi.permanentDelete(snip.id);
    trashItems.value = trashItems.value.filter((i) => i.id !== snip.id);
    trashCount.value = trashItems.value.length;
    toast.success('已彻底删除');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

async function handleEmptyTrash() {
  if (!trashItems.value.length) return;
  const ok = await confirmDialog({
    title: '清空片段回收站',
    message: `确定彻底清空回收站中的全部 ${trashItems.value.length} 个片段吗？此操作不可恢复。`,
    confirmText: '确认清空',
    destructive: true,
  });
  if (!ok) return;
  try {
    await snippetsApi.emptyTrash();
    trashItems.value = [];
    trashCount.value = 0;
    toast.success('片段回收站已清空');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '清空失败');
  }
}

// ==================== Nexterm 订阅源配置 ====================

async function openNextermModal() {
  showNextermDialog.value = true;
  loadingNexterm.value = true;
  try {
    const { data } = await snippetsApi.getNextermSettings();
    nextermCfg.value = data;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载 Nexterm 配置失败');
  } finally {
    loadingNexterm.value = false;
  }
}

async function toggleNextermEnabled(val: boolean) {
  savingNexterm.value = true;
  try {
    const { data } = await snippetsApi.saveNextermSettings({ enabled: val });
    if (nextermCfg.value) {
      nextermCfg.value.enabled = data.enabled;
      nextermCfg.value.token = data.token;
      nextermCfg.value.sourcePath = data.sourcePath;
    }
    toast.success(val ? '已开启 Nexterm 脚本订阅源' : '已关闭 Nexterm 脚本订阅源');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新失败');
  } finally {
    savingNexterm.value = false;
  }
}

async function resetNextermToken() {
  const ok = await confirmDialog({
    title: '重置 Nexterm 订阅令牌',
    message: '重置后旧的订阅链接将立即失效，需要在 Nexterm「Settings → Sources」更新为新地址。是否继续？',
    confirmText: '确认重置',
    destructive: true,
  });
  if (!ok) return;
  savingNexterm.value = true;
  try {
    const { data } = await snippetsApi.saveNextermSettings({ resetToken: true });
    if (nextermCfg.value) {
      nextermCfg.value.token = data.token;
      nextermCfg.value.sourcePath = data.sourcePath;
    }
    toast.success('已生成新的 Nexterm 订阅令牌');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '重置失败');
  } finally {
    savingNexterm.value = false;
  }
}

function setCategoryFilter(cat: SnippetCategoryFilter) {
  categoryFilter.value = cat;
  emitState();
}

function setNextermFilter(nf: SnippetNextermFilter) {
  nextermFilter.value = nf;
  emitState();
}

defineExpose({
  reload: loadSnippets,
  openCreate,
  openNextermModal,
  openTrashModal,
  setCategoryFilter,
  setNextermFilter,
  setSearchQuery: (q: string) => {
    searchQuery.value = q;
  },
});

onMounted(() => {
  loadSnippets();
});
</script>

<template>
  <div class="flex-1 flex flex-col min-h-screen min-h-dvh w-full min-w-0 max-w-full overflow-x-hidden bg-[#f8f9fa] dark:bg-background text-foreground">
    <!-- 统一极简顶栏（无硬分割线，风格与图床/笔记/待办/闪传完全对齐） -->
    <header
      class="px-4 sm:px-6 flex items-center justify-between gap-2 shrink-0 sticky top-0 z-10 w-full min-w-0 max-w-full bg-[#f8f9fa]/90 dark:bg-background/90 backdrop-blur-xs"
      style="min-height: calc(3rem + env(safe-area-inset-top, 0px)); padding-top: env(safe-area-inset-top, 0px);"
    >
      <div class="flex items-center gap-2 min-w-0">
        <h1 class="text-sm font-semibold tracking-tight text-foreground m-0 truncate">{{ currentViewTitle }}</h1>
        <span class="text-[0.6875rem] font-mono text-muted-foreground">({{ filteredSnippets.length }})</span>
      </div>

      <div class="flex items-center gap-1 shrink-0">
        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              size="icon"
              variant="ghost"
              class="size-8 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer relative shrink-0"
              @click="openTrashModal"
            >
              <Recycle class="size-4" />
              <span
                v-if="trashCount > 0"
                class="absolute top-1 right-1 size-1.5 rounded-full bg-primary"
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{{ siteStore.trashRetentionDays }} 天片段回收站</TooltipContent>
        </Tooltip>
      </div>
    </header>

    <!-- 移动端快捷搜索与分类胶囊 -->
    <div class="sm:hidden px-4 pb-2 space-y-2">
      <div class="relative flex items-center">
        <Search class="size-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" />
        <input
          v-model="searchQuery"
          type="text"
          placeholder="搜索片段..."
          class="h-8 w-full pl-8 pr-7 rounded-lg border border-border/60 bg-card text-xs outline-none"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="absolute right-2 text-muted-foreground hover:text-foreground cursor-pointer"
          @click="searchQuery = ''"
        >
          <X class="size-3" />
        </button>
      </div>
      <div class="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
        <button
          v-for="tab in ([
            { key: 'all', label: '全部' },
            { key: 'command', label: '脚本与命令' },
            { key: 'code', label: '代码与配置' },
            { key: 'prompt', label: 'AI 提示词' },
          ] as const)"
          :key="tab.key"
          type="button"
          class="h-7 px-3 rounded-full text-xs whitespace-nowrap transition-colors cursor-pointer"
          :class="
            categoryFilter === tab.key && nextermFilter === 'all'
              ? 'bg-primary text-primary-foreground font-medium'
              : 'bg-muted/70 text-muted-foreground'
          "
          @click="nextermFilter = 'all'; setCategoryFilter(tab.key)"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <!-- 主内容极简卡片网格（点击卡片查看详情/填空，悬停一键复制/编辑/删除） -->
    <main class="flex-1 px-4 sm:px-6 pt-2 pb-10 w-full min-w-0">
      <div v-if="loading && !snippets.length" class="py-24 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 class="size-5 animate-spin text-primary" />
        <span>加载中...</span>
      </div>

      <div
        v-else-if="filteredSnippets.length === 0"
        class="py-24 flex flex-col items-center justify-center text-center space-y-2 text-muted-foreground"
      >
        <Terminal class="size-9 stroke-[1.5] text-muted-foreground/40" />
        <p class="text-xs font-medium text-foreground/80 m-0">暂无片段</p>
        <p class="text-[0.6875rem] text-muted-foreground m-0">点击侧边栏「+」新建脚本或代码片段</p>
      </div>

      <div v-else class="grid grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(21rem,1fr))] gap-3 sm:gap-3.5">
        <article
          v-for="item in filteredSnippets"
          :key="item.id"
          class="group rounded-xl border border-border/60 bg-card hover:border-border hover:shadow-xs transition-[border-color,box-shadow] duration-150 p-3.5 flex flex-col gap-2.5 cursor-pointer min-w-0"
          @click="openDetail(item)"
        >
          <!-- 标题与快捷图标操作 -->
          <div class="flex items-center justify-between gap-2 min-w-0">
            <div class="flex items-center gap-1.5 min-w-0 flex-1">
              <Pin v-if="item.is_pinned" class="size-3 text-primary shrink-0" />
              <h3 class="text-[0.8125rem] font-semibold text-foreground truncate m-0">{{ item.title }}</h3>
            </div>
            <div
              class="flex items-center gap-0.5 shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
              @click.stop
            >
              <Button
                size="icon"
                variant="ghost"
                class="size-7 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
                title="复制"
                @click="quickCopySnippet(item)"
              >
                <Check v-if="copiedId === item.id" class="size-3.5 text-emerald-500" />
                <Copy v-else class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-7 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
                title="编辑"
                @click="openEdit(item)"
              >
                <Pencil class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-7 rounded-md text-muted-foreground hover:text-destructive cursor-pointer"
                title="移入回收站"
                @click="handleDelete(item)"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </div>
          </div>

          <!-- 精简 3 行代码预览 -->
          <pre class="flex-1 text-[0.71875rem] font-mono text-muted-foreground bg-muted/45 rounded-lg px-2.5 py-2 line-clamp-3 overflow-hidden m-0 whitespace-pre-wrap break-all leading-relaxed">{{ item.content }}</pre>

          <!-- 极简底栏元信息（无堆叠彩色徽章噪音） -->
          <div class="flex items-center justify-between gap-2 text-[0.6875rem] text-muted-foreground/80 min-w-0">
            <div class="flex items-center gap-1.5 min-w-0 truncate">
              <span class="font-mono shrink-0">{{ item.language }}</span>
              <span v-if="item.description" class="truncate opacity-80">· {{ item.description }}</span>
              <template v-else-if="item.tags?.length">
                <span v-for="tag in item.tags.slice(0, 2)" :key="tag" class="truncate opacity-80">#{{ tag }}</span>
              </template>
            </div>
            <span
              v-if="item.nexterm_effective_kind"
              class="text-[0.625rem] text-emerald-600 dark:text-emerald-400 shrink-0"
            >
              Nexterm
            </span>
          </div>
        </article>
      </div>
    </main>

    <!-- 片段详情与参数填空复制弹窗（点击卡片打开，清爽聚焦） -->
    <Dialog :open="showDetailDialog && !!activeSnippet" @update:open="showDetailDialog = $event">
      <DialogContent v-if="activeSnippet" class="w-[calc(100%-2rem)] max-w-2xl max-h-[88vh] flex flex-col">
        <DialogHeader class="shrink-0 pr-8">
          <DialogTitle class="text-sm font-semibold flex items-center gap-2 min-w-0">
            <Pin v-if="activeSnippet.is_pinned" class="size-3.5 text-primary shrink-0" />
            <span class="truncate">{{ activeSnippet.title }}</span>
          </DialogTitle>
          <DialogDescription class="sr-only">查看片段内容与参数填充</DialogDescription>
          <div class="flex items-center gap-2 flex-wrap text-[0.6875rem] text-muted-foreground pt-0.5">
            <span>{{ getCategoryLabel(activeSnippet.category) }}</span>
            <span>·</span>
            <span class="font-mono">{{ activeSnippet.language }}</span>
            <template v-if="activeSnippet.os_filter">
              <span>·</span>
              <span>{{ activeSnippet.os_filter }}</span>
            </template>
            <template v-for="t in activeSnippet.tags || []" :key="t">
              <span>#{{ t }}</span>
            </template>
          </div>
        </DialogHeader>

        <div class="flex-1 overflow-y-auto space-y-3 py-1 px-1 min-h-0">
          <p v-if="activeSnippet.description" class="text-xs text-muted-foreground m-0">
            {{ activeSnippet.description }}
          </p>

          <!-- 参数填空（仅含 {{变量}} 时展示） -->
          <div v-if="activeParams.length > 0" class="rounded-lg border border-border/70 bg-muted/30 p-3 space-y-2.5">
            <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Sliders class="size-3.5 text-primary" />
              <span>参数填空</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div v-for="p in activeParams" :key="p.key" class="space-y-1">
                <label class="block text-[0.6875rem] font-mono text-muted-foreground">{{ p.key }}</label>
                <Input
                  v-model="varValues[p.key]"
                  :placeholder="p.defaultVal ? `默认：${p.defaultVal}` : `输入 ${p.key}`"
                  class="h-8 text-xs font-mono bg-background"
                />
              </div>
            </div>
          </div>

          <pre class="rounded-lg border border-border/60 bg-muted/40 p-3.5 text-xs font-mono leading-relaxed overflow-auto max-h-[50vh] whitespace-pre-wrap break-all m-0 text-foreground">{{ renderedActiveContent }}</pre>
        </div>

        <DialogFooter class="shrink-0 flex items-center justify-between sm:justify-between gap-2 pt-2">
          <div class="flex items-center gap-1">
            <Button
              size="icon"
              variant="ghost"
              class="size-8 cursor-pointer"
              :title="activeSnippet.is_pinned ? '取消置顶' : '置顶'"
              @click="togglePin(activeSnippet)"
            >
              <Pin class="size-3.5" :class="activeSnippet.is_pinned ? 'text-primary' : 'text-muted-foreground'" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              class="size-8 cursor-pointer text-muted-foreground hover:text-foreground"
              title="编辑"
              @click="showDetailDialog = false; openEdit(activeSnippet)"
            >
              <Pencil class="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              class="size-8 cursor-pointer text-muted-foreground hover:text-destructive"
              title="移入回收站"
              @click="handleDelete(activeSnippet)"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </div>

          <div class="flex items-center gap-1.5">
            <Button
              v-if="activeParams.length > 0"
              size="sm"
              variant="outline"
              class="h-8 text-xs cursor-pointer"
              @click="copyText(activeSnippet.content, '原模板', 'raw')"
            >
              复制模板
            </Button>
            <Button
              size="sm"
              class="h-8 text-xs gap-1.5 cursor-pointer"
              @click="copyText(renderedActiveContent, '内容', 'rendered')"
            >
              <Check v-if="copiedId === 'rendered'" class="size-3.5" />
              <Copy v-else class="size-3.5" />
              <span>一键复制</span>
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 新建 / 编辑片段弹窗（清爽直观 + 内置 AI 脚本助手） -->
    <Dialog :open="showEditor" @update:open="showEditor = $event">
      <DialogContent class="w-[calc(100%-2rem)] max-w-2xl max-h-[90vh] flex flex-col">
        <DialogHeader class="shrink-0">
          <DialogTitle class="text-sm">{{ editingId ? '编辑片段 / 脚本' : '新建片段 / 脚本' }}</DialogTitle>
          <DialogDescription class="sr-only">编辑片段标题、分类与脚本内容</DialogDescription>
        </DialogHeader>

        <div class="flex-1 overflow-y-auto space-y-3 py-2 text-xs px-1">
          <!-- 核心必填行 -->
          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div class="sm:col-span-6 space-y-1">
              <label class="font-medium text-foreground">标题 <span class="text-destructive">*</span></label>
              <Input v-model="editorForm.title" placeholder="例如：每日备份 MySQL 并保留 7 天" class="h-8 text-xs" />
            </div>
            <div class="sm:col-span-3 space-y-1">
              <label class="font-medium text-foreground">分类</label>
              <Select :model-value="editorForm.category" @update:model-value="editorForm.category = $event as any">
                <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="c in CATEGORY_OPTIONS" :key="c.value" :value="c.value">{{ c.label }}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="sm:col-span-3 space-y-1">
              <label class="font-medium text-foreground">语言</label>
              <Select :model-value="editorForm.language" @update:model-value="editorForm.language = String($event)">
                <SelectTrigger class="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="l in LANGUAGE_OPTIONS" :key="l" :value="l">{{ l }}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <!-- 内置 AI 脚本助手条（小白一键上手） -->
          <div class="rounded-lg border border-primary/25 bg-primary/5 p-3 space-y-2">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="font-medium text-foreground inline-flex items-center gap-1.5">
                <Sparkles class="size-3.5 text-primary" />
                <span>AI 脚本助手</span>
              </span>
              <span class="text-[0.6875rem] text-muted-foreground">不知道怎么写？用大白话描述需求，点「AI 生成」自动填好全部字段</span>
            </div>
            <div class="flex flex-col sm:flex-row gap-1.5">
              <Input
                v-model="aiPrompt"
                placeholder="例如：帮我写一个检测端口占用并支持传入端口号的脚本..."
                class="h-8 text-xs bg-background flex-1"
                :disabled="Boolean(aiLoadingMode)"
                @keydown.enter.prevent="runAiAssist(editorForm.content.trim() ? 'optimize' : 'generate')"
              />
              <div class="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  class="h-8 px-2.5 text-xs gap-1 cursor-pointer"
                  :disabled="Boolean(aiLoadingMode)"
                  @click="runAiAssist('generate')"
                >
                  <Loader2 v-if="aiLoadingMode === 'generate'" class="size-3 animate-spin" />
                  <Sparkles v-else class="size-3" />
                  <span>AI 生成</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  class="h-8 px-2.5 text-xs gap-1 bg-background cursor-pointer"
                  title="给已有脚本补全错误处理、注释和变量参数"
                  :disabled="Boolean(aiLoadingMode) || (!editorForm.content.trim() && !aiPrompt.trim())"
                  @click="runAiAssist('optimize')"
                >
                  <Loader2 v-if="aiLoadingMode === 'optimize'" class="size-3 animate-spin" />
                  <Wand2 v-else class="size-3" />
                  <span>AI 优化</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  class="h-8 px-2.5 text-xs gap-1 bg-background cursor-pointer"
                  title="自动添加 @NEXTERM:STEP / @NEXTERM:INPUT 交互指令"
                  :disabled="Boolean(aiLoadingMode) || (!editorForm.content.trim() && !aiPrompt.trim())"
                  @click="runAiAssist('nexterm')"
                >
                  <Loader2 v-if="aiLoadingMode === 'nexterm'" class="size-3 animate-spin" />
                  <span>转 Nexterm</span>
                </Button>
              </div>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap text-[0.6875rem]">
              <span class="text-muted-foreground">试试示例：</span>
              <button
                v-for="ex in AI_QUICK_EXAMPLES"
                :key="ex.label"
                type="button"
                class="px-2 py-0.5 rounded-full border border-border/80 bg-background hover:bg-muted text-[0.6875rem] text-foreground cursor-pointer transition-colors"
                :disabled="Boolean(aiLoadingMode)"
                @click="aiPrompt = ex.prompt"
              >
                {{ ex.label }}
              </button>
            </div>
          </div>

          <!-- 内容编辑区 -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between flex-wrap gap-1.5">
              <div class="flex items-center gap-2">
                <label class="font-medium text-foreground">脚本 / 命令内容 <span class="text-destructive">*</span></label>
                <span class="text-[0.6875rem] text-muted-foreground hidden sm:inline">用 <code class="px-1 rounded bg-muted">&#123;&#123;变量名:默认值&#125;&#125;</code> 可生成复制前填空框</span>
              </div>
              <div class="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  class="px-1.5 py-0.5 rounded border border-border bg-muted/40 hover:bg-muted text-[0.625rem] font-mono cursor-pointer"
                  title="插入动态变量占位符，使用时会自动出现填空表单"
                  @click="insertDirectiveTemplate('{{host:127.0.0.1}}')"
                >
                  + 插入变量
                </button>
                <button
                  type="button"
                  class="px-1.5 py-0.5 rounded border border-border bg-muted/40 hover:bg-muted text-[0.625rem] font-mono cursor-pointer"
                  title="Nexterm 脚本步骤提示"
                  @click="insertDirectiveTemplate('@NEXTERM:STEP &quot;执行步骤&quot;')"
                >
                  + Nexterm 步骤
                </button>
                <button
                  type="button"
                  class="px-1.5 py-0.5 rounded border border-border bg-muted/40 hover:bg-muted text-[0.625rem] font-mono cursor-pointer"
                  title="Nexterm 运行前交互输入框"
                  @click="insertDirectiveTemplate('@NEXTERM:INPUT TARGET &quot;输入参数&quot; &quot;默认值&quot;')"
                >
                  + Nexterm 输入框
                </button>
              </div>
            </div>
            <Textarea
              v-model="editorForm.content"
              rows="9"
              placeholder="直接粘贴你的命令、Shell 脚本、SQL 或 AI 提示词；例如：ssh root@{{服务器IP:192.168.1.1}} -p {{端口:22}}"
              class="font-mono text-xs leading-relaxed"
            />
          </div>

          <!-- 默认展开的常用属性区（说明清晰，可随时收起） -->
          <div class="rounded-lg border border-border/70 bg-muted/20">
            <button
              type="button"
              class="w-full px-3 py-2 flex items-center justify-between text-xs font-medium text-foreground hover:bg-muted/30 cursor-pointer"
              @click="showMoreOptions = !showMoreOptions"
            >
              <span>更多选项（用途说明、标签、Nexterm 同步、置顶）</span>
              <ChevronDown class="size-3.5 text-muted-foreground transition-transform" :class="{ 'rotate-180': showMoreOptions }" />
            </button>
            <div v-if="showMoreOptions" class="px-3 pb-3 pt-2 space-y-2.5 border-t border-border/60">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div class="space-y-1">
                  <label class="text-foreground font-medium">简短描述 <span class="text-muted-foreground font-normal">(选填)</span></label>
                  <Input v-model="editorForm.description" placeholder="一句话记录用途，方便以后查找" class="h-8 text-xs bg-background" />
                </div>
                <div class="space-y-1">
                  <label class="text-foreground font-medium">标签 <span class="text-muted-foreground font-normal">(逗号或空格分隔)</span></label>
                  <Input v-model="editorForm.tagsText" placeholder="例如：docker, linux, 备份" class="h-8 text-xs bg-background" />
                </div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div class="space-y-1">
                  <label class="text-foreground font-medium">Nexterm 同步方式</label>
                  <Select :model-value="editorForm.nexterm_type" @update:model-value="editorForm.nexterm_type = $event as any">
                    <SelectTrigger class="h-8 text-xs bg-background"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">自动识别（推荐：单行→片段，多行→脚本）</SelectItem>
                      <SelectItem value="snippet">作为 Nexterm 快捷命令 (.snippet)</SelectItem>
                      <SelectItem value="script">作为 Nexterm 运维脚本 (.sh/.ps1)</SelectItem>
                      <SelectItem value="none">仅本地保存，不同步至 Nexterm</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div class="space-y-1">
                  <label class="text-foreground font-medium">适用系统 <span class="text-muted-foreground font-normal">(可选，用于 @os)</span></label>
                  <Input v-model="editorForm.os_filter" placeholder="例如：Ubuntu, Debian, CentOS" class="h-8 text-xs bg-background" />
                </div>
              </div>
              <div class="flex items-center justify-between pt-0.5">
                <span class="text-muted-foreground">置顶显示在片段列表最上方</span>
                <Switch :checked="editorForm.is_pinned" @update:checked="editorForm.is_pinned = $event" />
              </div>
            </div>
          </div>
        </div>

        <DialogFooter class="shrink-0">
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showEditor = false">取消</Button>
          <Button size="sm" class="h-8 text-xs cursor-pointer" :disabled="saving" @click="handleSaveSnippet">
            <Loader2 v-if="saving" class="size-3.5 animate-spin mr-1" />
            <span>保存</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 片段回收站弹窗 -->
    <Dialog :open="showTrashDialog" @update:open="showTrashDialog = $event">
      <DialogContent class="w-[calc(100%-2rem)] max-w-2xl max-h-[82vh] flex flex-col">
        <DialogHeader class="shrink-0">
          <DialogTitle class="flex items-center gap-2 text-sm">
            <Recycle class="size-4 text-primary" />
            <span>片段回收站（保留 {{ trashRetentionDays }} 天）</span>
            <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 font-mono">{{ trashItems.length }}</Badge>
          </DialogTitle>
          <DialogDescription class="sr-only">
            已删除的片段保留 {{ trashRetentionDays }} 天，可随时恢复或彻底删除
          </DialogDescription>
        </DialogHeader>

        <div class="flex-1 overflow-y-auto py-2 px-1 space-y-2 min-h-[180px]">
          <div v-if="loadingTrash" class="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 class="size-4 animate-spin text-primary" />
            <span>加载中...</span>
          </div>

          <div v-else-if="trashItems.length === 0" class="py-12 text-center text-xs text-muted-foreground">
            回收站为空
          </div>

          <div
            v-for="item in trashItems"
            :key="item.id"
            class="rounded-lg border border-border/80 bg-card p-3 flex items-start justify-between gap-3"
          >
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-xs font-medium text-foreground truncate">{{ item.title }}</span>
                <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5">{{ getCategoryLabel(item.category) }}</Badge>
                <span v-if="item.deleted_at" class="text-[0.625rem] text-muted-foreground">
                  删除于 {{ formatDateTime(item.deleted_at) }}
                </span>
              </div>
              <pre class="text-[0.6875rem] font-mono text-muted-foreground bg-muted/40 rounded px-2 py-1 line-clamp-2 overflow-hidden m-0 whitespace-pre-wrap break-all">{{ item.content }}</pre>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <Button size="sm" variant="outline" class="h-7 px-2 text-xs gap-1 cursor-pointer" @click="handleRestoreTrash(item)">
                <RotateCcw class="size-3" />
                <span>恢复</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive cursor-pointer"
                title="彻底删除"
                @click="handlePermanentDelete(item)"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <DialogFooter class="shrink-0 flex items-center justify-between sm:justify-between gap-2">
          <Button
            v-if="trashItems.length > 0"
            size="sm"
            variant="destructive"
            class="h-8 text-xs cursor-pointer"
            @click="handleEmptyTrash"
          >
            清空回收站
          </Button>
          <span v-else />
          <Button size="sm" variant="secondary" class="h-8 text-xs cursor-pointer" @click="showTrashDialog = false">关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- Nexterm 订阅源接入弹窗（单向清晰：让 Nexterm 同步本库） -->
    <Dialog :open="showNextermDialog" @update:open="showNextermDialog = $event">
      <DialogContent class="w-[calc(100%-2rem)] max-w-lg">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2 text-sm">
            <Link2 class="size-4 text-primary" />
            <span>在 Nexterm 中接入本片段库</span>
          </DialogTitle>
          <DialogDescription class="sr-only">
            配置 Nexterm Custom Sources 订阅源地址
          </DialogDescription>
        </DialogHeader>

        <div v-if="loadingNexterm" class="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 class="size-4 animate-spin text-primary" />
          <span>正在加载配置...</span>
        </div>

        <div v-else-if="nextermCfg" class="space-y-3 py-1 text-xs">
          <div class="rounded-lg border border-border/80 bg-muted/20 p-3.5 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div>
                <div class="font-semibold text-foreground flex items-center gap-1.5">
                  <span>启用 Nexterm 订阅源</span>
                  <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 font-mono">
                    {{ nextermCfg.scriptCount }} 脚本 · {{ nextermCfg.snippetCount }} 片段
                  </Badge>
                </div>
                <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
                  在 Nexterm「Settings → Sources → Add」粘贴下方地址即可自动同步。
                </p>
              </div>
              <Switch
                :checked="nextermCfg.enabled"
                :disabled="savingNexterm"
                @update:checked="toggleNextermEnabled"
              />
            </div>

            <div class="flex items-center gap-1.5">
              <Input :model-value="nextermFullSourceUrl" readonly class="h-8 text-[0.6875rem] font-mono bg-background flex-1" />
              <Button
                size="sm"
                variant="outline"
                class="h-8 px-2.5 text-xs gap-1 shrink-0 cursor-pointer"
                @click="copyText(nextermFullSourceUrl, 'Nexterm 订阅源地址')"
              >
                <Copy class="size-3.5" />
                <span>复制</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="h-8 w-8 p-0 shrink-0 cursor-pointer"
                title="重置订阅令牌"
                :disabled="savingNexterm"
                @click="resetNextermToken"
              >
                <RefreshCw class="size-3.5" />
              </Button>
            </div>

            <p class="text-[0.6875rem] text-muted-foreground m-0 leading-relaxed">
              若 Nexterm 与 ZenLink 同处内网部署，请在 Nexterm 环境变量配置 <code class="px-1 rounded bg-muted">SOURCES_ALLOWED_HOSTS</code> 放行 ZenLink 主机名。
            </p>
          </div>

          <a
            href="https://github.com/gnmyt/Nexterm/blob/main/docs/customsource.md"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground hover:text-foreground underline"
          >
            <ExternalLink class="size-3" />
            <span>Nexterm Custom Sources 文档</span>
          </a>
        </div>

        <DialogFooter>
          <Button size="sm" variant="secondary" class="h-8 text-xs cursor-pointer" @click="showNextermDialog = false">关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
