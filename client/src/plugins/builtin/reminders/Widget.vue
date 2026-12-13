<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { CheckSquare, Circle, CheckCircle2, Plus, Lock, CalendarDays, ListTodo } from 'lucide-vue-next';
import { remindersApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { useClockTick } from '@/composables/useClockTick';
import { useWindowCloseRefresh } from '@/composables/useWindowCloseRefresh';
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
const items = ref<any[]>([]);
const loading = ref(false);
const quickText = ref('');
const adding = ref(false);
const showCalendar = ref(Boolean(props.config?.showCalendar));
const selectedDay = ref(now.value.getDate());
let hasLoaded = false;

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const year = computed(() => now.value.getFullYear());
const month = computed(() => now.value.getMonth() + 1);
const today = computed(() => now.value.getDate());

function toDateKey(y: number, mZero: number, d: number): string {
  return `${y}-${String(mZero + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function extractItemDateKey(item: any): string | null {
  const raw = item?.due_at || item?.due_date || item?.remind_at || item?.next_due_date || '';
  if (!raw || typeof raw !== 'string') return null;
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

const todayKey = computed(() => toDateKey(year.value, now.value.getMonth(), today.value));
const selectedKey = computed(() => toDateKey(year.value, now.value.getMonth(), selectedDay.value));

const itemsByDate = computed(() => {
  const map = new Map<string, any[]>();
  for (const r of items.value) {
    const k = extractItemDateKey(r) || todayKey.value;
    const arr = map.get(k) || [];
    arr.push(r);
    map.set(k, arr);
  }
  return map;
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
    const k = toDateKey(y, m, d);
    cells.push({
      day: d,
      isToday: d === today.value,
      isSelected: d === selectedDay.value,
      hasTodo: (itemsByDate.value.get(k)?.length || 0) > 0,
    });
  }
  return cells;
});

const displayedItems = computed(() => {
  if (props.size === '4x2' || showCalendar.value) {
    const exact = itemsByDate.value.get(selectedKey.value) || [];
    if (exact.length > 0 || selectedDay.value !== today.value) return exact;
  }
  return items.value;
});

async function load(force = false) {
  if (!props.isLoggedIn) {
    items.value = [];
    hasLoaded = false;
    return;
  }
  if (!force && hasLoaded) return;
  loading.value = true;
  try {
    const { data } = await remindersApi.getAll({ status: 'pending' });
    items.value = (data?.reminders || []).slice(0, 30);
    hasLoaded = true;
  } catch {
    items.value = [];
  } finally {
    loading.value = false;
  }
}

async function handleQuickAdd() {
  const text = quickText.value.trim();
  if (!text || adding.value) return;
  adding.value = true;
  try {
    const datePrefix = (props.size === '4x2' || showCalendar.value) && selectedDay.value !== today.value
      ? `${selectedKey.value} `
      : '';
    await remindersApi.quickCreate({ text: `${datePrefix}${text}`, type: 'todo' });
    quickText.value = '';
    await load(true);
  } catch {
    toast.error('创建待办失败');
  } finally {
    adding.value = false;
  }
}

async function toggleDone(item: any) {
  try {
    await remindersApi.update(item.id, { status: 'completed' });
    items.value = items.value.filter((i) => i.id !== item.id);
    toast.success('已完成');
  } catch {
    toast.error('操作失败');
  }
}

onMounted(() => load(true));
watch(() => props.isLoggedIn, () => load(true));
useWindowCloseRefresh('reminders', () => load(true));
</script>

<template>
  <div
    class="h-full flex flex-col bg-card text-foreground select-none overflow-hidden cursor-pointer"
    @click="isLoggedIn ? emit('openApp', 'reminders') : emit('openLogin', 'reminders')"
  >
    <!-- Clean Unified iOS Card Header -->
    <div class="zen-widget-header px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 shrink-0 bg-card border-b border-border/60">
      <div class="flex items-center gap-1.5 min-w-0">
        <span
          class="size-5 rounded-[6px] flex items-center justify-center text-white shrink-0 shadow-xs"
          style="background: linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)"
        >
          <CheckSquare class="size-3 stroke-[2.2]" />
        </span>
        <span class="text-xs font-semibold text-foreground truncate">{{ config?.title || '待办提醒' }}</span>
        <span v-if="isLoggedIn" class="text-[10px] font-mono tabular-nums bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 px-1.5 py-0.5 rounded-full leading-none">{{ items.length }}</span>
      </div>
      <div class="flex items-center gap-0.5 shrink-0" @click.stop>
        <button
          v-if="size === '2x2'"
          type="button"
          :aria-label="showCalendar ? '切换待办列表' : '切换日历视图'"
          class="size-5 rounded-md hover:bg-muted active:scale-95 text-muted-foreground hover:text-foreground flex items-center justify-center transition-all cursor-pointer"
          :title="showCalendar ? '切换待办列表' : '切换日历视图'"
          @click="showCalendar = !showCalendar"
        >
          <ListTodo v-if="showCalendar" class="size-3.5" />
          <CalendarDays v-else class="size-3.5" />
        </button>
      </div>
    </div>

    <div class="flex-1 min-h-0 flex flex-col px-3 py-2">
    <!-- 2x2 日历切换视图 -->
    <div v-if="size === '2x2' && showCalendar" class="flex-1 flex flex-col justify-between min-h-0">
      <div class="flex items-center justify-between text-[11px] font-semibold text-foreground px-0.5">
        <span>{{ year }}年{{ month }}月</span>
        <span class="text-[10px] font-normal text-muted-foreground">
          {{ selectedDay === today ? '今日' : `${month}月${selectedDay}日` }} · {{ displayedItems.length }} 项
        </span>
      </div>
      <div class="grid grid-cols-7 gap-y-0.5 text-center my-auto">
        <span v-for="w in WEEKDAYS" :key="w" class="text-[9px] font-medium text-muted-foreground/80">
          {{ w }}
        </span>
        <button
          v-for="(cell, idx) in calendarCells"
          :key="idx"
          type="button"
          :disabled="!cell.day"
          class="relative mx-auto size-[1.05rem] flex items-center justify-center rounded-full text-[10px] tabular-nums transition-colors"
          :class="
            cell.isToday
              ? 'bg-indigo-500 text-white font-semibold cursor-pointer'
              : cell.isSelected && cell.day
                ? 'bg-foreground text-background font-semibold cursor-pointer'
                : cell.day
                  ? 'text-foreground/85 hover:bg-muted cursor-pointer'
                  : 'opacity-0 pointer-events-none'
          "
          @click.stop="cell.day && (selectedDay = cell.day)"
          @dblclick.stop="cell.day && (isLoggedIn ? emit('openApp', 'reminders') : emit('openLogin', 'reminders'))"
        >
          {{ cell.day ?? '' }}
          <span
            v-if="cell.hasTodo && cell.day"
            class="absolute -bottom-0.5 left-1/2 -translate-x-1/2 size-1 rounded-full"
            :class="cell.isToday ? 'bg-white' : cell.isSelected ? 'bg-background' : 'bg-indigo-500'"
          />
        </button>
      </div>
    </div>

    <!-- 4x2 左日历 + 右待办分栏视图 -->
    <div v-else-if="size === '4x2'" class="flex-1 grid grid-cols-12 gap-3 min-h-0">
      <div class="col-span-6 pr-2 border-r border-border/60 flex flex-col justify-center min-h-0">
        <div class="flex items-center justify-between text-[11px] font-semibold text-foreground mb-1">
          <span>{{ year }}年{{ month }}月</span>
          <span class="text-[10px] font-normal text-muted-foreground/80">{{ selectedDay }}日</span>
        </div>
        <div class="grid grid-cols-7 gap-y-0.5 text-center">
          <span v-for="w in WEEKDAYS" :key="w" class="text-[9px] font-medium text-muted-foreground/80">{{ w }}</span>
          <button
            v-for="(cell, idx) in calendarCells"
            :key="idx"
            type="button"
            :disabled="!cell.day"
            class="relative mx-auto size-[1.15rem] flex items-center justify-center rounded-full text-[10px] tabular-nums transition-colors"
            :class="
              cell.isToday
                ? 'bg-indigo-500 text-white font-semibold cursor-pointer'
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
              :class="cell.isToday ? 'bg-white' : cell.isSelected ? 'bg-background' : 'bg-indigo-500'"
            />
          </button>
        </div>
      </div>

      <div class="col-span-6 flex flex-col justify-between min-h-0">
        <div v-if="!isLoggedIn" class="flex-1 flex flex-col items-center justify-center text-center gap-1.5">
          <Lock class="size-4 text-muted-foreground/75" />
          <button
            type="button"
            class="px-3 py-1 rounded-full text-[11px] font-medium bg-indigo-500/12 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 cursor-pointer"
            @click="emit('openLogin', 'reminders')"
          >
            立即登录
          </button>
        </div>
        <template v-else>
          <div class="flex-1 overflow-y-auto space-y-1 min-h-0">
            <div
              v-for="item in displayedItems.slice(0, 5)"
              :key="item.id"
              class="group flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-muted transition-colors"
            >
              <button type="button" class="text-muted-foreground/75 hover:text-emerald-500 shrink-0 cursor-pointer" @click="toggleDone(item)">
                <Circle class="size-3.5 group-hover:hidden" />
                <CheckCircle2 class="size-3.5 hidden group-hover:block text-emerald-500" />
              </button>
              <button
                type="button"
                class="text-xs text-foreground truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                @click="emit('openApp', 'reminders', { reminderId: item.id, query: item.title })"
              >
                {{ item.title }}
              </button>
            </div>
            <div v-if="!loading && displayedItems.length === 0" class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-2">
              该日暂无待办
            </div>
          </div>
          <form class="flex items-center gap-1.5 pt-1.5 border-t border-border/60 shrink-0" @click.stop @submit.prevent="handleQuickAdd">
            <input
              v-model="quickText"
              type="text"
              class="flex-1 min-w-0 bg-muted/70 rounded-lg px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-muted"
              placeholder="快速添加待办..."
            />
            <button
              type="submit"
              :disabled="adding || !quickText.trim()"
              class="size-6 rounded-lg bg-indigo-500 text-white disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Plus class="size-3.5" />
            </button>
          </form>
        </template>
      </div>
    </div>

    <!-- 常规待办列表视图 -->
    <template v-else>
      <div v-if="!isLoggedIn" class="flex-1 flex flex-col items-center justify-center text-center gap-2 py-2">
        <Lock class="size-4 text-muted-foreground/75" />
        <p class="text-[11px] text-muted-foreground m-0">登录后查看并勾选待办</p>
        <button
          type="button"
          class="px-3 py-1 rounded-full text-[11px] font-medium bg-indigo-500/12 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 transition-colors cursor-pointer"
          @click="emit('openLogin', 'reminders')"
        >
          立即登录
        </button>
      </div>

      <template v-else>
        <div class="flex-1 overflow-y-auto space-y-1 min-h-0">
          <div
            v-for="item in items.slice(0, size === '2x1' ? 2 : 5)"
            :key="item.id"
            class="group flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-muted transition-colors"
          >
            <button
              type="button"
              class="text-muted-foreground/75 hover:text-emerald-500 transition-colors shrink-0 cursor-pointer"
              title="标记完成"
              @click="toggleDone(item)"
            >
              <Circle class="size-3.5 group-hover:hidden" />
              <CheckCircle2 class="size-3.5 hidden group-hover:block text-emerald-500" />
            </button>
            <button
              type="button"
              class="text-xs text-foreground truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
              @click="emit('openApp', 'reminders', { reminderId: item.id, query: item.title })"
            >
              {{ item.title }}
            </button>
          </div>
          <div v-if="!loading && items.length === 0" class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-3">
            暂无待办，轻装上阵
          </div>
        </div>

        <form v-if="size !== '2x1'" class="flex items-center gap-1.5 pt-1.5 border-t border-border/60 shrink-0" @click.stop @submit.prevent="handleQuickAdd">
          <input
            v-model="quickText"
            type="text"
            class="flex-1 min-w-0 bg-muted/70 rounded-lg px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-muted transition-colors"
            placeholder="快速添加待办..."
          />
          <button
            type="submit"
            :disabled="adding || !quickText.trim()"
            class="size-6 rounded-lg bg-indigo-500 text-white disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Plus class="size-3.5" />
          </button>
        </form>
      </template>
    </template>
    </div>
  </div>
</template>
