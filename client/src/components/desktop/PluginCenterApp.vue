<script setup lang="ts">
import { ref, computed, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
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
  Upload,
  Download,
  ShieldCheck,
  Trash2,
  Puzzle,
  Loader2,
  Code2,
  Link2,
  Pencil,
} from 'lucide-vue-next';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { PluginSubViewHeader } from '@/plugins/sdk';
import IosAppIcon from './IosAppIcon.vue';
import { usePluginStore } from '@/stores/plugins';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { pluginsApi } from '@/api';
import {
  registerRemoteCustomPlugin,
  removeRemoteCustomPlugin,
  createStarterPluginTemplate,
} from '@/plugins/sandbox-runtime';
import type { WidgetSize, ZenPluginManifest } from '@/plugins/types';

const PluginPlaygroundView = defineAsyncComponent(() => import('./PluginPlaygroundView.vue'));

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const pluginStore = usePluginStore();
const authStore = useAuthStore();
const siteStore = useSiteStore();
const query = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);

function handleCenterKeydown(e: KeyboardEvent) {
  if (!props.active) return;
  const target = e.target as HTMLElement | null;
  const isTyping =
    target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
  if (e.key === '/' && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    searchInputRef.value?.focus();
    searchInputRef.value?.select();
  }
}

onMounted(() => window.addEventListener('keydown', handleCenterKeydown));
onUnmounted(() => window.removeEventListener('keydown', handleCenterKeydown));
const activeCategory = ref<'all' | 'enabled' | 'custom' | 'workspace' | 'productivity' | 'utility' | 'media'>('all');
const showPlayground = ref(false);
const playgroundPackage = ref<Record<string, any> | null>(null);
const pendingInstallPkg = ref<Record<string, any> | null>(null);
const uploadInputRef = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const showUrlInstall = ref(false);
const remoteUrlInput = ref('');
const fetchingUrl = ref(false);
const isDraggingPluginFile = ref(false);

const PERMISSION_LABELS: Record<string, string> = {
  storage: '专属隔离存储 (256 KB)',
  toast: '主程序轻提示',
  network: '白名单 HTTPS 代理',
  clipboard: '单向写入剪贴板',
};

const NAV_ITEMS = [
  { id: 'all', label: '全部插件', icon: LayoutGrid },
  { id: 'enabled', label: '已开启', icon: CheckCircle2 },
  { id: 'custom', label: '第三方插件', icon: Puzzle },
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

const ADMIN_ONLY_WORKSPACE_VIEWS = new Set(['ai', 'clipboard', 'reminders', 'snippets']);

const availablePlugins = computed(() => {
  const list = pluginStore.allPlugins.filter((p) => p.id !== 'plugin-folder' && p.id !== 'settings');
  if (authStore.isAdmin) return list;
  return list.filter((p) => {
    const app = p.capabilities.app;
    if (authStore.isLoggedIn) {
      if (app && ADMIN_ONLY_WORKSPACE_VIEWS.has(app.viewId)) return false;
      if (app && (app.viewId === 'imgbed' || app.viewId === 'openlist')) {
        return Boolean(app.canGuestAccess?.(siteStore));
      }
      return true;
    }
    if (app) {
      if (app.canGuestAccess) return Boolean(app.canGuestAccess(siteStore));
      if (app.requiresAuth) return false;
    }
    if (p.capabilities.widget?.requiresAuth) return false;
    return true;
  });
});

const navCounts = computed<Record<string, number>>(() => {
  const counts: Record<string, number> = {
    all: availablePlugins.value.length,
    enabled: 0,
    custom: 0,
    workspace: 0,
    productivity: 0,
    utility: 0,
    media: 0,
  };
  for (const p of availablePlugins.value) {
    if (pluginStore.isPluginEnabled(p.id)) counts.enabled++;
    if (p.sandboxed || p.builtin === false) counts.custom++;
    if (p.category in counts) counts[p.category]++;
  }
  return counts;
});

function countForNav(id: string): number {
  return navCounts.value[id] ?? 0;
}

const filteredPlugins = computed(() => {
  const q = query.value.trim().toLowerCase();
  return availablePlugins.value.filter((p) => {
    if (activeCategory.value === 'enabled' && !pluginStore.isPluginEnabled(p.id)) return false;
    if (activeCategory.value === 'custom' && !(p.sandboxed || p.builtin === false)) return false;
    if (
      activeCategory.value !== 'all' &&
      activeCategory.value !== 'enabled' &&
      activeCategory.value !== 'custom' &&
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

function isOnDesktop(pluginId: string): boolean {
  return pluginStore.isPluginOnDesktop(pluginId);
}

function handleToggle(plugin: ZenPluginManifest, enabled: boolean) {
  pluginStore.setPluginEnabled(plugin.id, enabled);
  toast.success(
    enabled
      ? `已开启「${plugin.name}」并显示到桌面`
      : `已关闭「${plugin.name}」并从桌面移出`
  );
}

function handleAddWidget(plugin: ZenPluginManifest, size?: WidgetSize) {
  const added = pluginStore.addWidget(plugin.id, size);
  if (added) {
    toast.success(`已开启「${plugin.name}」并添加到桌面`);
  }
}

function handleRemoveFromDesktop(plugin: ZenPluginManifest) {
  pluginStore.setPluginEnabled(plugin.id, false);
  toast.success(`已关闭「${plugin.name}」并从桌面移出`);
}

function handleResetLayout() {
  pluginStore.resetDefaultLayout();
  toast.success('已恢复默认桌面插件布局');
}

function triggerPluginUpload() {
  if (!authStore.isAdmin) {
    toast.warning('请先登录管理员账号再上传自定义插件');
    return;
  }
  uploadInputRef.value?.click();
}

async function parseAndReviewPluginFile(file: File) {
  if (file.size > 512 * 1024) {
    toast.error('插件包体积不能超过 512 KB');
    return;
  }
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || !parsed.id || !parsed.name) {
      toast.error('插件包缺少必填字段 id 或 name');
      return;
    }
    showPlayground.value = false;
    showUrlInstall.value = false;
    pendingInstallPkg.value = parsed;
  } catch {
    toast.error('插件包 JSON 解析失败，请检查 .zenplugin.json 格式');
  }
}

async function handlePluginFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  await parseAndReviewPluginFile(file);
}

async function handlePluginDrop(e: DragEvent) {
  isDraggingPluginFile.value = false;
  if (!authStore.isAdmin) {
    toast.warning('请先登录管理员账号再拖入安装插件');
    return;
  }
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.json')) {
    toast.warning('请拖入 .zenplugin.json 插件包文件');
    return;
  }
  await parseAndReviewPluginFile(file);
}

async function handleFetchRemotePlugin() {
  const url = remoteUrlInput.value.trim();
  if (!url) {
    toast.warning('请输入 HTTPS 插件包地址');
    return;
  }
  fetchingUrl.value = true;
  try {
    const { data } = await pluginsApi.fetchFromUrl(url);
    showPlayground.value = false;
    showUrlInstall.value = false;
    remoteUrlInput.value = '';
    pendingInstallPkg.value = data.package;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '拉取远程插件失败');
  } finally {
    fetchingUrl.value = false;
  }
}

async function handleEditInPlayground(plugin: ZenPluginManifest) {
  try {
    const { data } = await pluginsApi.exportPlugin(plugin.id);
    playgroundPackage.value = data.package;
    pendingInstallPkg.value = null;
    showPlayground.value = true;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '读取插件源码失败');
  }
}

async function confirmInstallPendingPlugin() {
  if (!pendingInstallPkg.value) return;
  uploading.value = true;
  try {
    const { data } = await pluginsApi.uploadJson(pendingInstallPkg.value);
    const meta = data.plugin;
    registerRemoteCustomPlugin(meta);
    pluginStore.setPluginEnabled(meta.id, true);
    pendingInstallPkg.value = null;
    activeCategory.value = 'custom';
    toast.success(`已安装沙箱插件「${meta.name}」v${meta.version}`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '上传插件失败，请检查插件包字段规范');
  } finally {
    uploading.value = false;
  }
}

async function handleExportPlugin(plugin: ZenPluginManifest) {
  try {
    const { data } = await pluginsApi.exportPlugin(plugin.id);
    const blob = new Blob([JSON.stringify(data.package, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${plugin.id}.zenplugin.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`已导出「${plugin.name}」插件包`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '导出插件失败');
  }
}

const isPendingUpgrade = computed(() => {
  const id = pendingInstallPkg.value?.id;
  return Boolean(id && pluginStore.allPlugins.some((p) => p.id === id));
});

function handleDownloadTemplate() {
  const tpl = createStarterPluginTemplate();
  const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'hello-counter.zenplugin.json';
  a.click();
  URL.revokeObjectURL(url);
  toast.success('已下载示例插件模板（可直接上传测试）');
}

async function handleUninstallPlugin(plugin: ZenPluginManifest) {
  try {
    await confirmBox(`确定卸载第三方插件「${plugin.name}」吗？卸载后其桌面组件与沙箱本地数据将被清理。`, '卸载插件', {
      confirmText: '卸载',
      destructive: true,
    });
  } catch {
    return;
  }
  try {
    await pluginsApi.uninstall(plugin.id);
    for (const w of pluginStore.widgets.filter((item) => item.pluginId === plugin.id)) {
      pluginStore.removeWidget(w.id);
    }
    removeRemoteCustomPlugin(plugin.id);
    toast.success(`已卸载插件「${plugin.name}」`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '卸载插件失败');
  }
}
</script>

<template>
  <div
    class="relative flex-1 min-h-0 h-full flex flex-col md:flex-row overflow-hidden"
    @dragover.prevent="isDraggingPluginFile = true"
    @dragleave.self="isDraggingPluginFile = false"
    @drop.prevent="handlePluginDrop"
  >
    <!-- 拖拽 .zenplugin.json 安装提示层 -->
    <div
      v-if="isDraggingPluginFile"
      class="absolute inset-0 z-30 bg-background/85 backdrop-blur-sm flex items-center justify-center pointer-events-none"
    >
      <div class="rounded-2xl border-2 border-dashed border-primary bg-card px-8 py-6 text-center space-y-1.5 shadow-lg">
        <Upload class="size-7 text-primary mx-auto" />
        <div class="text-sm font-semibold text-foreground">松手导入 .zenplugin.json 插件包</div>
        <div class="text-xs text-muted-foreground">导入前将先展示安全权限审核清单</div>
      </div>
    </div>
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
            ref="searchInputRef"
            v-model="query"
            type="text"
            placeholder="搜索插件... (/)"
            aria-label="搜索插件"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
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
        <div class="md:hidden flex items-center gap-1 shrink-0">
          <button
            v-if="authStore.isAdmin"
            type="button"
            class="h-8 px-2.5 rounded-full bg-primary text-primary-foreground text-[11px] font-medium inline-flex items-center gap-1 shrink-0 transition-opacity cursor-pointer"
            title="上传插件包"
            @click="triggerPluginUpload"
          >
            <Upload class="size-3.5" />
            <span>上传</span>
          </button>
          <button
            type="button"
            class="h-8 px-2 rounded-full border text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            title="下载示例模板"
            @click="handleDownloadTemplate"
          >
            <Download class="size-3.5" />
          </button>
          <button
            type="button"
            class="h-8 px-2 rounded-full border text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            title="恢复默认桌面"
            @click="handleResetLayout"
          >
            <RotateCcw class="size-3.5" />
          </button>
        </div>
      </div>

      <nav class="flex md:flex-col items-center md:items-stretch gap-1 md:gap-0.5 overflow-x-auto md:overflow-y-auto px-2.5 md:px-2 pb-2.5 md:pb-3 scrollbar-none md:flex-1">
        <button
          v-for="item in NAV_ITEMS"
          :key="item.id"
          type="button"
          class="shrink-0 md:shrink md:w-full flex items-center justify-between gap-2 px-3 py-1.5 md:py-2 rounded-full md:rounded-xl text-xs transition-colors cursor-pointer text-left whitespace-nowrap"
          :class="
            !showPlayground && activeCategory === item.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:bg-foreground/[0.06]'
          "
          @click="showPlayground = false; pendingInstallPkg = null; activeCategory = item.id"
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

      <input
        ref="uploadInputRef"
        type="file"
        accept=".zenplugin.json,.json,application/json"
        class="hidden"
        @change="handlePluginFileChange"
      />
      <div
        class="hidden md:block p-3 border-t space-y-2 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between text-[11px] text-muted-foreground px-1 tabular-nums">
          <span>已启用插件</span>
          <span class="font-mono font-semibold text-foreground">{{ countForNav('enabled') }} / {{ countForNav('all') }}</span>
        </div>
        <div v-if="authStore.isAdmin" class="space-y-1.5">
          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              :disabled="uploading"
              class="h-8 px-2 rounded-xl bg-primary text-primary-foreground hover:opacity-90 active:scale-[0.98] inline-flex items-center justify-center gap-1 text-[11px] font-medium shadow-xs transition-all cursor-pointer disabled:opacity-60"
              @click="triggerPluginUpload"
            >
              <Loader2 v-if="uploading" class="size-3 animate-spin" />
              <Upload v-else class="size-3" />
              <span>上传包</span>
            </button>
            <button
              type="button"
              class="h-8 px-2 rounded-xl border text-[11px] text-foreground/85 hover:bg-foreground/[0.05] active:scale-[0.98] inline-flex items-center justify-center gap-1 transition-all cursor-pointer"
              :style="{ borderColor: 'var(--zen-glass-border)' }"
              @click="showUrlInstall = !showUrlInstall"
            >
              <Link2 class="size-3" />
              <span>URL 安装</span>
            </button>
          </div>
          <form v-if="showUrlInstall" class="flex items-center gap-1" @submit.prevent="handleFetchRemotePlugin">
            <input
              v-model="remoteUrlInput"
              type="url"
              placeholder="https://.../plugin.json"
              class="flex-1 min-w-0 h-7 px-2 rounded-lg bg-foreground/[0.06] text-[11px] text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-1 focus:ring-primary/40"
            />
            <button
              type="submit"
              :disabled="fetchingUrl"
              class="h-7 px-2 rounded-lg bg-primary text-primary-foreground text-[11px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
            >
              {{ fetchingUrl ? '...' : '拉取' }}
            </button>
          </form>
        </div>
        <div class="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            class="h-8 px-2 rounded-xl border text-[11px] active:scale-[0.98] inline-flex items-center justify-center gap-1 transition-all cursor-pointer"
            :class="showPlayground ? 'bg-primary text-primary-foreground border-primary font-semibold' : 'text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05]'"
            :style="showPlayground ? undefined : { borderColor: 'var(--zen-glass-border)' }"
            title="在线调试与实时预览插件"
            @click="pendingInstallPkg = null; playgroundPackage = null; showPlayground = true"
          >
            <Code2 class="size-3" />
            <span>调试工坊</span>
          </button>
          <button
            type="button"
            class="h-8 px-2 rounded-xl border text-[11px] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] active:scale-[0.98] inline-flex items-center justify-center gap-1 transition-all cursor-pointer"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            title="下载示例 .zenplugin.json 插件模板"
            @click="handleDownloadTemplate"
          >
            <Download class="size-3" />
            <span>示例模板</span>
          </button>
        </div>
        <button
          type="button"
          class="w-full h-8 px-3 rounded-xl border text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] active:scale-[0.98] inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          title="恢复默认桌面布局"
          @click="handleResetLayout"
        >
          <RotateCcw class="size-3.5" />
          <span>恢复默认桌面</span>
        </button>
      </div>
    </aside>

    <!-- Right Area: Inline Playground OR Pre-install Permission Review OR Plugin Cards Grid -->
    <PluginPlaygroundView
      v-if="showPlayground"
      :initial-package="playgroundPackage"
      @installed="() => { showPlayground = false; playgroundPackage = null; activeCategory = 'custom'; }"
    />

    <section v-else-if="pendingInstallPkg" class="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 space-y-4">
      <PluginSubViewHeader
        :title="isPendingUpgrade ? '升级沙箱插件审核' : '安装沙箱插件审核'"
        subtitle="请核对插件声明的沙箱权限与外部域名白名单后确认安装"
      />
      <div
        class="max-w-xl rounded-2xl border p-5 space-y-4"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-base font-semibold text-foreground">{{ pendingInstallPkg.name }}</span>
            <span class="text-[11px] font-mono px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground">
              {{ pendingInstallPkg.id }} · v{{ pendingInstallPkg.version || '1.0.0' }}
            </span>
          </div>
          <p class="text-xs text-muted-foreground m-0">
            {{ pendingInstallPkg.description || '无简介' }}
            <span v-if="pendingInstallPkg.author"> · 作者：{{ pendingInstallPkg.author }}</span>
          </p>
        </div>

        <div class="space-y-2 pt-2 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="text-xs font-medium text-foreground">声明的沙箱权限</div>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="perm in (pendingInstallPkg.permissions || ['storage', 'toast'])"
              :key="perm"
              class="text-[11px] px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
            >
              {{ PERMISSION_LABELS[perm] || perm }}
            </span>
          </div>
          <div v-if="Array.isArray(pendingInstallPkg.allowedDomains) && pendingInstallPkg.allowedDomains.length > 0" class="text-[11px] text-muted-foreground">
            白名单域名：<span class="font-mono text-foreground">{{ pendingInstallPkg.allowedDomains.join(', ') }}</span>
          </div>
          <p class="text-[11px] text-muted-foreground m-0">
            插件运行在无 Cookie、无同源权限的独立浏览器沙箱内，无法访问主程序账号与数据。
          </p>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            class="h-8 px-3.5 rounded-xl border text-xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            @click="pendingInstallPkg = null"
          >
            取消
          </button>
          <button
            type="button"
            :disabled="uploading"
            class="h-8 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer transition-opacity"
            @click="confirmInstallPendingPlugin"
          >
            <Loader2 v-if="uploading" class="size-3.5 animate-spin" />
            <span>{{ uploading ? '安装中...' : (isPendingUpgrade ? '确认升级' : '确认安装') }}</span>
          </button>
        </div>
      </div>
    </section>

    <section v-else class="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6">
      <div class="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3.5">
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
                  <span
                    v-if="plugin.sandboxed"
                    class="text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-0.5 font-medium"
                    title="运行于无 Cookie / 无同源权限的独立浏览器沙箱"
                  >
                    <ShieldCheck class="size-2.5" />
                    <span>沙箱 v{{ plugin.version }}</span>
                  </span>
                </div>
                <p class="text-xs text-muted-foreground leading-relaxed m-0 mt-1">
                  {{ plugin.description }}
                  <span v-if="plugin.sandboxed && plugin.author" class="opacity-75"> · {{ plugin.author }}</span>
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

            <div class="flex items-center gap-1 shrink-0">
              <button
                v-if="plugin.sandboxed && authStore.isAdmin"
                type="button"
                class="h-6 px-2 rounded-lg text-[11px] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] active:scale-95 inline-flex items-center gap-1 transition-all cursor-pointer"
                title="在调试工坊中编辑源码"
                @click="handleEditInPlayground(plugin)"
              >
                <Pencil class="size-3" />
                <span>编辑</span>
              </button>
              <button
                v-if="plugin.sandboxed && authStore.isAdmin"
                type="button"
                class="h-6 px-2 rounded-lg text-[11px] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] active:scale-95 inline-flex items-center gap-1 transition-all cursor-pointer"
                title="导出 .zenplugin.json 插件包"
                @click="handleExportPlugin(plugin)"
              >
                <Download class="size-3" />
                <span>导出</span>
              </button>
              <button
                v-if="plugin.sandboxed && authStore.isAdmin"
                type="button"
                class="h-6 px-2 rounded-lg text-[11px] text-muted-foreground hover:text-destructive hover:bg-destructive/10 active:scale-95 inline-flex items-center gap-1 transition-all cursor-pointer"
                title="卸载第三方插件"
                @click="handleUninstallPlugin(plugin)"
              >
                <Trash2 class="size-3" />
                <span>卸载</span>
              </button>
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
