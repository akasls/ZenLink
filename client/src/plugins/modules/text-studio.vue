<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { FileDiff, Hash, Sparkles, Copy, Trash2 } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

type TabId = 'diff' | 'counter' | 'clean';

const activeTab = ref<TabId>('diff');
const mobileSidebarOpen = ref(false);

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

async function copyText(text: string) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制到剪贴板');
  } catch {
    toast.error('复制失败');
  }
}

// 1. Line Diff (LCS)
const diffLeft = ref('ZenLink OS\n支持自定义壁纸\n支持书签管理\n旧版侧边栏');
const diffRight = ref('ZenLink OS\n支持自定义壁纸\n支持 iOS 控制中心\n支持书签管理\n10+ 原生精品插件');

interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

const diffResult = computed(() => {
  const a = diffLeft.value.split('\n');
  const b = diffRight.value.split('\n');
  const m = a.length;
  const n = b.length;
  if (m * n > 250000) {
    return { lines: [] as DiffLine[], added: 0, removed: 0, tooLarge: true };
  }
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ type: 'same', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'del', text: a[i] });
      removed++;
      i++;
    } else {
      lines.push({ type: 'add', text: b[j] });
      added++;
      j++;
    }
  }
  while (i < m) {
    lines.push({ type: 'del', text: a[i++] });
    removed++;
  }
  while (j < n) {
    lines.push({ type: 'add', text: b[j++] });
    added++;
  }
  return { lines, added, removed, tooLarge: false };
});

// 2. Word Counter
const counterText = ref('ZenLink 是一个轻量、现代、类似 iOS 体验的个人云桌面工作台。\n在这里，你可以自由组合小组件、管理书签、记录笔记与每日习惯。');

const textStats = computed(() => {
  const s = counterText.value;
  const totalChars = s.length;
  const noSpaceChars = s.replace(/\s/g, '').length;
  const cjkCount = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
  const enWords = (s.match(/[a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*/g) || []).length;
  const lines = s ? s.split('\n').length : 0;
  const paragraphs = s.trim() ? s.trim().split(/\n\s*\n/).length : 0;
  const readMinutes = Math.max(1, Math.ceil((cjkCount + enWords) / 320));
  return { totalChars, noSpaceChars, cjkCount, enWords, lines, paragraphs, readMinutes };
});

// 3. Text Cleaner
const cleanText = ref('apple\nbanana\napple\n  cherry  \n\nhttps://example.com\nhello@zenlink.app');

function applyClean(op: 'dedup' | 'sort_asc' | 'sort_desc' | 'trim' | 'no_empty' | 'upper' | 'lower' | 'urls' | 'emails') {
  const lines = cleanText.value.split('\n');
  if (op === 'dedup') {
    cleanText.value = Array.from(new Set(lines)).join('\n');
  } else if (op === 'sort_asc') {
    cleanText.value = [...lines].sort((a, b) => a.localeCompare(b, 'zh-CN')).join('\n');
  } else if (op === 'sort_desc') {
    cleanText.value = [...lines].sort((a, b) => b.localeCompare(a, 'zh-CN')).join('\n');
  } else if (op === 'trim') {
    cleanText.value = lines.map((l) => l.trim()).join('\n');
  } else if (op === 'no_empty') {
    cleanText.value = lines.filter((l) => l.trim().length > 0).join('\n');
  } else if (op === 'upper') {
    cleanText.value = cleanText.value.toUpperCase();
  } else if (op === 'lower') {
    cleanText.value = cleanText.value.toLowerCase();
  } else if (op === 'urls') {
    const found = cleanText.value.match(/https?:\/\/[^\s"'<>]+/g) || [];
    cleanText.value = Array.from(new Set(found)).join('\n');
  } else if (op === 'emails') {
    const found = cleanText.value.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    cleanText.value = Array.from(new Set(found)).join('\n');
  }
  toast.success('已处理文本');
}

const TABS = [
  { id: 'diff', name: '文本对比 (Diff)', desc: '逐行高亮新增与删除', icon: FileDiff },
  { id: 'counter', name: '字数统计', desc: '中英字数与阅读时长', icon: Hash },
  { id: 'clean', name: '文本批处理', desc: '去重、排序与信息提取', icon: Sparkles },
] as const;
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="
            activeTab === t.id
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-muted/60 text-foreground'
          "
          @click="activeTab = t.id; mobileSidebarOpen = false"
        >
          <component :is="t.icon" class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold truncate">{{ t.name }}</div>
            <div class="text-[10.5px] opacity-70 truncate">{{ t.desc }}</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- 1. Diff -->
      <div v-if="activeTab === 'diff'" class="max-w-4xl mx-auto space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold">逐行文本差异对比</h2>
          <div class="flex items-center gap-2 text-xs tabular-nums">
            <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-medium">
              +{{ diffResult.added }} 新增
            </span>
            <span class="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 font-medium">
              -{{ diffResult.removed }} 删除
            </span>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <textarea
            v-model="diffLeft"
            rows="6"
            placeholder="原始文本..."
            class="w-full p-3 rounded-2xl bg-muted/40 border border-border/60 font-mono text-xs outline-none resize-none"
          />
          <textarea
            v-model="diffRight"
            rows="6"
            placeholder="修改后文本..."
            class="w-full p-3 rounded-2xl bg-muted/40 border border-border/60 font-mono text-xs outline-none resize-none"
          />
        </div>

        <div class="rounded-2xl border border-border/60 overflow-hidden font-mono text-xs">
          <div v-if="diffResult.tooLarge" class="p-4 text-center text-muted-foreground">
            文本行数过多，请控制在 500 行以内进行实时对比
          </div>
          <div v-else class="divide-y divide-border/30">
            <div
              v-for="(line, idx) in diffResult.lines"
              :key="idx"
              class="px-3.5 py-1.5 flex items-start gap-2.5 whitespace-pre-wrap break-all"
              :class="
                line.type === 'add'
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : line.type === 'del'
                    ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 line-through decoration-rose-400/60'
                    : 'text-foreground/80'
              "
            >
              <span class="w-3 shrink-0 select-none opacity-70">
                {{ line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ' }}
              </span>
              <span class="flex-1">{{ line.text || ' ' }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 2. Word Counter -->
      <div v-else-if="activeTab === 'counter'" class="max-w-3xl mx-auto space-y-5">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-semibold">字数与阅读时长统计</h2>
          <button
            type="button"
            class="h-8 px-3 rounded-full bg-muted text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            @click="counterText = ''"
          >
            <Trash2 class="size-3.5" />清空
          </button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div class="rounded-2xl p-3.5 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">总字符数</div>
            <div class="text-xl font-bold tabular-nums mt-1">{{ textStats.totalChars }}</div>
          </div>
          <div class="rounded-2xl p-3.5 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">中文字数</div>
            <div class="text-xl font-bold tabular-nums mt-1 text-sky-500">{{ textStats.cjkCount }}</div>
          </div>
          <div class="rounded-2xl p-3.5 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">英文词数</div>
            <div class="text-xl font-bold tabular-nums mt-1 text-emerald-500">{{ textStats.enWords }}</div>
          </div>
          <div class="rounded-2xl p-3.5 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">预计阅读</div>
            <div class="text-xl font-bold tabular-nums mt-1 text-amber-500">{{ textStats.readMinutes }} 分</div>
          </div>
        </div>

        <textarea
          v-model="counterText"
          rows="11"
          placeholder="粘贴或输入任意文本..."
          class="w-full p-4 rounded-2xl bg-muted/35 border border-border/60 text-sm leading-relaxed outline-none resize-none"
        />

        <div class="flex flex-wrap items-center gap-4 text-xs text-muted-foreground tabular-nums px-1">
          <span>不含空白字符：{{ textStats.noSpaceChars }}</span>
          <span>行数：{{ textStats.lines }}</span>
          <span>段落：{{ textStats.paragraphs }}</span>
        </div>
      </div>

      <!-- 3. Text Cleaner -->
      <div v-else class="max-w-3xl mx-auto space-y-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-semibold">文本批处理与信息提取</h2>
          <button
            type="button"
            class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            @click="copyText(cleanText)"
          >
            <Copy class="size-3.5" />复制结果
          </button>
        </div>

        <div class="flex flex-wrap gap-1.5">
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer" @click="applyClean('dedup')">按行去重</button>
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer" @click="applyClean('no_empty')">去除空行</button>
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer" @click="applyClean('trim')">去首尾空格</button>
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer" @click="applyClean('sort_asc')">升序排列</button>
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer" @click="applyClean('sort_desc')">降序排列</button>
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer" @click="applyClean('upper')">全大写</button>
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer" @click="applyClean('lower')">全小写</button>
          <button type="button" class="h-8 px-3 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 text-xs font-medium cursor-pointer" @click="applyClean('urls')">提取链接</button>
          <button type="button" class="h-8 px-3 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-xs font-medium cursor-pointer" @click="applyClean('emails')">提取邮箱</button>
        </div>

        <textarea
          v-model="cleanText"
          rows="13"
          placeholder="粘贴多行文本..."
          class="w-full p-4 rounded-2xl bg-muted/35 border border-border/60 font-mono text-xs leading-relaxed outline-none resize-none"
        />
      </div>
    </main>
  </div>
</template>
