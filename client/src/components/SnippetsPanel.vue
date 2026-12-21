<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { snippetsApi, type SnippetItem, type NextermSourceSettings } from '@/api';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  Terminal,
  Copy,
  Check,
  Pin,
  Pencil,
  Trash2,
  RotateCcw,
  Loader2,
  Sliders,
  Link2,
  RefreshCw,
  Code2,
  Sparkles,
  Wand2,
  ExternalLink,
  Search,
  X,
  Plus,
  Tag,
  Recycle,
  ChevronLeft,
} from 'lucide-vue-next';

export type SnippetCategoryFilter = 'all' | SnippetItem['category'];
export type SnippetNextermFilter = 'all' | 'script' | 'snippet';

const siteStore = useSiteStore();

defineProps<{
  active?: boolean;
}>();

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

const CATEGORY_OPTIONS: Array<{ value: 'command' | 'code' | 'prompt'; label: string; shortLabel: string; icon: any }> = [
  { value: 'command', label: '脚本与命令', shortLabel: '命令', icon: Terminal },
  { value: 'code', label: '代码与配置', shortLabel: '代码', icon: Code2 },
  { value: 'prompt', label: 'AI 提示词', shortLabel: '提示词', icon: Sparkles },
];

const STARTER_TEMPLATES: Array<{
  title: string;
  category: 'command' | 'code' | 'prompt';
  language: string;
  description: string;
  tags: string;
  content: string;
}> = [
  {
    title: '清理 Docker 冗余资源',
    category: 'command',
    language: 'bash',
    description: '安全清理悬空镜像、停止容器与构建缓存',
    tags: 'docker, linux, 运维',
    content: '#!/usr/bin/env bash\nset -e\ndocker system df\ndocker system prune -f --filter "until={{hours:72}}h"\ndocker system df',
  },
  {
    title: 'SSH 本地端口转发隧道',
    category: 'command',
    language: 'bash',
    description: '将远程内网服务安全映射到本地端口',
    tags: 'ssh, network',
    content: 'ssh -N -L {{local_port:8080}}:127.0.0.1:{{remote_port:3000}} {{user:root}}@{{host:192.168.1.10}}',
  },
  {
    title: 'Nginx HTTPS 反向代理模板',
    category: 'code',
    language: 'nginx',
    description: '支持 WebSocket 与真实 IP 透传的站点配置',
    tags: 'nginx, proxy',
    content:
      'server {\n  listen 443 ssl http2;\n  server_name {{domain:app.example.com}};\n\n  location / {\n    proxy_pass http://127.0.0.1:{{port:3000}};\n    proxy_set_header Host $host;\n    proxy_set_header X-Real-IP $remote_addr;\n    proxy_set_header Upgrade $http_upgrade;\n    proxy_set_header Connection "upgrade";\n  }\n}',
  },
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
const selectedTag = ref('');
const selectedId = ref<string | null>(null);
const mobileViewingDetail = ref(false);
const showAdvancedMeta = ref(false);
const copiedId = ref('');

// 参数动态填充状态
const varValues = reactive<Record<string, string>>({});

// 新建 / 编辑状态（直接在右侧工作区展开）
const showEditor = ref(false);
const showAiAssistBar = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);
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

// 回收站状态
const showTrashDialog = ref(false);
const loadingTrash = ref(false);
const trashItems = ref<SnippetItem[]>([]);
const trashRetentionDays = ref(siteStore.trashRetentionDays || 30);

// Nexterm 订阅源弹窗（由窗口右上角齿轮触发）
const showNextermDialog = ref(false);
const loadingNexterm = ref(false);
const savingNexterm = ref(false);
const nextermCfg = ref<NextermSourceSettings | null>(null);

const nextermFullSourceUrl = computed(() => {
  if (!nextermCfg.value?.sourcePath) return '';
  if (typeof window === 'undefined') return nextermCfg.value.sourcePath;
  return `${window.location.origin}${nextermCfg.value.sourcePath}`;
});

const CATEGORY_LABEL_MAP = new Map<string, string>(
  CATEGORY_OPTIONS.map((c) => [c.value, c.label])
);

function getCategoryLabel(cat: SnippetItem['category']): string {
  const norm = normalizeDisplayCategory(cat);
  return CATEGORY_LABEL_MAP.get(norm) || '代码与配置';
}

function getLangDotClass(lang: string): string {
  const l = (lang || '').toLowerCase();
  if (['bash', 'sh', 'zsh', 'powershell', 'cmd'].includes(l)) return 'bg-emerald-500';
  if (['python', 'javascript', 'typescript'].includes(l)) return 'bg-sky-500';
  if (['sql', 'yaml', 'json', 'dockerfile', 'nginx'].includes(l)) return 'bg-amber-500';
  if (l === 'markdown') return 'bg-violet-500';
  return 'bg-slate-400';
}

interface ParsedParam {
  key: string;
  defaultVal: string;
}

const SNIPPET_PARAM_RE = /\{\{\s*([a-zA-Z0-9_\u4e00-\u9fa5.-]+)(?::([^}]*))?\s*\}\}/g;
const SNIPPET_DATE_FMT = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function extractParams(content: string): ParsedParam[] {
  SNIPPET_PARAM_RE.lastIndex = 0;
  const seen = new Set<string>();
  const out: ParsedParam[] = [];
  let m: RegExpExecArray | null;
  while ((m = SNIPPET_PARAM_RE.exec(content)) !== null) {
    const key = m[1];
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ key, defaultVal: (m[2] ?? '').trim() });
    }
  }
  return out;
}

function renderWithParams(content: string, vals: Record<string, string>): string {
  SNIPPET_PARAM_RE.lastIndex = 0;
  return content.replace(SNIPPET_PARAM_RE, (_all, key, defVal) => {
    const v = vals[key];
    if (v !== undefined && v !== '') return v;
    return (defVal ?? '').trim() || `{{${key}}}`;
  });
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return SNIPPET_DATE_FMT.format(d);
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

const availableTags = computed(() => {
  const counts = new Map<string, number>();
  for (const s of snippets.value) {
    for (const t of s.tags || []) {
      const clean = t.trim();
      if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }));
});

const filteredSnippets = computed(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  return snippets.value.filter((s) => {
    if (categoryFilter.value !== 'all' && normalizeDisplayCategory(s.category) !== normalizeDisplayCategory(categoryFilter.value)) {
      return false;
    }
    if (nextermFilter.value !== 'all' && s.nexterm_effective_kind !== nextermFilter.value) return false;
    if (selectedTag.value && !(s.tags || []).includes(selectedTag.value)) return false;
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

const activeSnippet = computed(() => {
  if (!selectedId.value) return null;
  return snippets.value.find((s) => s.id === selectedId.value) || null;
});

const activeParams = computed(() => (activeSnippet.value ? extractParams(activeSnippet.value.content) : []));
const renderedActiveContent = computed(() =>
  activeSnippet.value ? renderWithParams(activeSnippet.value.content, varValues) : ''
);
const renderedActiveLines = computed(() =>
  renderedActiveContent.value ? renderedActiveContent.value.split(/\r?\n/) : []
);

watch(activeSnippet, (snip) => {
  for (const k of Object.keys(varValues)) delete varValues[k];
  if (!snip) return;
  for (const p of extractParams(snip.content)) {
    varValues[p.key] = p.defaultVal;
  }
});

// 桌面端自动选中第一条，避免右侧工作区空白
watch(
  filteredSnippets,
  (list) => {
    if (showEditor.value) return;
    if (list.length === 0) {
      selectedId.value = null;
      return;
    }
    if (!selectedId.value || !list.some((s) => s.id === selectedId.value)) {
      selectedId.value = list[0].id;
    }
  },
  { immediate: true }
);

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

function openCreate(starter?: (typeof STARTER_TEMPLATES)[number]) {
  editingId.value = null;
  editorForm.title = starter?.title || '';
  editorForm.category = starter
    ? starter.category
    : categoryFilter.value !== 'all'
      ? normalizeDisplayCategory(categoryFilter.value)
      : 'command';
  editorForm.language = starter
    ? starter.language
    : editorForm.category === 'prompt'
      ? 'markdown'
      : editorForm.category === 'code'
        ? 'yaml'
        : 'bash';
  editorForm.description = starter?.description || '';
  editorForm.content = starter?.content || '';
  editorForm.tagsText = starter?.tags || '';
  editorForm.is_pinned = false;
  editorForm.nexterm_type = 'auto';
  editorForm.os_filter = '';
  aiPrompt.value = '';
  showAiAssistBar.value = false;
  showAdvancedMeta.value = false;
  showTrashDialog.value = false;
  showEditor.value = true;
  mobileViewingDetail.value = true;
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
  showAiAssistBar.value = false;
  showAdvancedMeta.value = Boolean((snip.nexterm_type && snip.nexterm_type !== 'auto') || snip.os_filter);
  showTrashDialog.value = false;
  showEditor.value = true;
  mobileViewingDetail.value = true;
}

function selectSnippet(item: SnippetItem) {
  showEditor.value = false;
  showTrashDialog.value = false;
  selectedId.value = item.id;
  mobileViewingDetail.value = true;
}

function quickCopySnippet(item: SnippetItem) {
  const params = extractParams(item.content);
  const hasRequiredEmpty = params.some((p) => !p.defaultVal);
  if (hasRequiredEmpty) {
    selectSnippet(item);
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
      selectedId.value = editingId.value;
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
      mobileViewingDetail.value = false;
    }
    toast.success('已移入回收站');
    await loadSnippets();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

async function openTrashModal() {
  showEditor.value = false;
  showTrashDialog.value = !showTrashDialog.value;
  if (!showTrashDialog.value) return;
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
  if (!nextermCfg.value) return;
  savingNexterm.value = true;
  try {
    const { data } = await snippetsApi.saveNextermSettings({ enabled: val });
    nextermCfg.value.enabled = data.enabled;
    nextermCfg.value.sourcePath = data.sourcePath;
    toast.success(val ? '已启用 Nexterm 订阅源' : '已关闭 Nexterm 订阅源');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存失败');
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

function countTemplateVars(content: string): number {
  return extractParams(content || '').length;
}

function resetActiveParams() {
  for (const k of Object.keys(varValues)) delete varValues[k];
  for (const p of activeParams.value) varValues[p.key] = p.defaultVal || '';
  toast.success('已重置参数为默认值');
}

function setCategoryFilter(cat: SnippetCategoryFilter) {
  showTrashDialog.value = false;
  showEditor.value = false;
  categoryFilter.value = cat;
  emitState();
}

function setNextermFilter(nf: SnippetNextermFilter) {
  nextermFilter.value = nf;
  emitState();
}

function handleSettingsToggle(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string }>).detail;
  if (detail?.viewId === 'snippets') {
    openNextermModal();
  }
}

defineExpose({
  reload: loadSnippets,
  openCreate: () => openCreate(),
  openNextermModal,
  openTrashModal,
  setCategoryFilter,
  setNextermFilter,
  setSearchQuery: (q: string) => {
    showTrashDialog.value = false;
    showEditor.value = false;
    searchQuery.value = q;
  },
});

onMounted(() => {
  loadSnippets();
  window.addEventListener('zenlink:plugin-settings-toggle', handleSettingsToggle);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:plugin-settings-toggle', handleSettingsToggle);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full w-full flex flex-col overflow-hidden bg-transparent text-foreground select-none">
    <!-- Single Frosted-Glass Top Bar (Zero Redundant Left Sidebar / Zero Duplicate Buttons) -->
    <header
      class="px-4 sm:px-6 py-2.5 border-b flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <!-- Left: Category Segmented Pill Bar -->
      <div
        class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] overflow-x-auto scrollbar-none max-w-full shrink-0"
        role="tablist"
        aria-label="代码片段分类"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="!showTrashDialog && categoryFilter === 'all'"
          class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
          :class="
            !showTrashDialog && categoryFilter === 'all'
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="setCategoryFilter('all')"
        >
          <span>全部</span>
          <span class="text-[10.5px] font-mono opacity-65">{{ categoryCounts.all }}</span>
        </button>
        <button
          v-for="c in CATEGORY_OPTIONS"
          :key="c.value"
          type="button"
          role="tab"
          :aria-selected="!showTrashDialog && categoryFilter === c.value"
          class="h-7 px-2.5 sm:px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
          :class="
            !showTrashDialog && categoryFilter === c.value
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="setCategoryFilter(c.value)"
        >
          <component :is="c.icon" class="size-3.5 hidden sm:block shrink-0 opacity-80" />
          <span class="sm:hidden">{{ c.shortLabel }}</span>
          <span class="hidden sm:inline">{{ c.label }}</span>
        </button>
      </div>

      <!-- Right: Search + Single Create Button + Trash -->
      <div class="flex items-center gap-2 w-full sm:w-auto sm:min-w-[240px]">
        <div class="relative flex-1 min-w-0 sm:w-52">
          <Search class="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索片段或标签..."
            aria-label="搜索片段"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/30 select-text"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="absolute right-2.5 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>

        <button
          type="button"
          class="relative size-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          :class="showTrashDialog ? 'bg-primary text-primary-foreground' : 'bg-foreground/[0.06] hover:bg-foreground/[0.12] text-muted-foreground hover:text-foreground'"
          title="回收站"
          aria-label="回收站"
          @click="openTrashModal"
        >
          <Recycle class="size-3.5" />
          <span
            v-if="trashCount > 0 && !showTrashDialog"
            class="absolute -top-0.5 -right-0.5 min-w-3.5 h-3.5 px-1 rounded-full bg-rose-500 text-white text-[9px] font-mono flex items-center justify-center"
          >
            {{ trashCount > 99 ? '99+' : trashCount }}
          </span>
        </button>

        <button
          type="button"
          class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground hover:opacity-92 active:scale-95 text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition-all cursor-pointer shadow-xs"
          @click="openCreate()"
        >
          <Plus class="size-3.5 stroke-[2.4]" />
          <span>新建</span>
        </button>
      </div>
    </header>

    <!-- Main Body -->
    <div class="flex-1 min-h-0 overflow-hidden p-4 sm:p-5 flex flex-col">
      <!-- Trash View -->
      <section
        v-if="showTrashDialog"
        class="flex-1 min-h-0 rounded-3xl border p-5 flex flex-col gap-4 overflow-hidden"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between gap-2 shrink-0 pb-3 border-b" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs inline-flex items-center gap-1 cursor-pointer"
              @click="showTrashDialog = false"
            >
              <ChevronLeft class="size-3.5" />
              <span>返回</span>
            </button>
            <span class="text-sm font-semibold text-foreground">回收站（保留 {{ trashRetentionDays }} 天）</span>
            <span class="text-xs font-mono text-muted-foreground">({{ trashItems.length }})</span>
          </div>
          <Button
            v-if="trashItems.length > 0"
            size="sm"
            variant="ghost"
            class="h-7 px-2.5 text-xs text-destructive hover:text-destructive cursor-pointer rounded-full"
            @click="handleEmptyTrash"
          >
            清空回收站
          </Button>
        </div>

        <div v-if="loadingTrash" class="flex-1 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 class="size-4 animate-spin text-primary" />
          <span>加载中...</span>
        </div>
        <div v-else-if="trashItems.length === 0" class="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
          <Recycle class="size-8 opacity-35" />
          <span>回收站为空</span>
        </div>
        <div v-else class="flex-1 overflow-y-auto scrollbar-none space-y-2.5 pr-0.5">
          <div
            v-for="item in trashItems"
            :key="item.id"
            class="rounded-2xl border p-3.5 bg-foreground/[0.03] flex items-start justify-between gap-3"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xs font-semibold text-foreground truncate">{{ item.title }}</span>
                <Badge variant="secondary" class="text-[10px] h-4 px-1.5">{{ getCategoryLabel(item.category) }}</Badge>
                <span v-if="item.deleted_at" class="text-[10.5px] text-muted-foreground font-mono">
                  {{ formatDateTime(item.deleted_at) }}
                </span>
              </div>
              <pre class="text-[11px] font-mono text-muted-foreground bg-foreground/[0.04] rounded-xl px-2.5 py-1.5 line-clamp-2 overflow-hidden m-0 whitespace-pre-wrap break-all">{{ item.content }}</pre>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button
                type="button"
                class="h-7 px-2.5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs inline-flex items-center gap-1 cursor-pointer"
                @click="handleRestoreTrash(item)"
              >
                <RotateCcw class="size-3" />
                <span>恢复</span>
              </button>
              <button
                type="button"
                class="size-7 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer"
                title="彻底删除"
                @click="handlePermanentDelete(item)"
              >
                <Trash2 class="size-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Master-Detail Split Code Workbench -->
      <div v-else class="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[310px_1fr] xl:grid-cols-[350px_1fr] gap-4">
        <!-- Left Frosted Snippet Stream -->
        <aside
          class="min-h-0 rounded-3xl border p-3.5 flex-col gap-2.5 overflow-hidden"
          :class="mobileViewingDetail ? 'hidden lg:flex' : 'flex flex-1 lg:flex-none'"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <!-- Tag Quick Filter Row (Only when tags exist) -->
          <div v-if="availableTags.length > 0" class="flex items-center gap-1 overflow-x-auto scrollbar-none pb-2 border-b shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <button
              type="button"
              class="h-6 px-2.5 rounded-full text-[11px] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              :class="!selectedTag ? 'bg-foreground text-background font-medium' : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'"
              @click="selectedTag = ''"
            >
              全部标签
            </button>
            <button
              v-for="tag in availableTags"
              :key="tag.name"
              type="button"
              class="h-6 px-2.5 rounded-full text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              :class="selectedTag === tag.name ? 'bg-primary text-primary-foreground font-medium' : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'"
              @click="selectedTag = selectedTag === tag.name ? '' : tag.name"
            >
              <Tag class="size-2.5 opacity-75" />
              <span>{{ tag.name }}</span>
            </button>
          </div>

          <div v-if="loading && !snippets.length" class="flex-1 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 class="size-4 animate-spin text-primary" />
            <span>加载中...</span>
          </div>

          <div v-else-if="filteredSnippets.length === 0" class="flex-1 flex flex-col items-center justify-center text-center gap-3 px-3 text-muted-foreground overflow-y-auto">
            <Terminal class="size-7 opacity-35 shrink-0" />
            <p class="text-xs m-0">{{ searchQuery.trim() || selectedTag ? '未找到匹配片段' : '还没有代码片段' }}</p>
            <button
              v-if="searchQuery.trim() || selectedTag"
              type="button"
              class="text-xs text-primary hover:underline cursor-pointer"
              @click="searchQuery = ''; selectedTag = ''"
            >
              清空筛选
            </button>
            <!-- Mobile Quick Starter Templates -->
            <div v-else class="lg:hidden w-full max-w-xs space-y-2 pt-2 text-left">
              <div class="text-[11px] font-medium text-muted-foreground text-center">或选用常用模板快速体验</div>
              <button
                v-for="tpl in STARTER_TEMPLATES"
                :key="`m-${tpl.title}`"
                type="button"
                class="w-full rounded-2xl border p-3 bg-foreground/[0.03] hover:bg-foreground/[0.07] transition-colors cursor-pointer space-y-1"
                :style="{ borderColor: 'var(--zen-glass-border)' }"
                @click="openCreate(tpl)"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="flex items-center gap-1.5 min-w-0">
                    <span class="size-2 rounded-full shrink-0" :class="getLangDotClass(tpl.language)" />
                    <span class="text-xs font-semibold text-foreground truncate">{{ tpl.title }}</span>
                  </span>
                  <span class="text-[10.5px] font-mono text-primary shrink-0">使用 →</span>
                </div>
                <p class="text-[11px] text-muted-foreground m-0 leading-relaxed whitespace-normal">{{ tpl.description }}</p>
              </button>
            </div>
          </div>

          <div v-else class="flex-1 overflow-y-auto scrollbar-none space-y-1.5 pr-0.5">
            <div
              v-for="item in filteredSnippets"
              :key="item.id"
              role="button"
              tabindex="0"
              class="group rounded-2xl p-3 transition-all cursor-pointer border"
              :class="
                !showEditor && activeSnippet?.id === item.id
                  ? 'bg-primary/10 border-primary/35 shadow-xs'
                  : 'bg-foreground/[0.03] hover:bg-foreground/[0.065] border-transparent'
              "
              @click="selectSnippet(item)"
              @keydown.enter="selectSnippet(item)"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="size-2 rounded-full shrink-0" :class="getLangDotClass(item.language)" />
                  <Pin v-if="item.is_pinned" class="size-3 text-primary shrink-0" />
                  <span class="text-xs font-semibold text-foreground truncate">{{ item.title }}</span>
                </div>
                <button
                  type="button"
                  class="size-6 rounded-full hover:bg-foreground/[0.1] text-muted-foreground hover:text-foreground flex items-center justify-center shrink-0 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  title="一键复制"
                  @click.stop="quickCopySnippet(item)"
                >
                  <Check v-if="copiedId === item.id" class="size-3 text-emerald-500" />
                  <Copy v-else class="size-3" />
                </button>
              </div>
              <div class="mt-1.5 text-[11px] font-mono text-muted-foreground truncate">
                {{ item.content.replace(/\s+/g, ' ').slice(0, 72) }}
              </div>
              <div class="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground/80">
                <span class="font-mono">{{ item.language }}</span>
                <div class="flex items-center gap-1.5">
                  <span v-if="countTemplateVars(item.content) > 0" class="px-1.5 py-0.2 rounded-full bg-primary/12 text-primary font-medium">
                    {{ countTemplateVars(item.content) }} 参数
                  </span>
                  <span v-if="item.nexterm_effective_kind" class="text-emerald-600 dark:text-emerald-400">Nexterm</span>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <!-- Right Full-Height Code & Editor Workbench -->
        <section
          class="min-h-0 rounded-3xl border p-5 sm:p-6 flex-col overflow-hidden"
          :class="mobileViewingDetail ? 'flex flex-1' : 'hidden lg:flex'"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <!-- Mode A: In-Place Distraction-Free Editor -->
          <div
            v-if="showEditor"
            class="flex-1 min-h-0 flex flex-col"
            @keydown.ctrl.enter.prevent="handleSaveSnippet"
            @keydown.meta.enter.prevent="handleSaveSnippet"
          >
            <div class="flex items-center gap-2 mb-2.5 shrink-0">
              <button
                type="button"
                class="lg:hidden size-8 rounded-full bg-foreground/[0.06] flex items-center justify-center shrink-0 cursor-pointer"
                @click="showEditor = false; mobileViewingDetail = false"
              >
                <ChevronLeft class="size-4" />
              </button>
              <input
                v-model="editorForm.title"
                type="text"
                autofocus
                placeholder="输入片段或脚本标题..."
                class="flex-1 min-w-0 bg-transparent text-lg sm:text-xl font-bold text-foreground placeholder:text-muted-foreground/45 outline-none select-text"
              />
            </div>

            <!-- Compact Pill Metadata Row -->
            <div class="flex flex-wrap items-center gap-1.5 pb-3 mb-3 border-b shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <Select v-model="editorForm.category">
                <SelectTrigger aria-label="分类" class="h-7 w-auto min-w-[5.25rem] px-2.5 rounded-full border-0 bg-foreground/[0.06] hover:bg-foreground/[0.1] shadow-none text-[11px] font-medium focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="c in CATEGORY_OPTIONS" :key="c.value" :value="c.value" class="text-xs">{{ c.label }}</SelectItem>
                </SelectContent>
              </Select>

              <Select v-model="editorForm.language">
                <SelectTrigger aria-label="语言" class="h-7 w-auto min-w-[5rem] px-2.5 rounded-full border-0 bg-foreground/[0.06] hover:bg-foreground/[0.1] shadow-none text-[11px] font-mono focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent class="max-h-60">
                  <SelectItem v-for="l in LANGUAGE_OPTIONS" :key="l" :value="l" class="text-xs font-mono">{{ l }}</SelectItem>
                </SelectContent>
              </Select>

              <button
                type="button"
                class="h-7 px-2.5 rounded-full text-[11px] transition-colors cursor-pointer"
                :class="editorForm.is_pinned ? 'bg-primary text-primary-foreground font-medium' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
                @click="editorForm.is_pinned = !editorForm.is_pinned"
              >
                {{ editorForm.is_pinned ? '已置顶' : '置顶' }}
              </button>

              <button
                type="button"
                class="h-7 px-2.5 rounded-full text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                :class="showAiAssistBar ? 'bg-primary/15 text-primary font-medium' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
                @click="showAiAssistBar = !showAiAssistBar"
              >
                <Sparkles class="size-3" />
                <span>AI 助手</span>
              </button>

              <div class="ml-auto hidden sm:flex items-center gap-1">
                <button
                  type="button"
                  class="h-6.5 px-2.5 rounded-full bg-foreground/[0.05] hover:bg-foreground/[0.1] text-[10.5px] font-mono text-muted-foreground hover:text-foreground cursor-pointer"
                  @click="insertDirectiveTemplate('{{host:127.0.0.1}}')"
                >
                  + 变量
                </button>
                <button
                  type="button"
                  class="h-6.5 px-2.5 rounded-full bg-foreground/[0.05] hover:bg-foreground/[0.1] text-[10.5px] font-mono text-muted-foreground hover:text-foreground cursor-pointer"
                  @click="insertDirectiveTemplate('@NEXTERM:STEP &quot;执行步骤&quot;')"
                >
                  + 步骤
                </button>
              </div>
            </div>

            <!-- On-Demand AI Script Bar -->
            <div v-if="showAiAssistBar" class="mb-3 rounded-2xl bg-primary/[0.06] p-3 space-y-2 shrink-0">
              <div class="flex flex-col sm:flex-row gap-1.5">
                <input
                  v-model="aiPrompt"
                  type="text"
                  placeholder="描述脚本需求，回车让 AI 生成或优化..."
                  class="flex-1 h-8 px-3 rounded-full bg-background/85 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none select-text"
                  :disabled="Boolean(aiLoadingMode)"
                  @keydown.enter.prevent="runAiAssist(editorForm.content.trim() ? 'optimize' : 'generate')"
                />
                <div class="flex items-center gap-1 shrink-0">
                  <button type="button" class="h-8 px-3 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50" :disabled="Boolean(aiLoadingMode)" @click="runAiAssist('generate')">
                    <Loader2 v-if="aiLoadingMode === 'generate'" class="size-3 animate-spin" />
                    <Sparkles v-else class="size-3" />
                    <span>生成</span>
                  </button>
                  <button type="button" class="h-8 px-2.5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-xs text-foreground inline-flex items-center gap-1 cursor-pointer disabled:opacity-40" :disabled="Boolean(aiLoadingMode) || (!editorForm.content.trim() && !aiPrompt.trim())" @click="runAiAssist('optimize')">
                    <Loader2 v-if="aiLoadingMode === 'optimize'" class="size-3 animate-spin" />
                    <Wand2 v-else class="size-3" />
                    <span>优化</span>
                  </button>
                  <button type="button" class="h-8 px-2.5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-xs text-foreground cursor-pointer disabled:opacity-40" :disabled="Boolean(aiLoadingMode) || (!editorForm.content.trim() && !aiPrompt.trim())" @click="runAiAssist('nexterm')">
                    转 Nexterm
                  </button>
                </div>
              </div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="ex in AI_QUICK_EXAMPLES"
                  :key="ex.label"
                  type="button"
                  class="px-2.5 py-0.5 rounded-full bg-background/70 hover:bg-background text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                  :disabled="Boolean(aiLoadingMode)"
                  @click="aiPrompt = ex.prompt"
                >
                  {{ ex.label }}
                </button>
              </div>
            </div>

            <!-- Compact Description + Tags + Collapsible Sync -->
            <div class="mb-3 grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 shrink-0">
              <input v-model="editorForm.description" type="text" placeholder="简短描述（选填）" class="h-8.5 px-3 rounded-xl bg-foreground/[0.045] text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:ring-2 focus:ring-primary/25 select-text" />
              <input v-model="editorForm.tagsText" type="text" placeholder="标签（逗号分隔，如 docker, linux）" class="h-8.5 px-3 rounded-xl bg-foreground/[0.045] text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:ring-2 focus:ring-primary/25 select-text" />
              <button
                type="button"
                class="h-8.5 px-3 rounded-xl text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                :class="showAdvancedMeta ? 'bg-primary/14 text-primary font-medium' : 'bg-foreground/[0.045] text-muted-foreground hover:text-foreground'"
                @click="showAdvancedMeta = !showAdvancedMeta"
              >
                <Sliders class="size-3.5" />
                <span>同步与系统</span>
              </button>
            </div>

            <div v-if="showAdvancedMeta" class="mb-3 rounded-2xl bg-foreground/[0.04] p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 shrink-0">
              <Select v-model="editorForm.nexterm_type">
                <SelectTrigger aria-label="Nexterm 同步方式" class="h-8 w-full px-3 rounded-xl border-0 bg-background/75 shadow-none text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto" class="text-xs">Nexterm：自动识别</SelectItem>
                  <SelectItem value="snippet" class="text-xs">Nexterm：快捷命令 (.snippet)</SelectItem>
                  <SelectItem value="script" class="text-xs">Nexterm：运维脚本 (.sh/.ps1)</SelectItem>
                  <SelectItem value="none" class="text-xs">仅本地保存，不同步</SelectItem>
                </SelectContent>
              </Select>
              <input v-model="editorForm.os_filter" type="text" placeholder="适用系统（可选，如 Ubuntu, Debian）" class="h-8 px-3 rounded-xl bg-background/75 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none select-text" />
            </div>

            <textarea
              v-model="editorForm.content"
              placeholder="直接粘贴或编写命令、Shell 脚本、SQL 或 AI 提示词；支持 {{变量名:默认值}} 动态参数..."
              class="flex-1 w-full min-h-[200px] p-4 rounded-2xl bg-foreground/[0.035] border resize-none font-mono text-[13px] leading-6 text-foreground placeholder:text-muted-foreground/45 outline-none focus:ring-2 focus:ring-primary/25 select-text"
              :style="{ borderColor: 'var(--zen-glass-border)' }"
            />

            <div class="pt-3 mt-3 border-t text-[11px] text-muted-foreground tabular-nums flex items-center justify-between gap-2 shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <span>
                {{ editorForm.content ? `${editorForm.content.split(/\r?\n/).length} 行 · ${countTemplateVars(editorForm.content)} 个变量` : 'Ctrl+Enter 快捷保存' }}
              </span>
              <div class="flex items-center gap-1.5">
                <button type="button" class="h-7.5 px-3.5 rounded-full text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] cursor-pointer" @click="showEditor = false; if (!activeSnippet) mobileViewingDetail = false">
                  取消
                </button>
                <button type="button" class="h-7.5 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold hover:opacity-92 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer shadow-xs" :disabled="saving" @click="handleSaveSnippet">
                  <Loader2 v-if="saving" class="size-3 animate-spin" />
                  <span>保存片段</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Mode B: Active Snippet Interactive Code & Parameter Workbench -->
          <div v-else-if="activeSnippet" class="flex-1 min-h-0 flex flex-col gap-4">
            <div class="flex items-start justify-between gap-3 shrink-0 pb-3.5 border-b" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <div class="flex items-start gap-2.5 min-w-0">
                <button
                  type="button"
                  class="lg:hidden mt-0.5 size-7 rounded-full bg-foreground/[0.06] flex items-center justify-center shrink-0 cursor-pointer"
                  @click="mobileViewingDetail = false"
                >
                  <ChevronLeft class="size-4" />
                </button>
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="size-2.5 rounded-full shrink-0" :class="getLangDotClass(activeSnippet.language)" />
                    <Pin v-if="activeSnippet.is_pinned" class="size-3.5 text-primary shrink-0" />
                    <h2 class="text-base font-bold text-foreground truncate m-0">{{ activeSnippet.title }}</h2>
                  </div>
                  <div class="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground mt-1 tabular-nums">
                    <span>{{ getCategoryLabel(activeSnippet.category) }}</span>
                    <span>·</span>
                    <span class="font-mono">{{ activeSnippet.language }}</span>
                    <span>·</span>
                    <span>{{ renderedActiveLines.length }} 行</span>
                    <template v-if="activeSnippet.os_filter">
                      <span>·</span>
                      <span>{{ activeSnippet.os_filter }}</span>
                    </template>
                    <template v-for="t in activeSnippet.tags || []" :key="t">
                      <span class="px-1.5 py-0.2 rounded-full bg-foreground/[0.05]">#{{ t }}</span>
                    </template>
                  </div>
                </div>
              </div>

              <div class="flex items-center gap-1 shrink-0">
                <button type="button" class="size-8 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center cursor-pointer" :title="activeSnippet.is_pinned ? '取消置顶' : '置顶'" @click="togglePin(activeSnippet)">
                  <Pin class="size-3.5" :class="activeSnippet.is_pinned ? 'text-primary' : 'text-muted-foreground'" />
                </button>
                <button type="button" class="size-8 rounded-full hover:bg-foreground/[0.08] text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer" title="编辑" @click="openEdit(activeSnippet)">
                  <Pencil class="size-3.5" />
                </button>
                <button type="button" class="size-8 rounded-full hover:bg-destructive/12 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer" title="移入回收站" @click="handleDelete(activeSnippet)">
                  <Trash2 class="size-3.5" />
                </button>
                <button
                  type="button"
                  class="ml-1 h-8 px-4 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  @click="copyText(renderedActiveContent, '内容', 'rendered')"
                >
                  <Check v-if="copiedId === 'rendered'" class="size-3.5" />
                  <Copy v-else class="size-3.5" />
                  <span>{{ copiedId === 'rendered' ? '已复制' : '一键复制' }}</span>
                </button>
              </div>
            </div>

            <p v-if="activeSnippet.description" class="text-xs text-muted-foreground leading-relaxed m-0 shrink-0">
              {{ activeSnippet.description }}
            </p>

            <!-- Live Parameter Fill Panel -->
            <div
              v-if="activeParams.length > 0"
              class="rounded-2xl border bg-foreground/[0.03] p-4 space-y-3 shrink-0"
              :style="{ borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-semibold text-foreground inline-flex items-center gap-1.5">
                  <Sliders class="size-3.5 text-primary" />
                  <span>动态参数填空（实时同步下方代码）</span>
                </span>
                <div class="flex items-center gap-2.5">
                  <button type="button" class="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer" @click="copyText(activeSnippet.content, '原模板', 'raw')">
                    复制原模板
                  </button>
                  <button type="button" class="text-[11px] text-primary hover:underline cursor-pointer" @click="resetActiveParams">
                    重置默认
                  </button>
                </div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                <label v-for="p in activeParams" :key="p.key" class="block space-y-1">
                  <span class="block text-[11px] font-mono text-muted-foreground">{{ p.key }}</span>
                  <input
                    v-model="varValues[p.key]"
                    type="text"
                    :placeholder="p.defaultVal ? `默认：${p.defaultVal}` : `输入 ${p.key}`"
                    class="w-full h-8.5 px-3 rounded-xl bg-background/90 border text-xs font-mono text-foreground outline-none focus:ring-2 focus:ring-primary/30 select-text"
                    :style="{ borderColor: 'var(--zen-glass-border)' }"
                  />
                </label>
              </div>
            </div>

            <!-- Line-Numbered Frosted Code Surface -->
            <div
              class="flex-1 min-h-0 rounded-2xl border bg-foreground/[0.035] overflow-auto select-text"
              :style="{ borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="py-3.5 font-mono text-[13px] leading-6 min-w-max">
                <div
                  v-for="(line, idx) in renderedActiveLines"
                  :key="idx"
                  class="flex px-4 hover:bg-foreground/[0.035]"
                >
                  <span class="w-8 pr-3 text-right text-muted-foreground/45 select-none shrink-0 tabular-nums text-xs leading-6">
                    {{ idx + 1 }}
                  </span>
                  <span class="text-foreground whitespace-pre">{{ line || ' ' }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Mode C: Inviting Starter Workbench (Zero Empty Void!) -->
          <div v-else class="flex-1 flex flex-col items-center justify-center text-center px-4 py-8 gap-5">
            <div class="space-y-1.5 max-w-md">
              <div class="size-12 rounded-2xl bg-foreground/[0.06] text-primary flex items-center justify-center mx-auto mb-3">
                <Terminal class="size-6" />
              </div>
              <h3 class="text-base font-semibold text-foreground m-0">开始构建你的命令与代码片段库</h3>
              <p class="text-xs text-muted-foreground leading-relaxed m-0">
                支持 <code class="px-1.5 py-0.5 rounded bg-foreground/[0.07] font-mono text-foreground" v-text="'{{变量:默认值}}'"></code> 动态填空、AI 脚本生成与 Nexterm 一键同步。直接选用下方常用模板快速体验：
              </p>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-3 gap-3.5 w-full max-w-3xl text-left">
              <button
                v-for="tpl in STARTER_TEMPLATES"
                :key="tpl.title"
                type="button"
                class="rounded-2xl border p-4 bg-foreground/[0.03] hover:bg-foreground/[0.07] transition-all cursor-pointer flex flex-col justify-between gap-2 min-w-0"
                :style="{ borderColor: 'var(--zen-glass-border)' }"
                @click="openCreate(tpl)"
              >
                <div class="space-y-1.5 min-w-0">
                  <div class="flex items-center gap-1.5 min-w-0">
                    <span class="size-2 rounded-full shrink-0" :class="getLangDotClass(tpl.language)" />
                    <span class="text-xs font-semibold text-foreground truncate">{{ tpl.title }}</span>
                  </div>
                  <p class="text-[11.5px] text-muted-foreground m-0 leading-relaxed whitespace-normal break-words">{{ tpl.description }}</p>
                </div>
                <div class="text-[11px] font-mono text-primary pt-1">使用模板 →</div>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- Nexterm 订阅源配置弹窗（由窗口右上角齿轮触发） -->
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
          <div class="rounded-2xl border border-border/80 bg-muted/20 p-3.5 space-y-3">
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
          <Button size="sm" variant="secondary" class="h-8 text-xs cursor-pointer rounded-full" @click="showNextermDialog = false">关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
