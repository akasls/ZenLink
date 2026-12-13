<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-vue-next';

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    placeholder?: string;
    mode?: 'datetime' | 'date';
    variant?: 'default' | 'pill' | 'compact';
    clearable?: boolean;
    triggerClass?: string;
  }>(),
  {
    modelValue: '',
    placeholder: '',
    mode: 'datetime',
    variant: 'default',
    clearable: true,
    triggerClass: '',
  }
);

const resolvedPlaceholder = computed(
  () => props.placeholder || (props.mode === 'date' ? '选择日期' : '选择日期与时间')
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const open = ref(false);
const viewYear = ref(new Date().getFullYear());
const viewMonth = ref(new Date().getMonth()); // 0-indexed

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function parseValue(raw?: string): { y: number; m: number; d: number; hh: string; mm: string } | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return null;
  return {
    y: Number(m[1]),
    m: Number(m[2]) - 1,
    d: Number(m[3]),
    hh: m[4] || '09',
    mm: m[5] || '00',
  };
}

const parsedVal = computed(() => parseValue(props.modelValue));

watch(open, (isOpen) => {
  if (isOpen) {
    const p = parsedVal.value;
    if (p) {
      viewYear.value = p.y;
      viewMonth.value = p.m;
    } else {
      const now = new Date();
      viewYear.value = now.getFullYear();
      viewMonth.value = now.getMonth();
    }
  }
});

const displayText = computed(() => {
  const p = parsedVal.value;
  if (!p) return '';
  if (props.mode === 'date') {
    return `${p.y}-${pad(p.m + 1)}-${pad(p.d)}`;
  }
  return `${p.y}-${pad(p.m + 1)}-${pad(p.d)} ${p.hh}:${p.mm}`;
});

const hourModel = computed({
  get: () => parsedVal.value?.hh || '09',
  set: (hh: string) => {
    const p = parsedVal.value;
    if (p) {
      emit('update:modelValue', `${p.y}-${pad(p.m + 1)}-${pad(p.d)}T${hh}:${p.mm}`);
    } else {
      const d = new Date();
      emit('update:modelValue', `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${hh}:00`);
    }
  },
});

const minuteModel = computed({
  get: () => parsedVal.value?.mm || '00',
  set: (mm: string) => {
    const p = parsedVal.value;
    if (p) {
      emit('update:modelValue', `${p.y}-${pad(p.m + 1)}-${pad(p.d)}T${p.hh}:${mm}`);
    } else {
      const d = new Date();
      emit('update:modelValue', `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T09:${mm}`);
    }
  },
});

const hours = Array.from({ length: 24 }, (_, i) => pad(i));
const minutes = Array.from({ length: 60 }, (_, i) => pad(i));
const weekDays = ['日', '一', '二', '三', '四', '五', '六'];

interface DayCell {
  y: number;
  m: number;
  d: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
}

const calendarDays = computed<DayCell[]>(() => {
  const y = viewYear.value;
  const m = viewMonth.value;
  const firstDay = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const prevMonthDays = new Date(y, m, 0).getDate();

  const today = new Date();
  const ty = today.getFullYear();
  const tm = today.getMonth();
  const td = today.getDate();

  const sel = parsedVal.value;
  const cells: DayCell[] = [];

  for (let i = firstDay - 1; i >= 0; i--) {
    const day = prevMonthDays - i;
    const prevDate = new Date(y, m - 1, day);
    const cy = prevDate.getFullYear();
    const cm = prevDate.getMonth();
    const cd = prevDate.getDate();
    cells.push({
      y: cy,
      m: cm,
      d: cd,
      isCurrentMonth: false,
      isToday: cy === ty && cm === tm && cd === td,
      isSelected: !!sel && sel.y === cy && sel.m === cm && sel.d === cd,
    });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      y,
      m,
      d: day,
      isCurrentMonth: true,
      isToday: y === ty && m === tm && day === td,
      isSelected: !!sel && sel.y === y && sel.m === m && sel.d === day,
    });
  }

  const remaining = 42 - cells.length;
  for (let day = 1; day <= remaining; day++) {
    const nextDate = new Date(y, m + 1, day);
    const cy = nextDate.getFullYear();
    const cm = nextDate.getMonth();
    const cd = nextDate.getDate();
    cells.push({
      y: cy,
      m: cm,
      d: cd,
      isCurrentMonth: false,
      isToday: cy === ty && cm === tm && cd === td,
      isSelected: !!sel && sel.y === cy && sel.m === cm && sel.d === cd,
    });
  }

  return cells;
});

function prevMonth() {
  if (viewMonth.value === 0) {
    viewYear.value -= 1;
    viewMonth.value = 11;
  } else {
    viewMonth.value -= 1;
  }
}

function nextMonth() {
  if (viewMonth.value === 11) {
    viewYear.value += 1;
    viewMonth.value = 0;
  } else {
    viewMonth.value += 1;
  }
}

function selectDay(cell: DayCell) {
  if (props.mode === 'date') {
    emit('update:modelValue', `${cell.y}-${pad(cell.m + 1)}-${pad(cell.d)}`);
    viewYear.value = cell.y;
    viewMonth.value = cell.m;
    open.value = false;
    return;
  }
  const hh = parsedVal.value?.hh || '09';
  const mm = parsedVal.value?.mm || '00';
  emit('update:modelValue', `${cell.y}-${pad(cell.m + 1)}-${pad(cell.d)}T${hh}:${mm}`);
  viewYear.value = cell.y;
  viewMonth.value = cell.m;
}

function applyPreset(kind: 'today18' | 'tomorrow09' | 'nextMonth' | 'today' | 'plus7' | 'plus30') {
  const d = new Date();
  if (kind === 'today') {
    // today
  } else if (kind === 'plus7') {
    d.setDate(d.getDate() + 7);
  } else if (kind === 'plus30') {
    d.setDate(d.getDate() + 30);
  } else if (kind === 'today18') {
    d.setHours(18, 0, 0, 0);
  } else if (kind === 'tomorrow09') {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
  } else {
    d.setMonth(d.getMonth() + 1);
    d.setHours(9, 0, 0, 0);
  }
  viewYear.value = d.getFullYear();
  viewMonth.value = d.getMonth();
  if (props.mode === 'date') {
    emit('update:modelValue', `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    open.value = false;
    return;
  }
  emit(
    'update:modelValue',
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

function clearValue(e?: Event) {
  e?.stopPropagation();
  emit('update:modelValue', '');
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        v-if="variant === 'pill' || variant === 'compact'"
        type="button"
        class="inline-flex items-center justify-between gap-1.5 font-normal cursor-pointer outline-none transition-colors select-none"
        :class="[
          variant === 'pill'
            ? 'h-8 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.1] text-xs'
            : 'h-6 px-2 rounded-lg bg-muted/70 hover:bg-muted text-[10px]',
          triggerClass,
        ]"
      >
        <span class="flex items-center gap-1.5 min-w-0 truncate">
          <Calendar :class="variant === 'compact' ? 'size-3 text-muted-foreground shrink-0' : 'size-3.5 text-muted-foreground shrink-0'" />
          <span :class="displayText ? 'text-foreground font-mono tabular-nums' : 'text-muted-foreground'">
            {{ displayText || resolvedPlaceholder }}
          </span>
        </span>
        <span
          v-if="clearable && displayText"
          role="button"
          title="清除时间"
          class="rounded-full p-0.5 text-muted-foreground hover:text-foreground hover:bg-foreground/10 shrink-0"
          @click.stop.prevent="clearValue"
        >
          <X class="size-2.5" />
        </span>
      </button>
      <Button
        v-else
        type="button"
        variant="outline"
        class="h-9 w-full justify-between px-3 text-xs font-normal cursor-pointer"
        :class="triggerClass"
      >
        <span class="flex items-center gap-2 min-w-0 truncate">
          <Calendar class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          <span :class="displayText ? 'text-foreground font-mono' : 'text-muted-foreground'">
            {{ displayText || resolvedPlaceholder }}
          </span>
        </span>
        <span
          v-if="clearable && displayText"
          role="button"
          title="清除时间"
          class="ml-1 rounded p-0.5 text-muted-foreground hover:text-foreground hover:bg-muted shrink-0"
          @click.stop.prevent="clearValue"
        >
          <X class="h-3 w-3" />
        </span>
      </Button>
    </PopoverTrigger>

    <PopoverContent
      class="w-[280px] p-2.5 space-y-1.5 max-h-[85vh] overflow-y-auto no-scrollbar"
      align="start"
      side="bottom"
      :collision-padding="12"
    >
      <!-- 年月导航 -->
      <div class="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          class="h-6 w-6 cursor-pointer"
          @click="prevMonth"
        >
          <ChevronLeft class="h-3.5 w-3.5" />
        </Button>
        <span class="text-xs font-semibold text-foreground select-none">
          {{ viewYear }} 年 {{ viewMonth + 1 }} 月
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          class="h-6 w-6 cursor-pointer"
          @click="nextMonth"
        >
          <ChevronRight class="h-3.5 w-3.5" />
        </Button>
      </div>

      <!-- 星期表头 -->
      <div class="grid grid-cols-7 gap-0.5 text-center">
        <span
          v-for="w in weekDays"
          :key="w"
          class="text-[0.6875rem] font-medium text-muted-foreground py-0.5 select-none"
        >
          {{ w }}
        </span>
      </div>

      <!-- 日期格子 -->
      <div class="grid grid-cols-7 gap-0.5">
        <button
          v-for="cell in calendarDays"
          :key="`${cell.y}-${cell.m}-${cell.d}`"
          type="button"
          class="h-7 w-full rounded-md text-xs flex items-center justify-center transition-colors cursor-pointer select-none"
          :class="[
            cell.isSelected
              ? 'bg-primary text-primary-foreground font-semibold'
              : cell.isToday
                ? 'border border-primary/50 text-foreground font-semibold hover:bg-accent'
                : cell.isCurrentMonth
                  ? 'text-foreground hover:bg-accent'
                  : 'text-muted-foreground/50 hover:bg-accent/50',
          ]"
          @click="selectDay(cell)"
        >
          {{ cell.d }}
        </button>
      </div>

      <!-- 时间选择 -->
      <div v-if="mode === 'datetime'" class="flex items-center justify-between gap-2 pt-2 border-t border-border/70">
        <span class="inline-flex items-center gap-1 text-xs text-muted-foreground shrink-0">
          <Clock class="h-3.5 w-3.5" />
          <span>时间</span>
        </span>
        <div class="flex items-center gap-1.5">
          <Select v-model="hourModel">
            <SelectTrigger class="h-7 w-[64px] px-2 text-xs font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent class="max-h-52">
              <SelectItem v-for="h in hours" :key="h" :value="h" class="text-xs font-mono">
                {{ h }} 时
              </SelectItem>
            </SelectContent>
          </Select>
          <span class="text-xs text-muted-foreground">:</span>
          <Select v-model="minuteModel">
            <SelectTrigger class="h-7 w-[64px] px-2 text-xs font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent class="max-h-52">
              <SelectItem v-for="m in minutes" :key="m" :value="m" class="text-xs font-mono">
                {{ m }} 分
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <!-- 快捷预设与确认 -->
      <div class="flex items-center justify-between gap-1 pt-2 border-t border-border/70">
        <div v-if="mode === 'date'" class="flex items-center gap-1">
          <Button type="button" variant="ghost" size="xs" class="h-6 px-1.5 text-[0.6875rem] cursor-pointer" @click="applyPreset('today')">
            今天
          </Button>
          <Button type="button" variant="ghost" size="xs" class="h-6 px-1.5 text-[0.6875rem] cursor-pointer" @click="applyPreset('plus7')">
            +7天
          </Button>
          <Button type="button" variant="ghost" size="xs" class="h-6 px-1.5 text-[0.6875rem] cursor-pointer" @click="applyPreset('plus30')">
            +30天
          </Button>
        </div>
        <div v-else class="flex items-center gap-1">
          <Button type="button" variant="ghost" size="xs" class="h-6 px-1.5 text-[0.6875rem] cursor-pointer" @click="applyPreset('today18')">
            今晚
          </Button>
          <Button type="button" variant="ghost" size="xs" class="h-6 px-1.5 text-[0.6875rem] cursor-pointer" @click="applyPreset('tomorrow09')">
            明早
          </Button>
          <Button type="button" variant="ghost" size="xs" class="h-6 px-1.5 text-[0.6875rem] cursor-pointer" @click="applyPreset('nextMonth')">
            下月
          </Button>
        </div>
        <Button type="button" size="xs" class="h-6 px-2.5 text-[0.6875rem] cursor-pointer" @click="open = false">
          确定
        </Button>
      </div>
    </PopoverContent>
  </Popover>
</template>
