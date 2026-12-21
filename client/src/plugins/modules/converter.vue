<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { ArrowLeftRight, Copy, Check } from 'lucide-vue-next';
import {
  CONVERTER_CATEGORIES,
  convertValue,
  formatConverted,
  type ConverterCategoryId,
} from './units';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const activeCatId = ref<ConverterCategoryId>('currency');
const inputValue = ref('100');
const fromUnitId = ref('USD');
const toUnitId = ref('CNY');
const copiedId = ref<string | null>(null);

const activeCategory = computed(
  () => CONVERTER_CATEGORIES.find((c) => c.id === activeCatId.value) || CONVERTER_CATEGORIES[0]
);

watch(activeCatId, () => {
  fromUnitId.value = activeCategory.value.defaultFrom;
  toUnitId.value = activeCategory.value.defaultTo;
});

const numVal = computed(() => {
  const n = Number(inputValue.value);
  return Number.isFinite(n) ? n : 0;
});

const mainResult = computed(() =>
  formatConverted(convertValue(activeCatId.value, numVal.value, fromUnitId.value, toUnitId.value))
);

const allConversions = computed(() =>
  activeCategory.value.units.map((u) => ({
    unit: u,
    value: formatConverted(convertValue(activeCatId.value, numVal.value, fromUnitId.value, u.id)),
  }))
);

function swapUnits() {
  const tmp = fromUnitId.value;
  fromUnitId.value = toUnitId.value;
  toUnitId.value = tmp;
}

async function copyResult(val: string, key: string) {
  try {
    await navigator.clipboard.writeText(val);
    copiedId.value = key;
    toast.success(`已复制 ${val}`);
    setTimeout(() => {
      if (copiedId.value === key) copiedId.value = null;
    }, 1400);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <!-- Full-Viewport Balanced 2-Column Unit & Currency Converter -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1fr_1.15fr] gap-5">
      <!-- Left: Category Selector & Bidirectional Input Card -->
      <section
        class="rounded-3xl p-6 border flex flex-col gap-5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-3">
          <div>
            <h2 class="text-base font-semibold text-foreground m-0">{{ activeCategory.name }}</h2>
            <p class="text-xs text-muted-foreground mt-1 m-0">{{ activeCategory.subtitle }}</p>
          </div>

          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="cat in CONVERTER_CATEGORIES"
              :key="cat.id"
              type="button"
              class="h-7 px-3 rounded-full text-xs cursor-pointer transition-all"
              :class="
                activeCatId === cat.id
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.11]'
              "
              @click="activeCatId = cat.id"
            >
              {{ cat.name }}
            </button>
          </div>
        </div>

        <div class="space-y-4">
          <div class="space-y-2">
            <label class="text-[11px] text-muted-foreground block">源单位与数值</label>
            <Select v-model="fromUnitId">
              <SelectTrigger class="h-10 rounded-xl text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="u in activeCategory.units" :key="u.id" :value="u.id">
                  {{ u.name }} ({{ u.symbol }})
                </SelectItem>
              </SelectContent>
            </Select>
            <input
              v-model="inputValue"
              type="number"
              inputmode="decimal"
              placeholder="输入数值"
              class="w-full h-13 px-4 rounded-2xl bg-foreground/[0.05] text-2xl font-bold font-mono tabular-nums text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
            />
          </div>

          <div class="flex items-center justify-center">
            <button
              type="button"
              class="h-9 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-92 active:scale-95 transition-all cursor-pointer shadow-xs"
              title="互换单位"
              @click="swapUnits"
            >
              <ArrowLeftRight class="size-3.5" />
              <span>互换单位</span>
            </button>
          </div>

          <div class="space-y-2">
            <label class="text-[11px] text-muted-foreground block">目标单位与换算结果</label>
            <Select v-model="toUnitId">
              <SelectTrigger class="h-10 rounded-xl text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="u in activeCategory.units" :key="u.id" :value="u.id">
                  {{ u.name }} ({{ u.symbol }})
                </SelectItem>
              </SelectContent>
            </Select>
            <button
              type="button"
              class="w-full h-13 px-4 rounded-2xl bg-primary/10 border border-primary/25 text-2xl font-bold font-mono tabular-nums text-primary flex items-center justify-between gap-2 cursor-pointer hover:bg-primary/15 transition-colors"
              title="点击复制结果"
              @click="copyResult(mainResult, 'main')"
            >
              <span class="truncate">{{ mainResult }}</span>
              <Check v-if="copiedId === 'main'" class="size-4 shrink-0" />
              <Copy v-else class="size-4 shrink-0 opacity-70" />
            </button>
          </div>
        </div>

        <div class="mt-auto flex flex-wrap gap-1.5 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <button
            v-for="v in [1, 10, 100, 1000]"
            :key="v"
            type="button"
            class="h-7 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-mono text-foreground cursor-pointer transition-colors"
            @click="inputValue = String(v)"
          >
            {{ v }}
          </button>
        </div>
      </section>

      <!-- Right: Full Unit Reference Matrix -->
      <section
        class="rounded-3xl p-6 border flex flex-col gap-4"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between text-xs shrink-0">
          <span class="font-semibold text-foreground">全部单位实时对照</span>
          <span class="text-[11px] text-muted-foreground">点击任意项即可复制</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 content-start flex-1">
          <button
            v-for="row in allConversions"
            :key="row.unit.id"
            type="button"
            class="rounded-2xl px-4 py-3.5 bg-foreground/[0.04] hover:bg-foreground/[0.085] border flex items-center justify-between gap-3 transition-colors cursor-pointer text-left"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            @click="copyResult(row.value, row.unit.id)"
          >
            <div class="min-w-0">
              <div class="text-xs font-semibold text-foreground truncate">{{ row.unit.name }}</div>
              <div class="text-[10.5px] font-mono text-muted-foreground mt-0.5">{{ row.unit.symbol }}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-sm font-bold font-mono tabular-nums text-foreground">{{ row.value }}</span>
              <Check v-if="copiedId === row.unit.id" class="size-3.5 text-emerald-500" />
            </div>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>
