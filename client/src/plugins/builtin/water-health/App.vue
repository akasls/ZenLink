<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Droplets, Activity, Plus, RotateCcw } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const authStore = useAuthStore();
const activeTab = ref<'water' | 'bmi'>('water');
const mobileSidebarOpen = ref(false);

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

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getKey() {
  return authStore.isLoggedIn ? 'zl_water_v1' : 'zl_water_guest_v1';
}

const intake = ref(0);
const goal = ref(2000);
const logs = ref<Array<{ time: string; ml: number }>>([]);

function loadWater() {
  try {
    const raw = localStorage.getItem(getKey());
    if (!raw) return;
    const parsed = JSON.parse(raw);
    goal.value = Number(parsed?.goal) || 2000;
    if (parsed?.date === getTodayKey()) {
      intake.value = Number(parsed?.intake) || 0;
      logs.value = Array.isArray(parsed?.logs) ? parsed.logs : [];
    } else {
      intake.value = 0;
      logs.value = [];
    }
  } catch {}
}

function persistWater() {
  try {
    localStorage.setItem(
      getKey(),
      JSON.stringify({
        date: getTodayKey(),
        intake: intake.value,
        goal: goal.value,
        logs: logs.value.slice(0, 20),
      })
    );
    window.dispatchEvent(new CustomEvent('zenlink:water-updated'));
  } catch {}
}

loadWater();

watch(() => authStore.isLoggedIn, loadWater);

function drink(ml: number) {
  intake.value += ml;
  const now = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  logs.value.unshift({ time: now, ml });
  persistWater();
  toast.success(`已补充水分 +${ml}ml`);
}

function resetToday() {
  intake.value = 0;
  logs.value = [];
  persistWater();
}

const waterPct = computed(() => Math.min(100, Math.round((intake.value / Math.max(500, goal.value)) * 100)));

// 2. BMI & BMR Calculator
const gender = ref<'male' | 'female'>('male');
const heightCm = ref('175');
const weightKg = ref('68');
const age = ref('26');

const healthMetrics = computed(() => {
  const h = Math.max(100, Math.min(240, Number(heightCm.value) || 175));
  const w = Math.max(30, Math.min(250, Number(weightKg.value) || 68));
  const a = Math.max(10, Math.min(100, Number(age.value) || 26));
  const bmi = w / ((h / 100) ** 2);
  let status = '正常范围';
  let color = '#10b981';
  if (bmi < 18.5) { status = '偏瘦'; color = '#38bdf8'; }
  else if (bmi >= 28) { status = '肥胖'; color = '#ef4444'; }
  else if (bmi >= 24) { status = '超重'; color = '#f59e0b'; }
  // Mifflin-St Jeor BMR
  const bmr = Math.round(10 * w + 6.25 * h - 5 * a + (gender.value === 'male' ? 5 : -161));
  const recWater = Math.round(w * 33);
  return { bmi: bmi.toFixed(1), status, color, bmr, recWater };
});
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'water' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'water'; mobileSidebarOpen = false"
        >
          <Droplets class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">每日饮水追踪</div>
            <div class="text-[10.5px] opacity-70 truncate">今日 {{ intake }} / {{ goal }} ml</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'bmi' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'bmi'; mobileSidebarOpen = false"
        >
          <Activity class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">BMI 与基础代谢</div>
            <div class="text-[10.5px] opacity-70 truncate">科学体态与饮水建议</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- Water Tracker -->
      <div v-if="activeTab === 'water'" class="max-w-2xl mx-auto space-y-6">
        <div
          class="rounded-3xl p-6 sm:p-8 text-white relative overflow-hidden shadow-lg"
          style="background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%)"
        >
          <div
            class="absolute inset-x-0 bottom-0 bg-cyan-300/25 transition-all duration-700 pointer-events-none"
            :style="{ height: `${waterPct}%` }"
          />
          <div class="relative z-10 flex flex-col items-center text-center space-y-3">
            <div class="text-xs text-white/80">今日已补充水分（目标 {{ goal }} ml）</div>
            <div class="text-5xl font-bold tabular-nums tracking-tight">
              {{ intake }} <span class="text-lg font-normal opacity-80">ml</span>
            </div>
            <div class="text-sm font-semibold text-cyan-200 tabular-nums">{{ waterPct }}% 已达成</div>

            <div class="flex flex-wrap items-center justify-center gap-2 pt-3">
              <button
                v-for="ml in [150, 250, 350, 500]"
                :key="ml"
                type="button"
                class="h-9 px-4 rounded-full bg-white text-sky-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-white/95 active:scale-95 transition-all cursor-pointer shadow-sm"
                @click="drink(ml)"
              >
                <Plus class="size-3.5" />{{ ml }}ml
              </button>
              <button
                type="button"
                class="size-9 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer"
                title="重置今日"
                @click="resetToday"
              >
                <RotateCcw class="size-4" />
              </button>
            </div>
          </div>
        </div>

        <div class="rounded-2xl p-4 bg-muted/35 border border-border/50 space-y-2.5">
          <div class="flex items-center justify-between text-xs">
            <span class="font-semibold">今日喝水记录</span>
            <span class="text-muted-foreground tabular-nums">{{ logs.length }} 次</span>
          </div>
          <div v-if="logs.length === 0" class="py-6 text-center text-xs text-muted-foreground">
            还没有记录，喝口水保持精力充沛吧 💧
          </div>
          <div v-else class="flex flex-wrap gap-2">
            <span
              v-for="(l, idx) in logs"
              :key="idx"
              class="px-3 py-1.5 rounded-full bg-background border border-border/50 text-xs tabular-nums"
            >
              {{ l.time }} · <strong class="text-sky-500">+{{ l.ml }}ml</strong>
            </span>
          </div>
        </div>
      </div>

      <!-- BMI & BMR -->
      <div v-else class="max-w-2xl mx-auto space-y-5">
        <h2 class="text-lg font-semibold">BMI 与基础代谢率计算器</h2>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">性别</label>
            <div class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-muted/50 h-10">
              <button type="button" class="rounded-lg text-xs font-medium cursor-pointer" :class="gender === 'male' ? 'bg-primary text-primary-foreground' : ''" @click="gender = 'male'">男</button>
              <button type="button" class="rounded-lg text-xs font-medium cursor-pointer" :class="gender === 'female' ? 'bg-primary text-primary-foreground' : ''" @click="gender = 'female'">女</button>
            </div>
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">身高 (cm)</label>
            <input v-model="heightCm" type="number" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">体重 (kg)</label>
            <input v-model="weightKg" type="number" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">年龄</label>
            <input v-model="age" type="number" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">BMI 指数</div>
            <div class="text-2xl font-bold tabular-nums mt-1" :style="{ color: healthMetrics.color }">
              {{ healthMetrics.bmi }}
            </div>
            <div class="text-xs font-medium mt-0.5" :style="{ color: healthMetrics.color }">
              {{ healthMetrics.status }}
            </div>
          </div>

          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">基础代谢 (BMR)</div>
            <div class="text-2xl font-bold tabular-nums mt-1">{{ healthMetrics.bmr }}</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">千卡 / 天</div>
          </div>

          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">建议每日饮水</div>
            <div class="text-2xl font-bold tabular-nums mt-1 text-sky-500">{{ healthMetrics.recWater }}</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">ml / 天</div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
