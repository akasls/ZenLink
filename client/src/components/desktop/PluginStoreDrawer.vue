<script setup lang="ts">
import { ref, computed } from 'vue';
import {
  Search,
  Plus,
  Check,
  RotateCcw,
  SlidersHorizontal,
  ArrowUpRight,
  Blocks,
} from 'lucide-vue-next';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { usePluginStore } from '@/stores/plugins';
import type { WidgetSize, ZenPluginManifest } from '@/plugins/types';

const open = defineModel<boolean>('open', { default: false });

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const pluginStore = usePluginStore();
const query = ref('');
const activeFilter = ref<'all' | 'widget' | 'app'>('all');

const CATEGORY_LABEL: Record<string, string> = {
  workspace: '工作台',
  productivity: '效率',
  utility: '实用工具',
  media: '媒体存储',
};

const SIZE_BADGE: Record<WidgetSize, string> = {
  '1x1': '纯图标',
  '2x1': '2×1',
  '4x1': '4×1',
  '2x2': '2×2',
  '4x2': '4×2',
  full: '通栏',
};

const filteredPlugins = computed(() => {
  const q = query.value.trim().toLowerCase();
  return pluginStore.allPlugins.filter((p) => {
    if (activeFilter.value === 'widget' && !p.capabilities.widget) return false;
    if (activeFilter.value === 'app' && !p.capabilities.app) return false;
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q)
    );
  });
});

function isOnDesktop(pluginId: string): boolean {
  return pluginStore.widgets.some((w) => w.pluginId === pluginId);
}

function handleAddWidget(plugin: ZenPluginManifest, size?: WidgetSize) {
  const added = pluginStore.addWidget(plugin.id, size);
  if (added) {
    toast.success(`已将「${plugin.name}」添加到桌面`);
  }
}

function handleResetLayout() {
  pluginStore.resetDefaultLayout();
  toast.success('已恢复默认桌面模块组合');
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent side="right" class="w-full sm:max-w-[28rem] p-0 flex flex-col">
      <SheetHeader
        class="px-5 pt-5 pb-3 border-b shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2">
          <Blocks class="size-4 text-foreground/80" />
          <SheetTitle class="text-base font-semibold">插件与功能模块中心</SheetTitle>
        </div>
        <SheetDescription class="text-xs">
          所有功能均以插件模块运行：可按需启用工作台应用，或将实时组件自由组合到主页桌面。
        </SheetDescription>
      </SheetHeader>

      <!-- Search + Filter Bar -->
      <div
        class="px-5 pt-3.5 pb-2.5 border-b space-y-2.5 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="relative">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input v-model="query" placeholder="搜索插件或桌面组件..." class="h-8 pl-8 text-xs" />
        </div>

        <div class="flex items-center justify-between gap-2">
          <div class="inline-flex items-center rounded-lg bg-muted p-0.5">
            <button
              v-for="tab in [
                { id: 'all', label: '全部' },
                { id: 'widget', label: '桌面组件' },
                { id: 'app', label: '独立应用' },
              ]"
              :key="tab.id"
              type="button"
              class="px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer"
              :class="
                activeFilter === tab.id
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              "
              @click="activeFilter = tab.id as any"
            >
              {{ tab.label }}
            </button>
          </div>

          <Button
            variant="outline"
            size="sm"
            class="h-7 px-2.5 text-[11px]"
            :class="pluginStore.editMode ? 'border-foreground bg-foreground text-background hover:bg-foreground/90 hover:text-background' : ''"
            @click="pluginStore.editMode = !pluginStore.editMode"
          >
            <SlidersHorizontal class="size-3 mr-1" />
            {{ pluginStore.editMode ? '退出排版' : '编辑排版' }}
          </Button>
        </div>
      </div>

      <!-- Plugin List -->
      <div class="flex-1 overflow-y-auto px-5 py-3.5 space-y-2.5">
        <div
          v-for="plugin in filteredPlugins"
          :key="plugin.id"
          class="rounded-2xl border p-3.5 space-y-3 transition-colors"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-start gap-2.5 min-w-0">
              <div
                class="zen-os-squircle size-9 rounded-[11px] flex items-center justify-center shrink-0 mt-0.5 text-white"
                :style="{ background: plugin.iconBg || plugin.accentColor }"
              >
                <component :is="plugin.icon" class="size-[1.125rem] stroke-[1.9]" />
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="text-xs font-semibold text-foreground">{{ plugin.name }}</span>
                  <span class="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                    {{ CATEGORY_LABEL[plugin.category] || plugin.category }}
                  </span>
                </div>
                <p class="text-[11px] text-muted-foreground leading-relaxed m-0 mt-1">
                  {{ plugin.description }}
                </p>
              </div>
            </div>

            <Switch
              :checked="pluginStore.isPluginEnabled(plugin.id)"
              @update:checked="(v: boolean) => pluginStore.setPluginEnabled(plugin.id, v)"
            />
          </div>

          <!-- Action Row: Add Widget / Open App -->
          <div class="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
            <div class="flex items-center gap-1.5 flex-wrap">
              <template v-if="plugin.capabilities.widget">
                <button
                  v-for="sz in plugin.capabilities.widget.sizes"
                  :key="sz"
                  type="button"
                  class="h-6 px-2 rounded-md text-[11px] font-mono border transition-colors inline-flex items-center gap-1 cursor-pointer"
                  :class="
                    !plugin.capabilities.widget.allowMultiple && isOnDesktop(plugin.id)
                      ? 'border-border bg-muted/60 text-muted-foreground'
                      : 'border-border bg-background hover:bg-accent text-foreground'
                  "
                  :disabled="!plugin.capabilities.widget.allowMultiple && isOnDesktop(plugin.id)"
                  @click="handleAddWidget(plugin, sz)"
                >
                  <Check v-if="!plugin.capabilities.widget.allowMultiple && isOnDesktop(plugin.id)" class="size-2.5" />
                  <Plus v-else class="size-2.5" />
                  <span>{{ SIZE_BADGE[sz] || sz }}</span>
                </button>
              </template>
              <span v-else class="text-[11px] text-muted-foreground">仅工作台应用</span>
            </div>

            <button
              v-if="plugin.capabilities.app && pluginStore.isPluginEnabled(plugin.id)"
              type="button"
              class="h-6 px-2 rounded-md text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-accent inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
              @click="open = false; emit('openApp', plugin.capabilities.app!.viewId)"
            >
              <span>打开应用</span>
              <ArrowUpRight class="size-3" />
            </button>
          </div>
        </div>

        <div v-if="filteredPlugins.length === 0" class="py-12 text-center text-xs text-muted-foreground">
          未找到匹配的插件模块
        </div>
      </div>

      <!-- Footer -->
      <div
        class="px-5 py-3 border-t flex items-center justify-between shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
      >
        <Button variant="ghost" size="sm" class="h-8 text-xs text-muted-foreground" @click="handleResetLayout">
          <RotateCcw class="size-3.5 mr-1.5" />
          恢复默认组件
        </Button>
        <Button size="sm" class="h-8 text-xs px-4" @click="open = false">完成</Button>
      </div>
    </SheetContent>
  </Sheet>
</template>
