<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import {
  Search,
  Plus,
  Check,
  Flame,
  Trophy,
  CalendarDays,
  Pencil,
  Trash2,
} from 'lucide-vue-next';
import {
  useHabitsStore,
  HABIT_COLORS,
  computeHabitStreak,
  getRecentDateKeys,
  type HabitItem,
} from '@/stores/habits';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { useClockTick } from '@/composables/useClockTick';

const props = defineProps<{ active?: boolean }>();

const store = useHabitsStore();
const { now: habitClockNow } = useClockTick(false);
const searchQuery = ref('');
const selectedId = ref<string | null>(store.habits[0]?.id ?? null);
const mobileSidebarOpen = ref(false);
const editingMode = ref<'none' | 'create' | 'edit'>('none');

const formName = ref('');
const formNote = ref('');
const formColor = ref('#10b981');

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

const filteredHabits = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return store.habits;
  return store.habits.filter(
    (h) => h.name.toLowerCase().includes(q) || h.note.toLowerCase().includes(q)
  );
});

const selectedHabit = computed<HabitItem | null>(() => {
  if (!selectedId.value) return store.habits[0] || null;
  return store.habits.find((h) => h.id === selectedId.value) || store.habits[0] || null;
});

const today = computed(() => {
  const d = habitClockNow.value;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
});
const last28Days = computed(() => {
  void today.value;
  return getRecentDateKeys(28);
});

const selectedStats = computed(() => {
  const h = selectedHabit.value;
  if (!h) return { streak: 0, total: 0, rate28: 0, checkedToday: false };
  const streak = computeHabitStreak(h.records);
  const total = h.records.length;
  const set = new Set(h.records);
  const done28 = last28Days.value.filter((k) => set.has(k)).length;
  return {
    streak,
    total,
    rate28: Math.round((done28 / 28) * 100),
    checkedToday: set.has(today.value),
  };
});

function selectHabit(id: string) {
  selectedId.value = id;
  editingMode.value = 'none';
  mobileSidebarOpen.value = false;
}

function startCreate() {
  formName.value = '';
  formNote.value = '';
  formColor.value = HABIT_COLORS[0].hex;
  editingMode.value = 'create';
  mobileSidebarOpen.value = false;
}

function startEdit() {
  const h = selectedHabit.value;
  if (!h) return;
  formName.value = h.name;
  formNote.value = h.note;
  formColor.value = h.color;
  editingMode.value = 'edit';
}

function saveForm() {
  if (!formName.value.trim()) {
    toast.error('请输入习惯名称');
    return;
  }
  if (editingMode.value === 'create') {
    const created = store.addHabit({
      name: formName.value,
      note: formNote.value,
      color: formColor.value,
    });
    selectedId.value = created.id;
    toast.success('已添加习惯');
  } else if (editingMode.value === 'edit' && selectedHabit.value) {
    store.updateHabit(selectedHabit.value.id, {
      name: formName.value,
      note: formNote.value,
      color: formColor.value,
    });
    toast.success('已保存修改');
  }
  editingMode.value = 'none';
}

async function handleDelete() {
  const h = selectedHabit.value;
  if (!h) return;
  const ok = await confirmDialog({
    title: '删除习惯',
    message: `确定要删除习惯「${h.name}」及其所有打卡记录吗？`,
    confirmText: '确认删除',
    destructive: true,
  });
  if (!ok) return;
  store.deleteHabit(h.id);
  selectedId.value = store.habits[0]?.id ?? null;
  editingMode.value = 'none';
  toast.success('已删除习惯');
}

function handleToggleDate(dateKey: string) {
  const h = selectedHabit.value;
  if (!h) return;
  const checked = store.toggleCheck(h.id, dateKey);
  if (dateKey === today.value && checked) {
    toast.success(`已完成「${h.name}」`);
  }
}
</script>

<template>
  <div class="h-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[248px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 transition-transform md:translate-x-0 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl translate-x-0'
          : 'hidden md:flex'
      "
    >
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索习惯..."
            class="w-full h-8 pl-8 pr-2.5 rounded-full bg-muted/60 text-xs outline-none placeholder:text-muted-foreground/70"
          />
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 hover:opacity-90 active:scale-95 transition-all cursor-pointer"
          title="新建习惯"
          @click="startCreate"
        >
          <Plus class="size-4" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <button
          v-for="h in filteredHabits"
          :key="h.id"
          type="button"
          class="w-full flex items-center justify-between gap-2.5 px-2.5 py-2.5 rounded-xl text-left transition-colors cursor-pointer"
          :class="
            selectedHabit?.id === h.id && editingMode === 'none'
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-muted/60 text-foreground'
          "
          @click="selectHabit(h.id)"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span
              class="size-2.5 rounded-full shrink-0"
              :style="{
                backgroundColor:
                  selectedHabit?.id === h.id && editingMode === 'none' ? '#ffffff' : h.color,
              }"
            />
            <div class="min-w-0">
              <div class="text-xs font-medium truncate">{{ h.name }}</div>
              <div class="text-[10.5px] opacity-70 tabular-nums mt-0.5">
                连续 {{ computeHabitStreak(h.records) }} 天
              </div>
            </div>
          </div>

          <span
            v-if="store.isChecked(h.id)"
            class="size-5 rounded-full flex items-center justify-center shrink-0"
            :class="
              selectedHabit?.id === h.id && editingMode === 'none'
                ? 'bg-white/25 text-white'
                : 'bg-emerald-500/15 text-emerald-500'
            "
          >
            <Check class="size-3 stroke-[2.5]" />
          </span>
        </button>

        <div
          v-if="filteredHabits.length === 0"
          class="py-10 text-center text-xs text-muted-foreground"
        >
          暂无匹配习惯
        </div>
      </div>

      <div class="p-3 border-t border-border/60 text-[11px] text-muted-foreground flex items-center justify-between tabular-nums">
        <span>今日完成</span>
        <span class="font-semibold text-foreground">
          {{ store.todayCompletedCount }} / {{ store.habits.length }} ({{ store.todayProgress }}%)
        </span>
      </div>
    </aside>

    <!-- Mobile Backdrop -->
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Content -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- Inline Create / Edit Panel -->
      <div v-if="editingMode !== 'none'" class="max-w-xl mx-auto space-y-5">
        <div class="flex items-center justify-between">
          <h2 class="text-lg font-semibold">
            {{ editingMode === 'create' ? '新建习惯' : '编辑习惯' }}
          </h2>
          <button
            type="button"
            class="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            @click="editingMode = 'none'"
          >
            取消
          </button>
        </div>

        <div class="space-y-4">
          <div class="space-y-1.5">
            <label class="text-xs font-medium text-muted-foreground">习惯名称</label>
            <input
              v-model="formName"
              type="text"
              placeholder="例如：早起冥想 10 分钟、背 20 个单词..."
              class="w-full h-10 px-3.5 rounded-xl bg-muted/50 border border-border/60 text-sm outline-none"
              @keydown.enter="saveForm"
            />
          </div>

          <div class="space-y-1.5">
            <label class="text-xs font-medium text-muted-foreground">目标说明（可选）</label>
            <input
              v-model="formNote"
              type="text"
              placeholder="写一句给自己坚持下去的理由"
              class="w-full h-10 px-3.5 rounded-xl bg-muted/50 border border-border/60 text-sm outline-none"
            />
          </div>

          <div class="space-y-2">
            <label class="text-xs font-medium text-muted-foreground">主题颜色</label>
            <div class="flex items-center gap-2.5">
              <button
                v-for="c in HABIT_COLORS"
                :key="c.id"
                type="button"
                class="size-7 rounded-full transition-transform hover:scale-110 cursor-pointer flex items-center justify-center"
                :style="{ backgroundColor: c.hex }"
                :class="formColor === c.hex ? 'ring-2 ring-offset-2 ring-foreground ring-offset-background' : ''"
                :title="c.label"
                @click="formColor = c.hex"
              >
                <Check v-if="formColor === c.hex" class="size-3.5 text-white stroke-[3]" />
              </button>
            </div>
          </div>

          <div class="pt-2 flex items-center gap-2.5">
            <button
              type="button"
              class="h-9 px-5 rounded-full bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 active:scale-95 transition-all cursor-pointer"
              @click="saveForm"
            >
              保存习惯
            </button>
            <button
              type="button"
              class="h-9 px-4 rounded-full bg-muted text-foreground text-xs font-medium hover:bg-muted/80 transition-colors cursor-pointer"
              @click="editingMode = 'none'"
            >
              取消
            </button>
          </div>
        </div>
      </div>

      <!-- Detail View -->
      <div v-else-if="selectedHabit" class="max-w-2xl mx-auto space-y-6">
        <!-- Hero Check-in Card -->
        <div
          class="rounded-3xl p-5 sm:p-6 text-white relative overflow-hidden"
          :style="{
            background: `linear-gradient(135deg, ${selectedHabit.color} 0%, ${selectedHabit.color}cc 100%)`,
          }"
        >
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0">
              <h2 class="text-xl sm:text-2xl font-bold tracking-tight truncate">
                {{ selectedHabit.name }}
              </h2>
              <p v-if="selectedHabit.note" class="text-xs sm:text-sm text-white/80 mt-1">
                {{ selectedHabit.note }}
              </p>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                class="size-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors cursor-pointer"
                title="编辑"
                @click="startEdit"
              >
                <Pencil class="size-3.5" />
              </button>
              <button
                type="button"
                class="size-8 rounded-full bg-white/15 hover:bg-rose-500/80 flex items-center justify-center transition-colors cursor-pointer"
                title="删除"
                @click="handleDelete"
              >
                <Trash2 class="size-3.5" />
              </button>
            </div>
          </div>

          <div class="mt-6 flex items-center justify-between gap-4">
            <div class="text-xs text-white/85 tabular-nums">
              今日日期 · {{ today }}
            </div>
            <button
              type="button"
              class="h-10 px-5 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shadow-sm"
              :class="
                selectedStats.checkedToday
                  ? 'bg-white/25 text-white hover:bg-white/30'
                  : 'bg-white text-zinc-900 hover:bg-white/95'
              "
              @click="handleToggleDate(today)"
            >
              <Check class="size-4 stroke-[2.5]" />
              <span>{{ selectedStats.checkedToday ? '今日已打卡' : '立即打卡' }}</span>
            </button>
          </div>
        </div>

        <!-- 3 Stat Cards -->
        <div class="grid grid-cols-3 gap-3">
          <div class="rounded-2xl p-4 bg-muted/40 border border-border/50">
            <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Flame class="size-3.5 text-amber-500" />
              <span>当前连续</span>
            </div>
            <div class="text-2xl font-bold tabular-nums mt-1.5">
              {{ selectedStats.streak }}
              <span class="text-xs font-normal text-muted-foreground">天</span>
            </div>
          </div>

          <div class="rounded-2xl p-4 bg-muted/40 border border-border/50">
            <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Trophy class="size-3.5 text-emerald-500" />
              <span>累计打卡</span>
            </div>
            <div class="text-2xl font-bold tabular-nums mt-1.5">
              {{ selectedStats.total }}
              <span class="text-xs font-normal text-muted-foreground">次</span>
            </div>
          </div>

          <div class="rounded-2xl p-4 bg-muted/40 border border-border/50">
            <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <CalendarDays class="size-3.5 text-sky-500" />
              <span>近 28 天</span>
            </div>
            <div class="text-2xl font-bold tabular-nums mt-1.5">
              {{ selectedStats.rate28 }}%
            </div>
          </div>
        </div>

        <!-- 28-Day Heatmap -->
        <div class="rounded-2xl p-4 sm:p-5 bg-muted/35 border border-border/50 space-y-3">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold">近 28 天打卡记录</span>
            <span class="text-[11px] text-muted-foreground">点击方块可补卡或取消</span>
          </div>

          <div class="grid grid-cols-7 gap-2">
            <button
              v-for="dk in last28Days"
              :key="dk"
              type="button"
              class="aspect-square rounded-xl flex flex-col items-center justify-center text-[11px] tabular-nums font-medium transition-all hover:scale-105 active:scale-95 cursor-pointer border"
              :style="
                selectedHabit.records.includes(dk)
                  ? {
                      backgroundColor: selectedHabit.color,
                      borderColor: selectedHabit.color,
                      color: '#ffffff',
                    }
                  : undefined
              "
              :class="
                selectedHabit.records.includes(dk)
                  ? 'shadow-xs'
                  : dk === today
                    ? 'bg-background border-primary/60 text-foreground'
                    : 'bg-background/60 border-border/50 text-muted-foreground hover:text-foreground'
              "
              :title="dk"
              @click="handleToggleDate(dk)"
            >
              <span>{{ dk.slice(8) }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Empty State -->
      <div v-else class="h-full flex flex-col items-center justify-center gap-3 text-center">
        <p class="text-sm text-muted-foreground">还没有任何习惯，现在开始养成第一个好习惯吧</p>
        <button
          type="button"
          class="h-9 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          @click="startCreate"
        >
          <Plus class="size-3.5" />
          <span>新建习惯</span>
        </button>
      </div>
    </main>
  </div>
</template>
