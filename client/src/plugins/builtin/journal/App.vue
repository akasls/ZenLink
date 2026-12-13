<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Plus, Search, Trash2, Sparkles, Download, X } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();
const authStore = useAuthStore();

interface JournalEntry {
  id: string;
  date: string;
  mood: string;
  title: string;
  content: string;
  tags: string[];
  updatedAt: string;
}

const MOODS = [
  { emoji: '😊', label: '开心' },
  { emoji: '😌', label: '平静' },
  { emoji: '🔥', label: '专注' },
  { emoji: '💡', label: '灵感' },
  { emoji: '😴', label: '疲惫' },
  { emoji: '🌧️', label: '低落' },
];

const PROMPTS = [
  '今天发生的一件让我感到开心或感恩的小事是…',
  '今天在工作或学习上最有成就感的突破是…',
  '如果明天只做一件最重要的事，我希望完成…',
  '此刻脑海里最想记录下来的一段想法或对话…',
];

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function nowStamp(): string {
  const d = new Date();
  return `${todayStr()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_journal_entries_v1' : 'zl_journal_entries_guest_v1';
}

function loadEntries(): JournalEntry[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return [
    {
      id: 'welcome-journal',
      date: todayStr(),
      mood: '😌',
      title: '欢迎使用 ZenLink 手记',
      content: '每天花两分钟记录当下的情绪、感恩与复盘，让忙碌的日常留下清晰的温度。\n\n点击上方「灵感提示」可一键插入每日复盘问题。',
      tags: ['日常', '复盘'],
      updatedAt: nowStamp(),
    },
  ];
}

const entries = ref<JournalEntry[]>(loadEntries());
const activeId = ref<string>(entries.value[0]?.id || '');
const searchQuery = ref('');
const tagDraft = ref('');
const mobileSidebarOpen = ref(false);

watch(() => authStore.isLoggedIn, () => {
  entries.value = loadEntries();
  activeId.value = entries.value[0]?.id || '';
});

watch(entries, (list) => {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list));
  } catch {}
}, { deep: true });

const filteredEntries = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return entries.value;
  return entries.value.filter(
    (e) =>
      e.title.toLowerCase().includes(q) ||
      e.content.toLowerCase().includes(q) ||
      e.date.includes(q) ||
      e.tags.some((t) => t.toLowerCase().includes(q))
  );
});

const activeEntry = computed(() => entries.value.find((e) => e.id === activeId.value) ?? null);

function createEntry() {
  const entry: JournalEntry = {
    id: `j-${Date.now()}`,
    date: todayStr(),
    mood: '😊',
    title: '',
    content: '',
    tags: [],
    updatedAt: nowStamp(),
  };
  entries.value.unshift(entry);
  activeId.value = entry.id;
  mobileSidebarOpen.value = false;
}

function deleteEntry(id: string) {
  const idx = entries.value.findIndex((e) => e.id === id);
  if (idx < 0) return;
  entries.value.splice(idx, 1);
  if (activeId.value === id) {
    activeId.value = entries.value[0]?.id || '';
  }
  toast.success('已删除手记');
}

function insertPrompt() {
  if (!activeEntry.value) return;
  const pick = PROMPTS[Math.floor(Math.random() * PROMPTS.length)];
  const cur = activeEntry.value.content.trim();
  activeEntry.value.content = cur ? `${cur}\n\n${pick}\n` : `${pick}\n`;
  activeEntry.value.updatedAt = nowStamp();
}

function addTag() {
  const t = tagDraft.value.trim();
  if (!t || !activeEntry.value) return;
  if (!activeEntry.value.tags.includes(t) && activeEntry.value.tags.length < 8) {
    activeEntry.value.tags.push(t);
    activeEntry.value.updatedAt = nowStamp();
  }
  tagDraft.value = '';
}

function removeTag(tag: string) {
  if (!activeEntry.value) return;
  activeEntry.value.tags = activeEntry.value.tags.filter((x) => x !== tag);
  activeEntry.value.updatedAt = nowStamp();
}

function exportMarkdown() {
  if (!activeEntry.value) return;
  const e = activeEntry.value;
  const md = `# ${e.mood} ${e.title || '无标题手记'}\n\n- 日期：${e.date}\n- 标签：${e.tags.join(', ') || '无'}\n\n${e.content}\n`;
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `journal-${e.date}.md`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success('已导出手记 (.md)');
}

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>('zenWindowMobileSidebar', null);
function syncMobileSidebar() {
  if (props.active === false) return;
  windowMobileSidebar?.register(() => {
    mobileSidebarOpen.value = !mobileSidebarOpen.value;
  });
}
watch(() => props.active, (val) => {
  if (val !== false) syncMobileSidebar();
});
onMounted(syncMobileSidebar);
onUnmounted(() => {
  if (props.active !== false) windowMobileSidebar?.register(null);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="mobileSidebarOpen = false"
    />

    <!-- Left Sidebar -->
    <aside
      class="w-60 sm:w-64 border-r flex-col shrink-0 overflow-hidden z-20"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索手记或标签..."
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1]"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 cursor-pointer shadow-xs transition-all"
          title="新建手记"
          @click="createEntry"
        >
          <Plus class="size-4 stroke-[2.4]" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <div
          v-for="item in filteredEntries"
          :key="item.id"
          class="group rounded-xl px-3 py-2.5 cursor-pointer transition-colors"
          :class="activeId === item.id ? 'bg-primary text-primary-foreground shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.05]'"
          @click="activeId = item.id; mobileSidebarOpen = false"
        >
          <div class="flex items-center justify-between gap-1.5">
            <span class="text-xs font-semibold truncate">
              {{ item.mood }} {{ item.title.trim() || '无标题手记' }}
            </span>
            <button
              type="button"
              class="opacity-0 group-hover:opacity-100 size-5 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-all"
              :class="activeId === item.id ? 'hover:bg-black/15 text-primary-foreground' : 'hover:bg-destructive/15 text-muted-foreground hover:text-destructive'"
              title="删除"
              @click.stop="deleteEntry(item.id)"
            >
              <Trash2 class="size-3" />
            </button>
          </div>
          <div class="text-[11px] truncate mt-0.5" :class="activeId === item.id ? 'opacity-85' : 'text-muted-foreground'">
            {{ item.content.trim().slice(0, 48) || '空白内容' }}
          </div>
          <div class="text-[10px] tabular-nums mt-0.5" :class="activeId === item.id ? 'opacity-70' : 'text-muted-foreground/70'">
            {{ item.date }}
          </div>
        </div>
      </div>
    </aside>

    <!-- Right Editor -->
    <section class="flex-1 min-w-0 flex flex-col overflow-hidden">
      <div v-if="activeEntry" class="flex-1 min-h-0 flex flex-col px-5 sm:px-8 pt-5 pb-4 gap-3">
        <!-- Mood & Date Strip -->
        <div class="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div class="flex items-center gap-1 flex-wrap">
            <button
              v-for="m in MOODS"
              :key="m.emoji"
              type="button"
              class="h-7 px-2 rounded-full text-xs inline-flex items-center gap-1 transition-all cursor-pointer"
              :class="activeEntry.mood === m.emoji ? 'bg-primary/15 text-primary ring-1 ring-primary/35 font-semibold' : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'"
              @click="activeEntry.mood = m.emoji; activeEntry.updatedAt = nowStamp()"
            >
              <span>{{ m.emoji }}</span>
              <span class="hidden sm:inline text-[11px]">{{ m.label }}</span>
            </button>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="h-7 px-2.5 rounded-full bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/20 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="insertPrompt"
            >
              <Sparkles class="size-3" />
              <span>灵感提示</span>
            </button>
            <button
              type="button"
              class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[11px] text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="exportMarkdown"
            >
              <Download class="size-3" />
              <span>导出</span>
            </button>
          </div>
        </div>

        <input
          v-model="activeEntry.title"
          type="text"
          placeholder="今天最难忘的标题..."
          class="w-full bg-transparent text-xl sm:text-2xl font-bold text-foreground placeholder:text-muted-foreground/45 outline-none shrink-0"
          @input="activeEntry.updatedAt = nowStamp()"
        />

        <!-- Tags Bar -->
        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
          <span
            v-for="t in activeEntry.tags"
            :key="t"
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-foreground/[0.07] text-[11px] text-foreground"
          >
            <span>#{{ t }}</span>
            <button type="button" class="hover:text-destructive cursor-pointer" @click="removeTag(t)">
              <X class="size-2.5" />
            </button>
          </span>
          <input
            v-model="tagDraft"
            type="text"
            maxlength="14"
            placeholder="+ 添加标签回车"
            class="h-6 w-28 px-2 rounded-full bg-foreground/[0.04] text-[11px] text-foreground placeholder:text-muted-foreground/60 outline-none focus:bg-foreground/[0.08]"
            @keydown.enter.prevent="addTag"
          />
        </div>

        <textarea
          v-model="activeEntry.content"
          placeholder="写下今天的心情、收获、灵感或感恩..."
          class="flex-1 w-full resize-none bg-transparent text-sm leading-7 text-foreground/90 placeholder:text-muted-foreground/55 outline-none"
          @input="activeEntry.updatedAt = nowStamp()"
        />

        <div class="pt-2.5 border-t text-[11px] text-muted-foreground/75 flex items-center justify-between tabular-nums shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <span>日期：{{ activeEntry.date }} · 更新于 {{ activeEntry.updatedAt }}</span>
          <span>{{ activeEntry.content.length }} 字</span>
        </div>
      </div>

      <div v-else class="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p class="text-sm text-muted-foreground">点击左侧 + 写下第一篇手记</p>
        <button type="button" class="h-8 px-4 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer" @click="createEntry">
          新建手记
        </button>
      </div>
    </section>
  </div>
</template>
