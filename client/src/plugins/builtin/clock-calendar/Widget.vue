<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { Circle, CheckCircle2, Plus, ArrowUpRight, Lock } from 'lucide-vue-next';
import { remindersApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { useClockTick } from '@/composables/useClockTick';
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

const { now } = useClockTick(false);
const selectedDay = ref(now.value.getDate());
const reminders = ref<any[]>([]);
const hasLoaded = ref(false);
const quickText = ref('');
const adding = ref(false);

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
  const raw = item?.due_date || item?.remind_at || item?.next_due_date || '';
  if (!raw || typeof raw !== 'string') return null;
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

async function loadReminders(force = false) {
  if (!props.isLoggedIn || props.size === '1x1') {
    reminders.value = [];
    hasLoaded.value = false;
    return;
  }
  if (!force && hasLoaded.value) return;
  try {
    const { data } = await remindersApi.getAll({ status: 'pending' });
    reminders.value = Array.isArray(data?.reminders) ? data.reminders : [];
    hasLoaded.value = true;
  } catch {
    reminders.value = [];
  }
}

onMounted(() => {
  loadReminders(true);
});

watch(
  () => props.isLoggedIn,
  (logged) => {
    if (!logged) {
      reminders.value = [];
      hasLoaded.value = false;
    } else {
      loadReminders(true);
    }
  }
);

watch(
  () => props.size,
  (sz) => {
    if (sz !== '1x1' && props.isLoggedIn && !hasLoaded.value) {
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

const selectedDateKey = computed(() => toDateKey(year.value, now.value.getMonth(), selectedDay.value));
const todayDateKey = computed(() => toDateKey(year.value, now.value.getMonth(), day.value));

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
  adding.value = true;
  try {
    const datePrefix = selectedDay.value !== day.value ? `${selectedDateKey.value} ` : '';
    await remindersApi.quickCreate({ text: `${datePrefix}${text}`, type: 'todo' });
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
  if (!props.isLoggedIn) {
    emit('openLogin', 'reminders');
    return;
  }
  if (item) {
    emit('openApp', 'reminders', { reminderId: item.id, query: item.title });
  } else {
    emit('openApp', 'reminders');
  }
}
</script>

<template>
  <!-- 2x1 宽条：今日日期 + 今日待办联动摘要 -->
  <div v-if="size === '2x1'" class="h-full flex items-center justify-between gap-3 px-0.5 select-none">
    <div class="flex items-baseline gap-2.5 shrink-0">
      <span class="text-4xl font-semibold tracking-tight tabular-nums leading-none text-primary">
        {{ day }}
      </span>
      <div class="flex flex-col">
        <span class="text-xs font-semibold text-foreground/90">{{ month }}月 · {{ weekdayFull }}</span>
        <span class="text-[11px] text-muted-foreground">
          {{ isLoggedIn ? `${reminders.length} 项待办进行中` : '登录后同步待办' }}
        </span>
      </div>
    </div>

    <button
      v-if="isLoggedIn && reminders[0]"
      type="button"
      class="min-w-0 max-w-[48%] px-2.5 py-1.5 rounded-xl bg-foreground/[0.06] hover:bg-foreground/10 text-left transition-colors cursor-pointer"
      @click="openReminderDetail(reminders[0])"
    >
      <div class="text-[10px] text-muted-foreground">下一项待办</div>
      <div class="text-xs font-medium text-foreground truncate">{{ reminders[0].title }}</div>
    </button>
  </div>

  <!-- 4x2 融合大卡：左月历标记待办点 + 右选中日待办清单（可勾选/新建/直达） -->
  <div v-else-if="size === '4x2'" class="h-full grid grid-cols-12 gap-3.5 select-none">
    <!-- Left: Interactive Month Calendar -->
    <div class="col-span-6 flex flex-col justify-between pr-2 border-r border-foreground/10 min-h-0">
      <div class="flex items-baseline justify-between pb-1 shrink-0">
        <div class="flex items-baseline gap-1.5">
          <span class="text-base font-semibold tracking-tight tabular-nums text-foreground leading-none">
            {{ month }}月{{ day }}日
          </span>
          <span class="text-[11px] text-muted-foreground">{{ weekdayFull }}</span>
        </div>
        <span class="text-[10px] tabular-nums text-muted-foreground">{{ year }}</span>
      </div>

      <div class="grid grid-cols-7 gap-y-0.5 text-center flex-1 content-center">
        <span v-for="w in WEEKDAYS" :key="w" class="text-[10px] font-medium text-muted-foreground/80">
          {{ w }}
        </span>
        <button
          v-for="(cell, idx) in calendarCells"
          :key="idx"
          type="button"
          :disabled="!cell.day"
          class="relative mx-auto size-[1.2rem] sm:size-[1.3rem] flex items-center justify-center rounded-full text-[10px] sm:text-[11px] tabular-nums transition-colors"
          :class="
            cell.isToday
              ? 'bg-primary text-primary-foreground font-semibold cursor-pointer shadow-sm'
              : cell.isSelected && cell.day
                ? 'bg-foreground text-background font-semibold cursor-pointer'
                : cell.day
                  ? 'text-foreground/85 hover:bg-foreground/10 cursor-pointer'
                  : 'opacity-0 pointer-events-none'
          "
          @click="cell.day && (selectedDay = cell.day)"
        >
          {{ cell.day ?? '' }}
          <span
            v-if="cell.hasTodo && cell.day"
            class="absolute -bottom-0.5 left-1/2 -translate-x-1/2 size-1 rounded-full"
            :class="cell.isToday || cell.isSelected ? 'bg-primary-foreground' : 'bg-primary'"
          />
        </button>
      </div>
    </div>

    <!-- Right: Linked Todo Panel for Selected Date -->
    <div class="col-span-6 flex flex-col justify-between min-h-0">
      <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-foreground/10 shrink-0">
        <div class="flex items-center gap-1.5 min-w-0">
          <span class="text-xs font-semibold text-foreground/90 truncate">
            {{ selectedDay === day ? '今日待办' : `${month}月${selectedDay}日待办` }}
          </span>
          <span v-if="isLoggedIn" class="text-[10px] font-mono text-muted-foreground">
            {{ selectedDayReminders.length }}
          </span>
        </div>
        <button
          type="button"
          class="size-5 rounded-md hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer"
          title="展开完整待办与订阅"
          @click="openReminderDetail()"
        >
          <ArrowUpRight class="size-3.5" />
        </button>
      </div>

      <div v-if="!isLoggedIn" class="flex-1 flex flex-col items-center justify-center text-center gap-1.5">
        <Lock class="size-4 text-muted-foreground/60" />
        <span class="text-[11px] text-muted-foreground">登录后与日历联动待办</span>
        <button
          type="button"
          class="px-2.5 py-1 rounded-md text-[11px] font-medium bg-foreground/10 hover:bg-foreground/15 text-foreground cursor-pointer"
          @click="emit('openLogin', 'reminders')"
        >
          立即登录
        </button>
      </div>

      <template v-else>
        <div class="flex-1 overflow-y-auto py-1 space-y-1 min-h-0">
          <div
            v-for="item in selectedDayReminders.slice(0, 5)"
            :key="item.id"
            class="group flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-foreground/[0.06] transition-colors"
          >
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
              title="标记完成"
              @click.stop="toggleDone(item)"
            >
              <Circle class="size-3.5 group-hover:hidden" />
              <CheckCircle2 class="size-3.5 hidden group-hover:block text-emerald-500" />
            </button>
            <button
              type="button"
              class="text-xs text-foreground/90 truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
              @click="openReminderDetail(item)"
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

        <form class="flex items-center gap-1.5 pt-1.5 border-t border-foreground/10 shrink-0" @submit.prevent="handleQuickAdd">
          <input
            v-model="quickText"
            type="text"
            class="flex-1 min-w-0 bg-foreground/[0.05] rounded-lg px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:bg-foreground/[0.08]"
            :placeholder="`添加${selectedDay === day ? '今日' : `${selectedDay}日`}待办...`"
          />
          <button
            type="submit"
            :disabled="adding || !quickText.trim()"
            class="size-6 rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer transition-opacity"
          >
            <Plus class="size-3.5" />
          </button>
        </form>
      </template>
    </div>
  </div>

  <!-- 2x2 月历 + 待办红点 + 底部快览 -->
  <div v-else class="h-full flex flex-col justify-between select-none">
    <div class="flex items-baseline justify-between pb-1 border-b border-foreground/10 shrink-0">
      <div class="flex items-baseline gap-1.5">
        <span class="text-base font-semibold tracking-tight tabular-nums text-foreground leading-none">
          {{ month }}月{{ day }}日
        </span>
        <span class="text-[11px] text-muted-foreground">{{ weekdayFull }}</span>
      </div>
      <button
        type="button"
        class="text-[10px] font-medium text-primary hover:underline bg-transparent border-0 p-0 cursor-pointer"
        @click="openReminderDetail()"
      >
        {{ isLoggedIn ? `${reminders.length} 待办` : year }}
      </button>
    </div>

    <div class="grid grid-cols-7 gap-y-0.5 text-center mt-1 flex-1 content-center">
      <span v-for="w in WEEKDAYS" :key="w" class="text-[10px] font-medium text-muted-foreground/80">
        {{ w }}
      </span>
      <button
        v-for="(cell, idx) in calendarCells"
        :key="idx"
        type="button"
        :disabled="!cell.day"
        class="relative mx-auto size-[1.1rem] sm:size-[1.2rem] flex items-center justify-center rounded-full text-[10px] tabular-nums transition-colors"
        :class="
          cell.isToday
            ? 'bg-primary text-primary-foreground font-semibold cursor-pointer shadow-sm'
            : cell.isSelected && cell.day
              ? 'bg-foreground text-background font-semibold cursor-pointer'
              : cell.day
                ? 'text-foreground/80 hover:bg-foreground/10 cursor-pointer'
                : 'opacity-0 pointer-events-none'
        "
        @click="cell.day && (selectedDay = cell.day)"
      >
        {{ cell.day ?? '' }}
        <span
          v-if="cell.hasTodo && cell.day"
          class="absolute -bottom-0.5 left-1/2 -translate-x-1/2 size-1 rounded-full"
          :class="cell.isToday || cell.isSelected ? 'bg-primary-foreground' : 'bg-primary'"
        />
      </button>
    </div>
  </div>
</template>
