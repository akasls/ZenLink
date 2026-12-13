<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Globe, Plus, Trash2, Search, Sun, Moon, Clock, RotateCcw, X } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { useAuthStore } from '@/stores/auth';

const props = defineProps<{ active?: boolean }>();
const authStore = useAuthStore();

interface CityDef {
  tz: string;
  city: string;
  country: string;
}

const CITY_DIRECTORY: CityDef[] = [
  { tz: 'Asia/Shanghai', city: '北京 / 上海', country: '中国' },
  { tz: 'Asia/Hong_Kong', city: '香港', country: '中国' },
  { tz: 'Asia/Taipei', city: '台北', country: '中国' },
  { tz: 'Asia/Tokyo', city: '东京', country: '日本' },
  { tz: 'Asia/Seoul', city: '首尔', country: '韩国' },
  { tz: 'Asia/Singapore', city: '新加坡', country: '新加坡' },
  { tz: 'Asia/Bangkok', city: '曼谷', country: '泰国' },
  { tz: 'Asia/Kolkata', city: '孟买', country: '印度' },
  { tz: 'Asia/Dubai', city: '迪拜', country: '阿联酋' },
  { tz: 'Europe/Moscow', city: '莫斯科', country: '俄罗斯' },
  { tz: 'Europe/Istanbul', city: '伊斯坦布尔', country: '土耳其' },
  { tz: 'Europe/Berlin', city: '柏林', country: '德国' },
  { tz: 'Europe/Paris', city: '巴黎', country: '法国' },
  { tz: 'Europe/Zurich', city: '苏黎世', country: '瑞士' },
  { tz: 'Europe/London', city: '伦敦', country: '英国' },
  { tz: 'America/Sao_Paulo', city: '圣保罗', country: '巴西' },
  { tz: 'America/New_York', city: '纽约', country: '美国' },
  { tz: 'America/Toronto', city: '多伦多', country: '加拿大' },
  { tz: 'America/Chicago', city: '芝加哥', country: '美国' },
  { tz: 'America/Denver', city: '丹佛', country: '美国' },
  { tz: 'America/Los_Angeles', city: '旧金山 / 洛杉矶', country: '美国' },
  { tz: 'Pacific/Honolulu', city: '檀香山', country: '美国' },
  { tz: 'Australia/Sydney', city: '悉尼', country: '澳大利亚' },
  { tz: 'Pacific/Auckland', city: '奥克兰', country: '新西兰' },
];

const DEFAULT_ZONES = ['Asia/Shanghai', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'America/Los_Angeles'];

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_world_clock_cities_v1' : 'zl_world_clock_cities_guest_v1';
}

function loadZones(): string[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((z): z is string => typeof z === 'string');
      }
    }
  } catch {}
  return [...DEFAULT_ZONES];
}

const pinnedZones = ref<string[]>(loadZones());
const searchQuery = ref('');
const mobileSidebarOpen = ref(false);

// Meeting time planner: null = live clock, number = minutes since local midnight (0..1439)
const simulatedMinutes = ref<number | null>(null);

watch(() => authStore.isLoggedIn, () => {
  pinnedZones.value = loadZones();
});

watch(pinnedZones, (list) => {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list));
  } catch {}
}, { deep: true });

const { now } = useClockTick(computed(() => simulatedMinutes.value === null));

const referenceDate = computed(() => {
  if (simulatedMinutes.value === null) return now.value;
  const d = new Date(now.value);
  const h = Math.floor(simulatedMinutes.value / 60);
  const m = simulatedMinutes.value % 60;
  d.setHours(h, m, 0, 0);
  return d;
});

const localSliderVal = computed({
  get() {
    if (simulatedMinutes.value !== null) return simulatedMinutes.value;
    return now.value.getHours() * 60 + now.value.getMinutes();
  },
  set(v: number) {
    simulatedMinutes.value = Math.max(0, Math.min(1439, Math.round(v)));
  },
});

const formattedSliderTime = computed(() => {
  const v = localSliderVal.value;
  const h = String(Math.floor(v / 60)).padStart(2, '0');
  const m = String(v % 60).padStart(2, '0');
  return `${h}:${m}`;
});

function getCityInfo(tz: string): CityDef {
  return CITY_DIRECTORY.find((c) => c.tz === tz) || { tz, city: tz.split('/').pop() || tz, country: tz.split('/')[0] || '' };
}

function getTzParts(date: Date, tz: string) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    const hour = Number(map.hour === '24' ? 0 : map.hour);
    const minute = Number(map.minute || 0);
    const second = Number(map.second || 0);
    const dateKey = `${map.year}-${map.month}-${map.day}`;
    return { hour, minute, second, dateKey };
  } catch {
    return { hour: 0, minute: 0, second: 0, dateKey: '' };
  }
}

const clockCards = computed(() => {
  const refDate = referenceDate.value;
  const localParts = getTzParts(refDate, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const localTotalMin = localParts.hour * 60 + localParts.minute;

  return pinnedZones.value.map((tz) => {
    const info = getCityInfo(tz);
    const p = getTzParts(refDate, tz);
    const timeStr = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
    const isDay = p.hour >= 6 && p.hour < 18;
    const isBusiness = p.hour >= 9 && p.hour < 18;

    let dayDiff = 0;
    if (p.dateKey && localParts.dateKey && p.dateKey !== localParts.dateKey) {
      dayDiff = p.dateKey > localParts.dateKey ? 1 : -1;
    }
    const diffHours = Math.round(((p.hour * 60 + p.minute + dayDiff * 1440) - localTotalMin) / 30) / 2;
    const diffLabel = diffHours === 0 ? '与本地相同' : diffHours > 0 ? `快 ${diffHours} 小时` : `慢 ${Math.abs(diffHours)} 小时`;
    const dayBadge = dayDiff === 1 ? '明天' : dayDiff === -1 ? '昨天' : '今天';

    // Analog hand angles
    const hourAngle = ((p.hour % 12) + p.minute / 60) * 30;
    const minAngle = p.minute * 6;
    const secAngle = p.second * 6;

    return {
      ...info,
      timeStr,
      secStr: String(p.second).padStart(2, '0'),
      isDay,
      isBusiness,
      dayBadge,
      diffLabel,
      hourAngle,
      minAngle,
      secAngle,
    };
  });
});

const filteredDirectory = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return CITY_DIRECTORY;
  return CITY_DIRECTORY.filter(
    (c) =>
      c.city.toLowerCase().includes(q) ||
      c.country.toLowerCase().includes(q) ||
      c.tz.toLowerCase().includes(q)
  );
});

function toggleZone(tz: string) {
  const idx = pinnedZones.value.indexOf(tz);
  if (idx >= 0) {
    if (pinnedZones.value.length > 1) pinnedZones.value.splice(idx, 1);
  } else {
    pinnedZones.value.push(tz);
  }
}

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

    <!-- Left Sidebar: City Directory -->
    <aside
      class="w-60 sm:w-64 border-r flex-col shrink-0 overflow-hidden z-20"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="p-3 shrink-0">
        <div class="relative">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索全球城市或时区..."
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
        <button
          v-for="c in filteredDirectory"
          :key="c.tz"
          type="button"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer"
          :class="
            pinnedZones.includes(c.tz)
              ? 'bg-primary/14 text-primary font-semibold'
              : 'text-foreground/80 hover:bg-foreground/[0.06]'
          "
          @click="toggleZone(c.tz)"
        >
          <div class="min-w-0">
            <div class="truncate">{{ c.city }}</div>
            <div class="text-[10px] text-muted-foreground truncate">{{ c.country }}</div>
          </div>
          <Plus
            class="size-3.5 shrink-0 transition-transform"
            :class="pinnedZones.includes(c.tz) ? 'rotate-45 text-primary' : 'text-muted-foreground'"
          />
        </button>
      </div>

      <div class="p-2.5 border-t text-[11px] text-muted-foreground flex items-center justify-between shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <span>已添加 {{ pinnedZones.length }} 个城市</span>
        <button
          type="button"
          class="text-primary hover:underline cursor-pointer"
          @click="pinnedZones = [...DEFAULT_ZONES]"
        >
          重置默认
        </button>
      </div>
    </aside>

    <!-- Main Stage -->
    <section class="flex-1 min-w-0 flex flex-col overflow-hidden">
      <!-- Meeting Timezone Planner Bar -->
      <div
        class="px-5 py-3.5 border-b flex flex-wrap items-center gap-3 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2 shrink-0">
          <Clock class="size-4 text-primary" />
          <span class="text-xs font-semibold text-foreground">跨时区会议对照</span>
          <span
            class="px-2 py-0.5 rounded-full text-[10px] font-medium tabular-nums"
            :class="
              simulatedMinutes === null
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            "
          >
            {{ simulatedMinutes === null ? '实时同步' : `模拟本地 ${formattedSliderTime}` }}
          </span>
        </div>

        <div class="flex-1 min-w-[180px] flex items-center gap-2.5">
          <span class="text-[10px] font-mono text-muted-foreground">00:00</span>
          <input
            v-model.number="localSliderVal"
            type="range"
            min="0"
            max="1425"
            step="15"
            aria-label="模拟本地时间"
            class="flex-1 accent-primary cursor-pointer"
          />
          <span class="text-[10px] font-mono text-muted-foreground">23:45</span>
        </div>

        <button
          v-if="simulatedMinutes !== null"
          type="button"
          class="h-7 px-2.5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-[11px] font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
          @click="simulatedMinutes = null"
        >
          <RotateCcw class="size-3" />
          <span>回到实时</span>
        </button>
      </div>

      <!-- iOS World Clock Grid -->
      <div class="flex-1 overflow-y-auto p-5">
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div
            v-for="card in clockCards"
            :key="card.tz"
            class="group relative rounded-2xl border p-4 bg-card/85 transition-all hover:shadow-md flex items-center gap-4"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <!-- Authentic iOS Day/Night Analog Clock Dial -->
            <svg viewBox="0 0 64 64" class="size-16 shrink-0 drop-shadow-xs" aria-hidden="true">
              <circle
                cx="32"
                cy="32"
                r="30"
                :fill="card.isDay ? '#FFFFFF' : '#1C1C1E'"
                :stroke="card.isDay ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.14)'"
                stroke-width="1.5"
              />
              <g v-for="tick in 12" :key="tick" :transform="`rotate(${(tick - 1) * 30} 32 32)`">
                <line
                  x1="32"
                  y1="5.5"
                  x2="32"
                  :y2="tick % 3 === 1 ? '10' : '8'"
                  :stroke="card.isDay ? '#1C1C1E' : '#F2F2F7'"
                  :stroke-width="tick % 3 === 1 ? '2' : '1.2'"
                  stroke-linecap="round"
                  opacity="0.7"
                />
              </g>
              <!-- Hour Hand -->
              <line
                x1="32"
                y1="32"
                x2="32"
                y2="16"
                :stroke="card.isDay ? '#111111' : '#FFFFFF'"
                stroke-width="2.6"
                stroke-linecap="round"
                :transform="`rotate(${card.hourAngle} 32 32)`"
              />
              <!-- Minute Hand -->
              <line
                x1="32"
                y1="32"
                x2="32"
                y2="10"
                :stroke="card.isDay ? '#111111' : '#FFFFFF'"
                stroke-width="1.8"
                stroke-linecap="round"
                :transform="`rotate(${card.minAngle} 32 32)`"
              />
              <!-- Second Hand (only in live mode) -->
              <line
                v-if="simulatedMinutes === null"
                x1="32"
                y1="36"
                x2="32"
                y2="9"
                stroke="#FF9500"
                stroke-width="1.1"
                stroke-linecap="round"
                :transform="`rotate(${card.secAngle} 32 32)`"
              />
              <circle cx="32" cy="32" r="2.2" fill="#FF9500" />
            </svg>

            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 min-w-0">
                  <Sun v-if="card.isDay" class="size-3.5 text-amber-500 shrink-0" />
                  <Moon v-else class="size-3.5 text-indigo-400 shrink-0" />
                  <span class="text-sm font-semibold text-foreground truncate">{{ card.city }}</span>
                </div>
                <button
                  v-if="pinnedZones.length > 1"
                  type="button"
                  class="opacity-0 group-hover:opacity-100 size-6 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center transition-all cursor-pointer shrink-0"
                  title="移除城市"
                  @click="toggleZone(card.tz)"
                >
                  <Trash2 class="size-3" />
                </button>
              </div>

              <div class="mt-1 flex items-baseline gap-1.5 tabular-nums">
                <span class="text-2xl font-bold tracking-tight text-foreground">{{ card.timeStr }}</span>
                <span v-if="simulatedMinutes === null" class="text-xs text-muted-foreground font-mono">{{ card.secStr }}</span>
              </div>

              <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>{{ card.dayBadge }} · {{ card.diffLabel }}</span>
                <span
                  v-if="card.isBusiness"
                  class="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-medium"
                >
                  工作时段
                </span>
              </div>
            </div>
          </div>
        </div>

        <div
          v-if="clockCards.length === 0"
          class="py-16 flex flex-col items-center justify-center text-muted-foreground gap-2"
        >
          <Globe class="size-8 opacity-40" />
          <span class="text-xs">从左侧选择城市添加到世界时钟</span>
        </div>
      </div>
    </section>
  </div>
</template>
