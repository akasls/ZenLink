<script setup lang="ts">
import { ref, computed } from 'vue';
import {
  X,
  Plus,
  Upload,
  Search,
  Trash2,
  MessageSquare,
  FileText,
  Image as ImageIcon,
  Folder,
  Hash,
  Share2,
  Recycle,
  CalendarPlus,
  Network,
} from 'lucide-vue-next';
import {
  ADMIN_TAB_GROUPS,
  REMINDER_FILTERS,
  CLIPBOARD_TYPES,
  SNIPPET_CATS,
} from './window-sidebar-config';
import { useAuthStore } from '@/stores/auth';
import type {
  NotesSidebarState,
  AiSidebarState,
  ImgbedSidebarState,
  ReminderSidebarState,
  ClipboardSidebarState,
  ClipboardFilterType,
  DriveSidebarState,
  SnippetSidebarState,
  SnippetCategoryFilter,
} from '@/types/plugin-events';

const props = defineProps<{
  activeView: string;
  mobileListOpen: boolean;
  sidebarSearch: string;
  activeBottomView: string | null;
  selectedAdminTab: string;
  notesData: NotesSidebarState;
  aiData: AiSidebarState;
  imgbedData: ImgbedSidebarState;
  reminderData: ReminderSidebarState;
  clipboardData: ClipboardSidebarState;
  driveData: DriveSidebarState;
  snippetData: SnippetSidebarState;
}>();

const emit = defineEmits<{
  'update:mobileListOpen': [open: boolean];
  'update:sidebarSearch': [q: string];
  'update:activeBottomView': [view: string | null];
  selectAdminTab: [tab: string];
  createNote: [];
  filterNoteCategory: [catId: number | null];
  filterNoteTag: [tag: string | null];
  openNoteGraph: [];
  openNoteShares: [];
  openNoteTrash: [];
  newAiChat: [];
  selectAiChat: [id: string];
  deleteAiChat: [id: string];
  selectImgbedCategory: [cid: string | number];
  uploadImgbed: [];
  openImgbedTrash: [];
  selectReminderFilter: [f: string];
  createReminder: [];
  openReminderIcs: [];
  selectClipboardType: [t: ClipboardFilterType];
  createClipboard: [];
  openClipboardShares: [];
  openClipboardTrash: [];
  selectDriveMount: [mp: string];
  driveUpload: [];
  driveShares: [];
  driveTrash: [];
  selectSnippetCategory: [c: SnippetCategoryFilter];
  createSnippet: [];
  openSnippetTrash: [];
}>();

const asideRef = ref<HTMLElement | null>(null);
const authStore = useAuthStore();
const ADMIN_ONLY_TABS = new Set(['ai', 'notify', 'automations', 'site', 'api', 'logs']);
const visibleAdminTabGroups = computed(() =>
  ADMIN_TAB_GROUPS.map((group) => ({
    ...group,
    tabs: authStore.isAdmin ? group.tabs : group.tabs.filter((t) => !ADMIN_ONLY_TABS.has(t.id)),
  })).filter((group) => group.tabs.length > 0)
);

const searchModel = computed({
  get: () => props.sidebarSearch,
  set: (v: string) => emit('update:sidebarSearch', v),
});

const filteredAiConversations = computed(() => {
  const q = props.sidebarSearch.trim().toLowerCase();
  if (!q) return props.aiData.conversations;
  return props.aiData.conversations.filter((c) => String(c.title || '新对话').toLowerCase().includes(q));
});

function closeMobile() {
  emit('update:mobileListOpen', false);
}

function setBottomView(v: string | null) {
  emit('update:activeBottomView', v);
}

function handleSearchKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.sidebarSearch) {
    e.stopPropagation();
    emit('update:sidebarSearch', '');
  }
}

function focusSearch(): boolean {
  const input = asideRef.value?.querySelector<HTMLInputElement>('input[data-sidebar-search]');
  if (!input) return false;
  input.focus();
  input.select();
  return true;
}

function clipboardCount(id: 'all' | 'text' | 'image' | 'file'): number {
  if (id === 'all') return props.clipboardData.total || 0;
  if (id === 'text') return props.clipboardData.textCount || 0;
  if (id === 'image') return props.clipboardData.imageCount || 0;
  return props.clipboardData.fileCount || 0;
}

defineExpose({ focusSearch });
</script>

<template>
  <aside
    ref="asideRef"
    class="zen-window-aside w-52 sm:w-56 border-r flex-col shrink-0 overflow-hidden z-20 transition-all"
    :class="mobileListOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
    :style="{
      backgroundColor: 'var(--zen-window-header)',
      borderColor: 'var(--zen-glass-border)',
    }"
  >
    <!-- 1. 在线笔记：左边放分类 + 标签（清晰分区），右边显示笔记列表与编辑器！ -->
    <template v-if="activeView === 'notes'">
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchModel"
            data-sidebar-search
            type="text"
            placeholder="搜索笔记..."
            aria-label="搜索笔记"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown="handleSearchKeydown"
          />
          <button
            v-if="searchModel"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchModel = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          title="新建笔记"
          aria-label="新建笔记"
          @click="setBottomView(null); emit('createNote'); closeMobile()"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-2">
        <div class="space-y-0.5">
          <button
            type="button"
            class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
            :class="
              !activeBottomView && notesData.selectedCategoryId === null && !notesData.selectedTag
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-foreground/85 hover:bg-foreground/[0.06]'
            "
            @click="setBottomView(null); emit('filterNoteCategory', null); emit('filterNoteTag', null); closeMobile()"
          >
            <span class="flex items-center gap-2 min-w-0">
              <FileText class="size-3.5 shrink-0 opacity-85" />
              <span class="truncate">全部笔记</span>
            </span>
            <span class="text-[10px] font-mono opacity-80">{{ notesData.notes.length }}</span>
          </button>

          <button
            v-for="cat in notesData.categories"
            :key="cat.id"
            type="button"
            class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
            :class="
              !activeBottomView && notesData.selectedCategoryId === cat.id
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-foreground/85 hover:bg-foreground/[0.06]'
            "
            @click="setBottomView(null); emit('filterNoteCategory', cat.id); closeMobile()"
          >
            <span class="flex items-center gap-2 min-w-0">
              <Folder class="size-3.5 shrink-0 opacity-85" />
              <span class="truncate">{{ cat.name }}</span>
            </span>
            <span v-if="(cat.count ?? cat.note_count) != null" class="text-[10px] font-mono opacity-80">
              {{ cat.count ?? cat.note_count }}
            </span>
          </button>
        </div>

        <div v-if="notesData.tags.length > 0" class="pt-2 border-t space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <button
            v-for="t in notesData.tags"
            :key="t.name"
            type="button"
            class="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs transition-colors cursor-pointer text-left"
            :class="
              !activeBottomView && notesData.selectedTag === t.name
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-foreground/80 hover:bg-foreground/[0.06]'
            "
            @click="setBottomView(null); emit('filterNoteTag', t.name); closeMobile()"
          >
            <span class="flex items-center gap-2 min-w-0">
              <Hash class="size-3 shrink-0 opacity-75" />
              <span class="truncate">{{ t.name }}</span>
            </span>
            <span class="text-[10px] font-mono opacity-75">{{ t.count }}</span>
          </button>
        </div>
      </div>
      <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'note-graph'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="setBottomView('note-graph'); emit('openNoteGraph'); closeMobile()"
        >
          <Network class="size-3.5 opacity-80" />
          <span>知识图谱</span>
        </button>
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'note-shares'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="setBottomView('note-shares'); emit('openNoteShares'); closeMobile()"
        >
          <Share2 class="size-3.5 opacity-80" />
          <span>分享管理</span>
        </button>
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'note-trash'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="setBottomView('note-trash'); emit('openNoteTrash'); closeMobile()"
        >
          <Recycle class="size-3.5 opacity-80" />
          <span>回收站</span>
        </button>
      </div>
    </template>

    <!-- 2. AI 助手：左侧搜索 + 新建对话 + 会话列表 -->
    <template v-else-if="activeView === 'ai'">
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchModel"
            data-sidebar-search
            type="text"
            placeholder="搜索对话..."
            aria-label="搜索对话"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown="handleSearchKeydown"
          />
          <button
            v-if="searchModel"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchModel = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          title="开启新对话"
          aria-label="开启新对话"
          @click="emit('newAiChat'); closeMobile()"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <div
          v-for="c in filteredAiConversations"
          :key="c.id"
          role="button"
          tabindex="0"
          class="group flex items-center justify-between gap-1.5 px-3 py-2.5 rounded-xl text-xs transition-colors cursor-pointer"
          :class="aiData.activeConversationId === c.id ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
          @click="emit('selectAiChat', c.id); closeMobile()"
          @keydown.enter="emit('selectAiChat', c.id); closeMobile()"
          @keydown.space.prevent="emit('selectAiChat', c.id); closeMobile()"
        >
          <div class="flex items-center gap-2 min-w-0">
            <MessageSquare class="size-3.5 shrink-0 opacity-80" />
            <span class="truncate">{{ c.title || '新对话' }}</span>
          </div>
          <button
            type="button"
            class="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 size-6 rounded-full hover:bg-black/15 flex items-center justify-center shrink-0 transition-opacity cursor-pointer"
            title="删除对话"
            aria-label="删除对话"
            @click.stop="emit('deleteAiChat', c.id)"
          >
            <Trash2 class="size-3" />
          </button>
        </div>
        <div v-if="filteredAiConversations.length === 0" class="py-10 px-3 text-center text-xs text-muted-foreground space-y-2">
          <div>{{ searchModel.trim() ? '未找到匹配对话' : '暂无历史对话' }}</div>
          <button
            v-if="searchModel.trim()"
            type="button"
            class="px-2.5 py-1 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-[11px] text-foreground transition-colors cursor-pointer"
            @click="searchModel = ''"
          >
            清空搜索
          </button>
        </div>
      </div>
    </template>

    <!-- 3. 云剪贴板：统一左侧顶部搜索 + 中部类型过滤 + 左下角分享管理与回收站 -->
    <template v-else-if="activeView === 'clipboard'">
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchModel"
            data-sidebar-search
            type="text"
            placeholder="搜索闪传..."
            aria-label="搜索闪传"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown="handleSearchKeydown"
          />
          <button
            v-if="searchModel"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchModel = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          title="新建闪传"
          aria-label="新建闪传"
          @click="emit('createClipboard'); closeMobile()"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>
      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <button
          v-for="t in CLIPBOARD_TYPES"
          :key="t.id"
          type="button"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            !activeBottomView && clipboardData.activeType === t.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.06]'
          "
          @click="setBottomView(null); emit('selectClipboardType', t.id); closeMobile()"
        >
          <span class="flex items-center gap-2">
            <component :is="t.icon" class="size-3.5 opacity-85" />
            <span>{{ t.label }}</span>
          </span>
          <span class="text-[10px] font-mono opacity-80">{{ clipboardCount(t.id) }}</span>
        </button>
      </div>
      <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'clip-shares'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="setBottomView('clip-shares'); emit('openClipboardShares'); closeMobile()"
        >
          <Share2 class="size-3.5 opacity-80" />
          <span>分享管理</span>
        </button>
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'clip-trash'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="setBottomView('clip-trash'); emit('openClipboardTrash'); closeMobile()"
        >
          <Recycle class="size-3.5 opacity-80" />
          <span>回收站</span>
        </button>
      </div>
    </template>

    <!-- 4. 待办提醒：左侧视图导航 + 新建 -->
    <template v-else-if="activeView === 'reminders'">
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchModel"
            data-sidebar-search
            type="text"
            placeholder="搜索待办..."
            aria-label="搜索待办"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown="handleSearchKeydown"
          />
          <button
            v-if="searchModel"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchModel = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          title="新建待办"
          aria-label="新建待办"
          @click="emit('createReminder'); closeMobile()"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>
      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <button
          v-for="f in REMINDER_FILTERS"
          :key="f.id"
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            !activeBottomView && reminderData.activeFilter === f.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.06]'
          "
          @click="setBottomView(null); emit('selectReminderFilter', f.id); closeMobile()"
        >
          <component :is="f.icon" class="size-3.5 opacity-85" />
          <span>{{ f.label }}</span>
        </button>
      </div>
      <div class="p-2 border-t shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'rem-ics'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          title="获取日历订阅地址 (.ics)"
          @click="setBottomView('rem-ics'); emit('openReminderIcs'); closeMobile()"
        >
          <CalendarPlus class="size-3.5 opacity-80" />
          <span>日历订阅 (.ics)</span>
        </button>
      </div>
    </template>

    <!-- 5. 代码片段：左侧分类导航 + 新建 -->
    <template v-else-if="activeView === 'snippets'">
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchModel"
            data-sidebar-search
            type="text"
            placeholder="搜索片段..."
            aria-label="搜索片段"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown="handleSearchKeydown"
          />
          <button
            v-if="searchModel"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchModel = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          title="新建片段"
          aria-label="新建片段"
          @click="emit('createSnippet'); closeMobile()"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>
      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <button
          v-for="c in SNIPPET_CATS"
          :key="c.id"
          type="button"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            !activeBottomView && snippetData.categoryFilter === c.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.06]'
          "
          @click="setBottomView(null); emit('selectSnippetCategory', c.id); closeMobile()"
        >
          <span class="flex items-center gap-2">
            <component :is="c.icon" class="size-3.5 opacity-85" />
            <span>{{ c.label }}</span>
          </span>
          <span v-if="snippetData.categoryCounts?.[c.id] != null" class="text-[10px] font-mono opacity-80">
            {{ snippetData.categoryCounts[c.id] }}
          </span>
        </button>
      </div>
      <div class="p-2 border-t shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'snip-trash'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="setBottomView('snip-trash'); emit('openSnippetTrash'); closeMobile()"
        >
          <Recycle class="size-3.5 opacity-80" />
          <span>回收站</span>
        </button>
      </div>
    </template>

    <!-- 6. 云盘文件：左侧搜索+上传 + 挂载点列表 + 左下角分享与回收站 -->
    <template v-else-if="activeView === 'openlist'">
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchModel"
            data-sidebar-search
            type="text"
            placeholder="搜索当前目录..."
            aria-label="搜索当前目录"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown="handleSearchKeydown"
          />
          <button
            v-if="searchModel"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchModel = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          v-if="driveData.canUpload"
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          title="上传文件"
          aria-label="上传文件"
          @click="emit('driveUpload'); closeMobile()"
        >
          <Upload class="size-3.5 stroke-[2.2]" />
        </button>
      </div>
      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <button
          v-for="d in driveData.drives"
          :key="d.id"
          type="button"
          :aria-current="driveData.activeMountPath === d.mount_path ? 'page' : undefined"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            !activeBottomView && driveData.activeMountPath === d.mount_path
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.06]'
          "
          @click="setBottomView(null); emit('selectDriveMount', d.mount_path); closeMobile()"
        >
          <Folder class="size-3.5 opacity-85 shrink-0" />
          <span class="truncate">{{ d.name }}</span>
        </button>
        <div v-if="driveData.drives.length === 0" class="py-10 text-center text-xs text-muted-foreground">
          暂无已挂载云盘
        </div>
      </div>
      <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'drive-shares'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="setBottomView('drive-shares'); emit('driveShares'); closeMobile()"
        >
          <Share2 class="size-3.5 opacity-80" />
          <span>分享管理</span>
        </button>
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06] transition-colors cursor-pointer text-left"
          @click="emit('driveTrash'); closeMobile()"
        >
          <Recycle class="size-3.5 opacity-80" />
          <span>回收站</span>
        </button>
      </div>
    </template>

    <!-- 7. 图床管理：左侧搜索+上传 + 相册分类 + 底部回收站 -->
    <template v-else-if="activeView === 'imgbed'">
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchModel"
            data-sidebar-search
            type="text"
            placeholder="搜索图片..."
            aria-label="搜索图片"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown="handleSearchKeydown"
          />
          <button
            v-if="searchModel"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchModel = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          title="上传图片"
          aria-label="上传图片"
          @click="emit('uploadImgbed'); closeMobile()"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>
      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <button
          type="button"
          :aria-current="imgbedData.selectedCategoryId === 'all' ? 'page' : undefined"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            !activeBottomView && imgbedData.selectedCategoryId === 'all'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.06]'
          "
          @click="setBottomView(null); emit('selectImgbedCategory', 'all'); closeMobile()"
        >
          <span class="flex items-center gap-2">
            <ImageIcon class="size-3.5 opacity-85" />
            <span>全部图片</span>
          </span>
          <span class="text-[10px] font-mono opacity-80">{{ imgbedData.total }}</span>
        </button>
        <button
          v-for="cat in imgbedData.categories"
          :key="cat.id"
          type="button"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            !activeBottomView && String(imgbedData.selectedCategoryId) === String(cat.id)
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.06]'
          "
          @click="setBottomView(null); emit('selectImgbedCategory', cat.id); closeMobile()"
        >
          <span class="flex items-center gap-2 min-w-0">
            <Folder class="size-3.5 shrink-0 opacity-85" />
            <span class="truncate">{{ cat.name }}</span>
          </span>
          <span class="text-[10px] font-mono opacity-80">{{ cat.count }}</span>
        </button>
      </div>
      <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <button
          type="button"
          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="
            activeBottomView === 'img-trash'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="setBottomView('img-trash'); emit('openImgbedTrash'); closeMobile()"
        >
          <Recycle class="size-3.5 opacity-80" />
          <span>回收站</span>
        </button>
      </div>
    </template>

    <!-- 8. 系统设置：原生 macOS 分组左侧菜单 -->
    <template v-else-if="activeView === 'admin'">
      <nav class="flex-1 overflow-y-auto p-2.5 space-y-3.5">
        <div v-for="group in visibleAdminTabGroups" :key="group.label" class="space-y-0.5">
          <div class="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/75">
            {{ group.label }}
          </div>
          <button
            v-for="tab in group.tabs"
            :key="tab.id"
            type="button"
            :aria-current="selectedAdminTab === tab.id ? 'page' : undefined"
            class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
            :class="
              selectedAdminTab === tab.id
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-foreground/85 hover:bg-foreground/[0.06]'
            "
            @click="emit('selectAdminTab', tab.id); closeMobile()"
          >
            <component :is="tab.icon" class="size-3.5 opacity-85 shrink-0" />
            <span class="truncate">{{ tab.label }}</span>
          </button>
        </div>
      </nav>
    </template>
  </aside>
</template>

<style scoped>
.zen-window-aside button:focus-visible,
.zen-window-aside [role='button']:focus-visible {
  outline: 2px solid hsl(var(--primary) / 0.65);
  outline-offset: -2px;
}
.zen-window-aside button:active {
  transform: scale(0.985);
}
.zen-window-aside .font-mono {
  font-variant-numeric: tabular-nums;
}
</style>
