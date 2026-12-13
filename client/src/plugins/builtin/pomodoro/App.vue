<script setup lang="ts">
import { ref, computed, watch, onUnmounted, inject, onMounted } from 'vue';
import { Play, Pause, RotateCcw, Flame, Coffee, Sparkles, Volume2, VolumeX, Trash2, CheckCircle2 } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { useAmbienceStore } from '@/stores/ambience';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();
const authStore = useAuthStore();
const ambienceStore = useAmbienceStore();

type PomoPhase = 'focus' | 'short' | 'long';

interface FocusSession {
  id: string;
  task: string;
  minutes: number;
  finishedAt: string;
  dateKey: string;
}

function getTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_pomo_sessions_v1' : 'zl_pomo_sessions_guest_v1';
}

function loadSessions(): FocusSession[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 120) : [];
  } catch {
    return [];
  }
}

const sessions = ref<FocusSession[]>(loadSessions());
const phase = ref<PomoPhase>('focus');
const focusMin = ref(25);
const shortMin = ref(5);
const longMin = ref(15);
const taskLabel = ref('');
const running = ref(false);
const remainingSec = ref(25 * 60);
const mobileSidebarOpen = ref(false);

let timer: ReturnType<typeof setInterval> | null = null;

watch(() => authStore.isLoggedIn, () => {
  sessions.value = loadSessions();
});

watch(sessions, (list) => {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list.slice(0, 120)));
  } catch {}
}, { deep: true });

const totalSec = computed(() => {
  if (phase.value === 'focus') return focusMin.value * 60;
  if (phase.value === 'short') return shortMin.value * 60;
  return longMin.value * 60;
});

const progress = computed(() => {
  const total = Math.max(1, totalSec.value);
  return Math.max(0, Math.min(1, 1 - remainingSec.value / total));
});

const ringCircumference = 2 * Math.PI * 108;
const ringOffset = computed(() => ringCircumference * (1 - progress.value));

const formattedTime = computed(() => {
  const m = Math.floor(remainingSec.value / 60);
  const s = remainingSec.value % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

const todayKey = computed(() => getTodayKey());
const todaySessions = computed(() => sessions.value.filter((s) => s.dateKey === todayKey.value));
const todayTotalMinutes = computed(() => todaySessions.value.reduce((acc, s) => acc + s.minutes, 0));

const last7Days = computed(() => {
  const days: Array<{ key: string; label: string; minutes: number }> = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const minutes = sessions.value.filter((s) => s.dateKey === key).reduce((a, b) => a + b.minutes, 0);
    days.push({
      key,
      label: i === 0 ? '今天' : `${d.getMonth() + 1}/${d.getDate()}`,
      minutes,
    });
  }
  return days;
});

const maxDayMinutes = computed(() => Math.max(25, ...last7Days.value.map((d) => d.minutes)));

function playChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = ctx.currentTime + i * 0.14;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.14, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
  } catch {}
}

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  running.value = false;
}

function selectPhase(next: PomoPhase) {
  stopTimer();
  phase.value = next;
  remainingSec.value = totalSec.value;
}

function applyFocusPreset(min: number) {
  focusMin.value = min;
  if (phase.value === 'focus') {
    stopTimer();
    remainingSec.value = min * 60;
  }
}

function finishPhase() {
  stopTimer();
  playChime();
  if (phase.value === 'focus') {
    const d = new Date();
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    sessions.value.unshift({
      id: `pomo-${Date.now()}`,
      task: taskLabel.value.trim() || '专注时段',
      minutes: focusMin.value,
      finishedAt: hm,
      dateKey: getTodayKey(),
    });
    toast.success(`完成 ${focusMin.value} 分钟专注，休息一下吧！`);
    selectPhase('short');
  } else {
    toast.success('休息结束，准备好开启下一轮专注！');
    selectPhase('focus');
  }
}

function toggleRun() {
  if (running.value) {
    stopTimer();
    return;
  }
  if (remainingSec.value <= 0) {
    remainingSec.value = totalSec.value;
  }
  running.value = true;
  timer = setInterval(() => {
    if (remainingSec.value > 1) {
      remainingSec.value -= 1;
    } else {
      remainingSec.value = 0;
      finishPhase();
    }
  }, 1000);
}

function resetCurrent() {
  stopTimer();
  remainingSec.value = totalSec.value;
}

function removeSession(id: string) {
  sessions.value = sessions.value.filter((s) => s.id !== id);
}

const phaseAccent = computed(() => {
  if (phase.value === 'focus') return { stroke: '#f43f5e', pill: 'bg-rose-500 text-white', soft: 'bg-rose-500/12 text-rose-500' };
  if (phase.value === 'short') return { stroke: '#10b981', pill: 'bg-emerald-500 text-white', soft: 'bg-emerald-500/12 text-emerald-500' };
  return { stroke: '#0ea5e9', pill: 'bg-sky-500 text-white', soft: 'bg-sky-500/12 text-sky-500' };
});

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>('zenWindowMobileSidebar', null);
function syncMobileSidebar() {
  if (props.active === false) return;
  windowMobileSidebar?.register(() => {
    mobileSidebarOpen.value = !mobileSidebarOpen.value;
  });
}
watch(() => props.active, (val) => {
  if (val !== false) syncMobileSidebar();
});
onMounted(syncMobileSidebar);
onUnmounted(() => {
  stopTimer();
  if (props.active !== false) windowMobileSidebar?.register(null);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <!-- Mobile Backdrop -->
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="mobileSidebarOpen = false"
    />

    <!-- Left Sidebar: Today Stats & History -->
    <aside
      class="w-64 border-r flex-col shrink-0 overflow-hidden z-20"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="p-3.5 space-y-3 shrink-0 border-b" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="grid grid-cols-2 gap-2">
          <div class="rounded-xl bg-foreground/[0.05] p-2.5">
            <div class="text-[10px] text-muted-foreground">今日专注</div>
            <div class="text-lg font-bold tabular-nums text-foreground mt-0.5">
              {{ todaySessions.length }} <span class="text-[10px] font-normal text-muted-foreground">次</span>
            </div>
          </div>
          <div class="rounded-xl bg-foreground/[0.05] p-2.5">
            <div class="text-[10px] text-muted-foreground">累计时长</div>
            <div class="text-lg font-bold tabular-nums text-foreground mt-0.5">
              {{ todayTotalMinutes }} <span class="text-[10px] font-normal text-muted-foreground">分</span>
            </div>
          </div>
        </div>

        <!-- 7-Day Mini Bar Chart -->
        <div class="rounded-xl bg-foreground/[0.04] p-2.5">
          <div class="text-[10px] text-muted-foreground mb-2">近 7 天专注趋势</div>
          <div class="flex items-end justify-between gap-1.5 h-14">
            <div v-for="d in last7Days" :key="d.key" class="flex-1 flex flex-col items-center gap-1 h-full justify-end">
              <div class="w-full rounded-t-md bg-rose-500/80 transition-all" :style="{ height: `${Math.max(4, Math.round((d.minutes / maxDayMinutes) * 38))}px` }" :title="`${d.label}: ${d.minutes} 分钟`" />
              <span class="text-[9px] text-muted-foreground tabular-nums">{{ d.label.slice(-2) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Recent Focus Log -->
      <div class="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-1.5">
        <div v-if="sessions.length === 0" class="py-10 text-center text-xs text-muted-foreground">
          完成首个番茄钟后记录将显示在这里
        </div>
        <div
          v-for="s in sessions.slice(0, 30)"
          :key="s.id"
          class="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.07] transition-colors"
        >
          <div class="min-w-0">
            <div class="text-xs font-medium text-foreground truncate flex items-center gap-1.5">
              <CheckCircle2 class="size-3 text-rose-500 shrink-0" />
              <span class="truncate">{{ s.task }}</span>
            </div>
            <div class="text-[10px] text-muted-foreground tabular-nums mt-0.5">
              {{ s.dateKey }} {{ s.finishedAt }} · {{ s.minutes }} 分钟
            </div>
          </div>
          <button
            type="button"
            class="opacity-0 group-hover:opacity-100 size-6 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center transition-all cursor-pointer shrink-0"
            title="删除记录"
            @click="removeSession(s.id)"
          >
            <Trash2 class="size-3" />
          </button>
        </div>
      </div>
    </aside>

    <!-- Main Stage: Apple Focus Ring -->
    <section class="flex-1 min-w-0 flex flex-col items-center justify-center p-6 overflow-y-auto">
      <div class="w-full max-w-md flex flex-col items-center gap-5">
        <!-- Phase Segmented Control -->
        <div class="inline-flex items-center p-1 rounded-full bg-foreground/[0.06] gap-1">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer"
            :class="phase === 'focus' ? phaseAccent.pill : 'text-muted-foreground hover:text-foreground'"
            @click="selectPhase('focus')"
          >
            <Flame class="size-3.5" />
            <span>专注</span>
          </button>
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer"
            :class="phase === 'short' ? phaseAccent.pill : 'text-muted-foreground hover:text-foreground'"
            @click="selectPhase('short')"
          >
            <Coffee class="size-3.5" />
            <span>短休 {{ shortMin }}m</span>
          </button>
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer"
            :class="phase === 'long' ? phaseAccent.pill : 'text-muted-foreground hover:text-foreground'"
            @click="selectPhase('long')"
          >
            <Sparkles class="size-3.5" />
            <span>长休 {{ longMin }}m</span>
          </button>
        </div>

        <!-- Focus Task Input -->
        <input
          v-model="taskLabel"
          type="text"
          maxlength="40"
          placeholder="输入当前专注目标（可选）..."
          class="w-full max-w-xs h-9 px-4 rounded-full bg-foreground/[0.05] text-center text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:bg-foreground/[0.09] transition-all"
        />

        <!-- Circular Progress Ring -->
        <div class="relative size-60 sm:size-64 flex items-center justify-center">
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
            <div class="text-5xl sm:text-6xl font-bold tabular-nums tracking-tight text-foreground">
              {{ formattedTime }}
            </div>
            <div class="mt-2 text-xs text-muted-foreground">
              {{ running ? (phase === 'focus' ? '保持专注中...' : '放松休息中...') : '准备就绪' }}
            </div>
          </div>
        </div>

        <!-- Preset Focus Duration Chips -->
        <div v-if="phase === 'focus'" class="flex items-center gap-2">
          <button
            v-for="m in [15, 25, 45, 60]"
            :key="m"
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium tabular-nums transition-all cursor-pointer"
            :class="
              focusMin === m
                ? 'bg-rose-500/15 text-rose-500 ring-1 ring-rose-500/35'
                : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'
            "
            @click="applyFocusPreset(m)"
          >
            {{ m }} 分钟
          </button>
        </div>

        <!-- Main Controls + Integrated White Noise Button -->
        <div class="flex items-center gap-3">
          <button
            type="button"
            class="size-11 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground flex items-center justify-center transition-all cursor-pointer active:scale-95"
            title="重置计时"
            @click="resetCurrent"
          >
            <RotateCcw class="size-4" />
          </button>

          <button
            type="button"
            class="h-12 px-8 rounded-full text-sm font-semibold shadow-md inline-flex items-center gap-2 transition-all cursor-pointer active:scale-95"
            :class="phaseAccent.pill"
            @click="toggleRun"
          >
            <Pause v-if="running" class="size-4" />
            <Play v-else class="size-4" />
            <span>{{ running ? '暂停' : '开始专注' }}</span>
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
      </div>
    </section>
  </div>
</template>
