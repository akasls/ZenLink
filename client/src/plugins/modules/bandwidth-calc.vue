<script setup lang="ts">
import { ref, computed } from 'vue';
import { Gauge, HardDrive, Wifi } from 'lucide-vue-next';

defineProps<{ active?: boolean }>();

type SizeUnit = 'MB' | 'GB' | 'TB';
type SpeedUnit = 'Mbps' | 'Gbps' | 'MB/s';

const fileSize = ref(45);
const sizeUnit = ref<SizeUnit>('GB');
const speedVal = ref(1000);
const speedUnit = ref<SpeedUnit>('Mbps');
const overheadPct = ref(90); // effective TCP/protocol efficiency %

const totalBytes = computed(() => {
  const n = Math.max(0, Number(fileSize.value) || 0);
  if (sizeUnit.value === 'MB') return n * 1024 ** 2;
  if (sizeUnit.value === 'GB') return n * 1024 ** 3;
  return n * 1024 ** 4;
});

const bytesPerSec = computed(() => {
  const s = Math.max(0.01, Number(speedVal.value) || 0.01);
  const eff = Math.max(10, Math.min(100, Number(overheadPct.value) || 90)) / 100;
  if (speedUnit.value === 'Mbps') return (s * 1e6) / 8 * eff;
  if (speedUnit.value === 'Gbps') return (s * 1e9) / 8 * eff;
  return s * 1024 ** 2 * eff;
});

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0 秒';
  if (sec < 1) return `${Math.round(sec * 1000)} 毫秒`;
  const total = Math.round(sec);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d} 天`);
  if (h > 0) parts.push(`${h} 小时`);
  if (m > 0) parts.push(`${m} 分`);
  if (s > 0 || parts.length === 0) parts.push(`${s} 秒`);
  return parts.slice(0, 3).join(' ');
}

const estimatedSec = computed(() => totalBytes.value / bytesPerSec.value);
const effectiveMBs = computed(() => (bytesPerSec.value / 1024 ** 2).toFixed(1));

const TIERS = [
  { label: '4G / 50 Mbps', mbps: 50 },
  { label: '百兆宽带 / 100 Mbps', mbps: 100 },
  { label: '5G / 500 Mbps', mbps: 500 },
  { label: '千兆内网 / 1 Gbps', mbps: 1000 },
  { label: '2.5G NAS / 2.5 Gbps', mbps: 2500 },
  { label: '万兆光纤 / 10 Gbps', mbps: 10000 },
];

const tierRows = computed(() => {
  const eff = Math.max(10, Math.min(100, Number(overheadPct.value) || 90)) / 100;
  return TIERS.map((t) => {
    const bps = ((t.mbps * 1e6) / 8) * eff;
    const sec = totalBytes.value / bps;
    const mbs = bps / 1024 ** 2;
    return {
      ...t,
      eta: formatDuration(sec),
      mbs: mbs.toFixed(1),
      pct: Math.min(100, Math.max(6, Math.round((Math.log10(t.mbps) / Math.log10(10000)) * 100))),
    };
  });
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6">
    <div class="max-w-3xl mx-auto space-y-5">
      <!-- Top Result Hero -->
      <div class="rounded-2xl border bg-card/85 p-5 flex flex-wrap items-center justify-between gap-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div>
          <div class="text-xs text-muted-foreground flex items-center gap-1.5">
            <Gauge class="size-3.5 text-cyan-500" />
            <span>预计传输耗时（有效效率 {{ overheadPct }}%）</span>
          </div>
          <div class="text-3xl sm:text-4xl font-bold font-mono tabular-nums text-foreground mt-1.5">
            {{ formatDuration(estimatedSec) }}
          </div>
        </div>
        <div class="rounded-xl bg-cyan-500/12 border border-cyan-500/25 px-4 py-2.5 text-right">
          <div class="text-[11px] text-cyan-600 dark:text-cyan-400">实际吞吐速率</div>
          <div class="text-xl font-bold font-mono tabular-nums text-foreground">{{ effectiveMBs }} <span class="text-xs font-normal text-muted-foreground">MB/s</span></div>
        </div>
      </div>

      <!-- Inputs -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div class="rounded-2xl border bg-card/85 p-4 space-y-2.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <HardDrive class="size-3.5 text-cyan-500" />
            <span>文件体积</span>
          </div>
          <div class="flex items-center gap-2">
            <input v-model.number="fileSize" type="number" min="0.1" step="1" class="flex-1 min-w-0 h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
            <div class="inline-flex p-0.5 rounded-xl bg-foreground/[0.06]">
              <button
                v-for="u in (['MB', 'GB', 'TB'] as SizeUnit[])"
                :key="u"
                type="button"
                class="px-2.5 py-1 rounded-lg text-xs font-mono font-medium cursor-pointer transition-all"
                :class="sizeUnit === u ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                @click="sizeUnit = u"
              >
                {{ u }}
              </button>
            </div>
          </div>
        </div>

        <div class="rounded-2xl border bg-card/85 p-4 space-y-2.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <Wifi class="size-3.5 text-cyan-500" />
            <span>网络带宽 / 速率</span>
          </div>
          <div class="flex items-center gap-2">
            <input v-model.number="speedVal" type="number" min="1" step="10" class="flex-1 min-w-0 h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
            <div class="inline-flex p-0.5 rounded-xl bg-foreground/[0.06]">
              <button
                v-for="u in (['Mbps', 'Gbps', 'MB/s'] as SpeedUnit[])"
                :key="u"
                type="button"
                class="px-2.5 py-1 rounded-lg text-xs font-mono font-medium cursor-pointer transition-all"
                :class="speedUnit === u ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                @click="speedUnit = u"
              >
                {{ u }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Multi-Tier Comparison -->
      <div class="rounded-2xl border bg-card/85 p-4 space-y-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-foreground">常见带宽耗时对比 ({{ fileSize }} {{ sizeUnit }})</span>
          <label class="inline-flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>协议损耗修正 {{ overheadPct }}%</span>
            <input v-model.number="overheadPct" type="range" min="60" max="100" step="5" class="w-20 accent-cyan-500 cursor-pointer" />
          </label>
        </div>

        <div class="space-y-2">
          <div v-for="row in tierRows" :key="row.label" class="space-y-1">
            <div class="flex items-center justify-between text-xs">
              <span class="text-foreground/90 font-medium">{{ row.label }} <span class="text-[10.5px] text-muted-foreground font-mono">({{ row.mbs }} MB/s)</span></span>
              <span class="font-mono font-semibold tabular-nums text-cyan-600 dark:text-cyan-400">{{ row.eta }}</span>
            </div>
            <div class="h-1.5 w-full rounded-full bg-foreground/[0.07] overflow-hidden">
              <div class="h-full rounded-full bg-gradient-to-r from-cyan-400 to-sky-500" :style="{ width: `${row.pct}%` }" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
