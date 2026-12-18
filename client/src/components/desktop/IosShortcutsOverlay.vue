<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { Keyboard, X } from 'lucide-vue-next';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const SHORTCUT_GROUPS = [
  {
    title: '系统与桌面',
    items: [
      { keys: ['Ctrl / ⌘', 'K'], label: '打开 Spotlight 全局搜索' },
      { keys: ['Alt', 'C'], label: '打开 / 关闭 iOS 控制中心' },
      { keys: ['?'], label: '显示 / 隐藏键盘快捷键速查' },
      { keys: ['Esc'], label: '关闭当前弹窗或退出编辑模式' },
    ],
  },
  {
    title: '导航与多工具套件',
    items: [
      { keys: ['Ctrl / ⌘', '1'], label: '返回桌面主页' },
      { keys: ['Ctrl / ⌘', '2–8'], label: '快速切换已启用应用' },
      { keys: ['Ctrl / ⌘', ','], label: '打开系统设置' },
      { keys: ['Alt', '← / →'], label: '在套件插件间快速切换标签' },
      { keys: ['/'], label: '开发工具箱内快速搜索工具' },
    ],
  },
  {
    title: '影音与流媒体',
    items: [
      { keys: ['Space'], label: 'YouTube Music / 观影播放与暂停' },
      { keys: ['← / →'], label: '音频与视频快退 / 快进 10 秒' },
      { keys: ['Shift', '← / →'], label: 'YouTube Music 切换上 / 下一曲' },
      { keys: ['M / F'], label: '音乐静音 / 观影全屏（支持双击）' },
    ],
  },
  {
    title: '专注与效率工具',
    items: [
      { keys: ['Space'], label: '番茄钟 / HIIT / 速读开始与暂停' },
      { keys: ['R'], label: '番茄钟 / HIIT 快速重置当前计时' },
      { keys: ['← / →'], label: 'RSVP 速读步进 / 网盘预览切图' },
      { keys: ['PageUp / Down'], label: '切换桌面与网址书签页' },
    ],
  },
];

function onKeydown(e: KeyboardEvent) {
  if (!props.open) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body">
    <Transition name="ios-shortcuts">
      <div
        v-if="open"
        class="fixed inset-0 z-[92] flex items-center justify-center p-4 bg-black/45 backdrop-blur-md select-none"
        @click.self="emit('close')"
      >
        <div
          class="w-full max-w-3xl max-h-[86dvh] overflow-y-auto rounded-[28px] text-white border border-white/15 shadow-2xl p-5 sm:p-7 backdrop-blur-2xl"
          :style="{ backgroundColor: 'rgba(28, 28, 30, 0.94)' }"
          role="dialog"
          aria-label="键盘快捷键"
        >
          <div class="flex items-center justify-between mb-6">
            <div class="flex items-center gap-2.5">
              <span class="size-8 rounded-xl bg-white/12 flex items-center justify-center">
                <Keyboard class="size-4 text-white/90" />
              </span>
              <div>
                <h2 class="text-base font-semibold leading-tight">键盘快捷键</h2>
                <p class="text-[11px] text-white/55 mt-0.5">ZenLink OS 高效操控指南</p>
              </div>
            </div>
            <button
              type="button"
              class="size-7 rounded-full bg-white/12 hover:bg-white/22 flex items-center justify-center transition-colors cursor-pointer"
              aria-label="关闭"
              @click="emit('close')"
            >
              <X class="size-3.5" />
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div v-for="group in SHORTCUT_GROUPS" :key="group.title" class="space-y-2.5">
              <div class="text-[11px] font-semibold uppercase tracking-wider text-white/45 px-1">
                {{ group.title }}
              </div>
              <div class="space-y-1.5">
                <div
                  v-for="item in group.items"
                  :key="item.label"
                  class="flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl bg-white/[0.06]"
                >
                  <span class="text-xs text-white/85">{{ item.label }}</span>
                  <div class="flex items-center gap-1 shrink-0">
                    <kbd
                      v-for="k in item.keys"
                      :key="k"
                      class="px-1.5 py-0.5 rounded-md bg-white/15 border border-white/15 text-[10.5px] font-mono font-medium text-white"
                    >
                      {{ k }}
                    </kbd>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div class="mt-5 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/55">
            <span>提示：Spotlight 支持直接输入算式（如 <code class="font-mono text-white/80">(128+32)*4.5</code>）实时求值</span>
            <span>YouTube Music / 番茄专注 / 白噪音 / 护眼提醒在后台运行时将自动显示于顶部灵动岛</span>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ios-shortcuts-enter-active,
.ios-shortcuts-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.ios-shortcuts-enter-from,
.ios-shortcuts-leave-to {
  opacity: 0;
  transform: scale(0.96);
}
</style>
