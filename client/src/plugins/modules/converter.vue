<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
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

const props = defineProps<{ active?: boolean }>();

const activeCatId = ref<ConverterCategoryId>('currency');
const inputValue = ref('100');
const fromUnitId = ref('USD');
const toUnitId = ref('CNY');
const copiedId = ref<string | null>(null);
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
  <div class="h-full flex relative overflow-hidden">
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
          v-for="cat in CONVERTER_CATEGORIES"
          :key="cat.id"
          type="button"
          class="w-full px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer"
          :class="
            activeCatId === cat.id
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-muted/60 text-foreground'
          "
          @click="activeCatId = cat.id; mobileSidebarOpen = false"
        >
          <div class="text-xs font-semibold">{{ cat.name }}</div>
          <div class="text-[10.5px] opacity-70 mt-0.5 truncate">{{ cat.subtitle }}</div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Converter Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <div class="max-w-2xl mx-auto space-y-6">
        <div>
          <h2 class="text-lg font-semibold">{{ activeCategory.name }}</h2>
          <p class="text-xs text-muted-foreground mt-0.5">{{ activeCategory.subtitle }}</p>
        </div>

        <!-- Primary Bidirectional Card -->
        <div class="rounded-3xl p-4 sm:p-5 bg-muted/35 border border-border/60 space-y-3.5">
          <div class="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-3">
            <!-- From -->
            <div class="space-y-2">
              <Select v-model="fromUnitId">
                <SelectTrigger class="h-9 rounded-xl text-xs">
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
                class="w-full h-12 px-3.5 rounded-2xl bg-background border border-border/60 text-xl font-bold tabular-nums outline-none"
              />
            </div>

            <!-- Swap Button -->
            <button
              type="button"
              class="size-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center mx-auto hover:opacity-90 active:scale-95 transition-all cursor-pointer shadow-xs"
              title="互换单位"
              @click="swapUnits"
            >
              <ArrowLeftRight class="size-4" />
            </button>

            <!-- To -->
            <div class="space-y-2">
              <Select v-model="toUnitId">
                <SelectTrigger class="h-9 rounded-xl text-xs">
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
                class="w-full h-12 px-3.5 rounded-2xl bg-primary/10 border border-primary/25 text-xl font-bold tabular-nums text-primary flex items-center justify-between gap-2 cursor-pointer hover:bg-primary/15 transition-colors"
                title="点击复制结果"
                @click="copyResult(mainResult, 'main')"
              >
                <span class="truncate">{{ mainResult }}</span>
                <Check v-if="copiedId === 'main'" class="size-4 shrink-0" />
                <Copy v-else class="size-4 shrink-0 opacity-70" />
              </button>
            </div>
          </div>
        </div>

        <!-- Full Unit Reference Grid -->
        <div class="space-y-2.5">
          <div class="text-xs font-medium text-muted-foreground px-1">全部单位实时对照（点击复制）</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              v-for="row in allConversions"
              :key="row.unit.id"
              type="button"
              class="rounded-2xl px-3.5 py-3 bg-muted/30 hover:bg-muted/60 border border-border/50 flex items-center justify-between gap-3 transition-colors cursor-pointer text-left"
              @click="copyResult(row.value, row.unit.id)"
            >
              <div class="min-w-0">
                <div class="text-xs font-medium text-foreground truncate">{{ row.unit.name }}</div>
                <div class="text-[10.5px] text-muted-foreground">{{ row.unit.symbol }}</div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span class="text-sm font-bold tabular-nums">{{ row.value }}</span>
                <Check v-if="copiedId === row.unit.id" class="size-3.5 text-emerald-500" />
              </div>
            </button>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
