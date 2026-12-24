<script setup lang="ts">
import { ref, computed, onUnmounted } from 'vue';
import {
  LayoutGrid,
  Heart,
  Gift,
  Home,
  Briefcase,
  Target,
  Flag,
  Plus,
  Pencil,
  Trash2,
  ChevronRight,
  Search,
  X,
  Copy,
  Check,
} from 'lucide-vue-next';
import {
  useCountdownStore,
  computeCountdownMetrics,
  COUNTDOWN_CATEGORIES,
  COUNTDOWN_COVERS,
  type CountdownCategory,
  type CountdownRepeat,
  type CountdownCoverId,
  type CountdownEvent,
} from '@/stores/countdown';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import DateTimePicker from '@/components/DateTimePicker.vue';
import { toast, confirmBox } from '@/plugins/sdk';
import { useClockTick } from '@/composables/useClockTick';

const STATUS_TABS = [
  { id: 'all', label: '全部' },
  { id: 'upcoming', label: '即将到来' },
  { id: 'past', label: '已过去' },
] as const;

const UNIT_OPTIONS = [
  { id: 'day', label: '日' },
  { id: 'week', label: '周' },
  { id: 'month', label: '月' },
  { id: 'year', label: '年' },
] as const;

const store = useCountdownStore();

const activeCategory = ref<'all' | CountdownCategory>('all');
const statusFilter = ref<'all' | 'upcoming' | 'past'>('all');
const searchQuery = ref('');
const unit = ref<'day' | 'week' | 'month' | 'year'>('day');

const CATEGORY_ICON_MAP: Record<CountdownCategory, any> = {
  anniversary: Heart,
  holiday: Gift,
  life: Home,
  work: Briefcase,
  goal: Target,
  other: Flag,
};

const CATEGORY_META_MAP = new Map(COUNTDOWN_CATEGORIES.map((c) => [c.id, c]));
const { now: clockNow } = useClockTick(false);
const todayKey = computed(() => `${clockNow.value.getFullYear()}-${clockNow.value.getMonth()}-${clockNow.value.getDate()}`);

const categoryCounts = computed<Record<string, number>>(() => {
  const counts: Record<string, number> = { all: store.events.length };
  for (const e of store.events) {
    counts[e.category] = (counts[e.category] || 0) + 1;
  }
  return counts;
});

function categoryCount(cat: 'all' | CountdownCategory): number {
  return categoryCounts.value[cat] ?? 0;
}

function getCategoryMeta(cat: CountdownCategory) {
  return CATEGORY_META_MAP.get(cat) || COUNTDOWN_CATEGORIES[5];
}

const filteredEvents = computed(() => {
  void todayKey.value;
  const q = searchQuery.value.trim().toLowerCase();
  return store.sortedEvents.filter((ev) => {
    if (activeCategory.value !== 'all' && ev.category !== activeCategory.value) return false;
    if (q && !ev.title.toLowerCase().includes(q) && !ev.targetDate.includes(q)) return false;
    const m = computeCountdownMetrics(ev);
    if (statusFilter.value === 'upcoming' && m.isPast) return false;
    if (statusFilter.value === 'past' && !m.isPast) return false;
    return true;
  });
});

const heroEvent = computed(() => filteredEvents.value[0] || null);
const heroMetrics = computed(() => {
  void todayKey.value;
  return heroEvent.value ? computeCountdownMetrics(heroEvent.value) : null;
});
const listEvents = computed(() => filteredEvents.value.slice(1));

const selectedEvent = computed(() => {
  const found = store.events.find((e) => e.id === store.selectedId);
  return found || filteredEvents.value[0] || store.sortedEvents[0] || null;
});

const selectedMetrics = computed(() => {
  void todayKey.value;
  return selectedEvent.value ? computeCountdownMetrics(selectedEvent.value) : null;
});

function formatDaysByUnit(days: number): { num: string; unitText: string } {
  if (unit.value === 'week') {
    return { num: (days / 7).toFixed(1).replace(/\.0$/, ''), unitText: '周' };
  }
  if (unit.value === 'month') {
    return { num: (days / 30.4375).toFixed(1).replace(/\.0$/, ''), unitText: '月' };
  }
  if (unit.value === 'year') {
    return { num: (days / 365.25).toFixed(2).replace(/\.?0+$/, ''), unitText: '年' };
  }
  return { num: String(days), unitText: '天' };
}

const formattedUnitValue = computed(() => {
  if (!selectedMetrics.value) return { num: '0', unitText: '天' };
  return formatDaysByUnit(selectedMetrics.value.absDays);
});

const heroUnitValue = computed(() => {
  if (!heroMetrics.value) return { num: '0', unitText: '天' };
  return formatDaysByUnit(heroMetrics.value.absDays);
});

const REPEAT_LABELS: Record<CountdownRepeat, string> = {
  none: '不重复',
  yearly: '每年重复',
  monthly: '每月重复',
};

// Create / Edit Dialog
const editorOpen = ref(false);
const editingId = ref<string | null>(null);
const formTitle = ref('');
const formDate = ref('');
const formCategory = ref<CountdownCategory>('anniversary');
const formRepeat = ref<CountdownRepeat>('none');
const formCover = ref<CountdownCoverId>('moonlight');
const formPinned = ref(false);

function openCreate() {
  editingId.value = null;
  formTitle.value = '';
  const d = new Date();
  d.setDate(d.getDate() + 30);
  formDate.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  formCategory.value = activeCategory.value === 'all' ? 'anniversary' : activeCategory.value;
  formRepeat.value = 'none';
  formCover.value = 'moonlight';
  formPinned.value = false;
  editorOpen.value = true;
}

function openEdit(ev: CountdownEvent) {
  editingId.value = ev.id;
  formTitle.value = ev.title;
  formDate.value = ev.targetDate;
  formCategory.value = ev.category;
  formRepeat.value = ev.repeat;
  formCover.value = ev.coverId;
  formPinned.value = ev.pinned;
  editorOpen.value = true;
}

function saveForm() {
  const title = formTitle.value.trim();
  if (!title) {
    toast.warning('请输入倒数日名称');
    return;
  }
  if (!formDate.value) {
    toast.warning('请选择目标日期');
    return;
  }
  if (editingId.value) {
    store.updateEvent(editingId.value, {
      title,
      targetDate: formDate.value,
      category: formCategory.value,
      repeat: formRepeat.value,
      coverId: formCover.value,
      pinned: formPinned.value,
    });
    toast.success('倒数日已更新');
  } else {
    store.createEvent({
      title,
      targetDate: formDate.value,
      category: formCategory.value,
      repeat: formRepeat.value,
      coverId: formCover.value,
      pinned: formPinned.value,
    });
    toast.success('已新建倒数日');
  }
  editorOpen.value = false;
}

const DATE_PRESETS = [
  { label: '+7天', days: 7 },
  { label: '+30天', days: 30 },
  { label: '+100天', days: 100 },
  { label: '明年今日', days: 365 },
] as const;

const copiedCountdown = ref(false);
let copyCountdownTimer: ReturnType<typeof setTimeout> | null = null;

function applyDatePreset(daysOffset: number) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  formDate.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function copySelectedCountdown() {
  if (!selectedEvent.value || !selectedMetrics.value) return;
  const text = `「${selectedEvent.value.title}」${selectedMetrics.value.statusLabel} ${selectedMetrics.value.absDays} 天 (${selectedMetrics.value.displayDate})`;
  try {
    await navigator.clipboard.writeText(text);
    copiedCountdown.value = true;
    if (copyCountdownTimer) clearTimeout(copyCountdownTimer);
    copyCountdownTimer = setTimeout(() => { copiedCountdown.value = false; }, 1400);
    toast.success('已复制倒数日摘要');
  } catch {
    toast.error('复制失败');
  }
}

onUnmounted(() => {
  if (copyCountdownTimer) clearTimeout(copyCountdownTimer);
});

async function handleDelete(ev: CountdownEvent) {
  try {
    await confirmBox(`确定要删除倒数日「${ev.title}」吗？`, '删除倒数日', {
      confirmText: '删除',
      destructive: true,
    });
  } catch {
    return;
  }
  store.deleteEvent(ev.id);
  toast.success(`已删除「${ev.title}」`);
}

function clearFilters() {
  searchQuery.value = '';
  activeCategory.value = 'all';
  statusFilter.value = 'all';
}

function selectCountdown(id: string) {
  store.selectEvent(id);
}

defineExpose({
  selectCountdown,
  openCreate,
});
</script>

<template>
  <div class="h-full flex min-h-0 overflow-hidden bg-transparent text-foreground select-none">
    <!-- Left Column: Unified Search + '+' Create Button + Categories -->
    <aside
      class="hidden md:flex w-60 sm:w-64 shrink-0 border-r flex-col overflow-hidden"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索倒数日..."
            aria-label="搜索倒数日"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown.esc.stop="searchQuery ? (searchQuery = '') : ($event.target as HTMLInputElement).blur()"
          />
          <button
            v-if="searchQuery"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          title="新建倒数日"
          aria-label="新建倒数日"
          @click="openCreate"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>

      <nav class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <button
          type="button"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer"
          :class="
            !editorOpen && activeCategory === 'all'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.06]'
          "
          @click="editorOpen = false; activeCategory = 'all'"
        >
          <span class="flex items-center gap-2">
            <LayoutGrid class="size-3.5 opacity-85" />
            <span>全部分类</span>
          </span>
          <span class="text-[10px] font-mono opacity-80">{{ categoryCount('all') }}</span>
        </button>

        <button
          v-for="cat in COUNTDOWN_CATEGORIES"
          :key="cat.id"
          type="button"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer"
          :class="
            !editorOpen && activeCategory === cat.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.06]'
          "
          @click="editorOpen = false; activeCategory = cat.id"
        >
          <span class="flex items-center gap-2">
            <component
              :is="CATEGORY_ICON_MAP[cat.id]"
              class="size-3.5"
              :style="!editorOpen && activeCategory === cat.id ? undefined : { color: cat.color }"
            />
            <span>{{ cat.label }}</span>
          </span>
          <span class="text-[10px] font-mono opacity-80">{{ categoryCount(cat.id) }}</span>
        </button>
      </nav>
    </aside>

    <!-- 备忘录同款沉浸式画布编辑器（所见即所得封面预览 + 无边框大标题 + 轻量药丸属性 + 底部极简操作栏） -->
    <section v-if="editorOpen" class="flex-1 min-w-0 min-h-0 flex flex-col px-5 sm:px-8 pt-5 pb-4 overflow-hidden">
      <div class="flex-1 min-h-0 overflow-y-auto space-y-5 pr-1">
        <!-- 实时氛围封面预览卡 -->
        <div
          class="rounded-2xl p-5 text-white shadow-sm transition-all"
          :style="{ background: COUNTDOWN_COVERS[formCover || 'moonlight'].background }"
        >
          <div class="text-xs text-white/80 font-medium truncate">
            {{ formTitle.trim() || '未命名倒数日' }}
          </div>
          <div class="mt-1.5 text-lg font-bold tabular-nums tracking-tight">
            {{ formDate || '选择目标日期' }}
          </div>
        </div>

        <!-- 无边框大号事件标题 -->
        <input
          v-model="formTitle"
          type="text"
          autofocus
          placeholder="输入倒数日名称，如新年、纪念日、项目上线..."
          class="w-full bg-transparent text-xl sm:text-2xl font-bold text-foreground placeholder:text-muted-foreground/45 outline-none"
          @keyup.enter="saveForm"
        />

        <!-- 目标日期 + 快捷日期 + 重复周期药丸行 -->
        <div class="flex flex-wrap items-center gap-2 pb-4 border-b" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <DateTimePicker
            v-model="formDate"
            mode="date"
            variant="pill"
            :clearable="false"
            placeholder="选择目标日期"
          />
          <Select v-model="formRepeat">
            <SelectTrigger
              aria-label="重复周期"
              class="h-8 w-auto min-w-[6.25rem] px-3 rounded-full border-0 bg-foreground/[0.06] hover:bg-foreground/[0.1] shadow-none text-xs font-medium focus:ring-0 focus:ring-offset-0"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none" class="text-xs">不重复</SelectItem>
              <SelectItem value="yearly" class="text-xs">每年重复</SelectItem>
              <SelectItem value="monthly" class="text-xs">每月重复</SelectItem>
            </SelectContent>
          </Select>
          <div class="flex items-center gap-1 flex-nowrap overflow-x-auto scrollbar-none max-w-full py-0.5">
            <button
              v-for="p in DATE_PRESETS"
              :key="p.label"
              type="button"
              class="shrink-0 whitespace-nowrap h-7 px-2.5 rounded-full bg-foreground/[0.05] hover:bg-foreground/[0.11] active:scale-95 text-[11px] text-muted-foreground hover:text-foreground transition-all cursor-pointer"
              @click="applyDatePreset(p.days)"
            >
              {{ p.label }}
            </button>
          </div>
        </div>

        <!-- 分类药丸 -->
        <div class="space-y-2">
          <div class="text-[11px] font-medium text-muted-foreground">分类</div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="cat in COUNTDOWN_CATEGORIES"
              :key="cat.id"
              type="button"
              class="h-8 px-3.5 rounded-full text-xs transition-all cursor-pointer inline-flex items-center gap-1.5"
              :class="
                formCategory === cat.id
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.11]'
              "
              @click="formCategory = cat.id"
            >
              <component
                :is="CATEGORY_ICON_MAP[cat.id]"
                class="size-3.5"
                :style="formCategory === cat.id ? undefined : { color: cat.color }"
              />
              <span>{{ cat.label }}</span>
            </button>
          </div>
        </div>

        <!-- 氛围封面色板 -->
        <div class="space-y-2">
          <div class="text-[11px] font-medium text-muted-foreground">氛围封面</div>
          <div class="flex flex-wrap gap-2.5 p-1.5">
            <button
              v-for="(cov, cid) in COUNTDOWN_COVERS"
              :key="cid"
              type="button"
              class="h-9 px-3.5 rounded-full cursor-pointer transition-all inline-flex items-center justify-center text-[11px] text-white/95 font-medium"
              :class="formCover === cid ? 'ring-2 ring-primary ring-offset-2 ring-offset-background shadow-sm' : 'opacity-80 hover:opacity-100'"
              :style="{ background: cov.background }"
              @click="formCover = cid as CountdownCoverId"
            >
              {{ cov.label }}
            </button>
          </div>
        </div>
      </div>

      <!-- 底部统一极简状态与操作栏 -->
      <div
        class="pt-3 mt-2 border-t text-[11px] text-muted-foreground flex items-center justify-between gap-2 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="h-7 px-2.5 rounded-full text-[11px] transition-colors cursor-pointer"
            :class="formPinned ? 'bg-primary/15 text-primary font-medium' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
            @click="formPinned = !formPinned"
          >
            {{ formPinned ? '已置顶' : '置顶到桌面首位' }}
          </button>
          <button
            v-if="editingId"
            type="button"
            class="h-7 px-2.5 rounded-full text-[11px] text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
            @click="
              const target = store.events.find((e) => e.id === editingId);
              if (target) {
                editorOpen = false;
                handleDelete(target);
              }
            "
          >
            删除
          </button>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            class="h-7 px-3 rounded-full text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] transition-colors cursor-pointer"
            @click="editorOpen = false"
          >
            取消
          </button>
          <button
            type="button"
            class="h-7 px-4 rounded-full bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 active:scale-95 shadow-xs transition-all cursor-pointer"
            @click="saveForm"
          >
            保存
          </button>
        </div>
      </div>
    </section>

    <template v-else>
    <!-- Middle Column: Mobile Categories + Filter Bar + Hero Event + Event List -->
    <section class="flex-1 min-w-0 flex flex-col overflow-hidden p-3.5 sm:p-5 gap-3">
      <!-- Mobile Search + Horizontally Scrollable Category Strip -->
      <div class="md:hidden space-y-2 shrink-0">
        <div class="relative">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索倒数日..."
            aria-label="搜索倒数日"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
          />
          <button
            v-if="searchQuery"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <div class="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
          <button
            type="button"
            class="h-7 px-3 rounded-full text-xs font-medium shrink-0 cursor-pointer transition-colors"
            :class="activeCategory === 'all' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-foreground/[0.06] text-foreground/80'"
            @click="activeCategory = 'all'"
          >
            全部 ({{ categoryCount('all') }})
          </button>
          <button
            v-for="cat in COUNTDOWN_CATEGORIES"
            :key="cat.id"
            type="button"
            class="h-7 px-3 rounded-full text-xs font-medium shrink-0 cursor-pointer transition-colors"
            :class="activeCategory === cat.id ? 'bg-primary text-primary-foreground font-semibold' : 'bg-foreground/[0.06] text-foreground/80'"
            @click="activeCategory = cat.id"
          >
            {{ cat.label }}
          </button>
        </div>
      </div>

      <div class="flex items-center justify-between gap-2 flex-nowrap shrink-0">
        <div class="flex items-center gap-2 min-w-0 flex-1">
          <!-- Mobile: compact status select using Radix Select (consistent styling, no native select double-arrow) -->
          <div class="md:hidden shrink-0">
            <Select v-model="statusFilter">
              <SelectTrigger
                aria-label="筛选倒数日状态"
                class="h-8 w-auto min-w-[5.25rem] px-3 rounded-full border-0 bg-foreground/[0.06] hover:bg-foreground/[0.1] shadow-none text-xs font-medium focus:ring-0 focus:ring-offset-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="tab in STATUS_TABS" :key="tab.id" :value="tab.id" class="text-xs">
                  {{ tab.label }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div class="hidden md:inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] overflow-x-auto scrollbar-none max-w-full">
            <button
              v-for="tab in STATUS_TABS"
              :key="tab.id"
              type="button"
              class="shrink-0 whitespace-nowrap h-7 px-2.5 sm:px-3 rounded-full text-xs font-medium transition-all cursor-pointer"
              :class="
                statusFilter === tab.id
                  ? 'bg-card text-foreground shadow-xs font-semibold'
                  : 'text-muted-foreground hover:text-foreground'
              "
              @click="statusFilter = tab.id"
            >
              {{ tab.label }}
            </button>
          </div>
          <span class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap shrink-0">
            共 {{ filteredEvents.length }} 项
          </span>
        </div>

        <button
          type="button"
          class="md:hidden h-8 px-3 rounded-full bg-primary hover:opacity-90 active:scale-95 text-primary-foreground text-xs font-medium inline-flex items-center gap-1 shadow-sm cursor-pointer transition-all shrink-0 whitespace-nowrap"
          @click="openCreate"
        >
          <Plus class="size-3.5 stroke-[2.5]" />
          <span>新建</span>
        </button>
      </div>

      <div class="flex-1 overflow-y-auto space-y-2.5 p-1 min-h-0">
        <!-- Hero Pinned / First Card -->
        <div
          v-if="heroEvent && heroMetrics"
          role="button"
          tabindex="0"
          class="w-full rounded-2xl p-5 text-left text-white relative overflow-hidden cursor-pointer transition-all active:scale-[0.99] shadow-md"
          :class="selectedEvent?.id === heroEvent.id ? 'ring-2 ring-inset ring-primary/90' : ''"
          :style="{ background: COUNTDOWN_COVERS[heroEvent.coverId || 'moonlight'].background }"
          @click="store.selectEvent(heroEvent.id)"
          @keydown.enter.prevent="store.selectEvent(heroEvent.id)"
          @keydown.space.prevent="store.selectEvent(heroEvent.id)"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="text-xs text-white/80 font-medium truncate">
              {{ heroEvent.title }} {{ heroMetrics.statusLabel }}
            </div>
            <!-- Mobile Unit Switcher (日 / 周 / 月 / 年) -->
            <div
              class="lg:hidden inline-flex items-center p-0.5 rounded-full bg-white/15 shrink-0"
              @click.stop
            >
              <button
                v-for="u in UNIT_OPTIONS"
                :key="`m-u-${u.id}`"
                type="button"
                class="h-5 px-2 rounded-full text-[10px] font-medium transition-all cursor-pointer"
                :class="unit === u.id ? 'bg-white text-zinc-900 font-semibold' : 'text-white/80 hover:text-white'"
                @click="unit = u.id"
              >
                {{ u.label }}
              </button>
            </div>
          </div>
          <div class="mt-2 flex items-baseline gap-1.5">
            <span class="text-4xl sm:text-5xl font-bold tabular-nums tracking-tight leading-none">
              <span class="lg:hidden">{{ heroUnitValue.num }}</span>
              <span class="hidden lg:inline">{{ heroMetrics.absDays }}</span>
            </span>
            <span class="text-sm text-white/80 font-medium">
              <span class="lg:hidden">{{ heroUnitValue.unitText }}</span>
              <span class="hidden lg:inline">天</span>
            </span>
          </div>
          <div class="mt-3 flex items-center justify-between gap-2">
            <span class="text-[11px] text-white/65 tabular-nums">
              {{ heroMetrics.displayDate }}
            </span>
            <span class="lg:hidden inline-flex items-center gap-1.5">
              <button
                type="button"
                class="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[11px] text-white cursor-pointer"
                @click.stop="store.selectEvent(heroEvent.id); copySelectedCountdown()"
              >
                复制
              </button>
              <button
                type="button"
                class="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[11px] text-white cursor-pointer"
                @click.stop="openEdit(heroEvent)"
              >
                编辑
              </button>
            </span>
          </div>
        </div>

        <!-- Clean iOS Rounded Cards -->
        <div
          v-for="ev in listEvents"
          :key="ev.id"
          role="button"
          tabindex="0"
          class="w-full rounded-2xl px-4 py-3.5 bg-card border flex items-center justify-between gap-3 text-left transition-all active:scale-[0.995] cursor-pointer shadow-xs"
          :class="
            selectedEvent?.id === ev.id
              ? 'border-primary/50 ring-2 ring-primary/15'
              : 'border-border/60 hover:border-border'
          "
          @click="store.selectEvent(ev.id)"
          @keydown.enter.prevent="store.selectEvent(ev.id)"
          @keydown.space.prevent="store.selectEvent(ev.id)"
        >
          <div class="flex items-center gap-3 min-w-0">
            <span
              class="size-9 rounded-xl flex items-center justify-center shrink-0"
              :style="{ backgroundColor: getCategoryMeta(ev.category).bg, color: getCategoryMeta(ev.category).color }"
            >
              <component :is="CATEGORY_ICON_MAP[ev.category]" class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-sm font-semibold text-foreground truncate">{{ ev.title }}</div>
              <div class="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                {{ computeCountdownMetrics(ev).displayDate }}
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <span class="text-xs text-muted-foreground">{{ computeCountdownMetrics(ev).statusLabel }}</span>
            <span class="text-xl font-bold tabular-nums text-primary leading-none">
              {{ computeCountdownMetrics(ev).absDays }}
            </span>
            <span class="text-xs text-muted-foreground">天</span>
            <button
              type="button"
              class="lg:hidden ml-1 size-7 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
              title="编辑倒数日"
              aria-label="编辑倒数日"
              @click.stop="openEdit(ev)"
            >
              <Pencil class="size-3" />
            </button>
            <ChevronRight class="hidden lg:inline size-3.5 text-muted-foreground/50 ml-0.5" />
          </div>
        </div>

        <div
          v-if="filteredEvents.length === 0"
          class="py-16 text-center text-xs text-muted-foreground space-y-2.5"
        >
          <div>暂无匹配的倒数日，点击「+」新建倒数日</div>
          <button
            v-if="searchQuery.trim() || activeCategory !== 'all' || statusFilter !== 'all'"
            type="button"
            class="px-3 py-1 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-xs text-foreground transition-colors cursor-pointer"
            @click="clearFilters"
          >
            清空筛选条件
          </button>
        </div>
      </div>
    </section>

    <!-- Right Column: iOS Detail Card -->
    <aside
      v-if="selectedEvent && selectedMetrics"
      class="hidden lg:flex w-72 shrink-0 border-l flex-col justify-between p-4 overflow-y-auto"
      :style="{ borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="space-y-4">
        <!-- Cover Banner -->
        <div
          class="h-32 rounded-2xl overflow-hidden shadow-sm relative"
          :style="{ background: COUNTDOWN_COVERS[selectedEvent.coverId || 'moonlight'].background }"
        />

        <!-- Title & Big Number -->
        <div>
          <div class="text-sm font-semibold text-foreground">
            {{ selectedEvent.title }}
            <span class="text-xs font-normal text-muted-foreground ml-1">{{ selectedMetrics.statusLabel }}</span>
          </div>
          <div class="mt-1.5 flex items-baseline gap-1">
            <span class="text-4xl font-bold tabular-nums tracking-tight text-amber-600 dark:text-amber-400 leading-none">
              {{ formattedUnitValue.num }}
            </span>
            <span class="text-sm font-medium text-amber-600/80 dark:text-amber-400/80">{{ formattedUnitValue.unitText }}</span>
          </div>
          <div class="mt-1 text-xs text-muted-foreground tabular-nums">
            {{ selectedMetrics.displayDate }}
          </div>
        </div>

        <!-- Unit Switcher (日 / 周 / 月 / 年) -->
        <div class="grid grid-cols-4 p-0.5 rounded-full bg-foreground/[0.06]">
          <button
            v-for="u in UNIT_OPTIONS"
            :key="u.id"
            type="button"
            class="h-7 rounded-full text-xs font-medium transition-all cursor-pointer"
            :class="unit === u.id ? 'bg-card text-primary font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="unit = u.id"
          >
            {{ u.label }}
          </button>
        </div>

        <!-- Metadata Rows -->
        <div class="divide-y divide-border/50 text-xs">
          <div class="py-2.5 flex items-center justify-between">
            <span class="text-muted-foreground">目标日</span>
            <span class="font-medium tabular-nums text-foreground">{{ selectedMetrics.displayDate }}</span>
          </div>
          <div class="py-2.5 flex items-center justify-between">
            <span class="text-muted-foreground">重复</span>
            <span class="font-medium text-foreground">{{ REPEAT_LABELS[selectedEvent.repeat] }}</span>
          </div>
          <div class="py-2.5 flex items-center justify-between">
            <span class="text-muted-foreground">置顶到桌面首位</span>
            <Switch
              :checked="selectedEvent.pinned"
              @update:checked="() => selectedEvent && store.togglePin(selectedEvent.id)"
            />
          </div>
        </div>
      </div>

      <!-- Bottom Edit / Copy / Delete Actions -->
      <div class="flex items-center gap-2 pt-4">
        <button
          type="button"
          class="flex-1 h-9 rounded-xl bg-primary/[0.14] hover:bg-primary/[0.22] active:scale-[0.98] text-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          @click="openEdit(selectedEvent)"
        >
          <Pencil class="size-3.5" />
          <span>编辑</span>
        </button>
        <button
          type="button"
          class="size-9 rounded-xl bg-foreground/[0.06] hover:bg-foreground/[0.12] active:scale-95 text-muted-foreground hover:text-foreground flex items-center justify-center transition-all cursor-pointer shrink-0"
          title="复制倒数日摘要"
          aria-label="复制倒数日摘要"
          @click="copySelectedCountdown"
        >
          <Check v-if="copiedCountdown" class="size-4 text-emerald-500" />
          <Copy v-else class="size-4" />
        </button>
        <button
          type="button"
          class="size-9 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 active:scale-95 text-rose-500 flex items-center justify-center transition-all cursor-pointer shrink-0"
          title="删除倒数日"
          aria-label="删除倒数日"
          @click="handleDelete(selectedEvent)"
        >
          <Trash2 class="size-4" />
        </button>
      </div>
    </aside>
    </template>
  </div>
</template>
