<script setup lang="ts">
import { ref, computed } from 'vue';
import {
  Search,
  Plus,
  Check,
  RotateCcw,
  ArrowUpRight,
  LayoutGrid,
  Briefcase,
  Zap,
  Wrench,
  Image as ImageIcon,
  CheckCircle2,
  X,
} from 'lucide-vue-next';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import IosAppIcon from './IosAppIcon.vue';
import { usePluginStore } from '@/stores/plugins';
import type { WidgetSize, ZenPluginManifest } from '@/plugins/types';

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const pluginStore = usePluginStore();
const query = ref('');
const activeCategory = ref<'all' | 'enabled' | 'workspace' | 'productivity' | 'utility' | 'media'>('all');

const NAV_ITEMS = [
  { id: 'all', label: '全部插件', icon: LayoutGrid },
  { id: 'enabled', label: '已启用', icon: CheckCircle2 },
  { id: 'workspace', label: '工作台应用', icon: Briefcase },
  { id: 'productivity', label: '效率工具', icon: Zap },
  { id: 'utility', label: '实用小组件', icon: Wrench },
  { id: 'media', label: '媒体与存储', icon: ImageIcon },
] as const;

const CATEGORY_LABEL: Record<string, string> = {
  workspace: '工作台',
  productivity: '效率',
  utility: '实用工具',
  media: '媒体存储',
};

const SIZE_BADGE: Record<WidgetSize, string> = {
  '1x1': '1×1 图标',
  '2x1': '2×1 小条',
  '4x1': '4×1 横条',
  '6x1': '6×1 宽条',
  '8x1': '8×1 长条',
  '2x2': '2×2 卡片',
  '4x2': '4×2 宽屏',
  full: '通栏居中',
};

const navCounts = computed<Record<string, number>>(() => {
  const counts: Record<string, number> = {
    all: pluginStore.allPlugins.length,
    enabled: 0,
    workspace: 0,
    productivity: 0,
    utility: 0,
    media: 0,
  };
  for (const p of pluginStore.allPlugins) {
    if (pluginStore.isPluginEnabled(p.id)) counts.enabled++;
    if (p.category in counts) counts[p.category]++;
  }
  return counts;
});

function countForNav(id: string): number {
  return navCounts.value[id] ?? 0;
}

const filteredPlugins = computed(() => {
  const q = query.value.trim().toLowerCase();
  return pluginStore.allPlugins.filter((p) => {
    if (activeCategory.value === 'enabled' && !pluginStore.isPluginEnabled(p.id)) return false;
    if (
      activeCategory.value !== 'all' &&
      activeCategory.value !== 'enabled' &&
      p.category !== activeCategory.value
    ) {
      return false;
    }
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q)
    );
  });
});

const desktopPluginIds = computed(() => new Set(pluginStore.widgets.map((w) => w.pluginId)));

function isOnDesktop(pluginId: string): boolean {
  return desktopPluginIds.value.has(pluginId);
}

function handleToggle(plugin: ZenPluginManifest, enabled: boolean) {
  pluginStore.setPluginEnabled(plugin.id, enabled);
  toast.success(enabled ? `已启用「${plugin.name}」` : `已关闭「${plugin.name}」`);
}

function handleAddWidget(plugin: ZenPluginManifest, size?: WidgetSize) {
  const added = pluginStore.addWidget(plugin.id, size);
  if (added) {
    toast.success(`已将「${plugin.name}」添加到桌面`);
  }
}

function handleRemoveFromDesktop(plugin: ZenPluginManifest) {
  const target = pluginStore.widgets.find((w) => w.pluginId === plugin.id);
  if (!target) return;
  pluginStore.removeWidget(target.id);
  toast.success(`已将「${plugin.name}」从桌面移出`);
}

function handleResetLayout() {
  pluginStore.resetDefaultLayout();
  toast.success('已恢复默认桌面插件布局');
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col md:flex-row overflow-hidden">
    <!-- Left Category Sidebar (Desktop) / Compact Top Strip (Mobile) -->
    <aside
      class="w-full md:w-52 lg:w-56 border-b md:border-b-0 md:border-r flex flex-col shrink-0 overflow-hidden"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div class="p-2.5 md:p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="query"
            type="text"
            placeholder="搜索插件..."
            aria-label="搜索插件"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] focus:ring-2 focus:ring-primary/25 transition-all"
            @keydown.esc.stop="query ? (query = '') : ($event.target as HTMLInputElement).blur()"
          />
          <button
            v-if="query"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="query = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="md:hidden h-8 px-2.5 rounded-full border text-[11px] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          title="恢复默认桌面"
          @click="handleResetLayout"
        >
          <RotateCcw class="size-3.5" />
          <span>重置</span>
        </button>
      </div>

      <nav class="flex md:flex-col items-center md:items-stretch gap-1 md:gap-0.5 overflow-x-auto md:overflow-y-auto px-2.5 md:px-2 pb-2.5 md:pb-3 scrollbar-none md:flex-1">
        <button
          v-for="item in NAV_ITEMS"
          :key="item.id"
          type="button"
          class="shrink-0 md:shrink md:w-full flex items-center justify-between gap-2 px-3 py-1.5 md:py-2 rounded-full md:rounded-xl text-xs transition-colors cursor-pointer text-left whitespace-nowrap"
          :class="
            activeCategory === item.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:bg-foreground/[0.06]'
          "
          @click="activeCategory = item.id"
        >
          <span class="flex items-center gap-1.5 md:gap-2 min-w-0">
            <component :is="item.icon" class="size-3.5 shrink-0 opacity-85" />
            <span class="truncate">{{ item.label }}</span>
          </span>
          <span
            class="text-[10px] font-mono tabular-nums"
            :class="activeCategory === item.id ? 'opacity-85' : 'text-muted-foreground'"
          >
            {{ countForNav(item.id) }}
          </span>
        </button>
      </nav>

      <div
        class="hidden md:block p-3 border-t space-y-2 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between text-[11px] text-muted-foreground px-1 tabular-nums">
          <span>已启用插件</span>
          <span class="font-mono font-semibold text-foreground">{{ countForNav('enabled') }} / {{ countForNav('all') }}</span>
        </div>
        <button
          type="button"
          class="w-full h-8 px-3 rounded-xl border text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] active:scale-[0.98] inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          @click="handleResetLayout"
        >
          <RotateCcw class="size-3.5" />
          <span>恢复默认桌面</span>
        </button>
      </div>
    </aside>

    <!-- Right Plugin Cards Grid -->
    <section class="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <div
          v-for="plugin in filteredPlugins"
          :key="plugin.id"
          class="rounded-2xl border p-4 flex flex-col justify-between gap-3.5 transition-all hover:shadow-md hover:border-primary/30"
          :style="{
            backgroundColor: 'var(--zen-window-card)',
            borderColor: 'var(--zen-glass-border)',
          }"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-start gap-3 min-w-0">
              <div class="zen-os-squircle size-11 rounded-[13px] overflow-hidden shrink-0">
                <IosAppIcon :plugin-id="plugin.id" size="lg" />
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="text-sm font-semibold text-foreground">{{ plugin.name }}</span>
                  <span class="text-[10px] px-1.5 py-0.5 rounded-md bg-foreground/[0.06] text-muted-foreground">
                    {{ CATEGORY_LABEL[plugin.category] || plugin.category }}
                  </span>
                </div>
                <p class="text-xs text-muted-foreground leading-relaxed m-0 mt-1">
                  {{ plugin.description }}
                </p>
              </div>
            </div>

            <Switch
              :checked="pluginStore.isPluginEnabled(plugin.id)"
              @update:checked="(v: boolean) => handleToggle(plugin, v)"
            />
          </div>

          <div
            class="flex items-center justify-between gap-2 pt-2.5 border-t flex-wrap"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center gap-1.5 flex-wrap">
              <template v-if="plugin.capabilities.widget">
                <template v-if="!plugin.capabilities.widget.allowMultiple && isOnDesktop(plugin.id)">
                  <span
                    class="h-6 px-2.5 rounded-lg text-[11px] font-medium bg-primary/15 text-primary inline-flex items-center gap-1"
                  >
                    <Check class="size-3" />
                    <span>已在桌面</span>
                  </span>
                  <button
                    type="button"
                    class="h-6 px-2 rounded-lg text-[11px] text-muted-foreground hover:text-destructive hover:bg-destructive/10 active:scale-95 transition-all cursor-pointer"
                    :aria-label="`从桌面移出 ${plugin.name}`"
                    @click="handleRemoveFromDesktop(plugin)"
                  >
                    移出桌面
                  </button>
                </template>
                <template v-else>
                  <button
                    v-for="sz in plugin.capabilities.widget.sizes"
                    :key="sz"
                    type="button"
                    class="h-6 px-2 rounded-lg text-[11px] font-medium border border-border/80 hover:bg-primary hover:text-primary-foreground hover:border-primary active:scale-95 text-foreground transition-all inline-flex items-center gap-1 cursor-pointer"
                    @click="handleAddWidget(plugin, sz)"
                  >
                    <Plus class="size-2.5" />
                    <span>{{ SIZE_BADGE[sz] || sz }}</span>
                  </button>
                </template>
              </template>
              <span v-else class="text-[11px] text-muted-foreground">独立工作台应用</span>
            </div>

            <button
              v-if="plugin.capabilities.app && pluginStore.isPluginEnabled(plugin.id)"
              type="button"
              class="h-6 px-2.5 rounded-lg text-[11px] font-medium text-primary hover:bg-primary/10 active:scale-95 inline-flex items-center gap-1 transition-all cursor-pointer shrink-0"
              @click="emit('openApp', plugin.capabilities.app!.viewId)"
            >
              <span>打开</span>
              <ArrowUpRight class="size-3" />
            </button>
          </div>
        </div>
      </div>

      <div v-if="filteredPlugins.length === 0" class="py-16 text-center text-xs text-muted-foreground space-y-2.5">
        <div>未找到匹配的插件模块</div>
        <button
          v-if="query.trim() || activeCategory !== 'all'"
          type="button"
          class="px-3 py-1 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-xs text-foreground transition-colors cursor-pointer"
          @click="query = ''; activeCategory = 'all'"
        >
          清空筛选
        </button>
      </div>
    </section>
  </div>
</template>
