<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import {
  Play,
  Pause,
  RotateCcw,
  Flame,
  Coffee,
  Sparkles,
  Volume2,
  VolumeX,
  Trash2,
  CheckCircle2,
  Minus,
  Plus,
  Check,
  Headphones,
} from 'lucide-vue-next';
import { usePomodoroStore } from '@/stores/pomodoro';
import { useAmbienceStore, AMBIENCE_PRESETS } from '@/stores/ambience';

const props = defineProps<{ active?: boolean }>();
const pomoStore = usePomodoroStore();
const ambienceStore = useAmbienceStore();

const editingRingTime = ref(false);
const draftMinutes = ref('');
const ringInputRef = ref<HTMLInputElement | null>(null);
const rootEl = ref<HTMLElement | null>(null);

const maxPhaseMin = computed(() => (pomoStore.phase === 'focus' ? 180 : pomoStore.phase === 'short' ? 60 : 90));

function startEditRingTime() {
  pomoStore.stopTimer();
  draftMinutes.value = String(Math.max(1, Math.round(pomoStore.remainingSec / 60)));
  editingRingTime.value = true;
  nextTick(() => {
    ringInputRef.value?.focus();
    ringInputRef.value?.select();
  });
}

function stepRingDraft(delta: number) {
  const cur = Number(draftMinutes.value) || Math.max(1, Math.round(pomoStore.remainingSec / 60));
  draftMinutes.value = String(Math.min(maxPhaseMin.value, Math.max(1, cur + delta)));
}

function commitRingTime() {
  if (!editingRingTime.value) return;
  editingRingTime.value = false;
  const raw = Math.round(Number(draftMinutes.value));
  if (!Number.isFinite(raw) || raw < 1) return;
  const clamped = Math.min(maxPhaseMin.value, raw);
  if (pomoStore.phase === 'focus') pomoStore.focusMin = clamped;
  else if (pomoStore.phase === 'short') pomoStore.shortMin = clamped;
  else pomoStore.longMin = clamped;
  pomoStore.remainingSec = clamped * 60;
}

const ringCircumference = 2 * Math.PI * 108;
const ringOffset = computed(() => ringCircumference * (1 - pomoStore.progress));

const last7Days = computed(() => {
  const days: Array<{ key: string; label: string; minutes: number }> = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const minutes = pomoStore.sessions.filter((s) => s.dateKey === key).reduce((a, b) => a + b.minutes, 0);
    days.push({
      key,
      label: i === 0 ? '今天' : `${d.getDate()}日`,
      minutes,
    });
  }
  return days;
});

const maxDayMinutes = computed(() => Math.max(25, ...last7Days.value.map((d) => d.minutes)));

const phaseAccent = computed(() => {
  if (pomoStore.phase === 'focus') {
    return {
      stroke: '#f43f5e',
      pill: 'bg-rose-500 text-white',
      glow: 'radial-gradient(circle at 50% 42%, rgba(244,63,94,0.12) 0%, transparent 62%)',
    };
  }
  if (pomoStore.phase === 'short') {
    return {
      stroke: '#10b981',
      pill: 'bg-emerald-500 text-white',
      glow: 'radial-gradient(circle at 50% 42%, rgba(16,185,129,0.12) 0%, transparent 62%)',
    };
  }
  return {
    stroke: '#0ea5e9',
    pill: 'bg-sky-500 text-white',
    glow: 'radial-gradient(circle at 50% 42%, rgba(14,165,233,0.12) 0%, transparent 62%)',
  };
});

const isKeptActive = ref(true);

function onPomoKeydown(e: KeyboardEvent) {
  if (props.active === false || !isKeptActive.value || editingRingTime.value) return;
  if (!rootEl.value || rootEl.value.offsetParent === null) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  const target = e.target as HTMLElement | null;
  const tag = (target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
  if (e.code === 'Space') {
    if (tag === 'button' || tag === 'a') return;
    e.preventDefault();
    pomoStore.toggleRun();
  } else if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    pomoStore.resetCurrent();
  }
}

onActivated(() => {
  isKeptActive.value = true;
});
onDeactivated(() => {
  isKeptActive.value = false;
});
onMounted(() => {
  window.addEventListener('keydown', onPomoKeydown);
});
onUnmounted(() => {
  // Keep Pomodoro running seamlessly in background via Dynamic Island!
  window.removeEventListener('keydown', onPomoKeydown);
});
</script>

<template>
  <!-- Full-Viewport Balanced 2-Column Focus Studio -->
  <div ref="rootEl" class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1.35fr_340px] xl:grid-cols-[1.45fr_380px] gap-5">
      <!-- Left Main Stage: Apple Focus Ring + Quick Ambience Pairing -->
      <section
        class="shrink-0 lg:shrink rounded-3xl border p-6 sm:p-8 flex flex-col items-center justify-between gap-5 relative overflow-hidden"
        :style="{
          backgroundColor: 'var(--zen-window-card)',
          borderColor: 'var(--zen-glass-border)',
        }"
      >
        <div class="absolute inset-0 pointer-events-none" :style="{ background: phaseAccent.glow }" />

        <!-- Phase Switcher + Task Label -->
        <div class="relative z-10 w-full flex flex-col items-center gap-3.5">
          <div class="inline-flex items-center p-1 rounded-full bg-foreground/[0.06] gap-1">
            <button
              type="button"
              class="px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer"
              :class="pomoStore.phase === 'focus' ? phaseAccent.pill : 'text-muted-foreground hover:text-foreground'"
              @click="pomoStore.selectPhase('focus')"
            >
              <Flame class="size-3.5" />
              <span>专注</span>
            </button>
            <button
              type="button"
              class="px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer"
              :class="pomoStore.phase === 'short' ? phaseAccent.pill : 'text-muted-foreground hover:text-foreground'"
              @click="pomoStore.selectPhase('short')"
            >
              <Coffee class="size-3.5" />
              <span>短休 {{ pomoStore.shortMin }}m</span>
            </button>
            <button
              type="button"
              class="px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer"
              :class="pomoStore.phase === 'long' ? phaseAccent.pill : 'text-muted-foreground hover:text-foreground'"
              @click="pomoStore.selectPhase('long')"
            >
              <Sparkles class="size-3.5" />
              <span>长休 {{ pomoStore.longMin }}m</span>
            </button>
          </div>

          <input
            v-model="pomoStore.taskLabel"
            type="text"
            maxlength="40"
            placeholder="输入当前专注目标（关闭窗口后将在灵动岛持续计时）..."
            class="w-full max-w-md h-9 px-4 rounded-full bg-foreground/[0.05] text-center text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/30 focus:bg-foreground/[0.08] transition-all select-text"
          />
        </div>

        <!-- Circular Progress Ring -->
        <div class="relative z-10 size-60 sm:size-68 flex items-center justify-center my-1">
          <svg viewBox="0 0 240 240" class="size-full -rotate-90">
            <circle cx="120" cy="120" r="108" fill="none" stroke="currentColor" class="text-foreground/[0.08]" stroke-width="10" />
            <circle
              cx="120"
              cy="120"
              r="108"
              fill="none"
              :stroke="phaseAccent.stroke"
              stroke-width="10"
              stroke-linecap="round"
              :stroke-dasharray="ringCircumference"
              :stroke-dashoffset="ringOffset"
              class="transition-[stroke-dashoffset] duration-700 ease-out"
            />
          </svg>
          <div class="absolute inset-0 flex flex-col items-center justify-center">
            <form
              v-if="editingRingTime"
              class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-card/95 backdrop-blur-md border border-primary/40 shadow-lg"
              @submit.prevent="commitRingTime"
            >
              <button
                type="button"
                class="size-7 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.15] text-foreground flex items-center justify-center active:scale-90 transition-all cursor-pointer"
                title="减少 1 分钟"
                @mousedown.prevent
                @click="stepRingDraft(-1)"
              >
                <Minus class="size-3.5" />
              </button>
              <input
                ref="ringInputRef"
                :value="draftMinutes"
                type="text"
                inputmode="numeric"
                pattern="[0-9]*"
                maxlength="3"
                aria-label="自定义时长（分钟）"
                class="w-14 text-center text-2xl font-bold tabular-nums bg-transparent text-foreground outline-none select-text"
                @input="draftMinutes = ($event.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 3)"
                @blur="commitRingTime"
                @keydown.esc.stop="editingRingTime = false"
              />
              <button
                type="button"
                class="size-7 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.15] text-foreground flex items-center justify-center active:scale-90 transition-all cursor-pointer"
                title="增加 1 分钟"
                @mousedown.prevent
                @click="stepRingDraft(1)"
              >
                <Plus class="size-3.5" />
              </button>
              <button
                type="submit"
                class="size-7 rounded-full flex items-center justify-center active:scale-90 transition-all cursor-pointer"
                :class="phaseAccent.pill"
                title="确认时长"
                @mousedown.prevent
                @click="commitRingTime"
              >
                <Check class="size-3.5 stroke-[2.6]" />
              </button>
            </form>
            <button
              v-else
              type="button"
              class="text-5xl sm:text-6xl font-bold tabular-nums tracking-tight text-foreground hover:scale-[1.03] transition-transform cursor-pointer bg-transparent border-0 p-0"
              title="点击自定义计时分钟数"
              @click="startEditRingTime"
            >
              {{ pomoStore.formattedTime }}
            </button>
            <div class="mt-2 text-xs text-muted-foreground">
              {{ editingRingTime ? '输入分钟数 · 回车确认' : pomoStore.running ? (pomoStore.phase === 'focus' ? '保持专注中...' : '放松休息中...') : '准备就绪 · 点击时间可调' }}
            </div>
          </div>
        </div>

        <!-- Bottom Controls + Inline Soundscape Pairing -->
        <div class="relative z-10 w-full flex flex-col items-center gap-4">
          <div v-if="pomoStore.phase === 'focus'" class="flex flex-wrap items-center justify-center gap-2">
            <button
              v-for="m in [15, 25, 45, 60]"
              :key="m"
              type="button"
              class="px-3.5 py-1 rounded-full text-xs font-medium tabular-nums transition-all cursor-pointer"
              :class="
                pomoStore.focusMin === m
                  ? 'bg-rose-500/15 text-rose-500 ring-1 ring-rose-500/35 font-semibold'
                  : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'
              "
              @click="pomoStore.applyFocusPreset(m)"
            >
              {{ m }} 分钟
            </button>
          </div>

          <div class="flex items-center gap-3">
            <button
              type="button"
              class="size-11 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground flex items-center justify-center transition-all cursor-pointer active:scale-95"
              title="重置计时 (R)"
              @click="pomoStore.resetCurrent()"
            >
              <RotateCcw class="size-4" />
            </button>

            <button
              type="button"
              class="h-12 px-8 rounded-full text-sm font-semibold shadow-md inline-flex items-center gap-2 transition-all cursor-pointer active:scale-95"
              :class="phaseAccent.pill"
              title="开始 / 暂停 (Space)"
              @click="pomoStore.toggleRun()"
            >
              <Pause v-if="pomoStore.running" class="size-4" />
              <Play v-else class="size-4" />
              <span>{{ pomoStore.running ? '暂停' : pomoStore.phase === 'focus' ? '开始专注' : '开始休息' }}</span>
            </button>

            <button
              type="button"
              class="size-11 rounded-full flex items-center justify-center transition-all cursor-pointer active:scale-95"
              :class="ambienceStore.playing ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground'"
              :title="ambienceStore.playing ? '暂停白噪音' : '伴随自然白噪音专注'"
              @click="ambienceStore.togglePlay()"
            >
              <Volume2 v-if="ambienceStore.playing" class="size-4" />
              <VolumeX v-else class="size-4" />
            </button>
          </div>

          <!-- Inline Soundscape Presets Pairing Strip -->
          <div class="w-full pt-3.5 border-t flex flex-wrap items-center justify-center gap-1.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <span class="inline-flex items-center gap-1 text-[11px] text-muted-foreground mr-1">
              <Headphones class="size-3.5" />
              <span>伴随声景</span>
            </span>
            <button
              v-for="preset in AMBIENCE_PRESETS.slice(0, 4)"
              :key="preset.id"
              type="button"
              class="h-6.5 px-2.5 rounded-full text-[11px] font-medium bg-foreground/[0.05] hover:bg-foreground/[0.11] text-foreground/85 transition-colors cursor-pointer whitespace-nowrap"
              :title="preset.desc"
              @click="ambienceStore.applyPreset(preset)"
            >
              {{ preset.name }}
            </button>
          </div>
        </div>
      </section>

      <!-- Right Column: Today Stats, 7-Day Trend & Focus Log -->
      <aside
        class="rounded-3xl border p-5 flex flex-col gap-4 min-h-[320px] overflow-hidden"
        :style="{
          backgroundColor: 'var(--zen-window-card)',
          borderColor: 'var(--zen-glass-border)',
        }"
      >
        <div class="grid grid-cols-2 gap-3 shrink-0">
          <div class="rounded-2xl bg-foreground/[0.045] p-3.5">
            <div class="text-[11px] text-muted-foreground">今日专注</div>
            <div class="text-2xl font-bold font-mono tabular-nums text-foreground mt-1">
              {{ pomoStore.todaySessions.length }}
              <span class="text-xs font-sans font-normal text-muted-foreground">次</span>
            </div>
          </div>
          <div class="rounded-2xl bg-foreground/[0.045] p-3.5">
            <div class="text-[11px] text-muted-foreground">累计时长</div>
            <div class="text-2xl font-bold font-mono tabular-nums text-foreground mt-1">
              {{ pomoStore.todayTotalMinutes }}
              <span class="text-xs font-sans font-normal text-muted-foreground">分</span>
            </div>
          </div>
        </div>

        <!-- 7-Day Mini Bar Chart -->
        <div class="rounded-2xl bg-foreground/[0.04] p-3.5 shrink-0">
          <div class="flex items-center justify-between text-[11px] text-muted-foreground mb-2.5">
            <span>近 7 天专注趋势</span>
            <span class="font-mono tabular-nums">最高 {{ maxDayMinutes }}m</span>
          </div>
          <div class="flex items-end justify-between gap-2 h-20">
            <div v-for="d in last7Days" :key="d.key" class="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
              <div
                class="w-full rounded-t-lg bg-rose-500/80 transition-all"
                :style="{ height: `${Math.max(5, Math.round((d.minutes / maxDayMinutes) * 56))}px` }"
                :title="`${d.label}: ${d.minutes} 分钟`"
              />
              <span class="text-[10px] text-muted-foreground tabular-nums whitespace-nowrap">{{ d.label }}</span>
            </div>
          </div>
        </div>

        <!-- Recent Focus Log -->
        <div class="flex-1 min-h-0 flex flex-col gap-2">
          <div class="flex items-center justify-between text-xs shrink-0 px-0.5">
            <span class="font-semibold text-foreground">专注记录</span>
            <span class="text-[11px] font-mono tabular-nums text-muted-foreground">{{ pomoStore.sessions.length }} 条</span>
          </div>

          <div class="flex-1 overflow-y-auto scrollbar-none space-y-1.5 pr-0.5 max-h-[260px] lg:max-h-none">
            <div v-if="pomoStore.sessions.length === 0" class="py-10 text-center text-xs text-muted-foreground">
              完成首个番茄钟后记录将显示在这里
            </div>
            <div
              v-for="s in pomoStore.sessions.slice(0, 30)"
              :key="s.id"
              class="group flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-foreground/[0.04] hover:bg-foreground/[0.075] transition-colors"
            >
              <div class="min-w-0">
                <div class="text-xs font-medium text-foreground truncate flex items-center gap-1.5">
                  <CheckCircle2 class="size-3.5 text-rose-500 shrink-0" />
                  <span class="truncate">{{ s.task }}</span>
                </div>
                <div class="text-[10.5px] text-muted-foreground tabular-nums mt-0.5">
                  {{ s.dateKey }} {{ s.finishedAt }} · {{ s.minutes }} 分钟
                </div>
              </div>
              <button
                type="button"
                class="opacity-75 md:opacity-0 md:group-hover:opacity-100 size-6 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center transition-all cursor-pointer shrink-0"
                title="删除记录"
                @click="pomoStore.removeSession(s.id)"
              >
                <Trash2 class="size-3" />
              </button>
            </div>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>
