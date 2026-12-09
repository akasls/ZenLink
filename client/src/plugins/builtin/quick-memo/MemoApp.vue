<script setup lang="ts">
import { ref, computed, nextTick } from 'vue';
import { Search, Plus, Trash2, FilePlus2, List } from 'lucide-vue-next';
import { useMemoStore } from '@/stores/memos';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';

const memoStore = useMemoStore();
const searchQuery = ref('');
const mobileListOpen = ref(false);
const titleInputRef = ref<HTMLInputElement | null>(null);

const filteredMemos = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return memoStore.memos;
  return memoStore.memos.filter(
    (m) =>
      (m.title || '').toLowerCase().includes(q) ||
      (m.content || '').toLowerCase().includes(q)
  );
});

const currentMemo = computed(() => memoStore.activeMemo);

function formatListDate(ts: string): string {
  return String(ts || '').replace(/-/g, '/').slice(0, 16);
}

function handleCreate() {
  memoStore.createMemo({ title: '', content: '' });
  mobileListOpen.value = false;
  nextTick(() => titleInputRef.value?.focus());
}

async function handleDelete(id: string) {
  const target = memoStore.memos.find((m) => m.id === id);
  if (target && (target.title.trim() || target.content.trim())) {
    try {
      await confirmBox(`确定要删除备忘录「${target.title.trim() || '无标题备忘录'}」吗？`, '删除备忘录', {
        confirmText: '删除',
        destructive: true,
      });
    } catch {
      return;
    }
  }
  memoStore.deleteMemo(id);
  toast.success('已删除备忘录');
}

function onTitleInput(e: Event) {
  if (!currentMemo.value) return;
  memoStore.updateMemo(currentMemo.value.id, { title: (e.target as HTMLInputElement).value });
}

function onContentInput(e: Event) {
  if (!currentMemo.value) return;
  memoStore.updateMemo(currentMemo.value.id, { content: (e.target as HTMLTextAreaElement).value });
}

defineExpose({
  selectMemo: (id: string) => {
    memoStore.selectMemo(id);
    mobileListOpen.value = false;
  },
  createNew: handleCreate,
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <!-- Mobile Drawer Backdrop -->
    <div
      v-if="mobileListOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px] transition-opacity"
      aria-hidden="true"
      @click="mobileListOpen = false"
    />

    <!-- Left Column: Search + '+' Button + Memo List -->
    <aside
      class="w-60 sm:w-64 border-r flex-col shrink-0 overflow-hidden z-20"
      :class="mobileListOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div class="p-3.5 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索备忘录..."
            class="w-full h-8 pl-8 pr-2.5 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-colors"
          />
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary hover:opacity-90 text-primary-foreground flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-opacity"
          title="新建备忘录"
          @click="handleCreate"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
        <div
          v-for="m in filteredMemos"
          :key="m.id"
          class="group relative rounded-xl px-3 py-2.5 cursor-pointer transition-colors"
          :class="
            currentMemo?.id === m.id
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.05]'
          "
          @click="memoStore.selectMemo(m.id); mobileListOpen = false"
        >
          <div class="flex items-center justify-between gap-1.5">
            <span class="text-xs font-semibold truncate">
              {{ m.title.trim() || '无标题备忘录' }}
            </span>
            <button
              type="button"
              class="opacity-0 group-hover:opacity-100 size-5 rounded-full flex items-center justify-center shrink-0 transition-all cursor-pointer"
              :class="
                currentMemo?.id === m.id
                  ? 'text-primary-foreground/80 hover:text-primary-foreground hover:bg-black/15'
                  : 'text-muted-foreground hover:text-destructive hover:bg-destructive/15'
              "
              title="删除此条"
              @click.stop="handleDelete(m.id)"
            >
              <Trash2 class="size-3" />
            </button>
          </div>
          <div
            class="text-[11px] tabular-nums mt-0.5 truncate"
            :class="currentMemo?.id === m.id ? 'opacity-80' : 'text-muted-foreground/80'"
          >
            {{ formatListDate(m.updatedAt) }}
          </div>
        </div>

        <div v-if="filteredMemos.length === 0" class="py-12 text-center text-xs text-muted-foreground">
          暂无匹配的备忘录
        </div>
      </div>
    </aside>

    <!-- Right Column: Content Editor + Right-Side New Action & Timestamps -->
    <section class="flex-1 min-w-0 flex flex-col overflow-hidden">
      <!-- Editor Toolbar (Includes Right-Side Create Button & Mobile List Switcher) -->
      <div
        class="px-5 sm:px-7 pt-4 pb-3 border-b flex items-center justify-between gap-3 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2 flex-1 min-w-0">
          <button
            type="button"
            class="md:hidden size-8 rounded-lg bg-foreground/[0.06] text-muted-foreground hover:text-foreground flex items-center justify-center shrink-0 cursor-pointer"
            title="备忘录列表"
            @click="mobileListOpen = !mobileListOpen"
          >
            <List class="size-4" />
          </button>

          <input
            v-if="currentMemo"
            ref="titleInputRef"
            :value="currentMemo.title"
            type="text"
            placeholder="输入备忘录标题..."
            class="flex-1 min-w-0 bg-transparent text-lg sm:text-xl font-bold text-foreground placeholder:text-muted-foreground/50 outline-none"
            @input="onTitleInput"
          />
          <span v-else class="text-sm text-muted-foreground">未选择备忘录</span>
        </div>

        <!-- Right-Side Actions: Create New Memo + Delete -->
        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            class="h-8 px-3 rounded-full bg-primary hover:opacity-90 text-primary-foreground text-xs font-medium inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition-opacity"
            title="新建备忘录"
            @click="handleCreate"
          >
            <FilePlus2 class="size-3.5" />
            <span>新建</span>
          </button>
          <button
            v-if="currentMemo"
            type="button"
            class="size-8 rounded-full bg-foreground/[0.06] hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer transition-colors"
            title="删除当前备忘录"
            @click="handleDelete(currentMemo.id)"
          >
            <Trash2 class="size-3.5" />
          </button>
        </div>
      </div>

      <!-- Main Writing Area -->
      <div v-if="currentMemo" class="flex-1 min-h-0 flex flex-col px-5 sm:px-7 py-4">
        <textarea
          :value="currentMemo.content"
          placeholder="开始记录想法、待办清单、灵感或工作笔记..."
          class="flex-1 w-full resize-none bg-transparent text-sm leading-7 text-foreground/90 placeholder:text-muted-foreground/55 outline-none"
          @input="onContentInput"
        />

        <!-- Bottom Timestamps Footer (Exact Touch from Reference Screenshot 1) -->
        <div
          class="pt-3 mt-2 border-t text-[11px] text-muted-foreground/75 tabular-nums flex items-center justify-between gap-2 flex-wrap shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <span>最后编辑：{{ currentMemo.updatedAt }}，创建：{{ currentMemo.createdAt }}</span>
          <span>共 {{ currentMemo.content.length }} 字</span>
        </div>
      </div>

      <!-- Empty State -->
      <div v-else class="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p class="text-sm text-muted-foreground m-0">还没有备忘录，立即新建一条吧</p>
        <button
          type="button"
          class="h-8 px-4 rounded-full bg-primary hover:opacity-90 text-primary-foreground text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-opacity"
          @click="handleCreate"
        >
          <Plus class="size-3.5" />
          <span>新建备忘录</span>
        </button>
      </div>
    </section>
  </div>
</template>
