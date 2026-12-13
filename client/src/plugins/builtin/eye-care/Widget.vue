<script setup lang="ts">
import { Eye, SunMoon, Play, Pause } from 'lucide-vue-next';
import { useEyeCareStore } from '@/stores/eyecare';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const store = useEyeCareStore();
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'eye-care')"
  >
    <div class="min-w-0">
      <div class="text-[10.5px] text-muted-foreground flex items-center gap-1">
        <Eye class="size-3 text-amber-500" />
        <span>{{ store.resting ? '远眺放松中' : '20-20-20 护眼' }}</span>
      </div>
      <div class="text-lg font-bold tabular-nums leading-tight mt-0.5">
        {{ store.formattedRemaining }}
      </div>
    </div>
    <div class="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        class="size-7 rounded-full flex items-center justify-center transition-colors cursor-pointer"
        :class="store.nightShiftEnabled ? 'bg-amber-500 text-white' : 'bg-muted text-muted-foreground'"
        title="开关夜览滤镜"
        @click.stop="store.toggleNightShift()"
      >
        <SunMoon class="size-3.5" />
      </button>
      <button
        type="button"
        class="size-7 rounded-full bg-primary text-primary-foreground flex items-center justify-center cursor-pointer"
        :title="store.reminderActive ? '暂停护眼计时' : '开启护眼计时'"
        @click.stop="store.toggleReminder()"
      >
        <Pause v-if="store.reminderActive" class="size-3.5" />
        <Play v-else class="size-3.5 ml-0.5" />
      </button>
    </div>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'eye-care')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-amber-500 to-orange-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '护眼夜览' }}</span>
      <span class="text-[10px] text-white/85 tabular-nums">今日 {{ store.todayBreaks }} 次</span>
    </div>

    <div class="flex-1 p-3.5 flex flex-col items-center justify-between text-center">
      <div class="text-[11px] text-muted-foreground">
        {{ store.resting ? '请向远方绿植或窗外眺望' : '距下次远眺放松' }}
      </div>
      <div class="text-3xl font-bold tabular-nums tracking-tight">
        {{ store.formattedRemaining }}
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="h-7 px-3 rounded-full bg-primary text-primary-foreground text-[11px] font-semibold cursor-pointer"
          @click.stop="store.toggleReminder()"
        >
          {{ store.reminderActive ? '暂停' : '开启护眼' }}
        </button>
        <button
          type="button"
          class="h-7 px-3 rounded-full text-[11px] font-medium cursor-pointer"
          :class="store.nightShiftEnabled ? 'bg-amber-500 text-white' : 'bg-muted text-foreground'"
          @click.stop="store.toggleNightShift()"
        >
          夜览
        </button>
      </div>
    </div>
  </div>
</template>
