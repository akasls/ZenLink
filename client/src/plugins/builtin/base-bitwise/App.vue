<script setup lang="ts">
import { ref, computed } from 'vue';
import { Copy, RotateCcw } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const value = ref(255 >>> 0);

const decStr = computed(() => String(value.value >>> 0));
const hexStr = computed(() => (value.value >>> 0).toString(16).toUpperCase());
const octStr = computed(() => (value.value >>> 0).toString(8));
const binStr = computed(() => (value.value >>> 0).toString(2).padStart(32, '0'));

function setFromBase(raw: string, radix: 2 | 8 | 10 | 16) {
  const cleaned = raw.trim().replace(/^0[xbo]/i, '').replace(/\s+/g, '');
  if (!cleaned) {
    value.value = 0;
    return;
  }
  const parsed = parseInt(cleaned, radix);
  if (Number.isFinite(parsed) && parsed >= 0) {
    value.value = parsed >>> 0;
  }
}

function toggleBit(bitIdx: number) {
  value.value = ((value.value ^ (1 << bitIdx)) >>> 0);
}

function shiftLeft() {
  value.value = ((value.value << 1) >>> 0);
}

function shiftRight() {
  value.value = ((value.value >>> 1) >>> 0);
}

function bitwiseNot() {
  value.value = ((~value.value) >>> 0);
}

async function copyVal(v: string) {
  try {
    await navigator.clipboard.writeText(v);
    toast.success(`已复制 ${v}`);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="h-full w-full overflow-y-auto p-5 sm:p-7">
    <div class="max-w-3xl mx-auto space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-lg font-semibold">进制互转与 32 位 Bit 实验室</h2>
          <p class="text-xs text-muted-foreground mt-0.5">无符号 32 位整数（0 – 4,294,967,295）实时四向联动</p>
        </div>
        <div class="flex items-center gap-1.5">
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 font-mono text-xs font-semibold cursor-pointer" @click="shiftLeft">&lt;&lt; 1</button>
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 font-mono text-xs font-semibold cursor-pointer" @click="shiftRight">&gt;&gt; 1</button>
          <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 font-mono text-xs font-semibold cursor-pointer" @click="bitwiseNot">~NOT</button>
          <button type="button" class="h-8 px-3 rounded-full bg-rose-500/15 text-rose-500 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer" @click="value = 0">
            <RotateCcw class="size-3.5" />清零
          </button>
        </div>
      </div>

      <!-- 4-Base Inputs -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div
          v-for="row in [
            { label: '十进制 (DEC)', radix: 10 as const, val: decStr, prefix: '' },
            { label: '十六进制 (HEX)', radix: 16 as const, val: hexStr, prefix: '0x' },
            { label: '八进制 (OCT)', radix: 8 as const, val: octStr, prefix: '0o' },
            { label: '二进制 (BIN)', radix: 2 as const, val: binStr.replace(/^0+(?=.)/, ''), prefix: '0b' },
          ]"
          :key="row.radix"
          class="rounded-2xl p-3.5 bg-muted/35 border border-border/50 space-y-1.5"
        >
          <div class="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>{{ row.label }}</span>
            <button type="button" class="hover:text-foreground cursor-pointer" @click="copyVal(row.prefix + row.val)">
              <Copy class="size-3" />
            </button>
          </div>
          <input
            :value="row.val"
            type="text"
            class="w-full h-9 px-3 rounded-xl bg-background border border-border/50 font-mono text-sm font-semibold outline-none"
            @input="setFromBase(($event.target as HTMLInputElement).value, row.radix)"
          />
        </div>
      </div>

      <!-- 32-Bit Interactive Matrix -->
      <div class="rounded-3xl p-4 sm:p-5 bg-muted/30 border border-border/50 space-y-3">
        <div class="flex items-center justify-between text-xs">
          <span class="font-semibold">32 位二进制开关矩阵（点击任意位翻转 0 / 1）</span>
          <span class="font-mono text-[11px] text-muted-foreground">MSB 31 → LSB 0</span>
        </div>

        <div class="grid grid-cols-8 gap-1.5 sm:gap-2">
          <button
            v-for="i in 32"
            :key="i"
            type="button"
            class="rounded-xl py-2 flex flex-col items-center justify-center font-mono transition-all active:scale-95 cursor-pointer border"
            :class="
              ((value >>> (32 - i)) & 1) === 1
                ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                : 'bg-background/80 text-muted-foreground border-border/50 hover:bg-muted'
            "
            @click="toggleBit(32 - i)"
          >
            <span class="text-sm font-bold leading-none">{{ (value >>> (32 - i)) & 1 }}</span>
            <span class="text-[9px] opacity-65 mt-1">{{ 32 - i }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
