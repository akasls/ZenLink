<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { Circle, CheckCircle2, Plus } from 'lucide-vue-next';
import { remindersApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useClockTick } from '@/composables/useClockTick';
import { useWindowCloseRefresh } from '@/composables/useWindowCloseRefresh';
import { getLunarInfo } from '@/utils/lunar';
import DateTimePicker from '@/components/DateTimePicker.vue';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
  isLoggedIn: boolean;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
  openLogin: [targetView: string];
}>();

const authStore = useAuthStore();
const { now } = useClockTick(false);
const selectedDay = ref(now.value.getDate());
const reminders = ref<any[]>([]);
const hasLoaded = ref(false);
const quickText = ref('');
const quickDate = ref('');
const adding = ref(false);

watch(
  () => `${now.value.getFullYear()}-${now.value.getMonth()}-${now.value.getDate()}`,
  () => {
    const daysInMonth = new Date(now.value.getFullYear(), now.value.getMonth() + 1, 0).getDate();
    if (selectedDay.value > daysInMonth) {
      selectedDay.value = daysInMonth;
    }
  }
);

watch(
  () => now.value.getDate(),
  (nextDay, prevDay) => {
    if (selectedDay.value === prevDay) {
      selectedDay.value = nextDay;
    }
  }
);

function toDateKey(y: number, mZero: number, d: number): string {
  return `${y}-${String(mZero + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function extractItemDateKey(item: any): string | null {
  const raw = item?.due_at || item?.due_date || item?.remind_at || item?.next_due_date || '';
  if (!raw || typeof raw !== 'string') return null;
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

let loadSeq = 0;

async function loadReminders(force = false) {
  if (props.size === '1x1') return;
  if (!props.isLoggedIn || !authStore.isAdmin) {
    loadSeq += 1;
    reminders.value = [];
    hasLoaded.value = false;
    return;
  }
  if (!force && hasLoaded.value) return;
  const seq = ++loadSeq;
  try {
    const { data } = await remindersApi.getAll({ status: 'pending' });
    if (seq !== loadSeq || !props.isLoggedIn || !authStore.isAdmin) return;
    reminders.value = Array.isArray(data?.reminders) ? data.reminders : [];
    hasLoaded.value = true;
  } catch {
    // Keep last loaded reminders on transient error
  }
}

onMounted(() => {
  loadReminders(true);
});

useWindowCloseRefresh('reminders', () => loadReminders(true));

watch(
  [() => props.isLoggedIn, () => authStore.isAdmin],
  () => {
    loadReminders(true);
  }
);

watch(
  () => props.size,
  (sz) => {
    if (sz !== '1x1' && !hasLoaded.value) {
      loadReminders(true);
    }
  }
);

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const WEEKDAYS_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const year = computed(() => now.value.getFullYear());
const month = computed(() => now.value.getMonth() + 1);
const day = computed(() => now.value.getDate());
const weekdayFull = computed(() => WEEKDAYS_FULL[now.value.getDay()]);
const todayLunar = computed(() => getLunarInfo(now.value));

const selectedDateKey = computed(() => toDateKey(year.value, now.value.getMonth(), selectedDay.value));
const todayDateKey = computed(() => toDateKey(year.value, now.value.getMonth(), day.value));

watch(
  selectedDateKey,
  (val) => {
    quickDate.value = val;
  },
  { immediate: true }
);

const remindersByDate = computed(() => {
  const map = new Map<string, any[]>();
  for (const r of reminders.value) {
    const key = extractItemDateKey(r) || todayDateKey.value;
    const arr = map.get(key) || [];
    arr.push(r);
    map.set(key, arr);
  }
  return map;
});

const selectedDayReminders = computed(() => {
  const exact = remindersByDate.value.get(selectedDateKey.value) || [];
  if (exact.length > 0 || selectedDay.value !== day.value) return exact;
  return reminders.value.slice(0, 6);
});

const calendarCells = computed(() => {
  const y = year.value;
  const m = now.value.getMonth();
  const firstDay = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const cells: Array<{ day: number | null; isToday: boolean; isSelected: boolean; hasTodo: boolean }> = [];
  for (let i = 0; i < firstDay; i++) {
    cells.push({ day: null, isToday: false, isSelected: false, hasTodo: false });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const key = toDateKey(y, m, d);
    cells.push({
      day: d,
      isToday: d === day.value,
      isSelected: d === selectedDay.value,
      hasTodo: (remindersByDate.value.get(key)?.length || 0) > 0,
    });
  }
  return cells;
});

async function toggleDone(item: any) {
  if (!authStore.isAdmin) return;
  try {
    await remindersApi.update(item.id, { status: 'completed' });
    reminders.value = reminders.value.filter((i) => i.id !== item.id);
    toast.success('已完成待办');
  } catch {
    toast.error('操作失败');
  }
}

async function handleQuickAdd() {
  const text = quickText.value.trim();
  if (!text || adding.value) return;
  if (!authStore.isAdmin) {
    toast.error('仅管理员可创建待办');
    return;
  }
  adding.value = true;
  try {
    const dueDate = quickDate.value || selectedDateKey.value;
    const dueAt = dueDate ? `${dueDate}T09:00:00` : null;
    await remindersApi.create({
      title: text,
      type: 'todo',
      due_at: dueAt,
      priority: 'medium',
    });
    quickText.value = '';
    await loadReminders(true);
    toast.success('已添加到待办');
  } catch {
    toast.error('创建待办失败');
  } finally {
    adding.value = false;
  }
}

function openReminderDetail(item?: any) {
  if (item) {
    emit('openApp', 'reminders', { reminderId: item.id, query: item.title });
  } else {
    emit('openApp', 'reminders');
  }
}
</script>

<template>
  <!-- 2x1 宽条：紧凑左日历 + 右侧单行清晰日期/下一项待办（无挤压断行） -->
  <div
    v-if="size === '2x1'"
    class="h-full flex items-center gap-2.5 px-3 py-2 bg-card text-foreground select-none cursor-pointer"
    @click="openReminderDetail()"
  >
    <div class="w-10 h-10 rounded-lg overflow-hidden shadow-xs border border-border/70 flex flex-col shrink-0">
      <div class="bg-rose-500 text-white text-[9px] font-bold text-center py-0.5 leading-none">
        {{ month }}月
      </div>
      <div class="flex-1 bg-card flex items-center justify-center text-base font-bold tabular-nums text-foreground leading-none">
        {{ day }}
      </div>
    </div>
    <div class="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
      <div class="flex items-center justify-between gap-1.5 min-w-0">
        <span class="text-[11px] font-medium text-muted-foreground truncate">
          {{ weekdayFull }}<span v-if="todayLunar.shortText"> · {{ todayLunar.shortText }}</span>
        </span>
        <span
          class="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-full bg-rose-500/12 text-rose-600 dark:text-rose-400 shrink-0 leading-none"
        >
          {{ reminders.length }}
        </span>
      </div>
      <div class="text-xs font-semibold text-foreground truncate leading-snug">
        {{ reminders[0] ? reminders[0].title : '今日暂无待办' }}
      </div>
    </div>
  </div>

  <!-- 4x2 融合大卡：自适应卡片底 + 顶部珊瑚红月历栏 + 右侧联动待办 -->
  <div
    v-else-if="size === '4x2'"
    class="h-full flex flex-col bg-card text-foreground select-none cursor-pointer"
    @click="openReminderDetail()"
  >
    <!-- Top Red iOS Calendar Bar -->
    <div
      class="zen-widget-header px-3.5 py-1.5 flex items-center justify-between gap-2 shrink-0 text-white"
      style="background: linear-gradient(135deg, #f43f5e 0%, #ef4444 100%)"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="text-xs font-bold tracking-wide tabular-nums shrink-0">{{ year }}年{{ month }}月</span>
        <span class="text-[10px] bg-white/20 px-1.5 py-0.5 rounded-full leading-none shrink-0">{{ weekdayFull }}</span>
        <span v-if="todayLunar.fullText" class="text-[10px] text-white/90 truncate hidden sm:inline">农历{{ todayLunar.fullText }}</span>
      </div>
      <span class="text-[11px] font-medium text-white/95 truncate shrink-0">
        {{ selectedDay === day ? '今日待办' : `${month}月${selectedDay}日待办` }}
        <span class="ml-0.5 font-mono opacity-90">({{ selectedDayReminders.length }})</span>
      </span>
    </div>

    <!-- Body: Left Mini Calendar + Right Linked Todo List -->
    <div class="flex-1 bg-card min-h-0 grid grid-cols-12 gap-2 sm:gap-3 px-2 sm:px-3.5 py-1.5 sm:py-2.5">
      <!-- Left: Interactive Month Calendar -->
      <div class="col-span-6 flex flex-col justify-center pr-1.5 sm:pr-2.5 border-r border-border/60 min-h-0">
        <div class="grid grid-cols-7 gap-y-0.5 text-center">
          <span
            v-for="(w, wi) in WEEKDAYS"
            :key="w"
            class="text-[9px] sm:text-[10px] font-semibold pb-0.5"
            :class="wi === 0 || wi === 6 ? 'text-rose-500 dark:text-rose-400' : 'text-muted-foreground/80'"
          >
            {{ w }}
          </span>
          <button
            v-for="(cell, idx) in calendarCells"
            :key="idx"
            type="button"
            :disabled="!cell.day"
            class="relative mx-auto size-[1.1rem] sm:size-[1.3rem] flex items-center justify-center rounded-full text-[9.5px] sm:text-[11px] tabular-nums transition-colors"
            :class="
              cell.isToday
                ? 'bg-rose-500 text-white font-bold cursor-pointer shadow-xs'
                : cell.isSelected && cell.day
                  ? 'bg-foreground text-background font-semibold cursor-pointer'
                  : cell.day
                    ? 'text-foreground/85 hover:bg-muted cursor-pointer'
                    : 'opacity-0 pointer-events-none'
            "
            @click.stop="cell.day && (selectedDay = cell.day)"
          >
            {{ cell.day ?? '' }}
            <span
              v-if="cell.hasTodo && cell.day"
              class="absolute -bottom-0.5 left-1/2 -translate-x-1/2 size-1 rounded-full"
              :class="cell.isToday ? 'bg-white' : cell.isSelected ? 'bg-background' : 'bg-rose-500'"
            />
          </button>
        </div>
      </div>

      <!-- Right: Linked Todo Panel for Selected Date -->
      <div class="col-span-6 flex flex-col justify-between min-h-0">
          <div class="flex-1 overflow-y-auto space-y-1 min-h-0">
            <div
              v-for="item in selectedDayReminders.slice(0, 5)"
              :key="item.id"
              class="group flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-muted/80 transition-colors"
            >
              <button
                type="button"
                class="text-muted-foreground/75 hover:text-emerald-500 shrink-0 cursor-pointer"
                title="标记完成"
                @click.stop="toggleDone(item)"
              >
                <Circle class="size-3.5 group-hover:hidden" />
                <CheckCircle2 class="size-3.5 hidden group-hover:block text-emerald-500" />
              </button>
              <button
                type="button"
                class="text-xs text-foreground truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                @click.stop="openReminderDetail(item)"
              >
                {{ item.title }}
              </button>
            </div>

            <div
              v-if="selectedDayReminders.length === 0"
              class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-2"
            >
              该日暂无待办
            </div>
          </div>

          <form class="flex items-center gap-1 pt-1.5 border-t border-border/60 shrink-0" @click.stop @submit.prevent="handleQuickAdd">
            <input
              v-model="quickText"
              type="text"
              class="flex-1 min-w-0 bg-muted/70 rounded-lg px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-muted"
              placeholder="新待办..."
            />
            <DateTimePicker
              v-model="quickDate"
              mode="date"
              variant="compact"
              :clearable="false"
              placeholder="日期"
              trigger-class="hidden xl:inline-flex shrink-0"
            />
            <button
              type="submit"
              :disabled="adding || !quickText.trim()"
              title="添加待办"
              aria-label="添加待办"
              class="size-6 rounded-lg bg-rose-500 text-white hover:bg-rose-600 disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <Plus class="size-3.5" />
            </button>
          </form>
      </div>
    </div>
  </div>

  <!-- 2x2 经典 iOS 撕页大日历卡片（红头自适应底 + 超大日期数字 + 待办计数） -->
  <div
    v-else
    class="h-full flex flex-col bg-card text-foreground select-none cursor-pointer"
    @click="openReminderDetail()"
  >
    <div
      class="zen-widget-header relative py-2 px-3 text-center text-white text-xs font-bold tracking-wide shrink-0"
      style="background: linear-gradient(135deg, #f43f5e 0%, #ef4444 100%)"
    >
      <span>{{ year }}年{{ month }}月</span>
      <button
        type="button"
        class="absolute right-2.5 top-1/2 -translate-y-1/2 size-5 rounded-full bg-white/25 hover:bg-white/35 text-white flex items-center justify-center active:scale-90 transition-all cursor-pointer"
        title="新建待办"
        aria-label="新建待办"
        @click.stop="emit('openApp', 'reminders', { createNew: true })"
      >
        <Plus class="size-3 stroke-[2.5]" />
      </button>
    </div>
    <div class="flex-1 bg-card flex flex-col items-center justify-center px-3 py-2 text-center">
      <div class="text-[3.25rem] font-bold tracking-tight tabular-nums leading-none text-foreground">
        {{ day }}
      </div>
      <div class="mt-1.5 text-xs font-medium text-muted-foreground">
        {{ weekdayFull }}
      </div>
      <div v-if="todayLunar.fullText" class="text-[11px] text-muted-foreground/75 mt-0.5">
        农历{{ todayLunar.fullText }}
      </div>
      <div
        class="mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium bg-rose-500/12 text-rose-600 dark:text-rose-400"
      >
        {{ reminders.length }} 项待办
      </div>
    </div>
  </div>
</template>
