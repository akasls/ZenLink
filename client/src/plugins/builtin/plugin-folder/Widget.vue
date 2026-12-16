<script setup lang="ts">
import { ref, computed } from 'vue';
import { Plus, X, FolderOpen } from 'lucide-vue-next';
import IosAppIcon from '@/components/desktop/IosAppIcon.vue';
import { usePluginStore } from '@/stores/plugins';
import { useSiteStore } from '@/stores/site';
import type { WidgetSize, ZenPluginManifest } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
  isLoggedIn?: boolean;
  inModal?: boolean;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
  openLogin: [targetView: string];
  updateConfig: [patch: Record<string, any>];
}>();

const pluginStore = usePluginStore();
const siteStore = useSiteStore();
const picking = ref(false);

const EXCLUDED_IDS = new Set(['plugin-folder', 'desktop-clock', 'desktop-search']);

const itemIds = computed<string[]>(() =>
  Array.isArray(props.config?.items) ? props.config.items.filter((x: any) => typeof x === 'string') : []
);

const containedPlugins = computed<ZenPluginManifest[]>(() =>
  itemIds.value
    .map((id) => pluginStore.allPlugins.find((p) => p.id === id))
    .filter((p): p is ZenPluginManifest => Boolean(p))
);

const availableToAdd = computed<ZenPluginManifest[]>(() => {
  const existing = new Set(itemIds.value);
  return pluginStore.allPlugins.filter(
    (p) => !EXCLUDED_IDS.has(p.id) && !existing.has(p.id) && (p.capabilities.app || p.capabilities.widget)
  );
});

function launchPlugin(plugin: ZenPluginManifest) {
  if (plugin.id === 'settings') {
    if (props.isLoggedIn) emit('openApp', 'admin');
    else emit('openLogin', 'admin');
    return;
  }
  const app = plugin.capabilities.app;
  if (app) {
    const canGuest = app.canGuestAccess ? app.canGuestAccess(siteStore) : !app.requiresAuth;
    if (props.isLoggedIn || canGuest) {
      emit('openApp', app.viewId);
    } else {
      emit('openLogin', app.viewId);
    }
    return;
  }
  // Utility-only plugin without full app modal: place or focus on desktop
  pluginStore.addWidget(plugin.id);
}

function addPlugin(pluginId: string) {
  if (itemIds.value.includes(pluginId)) return;
  emit('updateConfig', { items: [...itemIds.value, pluginId] });
}

function removePlugin(pluginId: string) {
  emit('updateConfig', { items: itemIds.value.filter((id) => id !== pluginId) });
}
</script>

<template>
  <div class="h-full flex flex-col justify-between gap-3 select-none">
    <div v-if="!picking" class="flex-1 min-h-0 overflow-y-auto scrollbar-none py-1">
      <div v-if="containedPlugins.length > 0" class="grid grid-cols-4 gap-x-3 gap-y-4">
        <div
          v-for="plugin in containedPlugins"
          :key="plugin.id"
          class="relative group flex flex-col items-center gap-1.5"
        >
          <button
            type="button"
            class="flex flex-col items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer outline-none"
            @click="launchPlugin(plugin)"
          >
            <IosAppIcon :plugin-id="plugin.id" size="lg" class="group-hover:-translate-y-0.5 transition-transform" />
            <span class="w-full max-w-[4.5rem] text-center text-[11px] font-medium truncate text-foreground">
              {{ plugin.name }}
            </span>
          </button>
          <button
            type="button"
            class="opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity absolute -top-1 -right-0.5 size-5 rounded-full bg-zinc-900/80 hover:bg-destructive text-white flex items-center justify-center cursor-pointer border border-white/20"
            title="从文件夹移除"
            @click.stop="removePlugin(plugin.id)"
          >
            <X class="size-3" />
          </button>
        </div>
      </div>

      <div v-else class="h-full flex flex-col items-center justify-center text-center text-muted-foreground gap-2 py-8">
        <FolderOpen class="size-8 opacity-50" />
        <p class="text-xs m-0">文件夹为空，点击下方添加插件图标</p>
      </div>
    </div>

    <!-- Add Plugin Picker -->
    <div v-else class="flex-1 min-h-0 overflow-y-auto scrollbar-none py-1 space-y-2">
      <div class="text-[11px] text-muted-foreground">点击要收纳进文件夹的插件：</div>
      <div v-if="availableToAdd.length > 0" class="grid grid-cols-4 gap-x-3 gap-y-4">
        <button
          v-for="plugin in availableToAdd"
          :key="plugin.id"
          type="button"
          class="group flex flex-col items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer outline-none"
          @click="addPlugin(plugin.id)"
        >
          <IosAppIcon :plugin-id="plugin.id" size="lg" class="group-hover:scale-105 transition-transform" />
          <span class="w-full max-w-[4.5rem] text-center text-[11px] font-medium truncate text-foreground">
            {{ plugin.name }}
          </span>
        </button>
      </div>
      <div v-else class="py-8 text-center text-xs text-muted-foreground">所有可用插件已都在文件夹中</div>
    </div>

    <div class="flex items-center justify-between gap-2 pt-2 border-t border-border/60 shrink-0">
      <button
        v-if="!picking"
        type="button"
        class="h-7 px-3 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer border-0"
        @click="picking = true"
      >
        <Plus class="size-3.5" />
        <span>添加插件</span>
      </button>
      <button
        v-else
        type="button"
        class="h-7 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold cursor-pointer border-0 ml-auto"
        @click="picking = false"
      >
        完成
      </button>
    </div>
  </div>
</template>
