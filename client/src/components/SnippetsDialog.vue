<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { snippetsApi, clipboardApi, type SnippetItem } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Terminal,
  Plus,
  Search,
  Copy,
  Pencil,
  Trash2,
  Pin,
  Loader2,
  Send,
  SlidersHorizontal,
} from 'lucide-vue-next';

interface ParsedPlaceholder {
  name: string;
  defaultValue: string;
}

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
}>();

const loading = ref(false);
const snippets = ref<SnippetItem[]>([]);
const activeCat = ref<'all' | 'command' | 'code' | 'prompt' | 'sql' | 'config' | 'other'>('all');
const searchQuery = ref('');

// 编辑器状态
const showEditor = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);
const formTitle = ref('');
const formCategory = ref<SnippetItem['category']>('command');
const formLanguage = ref('bash');
const formDescription = ref('');
const formContent = ref('');
const formTags = ref('');
const formPinned = ref(false);

// 参数填空弹窗状态
const fillingSnippet = ref<SnippetItem | null>(null);
const fillValues = ref<Record<string, string>>({});

const CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'command', label: '命令' },
  { id: 'code', label: '代码' },
  { id: 'prompt', label: 'Prompt' },
  { id: 'sql', label: 'SQL' },
  { id: 'config', label: '配置' },
] as const;

function extractPlaceholders(content: string): ParsedPlaceholder[] {
  const re = /\{\{\s*([a-zA-Z0-9_\u4e00-\u9fa5.-]+)(?:\s*:\s*([^}]+))?\s*\}\}/g;
  const seen = new Map<string, string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(content || '')) !== null) {
    const name = m[1].trim();
    const defVal = (m[2] || '').trim();
    if (!seen.has(name)) {
      seen.set(name, defVal);
    }
  }
  return Array.from(seen.entries()).map(([name, defaultValue]) => ({ name, defaultValue }));
}

function renderSnippetContent(content: string, values: Record<string, string>): string {
  return (content || '').replace(
    /\{\{\s*([a-zA-Z0-9_\u4e00-\u9fa5.-]+)(?:\s*:\s*([^}]+))?\s*\}\}/g,
    (_match, rawName: string, rawDef?: string) => {
      const name = rawName.trim();
      const val = values[name];
      if (val !== undefined && val !== '') return val;
      return (rawDef || '').trim();
    }
  );
}

const fillingPlaceholders = computed(() =>
  fillingSnippet.value ? extractPlaceholders(fillingSnippet.value.content) : []
);

const renderedFilledPreview = computed(() =>
  fillingSnippet.value ? renderSnippetContent(fillingSnippet.value.content, fillValues.value) : ''
);

const filteredSnippets = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return snippets.value.filter((s) => {
    if (activeCat.value !== 'all' && s.category !== activeCat.value) return false;
    if (!q) return true;
    return (
      s.title.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.content.toLowerCase().includes(q) ||
      s.tags.some((t) => t.toLowerCase().includes(q))
    );
  });
});

async function loadSnippets() {
  loading.value = true;
  try {
    const { data } = await snippetsApi.getAll();
    snippets.value = data.snippets || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载代码片段库失败');
  } finally {
    loading.value = false;
  }
}

function openCreateForm() {
  editingId.value = null;
  formTitle.value = '';
  formCategory.value = activeCat.value === 'all' ? 'command' : activeCat.value;
  formLanguage.value = formCategory.value === 'sql' ? 'sql' : formCategory.value === 'prompt' ? 'markdown' : 'bash';
  formDescription.value = '';
  formContent.value = '';
  formTags.value = '';
  formPinned.value = false;
  fillingSnippet.value = null;
  showEditor.value = true;
}

function openEditForm(item: SnippetItem) {
  editingId.value = item.id;
  formTitle.value = item.title;
  formCategory.value = item.category;
  formLanguage.value = item.language;
  formDescription.value = item.description;
  formContent.value = item.content;
  formTags.value = item.tags.join(', ');
  formPinned.value = item.is_pinned;
  fillingSnippet.value = null;
  showEditor.value = true;
}

async function handleSave() {
  if (!formTitle.value.trim() || !formContent.value.trim()) {
    toast.warning('请填写片段标题和正文内容');
    return;
  }
  saving.value = true;
  try {
    const tags = formTags.value
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);
    const payload = {
      title: formTitle.value.trim(),
      category: formCategory.value,
      language: formLanguage.value.trim() || 'bash',
      description: formDescription.value.trim(),
      content: formContent.value,
      tags,
      is_pinned: formPinned.value,
    };
    if (editingId.value) {
      await snippetsApi.update(editingId.value, payload);
      toast.success('片段已更新');
    } else {
      await snippetsApi.create(payload);
      toast.success('片段已保存');
    }
    showEditor.value = false;
    await loadSnippets();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存片段失败');
  } finally {
    saving.value = false;
  }
}

async function handleDelete(item: SnippetItem) {
  try {
    await confirmBox(`确定删除片段「${item.title}」吗？`, '删除片段', { confirmText: '删除', danger: true });
  } catch {
    return;
  }
  try {
    await snippetsApi.remove(item.id);
    snippets.value = snippets.value.filter((s) => s.id !== item.id);
    toast.success('已删除');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

async function handleUseSnippet(item: SnippetItem) {
  const vars = extractPlaceholders(item.content);
  if (vars.length > 0) {
    const init: Record<string, string> = {};
    for (const v of vars) init[v.name] = v.defaultValue;
    fillValues.value = init;
    fillingSnippet.value = item;
    return;
  }
  await copyText(item.content, '片段内容');
}

async function copyText(text: string, label = '内容') {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制${label}`);
  } catch {
    toast.error('复制失败');
  }
}

async function sendToClipboard(text: string, title?: string) {
  if (!text.trim()) return;
  try {
    await clipboardApi.createText({ title: title || '片段同步', content: text, ttlMinutes: 0 });
    toast.success('已发送至跨设备闪传');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '发送闪传失败');
  }
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      showEditor.value = false;
      fillingSnippet.value = null;
      loadSnippets();
    }
  },
  { immediate: true }
);
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-[740px] p-0 gap-0 overflow-hidden max-h-[86vh] flex flex-col">
      <DialogHeader class="px-5 py-4 border-b border-border shrink-0">
        <div class="flex items-center justify-between gap-2 pr-7">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="size-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Terminal class="size-4" />
            </div>
            <div class="min-w-0">
              <DialogTitle class="text-sm font-semibold">参数化代码 / 命令 / Prompt 片段库</DialogTitle>
              <DialogDescription class="text-[11px] text-muted-foreground mt-0.5 truncate">
                支持 <code class="font-mono">&#123;&#123;变量&#125;&#125;</code> 与 <code class="font-mono">&#123;&#123;变量:默认值&#125;&#125;</code> 占位符，调用时自动填空拼装
              </DialogDescription>
            </div>
          </div>
          <Button size="sm" class="h-7 px-2.5 text-xs gap-1 cursor-pointer shrink-0" @click="openCreateForm">
            <Plus class="size-3.5" />
            <span>新建片段</span>
          </Button>
        </div>
      </DialogHeader>

      <!-- 1. 参数填空模式 -->
      <div v-if="fillingSnippet" class="flex-1 overflow-y-auto p-5 space-y-4">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2 min-w-0">
            <SlidersHorizontal class="size-4 text-primary shrink-0" />
            <span class="text-xs font-semibold truncate">{{ fillingSnippet.title }}</span>
          </div>
          <Button size="sm" variant="ghost" class="h-7 text-xs cursor-pointer" @click="fillingSnippet = null">返回列表</Button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div v-for="ph in fillingPlaceholders" :key="ph.name" class="space-y-1">
            <label class="text-[11px] font-medium text-foreground/85 font-mono">{{ ph.name }}</label>
            <Input
              v-model="fillValues[ph.name]"
              :placeholder="ph.defaultValue ? `默认：${ph.defaultValue}` : `输入 ${ph.name}`"
              class="h-8 text-xs font-mono"
            />
          </div>
        </div>

        <div class="space-y-1.5">
          <label class="text-[11px] text-muted-foreground">实时拼装预览</label>
          <pre class="text-xs font-mono rounded-lg border border-border bg-muted/40 p-3 overflow-x-auto whitespace-pre-wrap break-all m-0">{{ renderedFilledPreview }}</pre>
        </div>

        <div class="flex items-center justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            class="h-8 text-xs gap-1 cursor-pointer"
            @click="sendToClipboard(renderedFilledPreview, fillingSnippet.title)"
          >
            <Send class="size-3.5" />
            <span>发到闪传</span>
          </Button>
          <Button
            size="sm"
            class="h-8 text-xs gap-1 cursor-pointer"
            @click="copyText(renderedFilledPreview, '拼装结果')"
          >
            <Copy class="size-3.5" />
            <span>一键复制</span>
          </Button>
        </div>
      </div>

      <!-- 2. 新建/编辑片段表单 -->
      <div v-else-if="showEditor" class="flex-1 overflow-y-auto p-5 space-y-3">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-semibold m-0">{{ editingId ? '编辑片段' : '新建参数化片段' }}</h4>
          <Button size="sm" variant="ghost" class="h-7 text-xs cursor-pointer" @click="showEditor = false">返回列表</Button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div class="space-y-1 sm:col-span-2">
            <label class="text-[11px] text-muted-foreground">标题 *</label>
            <Input v-model="formTitle" placeholder="如：SSH 隧道端口转发 / Docker 日志排查" class="h-8 text-xs" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">分类</label>
            <select v-model="formCategory" class="w-full h-8 rounded-md border border-input bg-background px-2 text-xs">
              <option value="command">命令 (CLI)</option>
              <option value="code">代码片段</option>
              <option value="prompt">AI Prompt</option>
              <option value="sql">SQL</option>
              <option value="config">配置模板</option>
              <option value="other">其他</option>
            </select>
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">语言标记</label>
            <Input v-model="formLanguage" placeholder="bash / yaml / sql / markdown" class="h-8 text-xs font-mono" />
          </div>
          <div class="space-y-1 sm:col-span-2">
            <label class="text-[11px] text-muted-foreground">标签（逗号分隔，可选）</label>
            <Input v-model="formTags" placeholder="docker, ssh, nginx" class="h-8 text-xs" />
          </div>
        </div>

        <div class="space-y-1">
          <label class="text-[11px] text-muted-foreground">简短说明（可选）</label>
          <Input v-model="formDescription" placeholder="一句话说明适用场景" class="h-8 text-xs" />
        </div>

        <div class="space-y-1">
          <label class="text-[11px] text-muted-foreground">
            片段正文 *（示例：<code class="font-mono">ssh -L &#123;&#123;local_port:8080&#125;&#125;:127.0.0.1:&#123;&#123;remote_port:80&#125;&#125; root@&#123;&#123;host&#125;&#125;</code>）
          </label>
          <Textarea v-model="formContent" rows="6" class="text-xs font-mono" placeholder="输入命令、代码或 Prompt 模板..." />
        </div>

        <div class="flex items-center justify-between pt-1">
          <label class="inline-flex items-center gap-1.5 text-xs cursor-pointer select-none">
            <input v-model="formPinned" type="checkbox" class="rounded" />
            <span>置顶此片段</span>
          </label>
          <div class="flex items-center gap-2">
            <Button size="sm" variant="outline" class="h-8 text-xs cursor-pointer" @click="showEditor = false">取消</Button>
            <Button size="sm" class="h-8 text-xs cursor-pointer" :disabled="saving" @click="handleSave">
              <Loader2 v-if="saving" class="size-3.5 animate-spin mr-1" />
              <span>保存片段</span>
            </Button>
          </div>
        </div>
      </div>

      <!-- 3. 片段列表 -->
      <template v-else>
        <div class="px-4 py-2.5 border-b border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
          <div class="flex items-center gap-1 overflow-x-auto scrollbar-none">
            <button
              v-for="cat in CATEGORIES"
              :key="cat.id"
              type="button"
              class="h-7 px-2.5 rounded-full text-[11px] transition-colors cursor-pointer shrink-0"
              :class="activeCat === cat.id ? 'bg-primary text-primary-foreground font-medium' : 'bg-muted/70 text-muted-foreground hover:text-foreground'"
              @click="activeCat = cat.id"
            >
              {{ cat.label }}
            </button>
          </div>
          <div class="relative w-full sm:w-52">
            <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input v-model="searchQuery" placeholder="检索片段标题、内容或标签..." class="h-7 pl-8 text-xs" />
          </div>
        </div>

        <div class="flex-1 overflow-y-auto p-4 space-y-2.5">
          <div v-if="loading && snippets.length === 0" class="py-14 flex flex-col items-center justify-center text-muted-foreground">
            <Loader2 class="size-5 animate-spin mb-2 text-primary" />
            <span class="text-xs">加载片段库...</span>
          </div>

          <div v-else-if="filteredSnippets.length === 0" class="py-14 text-center text-muted-foreground">
            <Terminal class="size-8 mx-auto mb-2 opacity-40" />
            <p class="text-xs m-0">暂无片段，点击右上角「新建片段」收藏常用命令与 Prompt 模板</p>
          </div>

          <div
            v-for="item in filteredSnippets"
            :key="item.id"
            class="rounded-lg border border-border/80 bg-card p-3 space-y-2 hover:border-foreground/25 transition-colors"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <Pin v-if="item.is_pinned" class="size-3 text-primary shrink-0" />
                  <span class="text-xs font-semibold text-foreground">{{ item.title }}</span>
                  <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{{ item.language }}</span>
                  <span
                    v-if="extractPlaceholders(item.content).length > 0"
                    class="text-[10px] px-1.5 py-0.5 rounded bg-primary/10 text-primary font-medium"
                  >
                    {{ extractPlaceholders(item.content).length }} 个变量
                  </span>
                </div>
                <p v-if="item.description" class="text-[11px] text-muted-foreground mt-0.5 mb-0">{{ item.description }}</p>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <Button size="sm" variant="secondary" class="h-6 px-2 text-[11px] gap-1 cursor-pointer" @click="handleUseSnippet(item)">
                  <SlidersHorizontal v-if="extractPlaceholders(item.content).length > 0" class="size-3" />
                  <Copy v-else class="size-3" />
                  <span>{{ extractPlaceholders(item.content).length > 0 ? '填空使用' : '复制' }}</span>
                </Button>
                <Button variant="ghost" size="icon" class="size-6 cursor-pointer" title="编辑" @click="openEditForm(item)">
                  <Pencil class="size-3" />
                </Button>
                <Button variant="ghost" size="icon" class="size-6 text-muted-foreground hover:text-destructive cursor-pointer" title="删除" @click="handleDelete(item)">
                  <Trash2 class="size-3" />
                </Button>
              </div>
            </div>

            <pre class="text-[11px] font-mono bg-muted/40 rounded px-2.5 py-2 overflow-x-auto max-h-28 whitespace-pre-wrap break-all m-0 text-foreground/90">{{ item.content }}</pre>

            <div v-if="item.tags.length > 0" class="flex items-center gap-1 flex-wrap">
              <span v-for="t in item.tags" :key="t" class="text-[10px] px-1.5 py-0.5 rounded bg-muted/80 text-muted-foreground">#{{ t }}</span>
            </div>
          </div>
        </div>
      </template>
    </DialogContent>
  </Dialog>
</template>
