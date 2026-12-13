<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { Sparkles, ChevronUp } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { getLunarInfo } from '@/utils/lunar';

const props = defineProps<{
  open: boolean;
  quote?: string;
}>();

const emit = defineEmits<{
  unlock: [];
}>();

const { now } = useClockTick(true);

const timeStr = computed(() => {
  const h = String(now.value.getHours()).padStart(2, '0');
  const m = String(now.value.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
});

const secStr = computed(() => String(now.value.getSeconds()).padStart(2, '0'));

const dateHeader = computed(() => {
  const d = now.value;
  const lunar = getLunarInfo(d);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${lunar.weekday}${lunar.fullText ? ` · 农历${lunar.fullText}` : ''}`;
});

let touchStartY = 0;

function onTouchStart(e: TouchEvent) {
  touchStartY = e.touches[0]?.clientY ?? 0;
}

function onTouchEnd(e: TouchEvent) {
  const endY = e.changedTouches[0]?.clientY ?? 0;
  if (touchStartY - endY > 36) {
    emit('unlock');
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (!props.open) return;
  if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    emit('unlock');
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onUnmounted(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <Transition name="ios-standby">
      <div
        v-if="open"
        class="fixed inset-0 z-[95] flex flex-col items-center justify-between px-6 py-12 sm:py-16 bg-black/48 backdrop-blur-xl text-white select-none cursor-pointer"
        @click="emit('unlock')"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
      >
        <!-- Top Date + Lunar -->
        <div class="flex flex-col items-center gap-2 mt-4 sm:mt-8">
          <div class="text-sm sm:text-base font-medium tracking-wider text-white/85 [text-shadow:0_2px_12px_rgba(0,0,0,0.45)]">
            {{ dateHeader }}
          </div>
        </div>

        <!-- Center Giant iOS Lock Screen Clock -->
        <div class="flex flex-col items-center -mt-8">
          <div class="flex items-baseline gap-2.5 tabular-nums">
            <span
              class="text-[84px] sm:text-[132px] md:text-[156px] font-extralight leading-none tracking-[-0.04em] text-white [text-shadow:0_8px_36px_rgba(0,0,0,0.38)]"
            >
              {{ timeStr }}
            </span>
            <span class="text-2xl sm:text-3xl font-light text-white/65 tabular-nums">
              {{ secStr }}
            </span>
          </div>

          <div
            v-if="quote"
            class="mt-8 max-w-lg px-4 py-2 rounded-full bg-white/[0.1] backdrop-blur-md border border-white/[0.14] inline-flex items-center gap-2 text-xs sm:text-sm text-white/85"
          >
            <Sparkles class="size-3.5 shrink-0 text-white/75" />
            <span class="truncate">{{ quote }}</span>
          </div>
        </div>

        <!-- Bottom iOS Home Indicator -->
        <div class="flex flex-col items-center gap-2.5 mb-1">
          <div class="inline-flex items-center gap-1 text-[11px] tracking-wide text-white/60 animate-pulse">
            <ChevronUp class="size-3.5" />
            <span>轻触屏幕或按任意键返回桌面</span>
          </div>
          <div class="w-32 h-1.5 rounded-full bg-white/55" />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ios-standby-enter-active,
.ios-standby-leave-active {
  transition:
    opacity 0.36s cubic-bezier(0.32, 0.72, 0, 1),
    transform 0.36s cubic-bezier(0.32, 0.72, 0, 1);
}
.ios-standby-enter-from,
.ios-standby-leave-to {
  opacity: 0;
  transform: scale(1.03);
}
</style>
