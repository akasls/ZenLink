<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Droplets, Activity, Plus, RotateCcw, Undo2, Check } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const authStore = useAuthStore();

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

const loadWater = () => {
  try {
    const raw = localStorage.getItem(getKey());
    if (!raw) {
      intake.value = 0;
      logs.value = [];
      return;
    }
    const parsed = JSON.parse(raw);
    goal.value = Math.max(500, Math.min(8000, Number(parsed?.goal) || 2000));
    if (parsed?.date === getTodayKey()) {
      intake.value = Number(parsed?.intake) || 0;
      logs.value = Array.isArray(parsed?.logs) ? parsed.logs : [];
    } else {
      intake.value = 0;
      logs.value = [];
    }
  } catch {
    intake.value = 0;
    logs.value = [];
  }
};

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

onMounted(() => {
  window.addEventListener('zenlink:water-updated', loadWater);
});
onUnmounted(() => {
  window.removeEventListener('zenlink:water-updated', loadWater);
});

function drink(ml: number) {
  intake.value += ml;
  const now = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  logs.value.unshift({ time: now, ml });
  persistWater();
  toast.success(`已补充水分 +${ml}ml`);
}

function undoLastDrink() {
  const last = logs.value.shift();
  if (!last) return;
  intake.value = Math.max(0, intake.value - last.ml);
  persistWater();
  toast.info(`已撤销 +${last.ml}ml`);
}

function updateGoal(next: number) {
  const clamped = Math.max(500, Math.min(8000, Math.round(Number(next) || 2000)));
  goal.value = clamped;
  persistWater();
}

function applyRecommendedWater(ml: number) {
  updateGoal(ml);
  toast.success(`每日饮水目标已更新为 ${ml} ml`);
}

function resetToday() {
  intake.value = 0;
  logs.value = [];
  persistWater();
}

const waterPct = computed(() => Math.min(100, Math.round((intake.value / Math.max(500, goal.value)) * 100)));

// BMI & BMR Calculator
const gender = ref<'male' | 'female'>('male');
const heightCm = ref(175);
const weightKg = ref(68);
const age = ref(26);

const healthMetrics = computed(() => {
  const h = Math.max(100, Math.min(240, Number(heightCm.value) || 175));
  const w = Math.max(30, Math.min(250, Number(weightKg.value) || 68));
  const a = Math.max(10, Math.min(100, Number(age.value) || 26));
  const bmiNum = w / ((h / 100) ** 2);
  let status = '正常范围';
  let color = '#10b981';
  if (bmiNum < 18.5) { status = '偏瘦'; color = '#38bdf8'; }
  else if (bmiNum >= 28) { status = '肥胖'; color = '#ef4444'; }
  else if (bmiNum >= 24) { status = '超重'; color = '#f59e0b'; }
  const bmr = Math.round(10 * w + 6.25 * h - 5 * a + (gender.value === 'male' ? 5 : -161));
  const recWater = Math.round((w * 33) / 50) * 50;
  // Map BMI 14..34 to 0..100%
  const markerPct = Math.max(2, Math.min(98, Math.round(((bmiNum - 14) / 20) * 100)));
  return { bmi: bmiNum.toFixed(1), status, color, bmr, recWater, markerPct };
});
</script>

<template>
  <!-- Full-Viewport Balanced 2-Column Water & Body Metrics Workspace -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1.08fr_1fr] gap-5">
      <!-- Left Column: Daily Water Tracker -->
      <section class="flex flex-col gap-5">
        <div
          class="flex-1 min-h-[300px] rounded-3xl p-6 sm:p-8 text-white relative overflow-hidden shadow-lg flex flex-col items-center justify-center"
          style="background: linear-gradient(140deg, #0ea5e9 0%, #0369a1 100%)"
        >
          <div
            class="absolute inset-x-0 bottom-0 bg-cyan-200/25 border-t border-white/35 transition-all duration-700 pointer-events-none"
            :style="{ height: `${waterPct}%` }"
          />
          <div class="relative z-10 flex flex-col items-center text-center space-y-4">
            <div class="inline-flex items-center gap-1.5 text-xs text-white/90">
              <Droplets class="size-3.5" />
              <span>今日饮水目标</span>
              <input
                :value="goal"
                type="number"
                min="500"
                max="8000"
                step="100"
                aria-label="每日饮水目标毫升"
                class="w-16 h-6 px-1.5 rounded-lg !bg-black/25 border !border-white/30 text-center font-mono text-xs font-semibold !text-white outline-none focus:!bg-black/35 select-text"
                @change="updateGoal(Number(($event.target as HTMLInputElement).value))"
              />
              <span>ml</span>
            </div>

            <!-- Circular Progress Ring -->
            <div class="relative size-44 sm:size-48 flex items-center justify-center">
              <svg class="size-full -rotate-90" viewBox="0 0 180 180" aria-hidden="true">
                <circle
                  cx="90"
                  cy="90"
                  r="76"
                  fill="none"
                  stroke="rgba(255,255,255,0.22)"
                  stroke-width="10"
                />
                <circle
                  cx="90"
                  cy="90"
                  r="76"
                  fill="none"
                  stroke="#ffffff"
                  stroke-width="10"
                  stroke-linecap="round"
                  :stroke-dasharray="2 * Math.PI * 76"
                  :stroke-dashoffset="2 * Math.PI * 76 * (1 - waterPct / 100)"
                  class="transition-all duration-700 ease-out"
                />
              </svg>
              <div class="absolute inset-0 flex flex-col items-center justify-center px-3">
                <div class="text-3xl sm:text-4xl font-bold font-mono tabular-nums tracking-tight leading-none">
                  {{ intake }}
                </div>
                <div class="text-xs font-medium text-white/80 mt-1">ml</div>
                <div class="mt-2 px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-semibold tabular-nums">
                  {{ waterPct }}%
                </div>
              </div>
            </div>

            <div class="text-xs sm:text-sm font-medium text-cyan-100 tabular-nums">
              {{ waterPct >= 100 ? '今日饮水目标已达成' : `距离目标还差 ${Math.max(0, goal - intake)} ml` }}
            </div>

            <div class="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                v-for="ml in [150, 250, 350, 500]"
                :key="ml"
                type="button"
                class="h-9 px-3.5 rounded-full bg-white text-sky-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-white/95 active:scale-95 transition-all cursor-pointer shadow-sm"
                @click="drink(ml)"
              >
                <Plus class="size-3.5" />{{ ml }}ml
              </button>
              <button
                v-if="logs.length > 0"
                type="button"
                class="size-9 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer transition-colors"
                title="撤销上一次"
                aria-label="撤销上一次"
                @click="undoLastDrink"
              >
                <Undo2 class="size-4" />
              </button>
              <button
                type="button"
                class="size-9 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer transition-colors"
                title="重置今日"
                aria-label="重置今日"
                @click="resetToday"
              >
                <RotateCcw class="size-4" />
              </button>
            </div>
          </div>
        </div>

        <div
          class="rounded-3xl p-5 border space-y-3 shrink-0"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center justify-between text-xs">
            <span class="font-semibold text-foreground">今日喝水记录</span>
            <span class="text-muted-foreground font-mono tabular-nums">{{ logs.length }} 次</span>
          </div>
          <div v-if="logs.length === 0" class="py-5 text-center text-xs text-muted-foreground">
            还没有记录，喝口水保持精力充沛吧
          </div>
          <div v-else class="flex flex-wrap gap-2 max-h-28 overflow-y-auto scrollbar-none">
            <span
              v-for="(l, idx) in logs"
              :key="idx"
              class="px-3 py-1.5 rounded-full bg-foreground/[0.045] text-xs tabular-nums text-foreground"
            >
              {{ l.time }} · <strong class="font-mono text-sky-600 dark:text-sky-400">+{{ l.ml }}ml</strong>
            </span>
          </div>
        </div>
      </section>

      <!-- Right Column: BMI & BMR Metabolic Calculator -->
      <section
        class="rounded-3xl p-6 border flex flex-col gap-5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-5">
          <div class="flex items-center gap-2">
            <Activity class="size-4 text-primary" />
            <h2 class="text-sm font-semibold text-foreground m-0">BMI 与基础代谢估算</h2>
          </div>

          <div class="grid grid-cols-2 gap-3.5">
            <div class="space-y-1.5">
              <label class="text-[11px] text-muted-foreground block">性别</label>
              <div class="grid grid-cols-2 gap-1 p-0.5 rounded-full bg-foreground/[0.06] h-10">
                <button
                  type="button"
                  class="rounded-full text-xs font-medium cursor-pointer transition-all"
                  :class="gender === 'male' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                  @click="gender = 'male'"
                >
                  男
                </button>
                <button
                  type="button"
                  class="rounded-full text-xs font-medium cursor-pointer transition-all"
                  :class="gender === 'female' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                  @click="gender = 'female'"
                >
                  女
                </button>
              </div>
            </div>
            <label class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground block">年龄 (岁)</span>
              <input v-model.number="age" type="number" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground block">身高 (cm)</span>
              <input v-model.number="heightCm" type="number" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground block">体重 (kg)</span>
              <input v-model.number="weightKg" type="number" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
          </div>

          <!-- Visual BMI Spectrum Bar -->
          <div class="space-y-2 pt-1">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">体质区间分布</span>
              <span class="font-semibold" :style="{ color: healthMetrics.color }">
                BMI {{ healthMetrics.bmi }} · {{ healthMetrics.status }}
              </span>
            </div>
            <div class="relative py-1">
              <div class="h-2.5 rounded-full overflow-hidden flex">
                <div class="w-[22.5%] bg-sky-400" />
                <div class="w-[27.5%] bg-emerald-500" />
                <div class="w-[20%] bg-amber-400" />
                <div class="flex-1 bg-rose-500" />
              </div>
              <span
                class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3.5 rounded-full bg-white ring-2 ring-zinc-900 shadow-sm transition-all duration-300"
                :style="{ left: `${healthMetrics.markerPct}%` }"
              />
            </div>
            <div class="flex items-center justify-between text-[10px] font-mono text-muted-foreground">
              <span>偏瘦 &lt;18.5</span>
              <span>正常 18.5–23.9</span>
              <span>超重 24–27.9</span>
              <span>肥胖 ≥28</span>
            </div>
          </div>

          <!-- Daily Energy Reference (TDEE) -->
          <div class="rounded-2xl p-4 bg-foreground/[0.035] border space-y-2.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium text-foreground">每日总消耗参考 (TDEE)</span>
              <span class="text-[10.5px] text-muted-foreground">按活动强度估算</span>
            </div>
            <div class="grid grid-cols-3 gap-2 text-center">
              <div class="rounded-xl bg-background/70 dark:bg-foreground/[0.05] px-2 py-2">
                <div class="text-[10.5px] text-muted-foreground">久坐办公</div>
                <div class="text-sm font-bold font-mono tabular-nums text-foreground mt-0.5">{{ Math.round(healthMetrics.bmr * 1.2) }}</div>
              </div>
              <div class="rounded-xl bg-background/70 dark:bg-foreground/[0.05] px-2 py-2">
                <div class="text-[10.5px] text-muted-foreground">轻度运动</div>
                <div class="text-sm font-bold font-mono tabular-nums text-foreground mt-0.5">{{ Math.round(healthMetrics.bmr * 1.375) }}</div>
              </div>
              <div class="rounded-xl bg-background/70 dark:bg-foreground/[0.05] px-2 py-2">
                <div class="text-[10.5px] text-muted-foreground">规律健身</div>
                <div class="text-sm font-bold font-mono tabular-nums text-foreground mt-0.5">{{ Math.round(healthMetrics.bmr * 1.55) }}</div>
              </div>
            </div>
          </div>
        </div>

        <div class="mt-auto grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="rounded-2xl p-4 bg-foreground/[0.04]">
            <div class="text-[11px] text-muted-foreground">BMI 指数</div>
            <div class="text-2xl font-bold font-mono tabular-nums mt-1" :style="{ color: healthMetrics.color }">
              {{ healthMetrics.bmi }}
            </div>
            <div class="text-xs font-medium mt-0.5" :style="{ color: healthMetrics.color }">
              {{ healthMetrics.status }}
            </div>
          </div>

          <div class="rounded-2xl p-4 bg-foreground/[0.04]">
            <div class="text-[11px] text-muted-foreground">基础代谢 (BMR)</div>
            <div class="text-2xl font-bold font-mono tabular-nums text-foreground mt-1">{{ healthMetrics.bmr }}</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">千卡 / 天</div>
          </div>

          <div class="rounded-2xl p-4 bg-foreground/[0.04] flex flex-col justify-between">
            <div>
              <div class="text-[11px] text-muted-foreground">建议每日饮水</div>
              <div class="text-2xl font-bold font-mono tabular-nums mt-1 text-sky-600 dark:text-sky-400">{{ healthMetrics.recWater }}</div>
            </div>
            <button
              type="button"
              class="mt-2 h-7 px-2.5 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-[10.5px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-all"
              @click="applyRecommendedWater(healthMetrics.recWater)"
            >
              <Check v-if="goal === healthMetrics.recWater" class="size-3" />
              <span>{{ goal === healthMetrics.recWater ? '已设为目标' : '设为目标' }}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
