<script setup lang="ts">
import { ref, computed } from 'vue';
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

defineProps<{ active?: boolean }>();

const store = useHabitsStore();
const { now: habitClockNow } = useClockTick(false);
const searchQuery = ref('');
const selectedId = ref<string | null>(store.habits[0]?.id ?? null);
const editingMode = ref<'none' | 'create' | 'edit'>('none');

const formName = ref('');
const formNote = ref('');
const formColor = ref('#10b981');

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
}

function startCreate() {
  formName.value = '';
  formNote.value = '';
  formColor.value = HABIT_COLORS[0].hex;
  editingMode.value = 'create';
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

function handleQuickCheck(h: HabitItem) {
  const checked = store.toggleCheck(h.id, today.value);
  if (checked) {
    toast.success(`已完成「${h.name}」`);
  }
}
</script>

<template>
  <!-- Full-Viewport Master-Detail Workspace (Zero Double Sidebar, Fills Large Screens Cleanly) -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[308px_1fr] xl:grid-cols-[348px_1fr] gap-5">
      <!-- Left Card: Habit List with Inline One-Click Check-in -->
      <aside
        class="shrink-0 lg:shrink rounded-3xl border p-4 flex flex-col gap-3.5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2 shrink-0">
          <div class="relative flex-1 min-w-0">
            <Search class="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="搜索习惯..."
              class="w-full h-9 pl-8 pr-3 rounded-full bg-foreground/[0.05] text-xs text-foreground outline-none placeholder:text-muted-foreground/70 focus:ring-2 focus:ring-primary/35 select-text"
            />
          </div>
          <button
            type="button"
            class="h-9 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 shrink-0 hover:opacity-92 active:scale-95 transition-all cursor-pointer shadow-xs"
            title="新建习惯"
            @click="startCreate"
          >
            <Plus class="size-3.5" />
            <span>新建</span>
          </button>
        </div>

        <div class="flex-1 space-y-1.5 overflow-y-auto scrollbar-none max-h-[260px] lg:max-h-none">
          <div
            v-for="h in filteredHabits"
            :key="h.id"
            class="flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-2xl transition-colors cursor-pointer"
            :class="
              selectedHabit?.id === h.id && editingMode === 'none'
                ? 'bg-foreground/[0.09] ring-1 ring-border/70'
                : 'hover:bg-foreground/[0.05]'
            "
            @click="selectHabit(h.id)"
          >
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <button
                type="button"
                class="size-5 rounded-full flex items-center justify-center shrink-0 transition-all border-[1.5px] cursor-pointer active:scale-90"
                :style="
                  store.isChecked(h.id)
                    ? { backgroundColor: h.color, borderColor: h.color, color: '#ffffff' }
                    : { borderColor: h.color }
                "
                :title="store.isChecked(h.id) ? '取消今日打卡' : '今日打卡'"
                @click.stop="handleQuickCheck(h)"
              >
                <Check v-if="store.isChecked(h.id)" class="size-3 stroke-[3]" />
              </button>
              <div class="min-w-0">
                <div
                  class="text-xs font-semibold text-foreground truncate"
                  :class="store.isChecked(h.id) ? 'opacity-65' : ''"
                >
                  {{ h.name }}
                </div>
                <div class="text-[10.5px] text-muted-foreground tabular-nums mt-0.5">
                  连续 {{ computeHabitStreak(h.records) }} 天 · 累计 {{ h.records.length }} 次
                </div>
              </div>
            </div>

            <span
              v-if="computeHabitStreak(h.records) > 0"
              class="inline-flex items-center gap-0.5 text-[11px] font-mono font-semibold text-amber-500 shrink-0"
            >
              <Flame class="size-3" />
              {{ computeHabitStreak(h.records) }}
            </span>
          </div>

          <div
            v-if="filteredHabits.length === 0"
            class="py-10 text-center text-xs text-muted-foreground"
          >
            暂无匹配习惯
          </div>
        </div>

        <!-- Daily Progress Summary Footer -->
        <div class="pt-3 border-t space-y-1.5 shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center justify-between text-[11px] tabular-nums">
            <span class="text-muted-foreground">今日进度</span>
            <span class="font-mono font-semibold text-foreground">
              {{ store.todayCompletedCount }} / {{ store.habits.length }} ({{ store.todayProgress }}%)
            </span>
          </div>
          <div class="h-1.5 rounded-full bg-foreground/[0.08] overflow-hidden">
            <div
              class="h-full rounded-full bg-emerald-500 transition-all duration-300"
              :style="{ width: `${store.todayProgress}%` }"
            />
          </div>
        </div>
      </aside>

      <!-- Right Area: Create/Edit Panel or Full-Width Habit Detail -->
      <section class="flex-1 min-w-0 flex flex-col">
        <!-- Create / Edit Panel -->
        <div
          v-if="editingMode !== 'none'"
          class="flex-1 rounded-3xl border p-6 sm:p-8 flex flex-col justify-between gap-6"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="space-y-5 max-w-xl">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-bold text-foreground m-0">
                {{ editingMode === 'create' ? '新建日常习惯' : '编辑习惯' }}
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
                  class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
                  @keydown.enter="saveForm"
                />
              </div>

              <div class="space-y-1.5">
                <label class="text-xs font-medium text-muted-foreground">目标说明（可选）</label>
                <input
                  v-model="formNote"
                  type="text"
                  placeholder="写一句给自己坚持下去的理由"
                  class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
                />
              </div>

              <div class="space-y-2">
                <label class="text-xs font-medium text-muted-foreground block">主题标识色</label>
                <div class="flex items-center gap-2.5 flex-wrap">
                  <button
                    v-for="c in HABIT_COLORS"
                    :key="c.id"
                    type="button"
                    class="size-8 rounded-full transition-transform hover:scale-110 cursor-pointer flex items-center justify-center"
                    :style="{ backgroundColor: c.hex }"
                    :class="formColor === c.hex ? 'ring-2 ring-offset-2 ring-foreground ring-offset-background' : ''"
                    :title="c.label"
                    @click="formColor = c.hex"
                  >
                    <Check v-if="formColor === c.hex" class="size-3.5 text-white stroke-[3]" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2.5 pt-4 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <button
              type="button"
              class="h-9 px-6 rounded-full bg-primary text-primary-foreground text-xs font-semibold hover:opacity-92 active:scale-95 transition-all cursor-pointer shadow-sm"
              @click="saveForm"
            >
              保存习惯
            </button>
            <button
              type="button"
              class="h-9 px-4 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-foreground text-xs font-medium transition-colors cursor-pointer"
              @click="editingMode = 'none'"
            >
              取消
            </button>
          </div>
        </div>

        <!-- Detail Dashboard -->
        <div v-else-if="selectedHabit" class="flex-1 flex flex-col gap-5">
          <!-- Hero Check-in Banner -->
          <div
            class="rounded-3xl p-6 text-white relative overflow-hidden shadow-md shrink-0"
            :style="{
              background: `linear-gradient(135deg, ${selectedHabit.color} 0%, ${selectedHabit.color}cc 100%)`,
            }"
          >
            <div class="flex items-start justify-between gap-4">
              <div class="min-w-0">
                <h2 class="text-xl sm:text-2xl font-bold tracking-tight truncate m-0">
                  {{ selectedHabit.name }}
                </h2>
                <p v-if="selectedHabit.note" class="text-xs sm:text-sm text-white/85 mt-1 mb-0">
                  {{ selectedHabit.note }}
                </p>
              </div>

              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  class="size-8 rounded-full bg-white/18 hover:bg-white/28 flex items-center justify-center transition-colors cursor-pointer"
                  title="编辑"
                  aria-label="编辑习惯"
                  @click="startEdit"
                >
                  <Pencil class="size-3.5" />
                </button>
                <button
                  type="button"
                  class="size-8 rounded-full bg-white/18 hover:bg-rose-500/85 flex items-center justify-center transition-colors cursor-pointer"
                  title="删除"
                  aria-label="删除习惯"
                  @click="handleDelete"
                >
                  <Trash2 class="size-3.5" />
                </button>
              </div>
            </div>

            <div class="mt-5 flex items-center justify-between gap-4 flex-wrap">
              <div class="text-xs text-white/85 font-mono tabular-nums">
                今日日期 · {{ today }}
              </div>
              <button
                type="button"
                class="h-9 px-5 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shadow-sm"
                :class="
                  selectedStats.checkedToday
                    ? 'bg-white/22 text-white hover:bg-white/30'
                    : 'bg-white text-zinc-900 hover:bg-white/95'
                "
                @click="handleToggleDate(today)"
              >
                <Check class="size-4 stroke-[2.5]" />
                <span>{{ selectedStats.checkedToday ? '今日已打卡' : '立即打卡' }}</span>
              </button>
            </div>
          </div>

          <!-- 3 Clean Stat Cards -->
          <div class="grid grid-cols-3 gap-2.5 sm:gap-4 shrink-0">
            <div
              class="rounded-2xl p-3 sm:p-4 border"
              :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs text-muted-foreground whitespace-nowrap">
                <Flame class="size-3.5 text-amber-500 shrink-0" />
                <span>当前连续</span>
              </div>
              <div class="text-xl sm:text-3xl font-bold font-mono tabular-nums text-foreground mt-1.5">
                {{ selectedStats.streak }}
                <span class="text-xs font-sans font-normal text-muted-foreground">天</span>
              </div>
            </div>

            <div
              class="rounded-2xl p-3 sm:p-4 border"
              :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs text-muted-foreground whitespace-nowrap">
                <Trophy class="size-3.5 text-emerald-500 shrink-0" />
                <span>累计打卡</span>
              </div>
              <div class="text-xl sm:text-3xl font-bold font-mono tabular-nums text-foreground mt-1.5">
                {{ selectedStats.total }}
                <span class="text-xs font-sans font-normal text-muted-foreground">次</span>
              </div>
            </div>

            <div
              class="rounded-2xl p-3 sm:p-4 border"
              :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs text-muted-foreground whitespace-nowrap">
                <CalendarDays class="size-3.5 text-sky-500 shrink-0" />
                <span>近 28 天</span>
              </div>
              <div class="text-xl sm:text-3xl font-bold font-mono tabular-nums text-foreground mt-1.5">
                {{ selectedStats.rate28 }}%
              </div>
            </div>
          </div>

          <!-- 28-Day Interactive Calendar (Bounded Clean Height for Wide Screens) -->
          <div
            class="flex-1 rounded-3xl p-5 border flex flex-col justify-between gap-4"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-foreground">近 28 天打卡记录</span>
              <span class="text-[11px] text-muted-foreground">点击任意日期补卡或取消</span>
            </div>

            <div class="grid grid-cols-7 gap-2.5 flex-1">
              <button
                v-for="dk in last28Days"
                :key="dk"
                type="button"
                class="min-h-11 rounded-xl flex flex-col items-center justify-center text-xs font-mono tabular-nums font-semibold transition-all hover:scale-[1.03] active:scale-95 cursor-pointer border"
                :style="
                  selectedHabit.records.includes(dk)
                    ? {
                        backgroundColor: selectedHabit.color,
                        borderColor: selectedHabit.color,
                        color: '#ffffff',
                      }
                    : { borderColor: dk === today ? 'hsl(var(--primary))' : 'var(--zen-glass-border)' }
                "
                :class="
                  selectedHabit.records.includes(dk)
                    ? 'shadow-xs'
                    : dk === today
                      ? 'bg-primary/10 text-foreground'
                      : 'bg-foreground/[0.03] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07]'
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
        <div
          v-else
          class="flex-1 rounded-3xl border p-8 flex flex-col items-center justify-center gap-4 text-center"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <p class="text-sm text-muted-foreground m-0">还没有任何习惯，现在开始养成第一个好习惯吧</p>
          <button
            type="button"
            class="h-9 px-5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
            @click="startCreate"
          >
            <Plus class="size-3.5" />
            <span>新建习惯</span>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>
