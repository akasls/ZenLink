<script setup lang="ts">
import { ref, computed, onMounted, nextTick, watch } from 'vue';
import { Play, Pause, RotateCcw, Minus, Plus, Check, Volume2, VolumeX, Flame } from 'lucide-vue-next';
import { usePomodoroStore, type PomoPhase } from '@/stores/pomodoro';
import { useAmbienceStore } from '@/stores/ambience';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
  inModal?: boolean;
}>();

const emit = defineEmits<{
  updateConfig: [patch: Record<string, any>];
  openApp: [viewId: string];
}>();

const pomoStore = usePomodoroStore();
const ambienceStore = useAmbienceStore();

watch(
  () => [props.config?.focusMinutes, props.config?.breakMinutes, props.config?.longBreakMinutes] as const,
  ([f, s, l]) => {
    const fn = Number(f);
    const sn = Number(s);
    const ln = Number(l);
    if (Number.isFinite(fn) && fn >= 1 && fn <= 180) pomoStore.focusMin = Math.round(fn);
    if (Number.isFinite(sn) && sn >= 1 && sn <= 60) pomoStore.shortMin = Math.round(sn);
    if (Number.isFinite(ln) && ln >= 1 && ln <= 90) pomoStore.longMin = Math.round(ln);
    if (!pomoStore.running) {
      const target =
        pomoStore.phase === 'focus'
          ? pomoStore.focusMin
          : pomoStore.phase === 'short'
            ? pomoStore.shortMin
            : pomoStore.longMin;
      pomoStore.remainingSec = target * 60;
    }
  }
);

const MODES: ReadonlyArray<{ id: PomoPhase; label: string; maxMinutes: number }> = [
  { id: 'focus', label: '专注', maxMinutes: 180 },
  { id: 'short', label: '短休', maxMinutes: 60 },
  { id: 'long', label: '长休', maxMinutes: 90 },
];

const visibleModes = computed(() =>
  !props.inModal && (props.size === '2x1' || props.size === '2x2') ? MODES.slice(0, 2) : MODES
);

const editingTime = ref(false);
const draftMinutes = ref('');
const timeInputRef = ref<HTMLInputElement | null>(null);
const rootRef = ref<HTMLElement | null>(null);

const mode = computed(() => pomoStore.phase);
const running = computed(() => pomoStore.running);
const formatted = computed(() => pomoStore.formattedTime);
const progressRatio = computed(() => pomoStore.progress);
const durationSeconds = computed(() => pomoStore.totalSec);
const completedSessions = computed(() => pomoStore.todaySessions.length);

const phaseTheme = computed(() => {
  if (mode.value === 'focus') {
    return {
      stroke: '#f43f5e',
      glow: 'rgba(244, 63, 94, 0.16)',
      pill: 'bg-gradient-to-r from-rose-500 to-orange-500 text-white shadow-sm shadow-rose-500/25',
      soft: 'bg-rose-500/12 text-rose-600 dark:text-rose-400',
      dot: 'bg-rose-500',
      text: 'text-rose-500',
      ringBorder: 'border-rose-500/45 focus-within:border-rose-500',
    };
  }
  if (mode.value === 'short') {
    return {
      stroke: '#10b981',
      glow: 'rgba(16, 185, 129, 0.16)',
      pill: 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-sm shadow-emerald-500/25',
      soft: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
      dot: 'bg-emerald-500',
      text: 'text-emerald-500',
      ringBorder: 'border-emerald-500/45 focus-within:border-emerald-500',
    };
  }
  return {
    stroke: '#0ea5e9',
    glow: 'rgba(14, 165, 233, 0.16)',
    pill: 'bg-gradient-to-r from-sky-500 to-indigo-500 text-white shadow-sm shadow-sky-500/25',
    soft: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
    dot: 'bg-sky-500',
    text: 'text-sky-500',
    ringBorder: 'border-sky-500/45 focus-within:border-sky-500',
  };
});

const QUICK_PRESETS = computed(() =>
  mode.value === 'focus' ? [15, 25, 45, 60] : mode.value === 'short' ? [3, 5, 10] : [15, 20, 30]
);

const maxMinsForPhase = computed(() => (mode.value === 'focus' ? 180 : mode.value === 'short' ? 60 : 90));

const smRingCirc = 2 * Math.PI * 16;
const smRingOffset = computed(() => smRingCirc * (1 - progressRatio.value));

const mdRingCirc = 2 * Math.PI * 41;
const mdRingOffset = computed(() => mdRingCirc * (1 - progressRatio.value));

const lgRingCirc = 2 * Math.PI * 50;
const lgRingOffset = computed(() => lgRingCirc * (1 - progressRatio.value));

function setMinutesForPhase(mins: number) {
  pomoStore.stopTimer();
  const clamped = Math.min(maxMinsForPhase.value, Math.max(1, Math.round(mins)));
  if (mode.value === 'focus') {
    pomoStore.focusMin = clamped;
    emit('updateConfig', { focusMinutes: clamped });
  } else if (mode.value === 'short') {
    pomoStore.shortMin = clamped;
    emit('updateConfig', { breakMinutes: clamped });
  } else {
    pomoStore.longMin = clamped;
    emit('updateConfig', { longBreakMinutes: clamped });
  }
  pomoStore.remainingSec = clamped * 60;
}

function applyQuickPreset(mins: number) {
  editingTime.value = false;
  setMinutesForPhase(mins);
}

function startEditTime() {
  pomoStore.stopTimer();
  draftMinutes.value = String(Math.max(1, Math.round(pomoStore.remainingSec / 60)));
  editingTime.value = true;
  nextTick(() => {
    timeInputRef.value?.focus();
    timeInputRef.value?.select();
  });
}

function sanitizeDraft(val: string) {
  draftMinutes.value = val.replace(/\D/g, '').slice(0, 3);
}

function stepDraft(delta: number) {
  const cur = Number(draftMinutes.value) || Math.max(1, Math.round(pomoStore.remainingSec / 60));
  const next = Math.min(maxMinsForPhase.value, Math.max(1, cur + delta));
  draftMinutes.value = String(next);
}

function commitEditTime() {
  if (!editingTime.value) return;
  editingTime.value = false;
  const raw = Math.round(Number(draftMinutes.value));
  if (!Number.isFinite(raw) || raw < 1) return;
  setMinutesForPhase(raw);
}

function cancelEditTime() {
  editingTime.value = false;
}

function handlePomoKeydown(e: KeyboardEvent) {
  if (!props.inModal || editingTime.value) return;
  if (e.code === 'Space') {
    e.preventDefault();
    pomoStore.toggleRun();
  } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    pomoStore.resetCurrent();
  }
}

onMounted(() => {
  if (props.inModal) {
    rootRef.value?.focus({ preventScroll: true });
  }
});
</script>

<template>
  <!-- 2x1 紧凑圆环 + 现代化步进调节条 -->
  <div
    v-if="size === '2x1' && !inModal"
    ref="rootRef"
    class="h-full px-2.5 sm:px-3 py-1.5 sm:py-2 bg-card text-foreground flex items-center justify-between gap-1.5 sm:gap-2.5 select-none relative overflow-hidden cursor-pointer"
    @click="emit('openApp', 'pomodoro')"
  >
    <div
      class="pointer-events-none absolute -top-8 -left-8 size-24 rounded-full blur-2xl opacity-75 transition-colors duration-500"
      :style="{ background: phaseTheme.glow }"
    />

    <div class="relative z-10 flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
      <!-- 迷你进度环（极窄视口自动收敛隐藏，彻底杜绝文字折行与按钮遮挡） -->
      <div class="relative hidden sm:flex size-9 shrink-0 items-center justify-center">
        <svg class="size-9 -rotate-90" viewBox="0 0 40 40">
          <circle cx="20" cy="20" r="16" fill="none" stroke="currentColor" stroke-width="3.5" class="text-foreground/10" />
          <circle
            cx="20"
            cy="20"
            r="16"
            fill="none"
            :stroke="phaseTheme.stroke"
            stroke-width="3.5"
            stroke-linecap="round"
            :stroke-dasharray="smRingCirc"
            :stroke-dashoffset="smRingOffset"
            class="transition-[stroke-dashoffset] duration-500 ease-out"
          />
        </svg>
        <Flame class="size-3.5 transition-colors" :class="phaseTheme.text" />
      </div>

      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-0.5 sm:gap-1 flex-nowrap overflow-hidden" @click.stop>
          <button
            v-for="item in visibleModes"
            :key="item.id"
            type="button"
            class="px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold leading-none whitespace-nowrap shrink-0 transition-all cursor-pointer"
            :class="mode === item.id ? phaseTheme.soft : 'text-muted-foreground hover:text-foreground'"
            @click="pomoStore.selectPhase(item.id)"
          >
            {{ item.label }}
          </button>
        </div>

        <form
          v-if="editingTime"
          class="inline-flex items-center gap-1 mt-0.5 px-1 py-0.5 rounded-full bg-foreground/[0.06] border transition-colors"
          :class="phaseTheme.ringBorder"
          @click.stop
          @submit.prevent="commitEditTime"
        >
          <button
            type="button"
            class="size-4 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.16] flex items-center justify-center text-foreground cursor-pointer"
            title="减少 1 分钟"
            @mousedown.prevent
            @click="stepDraft(-1)"
          >
            <Minus class="size-2.5" />
          </button>
          <input
            ref="timeInputRef"
            :value="draftMinutes"
            type="text"
            inputmode="numeric"
            pattern="[0-9]*"
            maxlength="3"
            class="w-7 text-center text-xs font-bold tabular-nums bg-transparent text-foreground outline-none"
            @input="sanitizeDraft(($event.target as HTMLInputElement).value)"
            @blur="commitEditTime"
            @keydown.esc.stop="cancelEditTime"
          />
          <button
            type="button"
            class="size-4 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.16] flex items-center justify-center text-foreground cursor-pointer"
            title="增加 1 分钟"
            @mousedown.prevent
            @click="stepDraft(1)"
          >
            <Plus class="size-2.5" />
          </button>
          <button
            type="submit"
            class="size-4 rounded-full flex items-center justify-center cursor-pointer"
            :class="phaseTheme.pill"
            title="确认"
            @mousedown.prevent
            @click="commitEditTime"
          >
            <Check class="size-2.5 stroke-[2.8]" />
          </button>
        </form>
        <button
          v-else
          type="button"
          class="text-base sm:text-lg font-bold tracking-tight tabular-nums leading-tight text-foreground hover:opacity-75 transition-opacity cursor-pointer bg-transparent border-0 p-0 block whitespace-nowrap"
          title="点击自定义分钟数"
          @click.stop="startEditTime"
        >
          {{ formatted }}
        </button>
      </div>
    </div>

    <div class="relative z-10 flex items-center gap-1 shrink-0" @click.stop>
      <button
        type="button"
        class="size-7 sm:size-8 rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0"
        :class="phaseTheme.pill"
        :title="running ? '暂停' : mode === 'focus' ? '开始专注' : '开始休息'"
        :aria-label="running ? '暂停' : mode === 'focus' ? '开始专注' : '开始休息'"
        @click="pomoStore.toggleRun()"
      >
        <Pause v-if="running" class="size-3.5 fill-current" />
        <Play v-else class="size-3.5 fill-current ml-0.5" />
      </button>
      <button
        type="button"
        class="hidden sm:flex size-7 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-muted-foreground hover:text-foreground items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0"
        title="重置计时"
        aria-label="重置计时"
        @click="pomoStore.resetCurrent()"
      >
        <RotateCcw class="size-3" />
      </button>
    </div>
  </div>

  <!-- 2x2 Apple Watch / iOS 风格现代圆环番茄卡片 -->
  <div
    v-else-if="size === '2x2' && !inModal"
    ref="rootRef"
    class="h-full bg-card text-foreground flex flex-col justify-between p-3 select-none relative overflow-hidden cursor-pointer"
    @click="emit('openApp', 'pomodoro')"
  >
    <!-- 柔和顶部氛围光晕 -->
    <div
      class="pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-40 h-24 rounded-full blur-2xl opacity-80 transition-all duration-500"
      :style="{ background: phaseTheme.glow }"
    />

    <!-- 顶部 iOS 分段切换 + 今日轮数/状态 -->
    <div class="zen-widget-header relative z-10 flex items-center justify-between gap-1.5 shrink-0" @click.stop>
      <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] gap-0.5">
        <button
          v-for="item in visibleModes"
          :key="item.id"
          type="button"
          class="px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap transition-all cursor-pointer"
          :class="
            mode === item.id
              ? phaseTheme.pill
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="pomoStore.selectPhase(item.id)"
        >
          {{ item.label }}
        </button>
      </div>
      <span
        class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold tabular-nums shrink-0"
        :class="running ? phaseTheme.soft : 'bg-foreground/[0.05] text-muted-foreground'"
      >
        <span
          class="size-1.5 rounded-full"
          :class="running ? [phaseTheme.dot, 'animate-pulse'] : 'bg-foreground/30'"
        />
        <span>{{ running ? (mode === 'focus' ? '专注中' : '休息中') : completedSessions > 0 ? `今日${completedSessions}轮` : '就绪' }}</span>
      </span>
    </div>

    <!-- 中央：精致进度圆环 + 点击弹出无箭头自定义步进器 -->
    <div class="relative z-10 flex-1 flex items-center justify-center min-h-0 my-0.5">
      <div class="relative size-[5.85rem] flex items-center justify-center">
        <svg class="size-full -rotate-90 drop-shadow-xs" viewBox="0 0 96 96">
          <circle
            cx="48"
            cy="48"
            r="41"
            fill="none"
            stroke="currentColor"
            stroke-width="6"
            class="text-foreground/[0.08]"
          />
          <circle
            cx="48"
            cy="48"
            r="41"
            fill="none"
            :stroke="phaseTheme.stroke"
            stroke-width="6"
            stroke-linecap="round"
            :stroke-dasharray="mdRingCirc"
            :stroke-dashoffset="mdRingOffset"
            class="transition-[stroke-dashoffset] duration-700 ease-out"
          />
        </svg>

        <!-- 自定义时间步进胶囊（彻底告别原生数字上下箭头） -->
        <div
          v-if="editingTime"
          class="absolute inset-x-[-18px] flex flex-col items-center justify-center gap-1 z-20"
          @click.stop
        >
          <form
            class="inline-flex items-center gap-1 px-1.5 py-1 rounded-full bg-card/95 backdrop-blur-md border shadow-md transition-colors"
            :class="phaseTheme.ringBorder"
            @submit.prevent="commitEditTime"
          >
            <button
              type="button"
              class="size-5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.15] text-foreground flex items-center justify-center active:scale-90 transition-all cursor-pointer shrink-0"
              title="减少 1 分钟"
              @mousedown.prevent
              @click="stepDraft(-1)"
            >
              <Minus class="size-3" />
            </button>
            <input
              ref="timeInputRef"
              :value="draftMinutes"
              type="text"
              inputmode="numeric"
              pattern="[0-9]*"
              maxlength="3"
              aria-label="自定义专注分钟数"
              class="w-9 text-center text-sm font-bold tabular-nums bg-transparent text-foreground outline-none"
              @input="sanitizeDraft(($event.target as HTMLInputElement).value)"
              @blur="commitEditTime"
              @keydown.esc.stop="cancelEditTime"
            />
            <button
              type="button"
              class="size-5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.15] text-foreground flex items-center justify-center active:scale-90 transition-all cursor-pointer shrink-0"
              title="增加 1 分钟"
              @mousedown.prevent
              @click="stepDraft(1)"
            >
              <Plus class="size-3" />
            </button>
            <button
              type="submit"
              class="size-5 rounded-full flex items-center justify-center active:scale-90 transition-all cursor-pointer shrink-0"
              :class="phaseTheme.pill"
              title="确认修改"
              @mousedown.prevent
              @click="commitEditTime"
            >
              <Check class="size-3 stroke-[2.8]" />
            </button>
          </form>
          <span class="text-[9.5px] font-medium text-muted-foreground">分钟 · 回车确认</span>
        </div>

        <!-- 默认时间读数 -->
        <button
          v-else
          type="button"
          class="absolute inset-0 flex flex-col items-center justify-center rounded-full bg-transparent border-0 p-0 cursor-pointer group"
          title="点击调整时长"
          @click.stop="startEditTime"
        >
          <span class="text-[1.45rem] font-bold tracking-tight tabular-nums leading-none text-foreground group-hover:scale-105 transition-transform">
            {{ formatted }}
          </span>
          <span class="text-[9px] text-muted-foreground/80 mt-1 group-hover:text-foreground transition-colors">
            点击改时长
          </span>
        </button>
      </div>
    </div>

    <!-- 底部：重置 + 渐变主控胶囊 + 白噪音快捷开关 -->
    <div class="relative z-10 flex items-center justify-between gap-1.5 shrink-0" @click.stop>
      <button
        type="button"
        class="size-7 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.13] text-muted-foreground hover:text-foreground flex items-center justify-center active:scale-90 transition-all cursor-pointer shrink-0"
        title="重置计时"
        aria-label="重置计时"
        @click="pomoStore.resetCurrent()"
      >
        <RotateCcw class="size-3" />
      </button>

      <button
        type="button"
        class="flex-1 h-7 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
        :class="phaseTheme.pill"
        :title="running ? '暂停计时' : mode === 'focus' ? '开始专注' : '开始休息'"
        @click="pomoStore.toggleRun()"
      >
        <Pause v-if="running" class="size-3 fill-current shrink-0" />
        <Play v-else class="size-3 fill-current shrink-0" />
        <span>{{ running ? '暂停' : '开始' }}</span>
      </button>

      <button
        type="button"
        class="size-7 rounded-full flex items-center justify-center active:scale-90 transition-all cursor-pointer shrink-0"
        :class="
          ambienceStore.playing
            ? 'bg-primary text-primary-foreground shadow-xs'
            : 'bg-foreground/[0.06] hover:bg-foreground/[0.13] text-muted-foreground hover:text-foreground'
        "
        :title="ambienceStore.playing ? '关闭白噪音' : '伴随白噪音'"
        aria-label="切换白噪音"
        @click="ambienceStore.togglePlay()"
      >
        <Volume2 v-if="ambienceStore.playing" class="size-3" />
        <VolumeX v-else class="size-3" />
      </button>
    </div>
  </div>

  <!-- 4x2 / Modal 宽屏专注工作室布局 -->
  <div
    v-else
    ref="rootRef"
    :tabindex="inModal ? 0 : undefined"
    class="h-full flex items-center gap-4 select-none outline-none text-foreground relative overflow-hidden"
    :class="inModal ? 'bg-transparent px-2 py-1' : 'bg-card px-4 py-3 cursor-pointer'"
    @click="!inModal && emit('openApp', 'pomodoro')"
    @keydown="handlePomoKeydown"
  >
    <div
      class="pointer-events-none absolute -top-10 -left-10 size-44 rounded-full blur-3xl opacity-75 transition-all duration-500"
      :style="{ background: phaseTheme.glow }"
    />

    <!-- 左侧圆环 -->
    <div class="relative z-10 size-28 shrink-0 flex items-center justify-center">
      <svg class="size-full -rotate-90" viewBox="0 0 116 116">
        <circle cx="58" cy="58" r="50" fill="none" stroke="currentColor" stroke-width="7" class="text-foreground/[0.08]" />
        <circle
          cx="58"
          cy="58"
          r="50"
          fill="none"
          :stroke="phaseTheme.stroke"
          stroke-width="7"
          stroke-linecap="round"
          :stroke-dasharray="lgRingCirc"
          :stroke-dashoffset="lgRingOffset"
          class="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>

      <div
        v-if="editingTime"
        class="absolute inset-x-[-10px] flex flex-col items-center justify-center gap-1 z-20"
        @click.stop
      >
        <form
          class="inline-flex items-center gap-1 px-1.5 py-1 rounded-full bg-card/95 backdrop-blur-md border shadow-md"
          :class="phaseTheme.ringBorder"
          @submit.prevent="commitEditTime"
        >
          <button
            type="button"
            class="size-5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.16] flex items-center justify-center cursor-pointer"
            @mousedown.prevent
            @click="stepDraft(-1)"
          >
            <Minus class="size-3" />
          </button>
          <input
            ref="timeInputRef"
            :value="draftMinutes"
            type="text"
            inputmode="numeric"
            pattern="[0-9]*"
            maxlength="3"
            class="w-9 text-center text-sm font-bold tabular-nums bg-transparent text-foreground outline-none"
            @input="sanitizeDraft(($event.target as HTMLInputElement).value)"
            @blur="commitEditTime"
            @keydown.esc.stop="cancelEditTime"
          />
          <button
            type="button"
            class="size-5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.16] flex items-center justify-center cursor-pointer"
            @mousedown.prevent
            @click="stepDraft(1)"
          >
            <Plus class="size-3" />
          </button>
          <button
            type="submit"
            class="size-5 rounded-full flex items-center justify-center cursor-pointer"
            :class="phaseTheme.pill"
            @mousedown.prevent
            @click="commitEditTime"
          >
            <Check class="size-3 stroke-[2.8]" />
          </button>
        </form>
        <span class="text-[9.5px] text-muted-foreground">分钟</span>
      </div>

      <button
        v-else
        type="button"
        class="absolute inset-0 flex flex-col items-center justify-center rounded-full bg-transparent border-0 p-0 cursor-pointer group"
        title="点击自定义分钟数"
        @click.stop="startEditTime"
      >
        <span class="text-2xl font-bold tracking-tight tabular-nums leading-none text-foreground group-hover:scale-105 transition-transform">
          {{ formatted }}
        </span>
        <span class="text-[10px] text-muted-foreground mt-1">
          {{ running ? (mode === 'focus' ? '专注中' : '休息中') : '点击改时长' }}
        </span>
      </button>
    </div>

    <!-- 右侧控制面板 -->
    <div class="relative z-10 flex-1 min-w-0 flex flex-col justify-between h-full py-0.5 gap-2" @click.stop>
      <div class="flex items-center justify-between gap-2">
        <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] gap-0.5">
          <button
            v-for="item in MODES"
            :key="item.id"
            type="button"
            class="px-2.5 py-1 rounded-full text-[10.5px] font-semibold transition-all cursor-pointer"
            :class="mode === item.id ? phaseTheme.pill : 'text-muted-foreground hover:text-foreground'"
            @click="pomoStore.selectPhase(item.id)"
          >
            {{ item.label }}
          </button>
        </div>
        <span class="text-[10.5px] text-muted-foreground tabular-nums shrink-0">
          今日 {{ completedSessions }} 轮
        </span>
      </div>

      <div class="flex items-center flex-wrap gap-1.5">
        <button
          v-for="mins in QUICK_PRESETS"
          :key="mins"
          type="button"
          class="h-6 px-2.5 rounded-full text-[10.5px] font-medium tabular-nums transition-all active:scale-95 cursor-pointer"
          :class="
            Math.round(durationSeconds / 60) === mins
              ? phaseTheme.soft
              : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.1]'
          "
          @click="applyQuickPreset(mins)"
        >
          {{ mins }}分
        </button>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          class="flex-1 h-8 px-4 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
          :class="phaseTheme.pill"
          @click="pomoStore.toggleRun()"
        >
          <Pause v-if="running" class="size-3.5 fill-current" />
          <Play v-else class="size-3.5 fill-current" />
          <span>{{ running ? '暂停' : mode === 'focus' ? '开始专注' : '开始休息' }}</span>
        </button>
        <button
          type="button"
          class="size-8 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.13] text-muted-foreground hover:text-foreground flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
          title="重置计时 (R)"
          @click="pomoStore.resetCurrent()"
        >
          <RotateCcw class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-8 rounded-full flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
          :class="
            ambienceStore.playing
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'bg-foreground/[0.06] hover:bg-foreground/[0.13] text-muted-foreground hover:text-foreground'
          "
          :title="ambienceStore.playing ? '关闭白噪音' : '伴随白噪音'"
          @click="ambienceStore.togglePlay()"
        >
          <Volume2 v-if="ambienceStore.playing" class="size-3.5" />
          <VolumeX v-else class="size-3.5" />
        </button>
      </div>
    </div>
  </div>
</template>
