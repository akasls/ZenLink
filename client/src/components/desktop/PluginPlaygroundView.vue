<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Download, Upload, Loader2, CheckCircle2, AlertCircle } from 'lucide-vue-next';
import { PluginSubViewHeader, toast } from '@/plugins/sdk';
import { pluginsApi } from '@/api';
import { createStarterPluginTemplate, registerRemoteCustomPlugin } from '@/plugins/sandbox-runtime';
import { usePluginStore } from '@/stores/plugins';
import { useAuthStore } from '@/stores/auth';

const props = defineProps<{
  initialPackage?: Record<string, any> | null;
}>();

const emit = defineEmits<{
  installed: [pluginId: string];
}>();

const pluginStore = usePluginStore();
const authStore = useAuthStore();

const codeText = ref(JSON.stringify(props.initialPackage || createStarterPluginTemplate(), null, 2));
const previewMode = ref<'widget' | 'app'>('widget');
const installing = ref(false);

watch(
  () => props.initialPackage,
  (pkg) => {
    if (pkg) {
      codeText.value = JSON.stringify(pkg, null, 2);
    }
  }
);

const parsedResult = computed<{ pkg: Record<string, any> | null; error: string }>(() => {
  try {
    const obj = JSON.parse(codeText.value);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { pkg: null, error: '根节点必须为 JSON 对象' };
    }
    if (!obj.id || !obj.name) {
      return { pkg: null, error: '缺少必填字段 id 或 name' };
    }
    if (!obj.widget && !obj.app) {
      return { pkg: null, error: '必须至少提供 widget 或 app 字段' };
    }
    return { pkg: obj, error: '' };
  } catch (err: any) {
    return { pkg: null, error: err?.message || 'JSON 格式错误' };
  }
});

const previewSrcdoc = computed(() => {
  const pkg = parsedResult.value.pkg;
  if (!pkg) return '';
  const part = previewMode.value === 'app' ? (pkg.app || pkg.widget) : (pkg.widget || pkg.app);
  const html = String(part?.html || '');
  const css = String(part?.css || '').replace(/<\/style/gi, '<\\/style');
  const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  return `<!DOCTYPE html><html class="${isDark ? 'dark' : ''}"><head><meta charset="UTF-8"><style>
  *,*::before,*::after{box-sizing:border-box}
  html,body{margin:0;padding:0;width:100%;height:100%;color-scheme:${isDark ? 'dark' : 'light'};font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC",sans-serif;background:${isDark ? '#1c1f26' : '#ffffff'};color:${isDark ? '#f3f4f6' : '#111827'}}
  :root{--zen-fg:${isDark ? '#f3f4f6' : '#111827'};--zen-muted:${isDark ? '#9ca3af' : '#6b7280'};--zen-border:${isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.12)'};--zen-card:${isDark ? 'rgba(30,41,59,0.72)' : 'rgba(255,255,255,0.78)'};--zen-primary:${pkg.accentColor || '#3b82f6'}}
  ${css}</style></head><body>${html}</body></html>`;
});

function handleDownload() {
  if (!parsedResult.value.pkg) {
    toast.error('请先修正 JSON 语法错误');
    return;
  }
  const id = String(parsedResult.value.pkg.id || 'custom-plugin');
  const blob = new Blob([JSON.stringify(parsedResult.value.pkg, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${id}.zenplugin.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success(`已导出 ${id}.zenplugin.json`);
}

async function handleInstallNow() {
  if (!authStore.isLoggedIn) {
    toast.warning('请先登录管理员账号再安装插件');
    return;
  }
  if (!parsedResult.value.pkg) {
    toast.error(parsedResult.value.error || 'JSON 校验未通过');
    return;
  }
  installing.value = true;
  try {
    const { data } = await pluginsApi.uploadJson(parsedResult.value.pkg);
    const meta = data.plugin;
    registerRemoteCustomPlugin(meta);
    pluginStore.setPluginEnabled(meta.id, true);
    toast.success(`已安装并启用「${meta.name}」v${meta.version}`);
    emit('installed', meta.id);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '安装失败，请检查插件字段规范');
  } finally {
    installing.value = false;
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col p-4 sm:p-6 gap-4 overflow-hidden">
    <PluginSubViewHeader
      title="插件调试工坊"
      subtitle="在线编辑 .zenplugin.json，实时预览界面并一键安装到隔离沙箱运行"
    >
      <template #actions>
        <button
          type="button"
          class="h-7 px-2.5 rounded-lg border text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] inline-flex items-center gap-1 cursor-pointer transition-colors"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          @click="handleDownload"
        >
          <Download class="size-3.5" />
          <span>下载包</span>
        </button>
        <button
          v-if="authStore.isLoggedIn"
          type="button"
          :disabled="installing || Boolean(parsedResult.error)"
          class="h-7 px-3 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer transition-opacity"
          @click="handleInstallNow"
        >
          <Loader2 v-if="installing" class="size-3.5 animate-spin" />
          <Upload v-else class="size-3.5" />
          <span>{{ installing ? '安装中...' : '安装运行' }}</span>
        </button>
      </template>
    </PluginSubViewHeader>

    <div class="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-4 overflow-hidden">
      <!-- Left: JSON Editor -->
      <div class="flex flex-col min-h-0 gap-2">
        <div class="flex items-center justify-between text-[11px]">
          <span class="font-medium text-muted-foreground">.zenplugin.json 源码</span>
          <span
            v-if="parsedResult.error"
            class="inline-flex items-center gap-1 text-destructive truncate max-w-[70%]"
          >
            <AlertCircle class="size-3 shrink-0" />
            <span class="truncate">{{ parsedResult.error }}</span>
          </span>
          <span v-else class="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 class="size-3 shrink-0" />
            <span>格式有效</span>
          </span>
        </div>
        <textarea
          v-model="codeText"
          spellcheck="false"
          class="flex-1 min-h-[240px] w-full resize-none rounded-xl border p-3 font-mono text-xs leading-relaxed bg-card/80 text-foreground outline-none focus:ring-2 focus:ring-primary/25"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        />
      </div>

      <!-- Right: Sandboxed Layout Preview -->
      <div class="flex flex-col min-h-0 gap-2">
        <div class="flex items-center justify-between gap-2 text-[11px]">
          <span class="font-medium text-muted-foreground truncate min-w-0">样式实时预览（安装后于隔离沙箱运行）</span>
          <div class="inline-flex items-center p-0.5 rounded-lg bg-foreground/[0.06] shrink-0">
            <button
              type="button"
              class="px-2.5 py-0.5 rounded-md text-[11px] whitespace-nowrap cursor-pointer transition-colors"
              :class="previewMode === 'widget' ? 'bg-card text-foreground font-semibold shadow-xs' : 'text-muted-foreground'"
              @click="previewMode = 'widget'"
            >
              桌面小组件
            </button>
            <button
              type="button"
              class="px-2.5 py-0.5 rounded-md text-[11px] whitespace-nowrap cursor-pointer transition-colors"
              :class="previewMode === 'app' ? 'bg-card text-foreground font-semibold shadow-xs' : 'text-muted-foreground'"
              @click="previewMode = 'app'"
            >
              应用窗口
            </button>
          </div>
        </div>
        <div
          class="flex-1 min-h-[240px] rounded-2xl border overflow-hidden flex items-center justify-center p-4 bg-muted/25"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div
            class="rounded-2xl border overflow-hidden shadow-sm bg-card/90"
            :class="previewMode === 'widget' ? 'w-56 h-56' : 'w-full h-full'"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <iframe
              v-if="previewSrcdoc"
              :srcdoc="previewSrcdoc"
              sandbox=""
              referrerpolicy="no-referrer"
              title="插件静态预览"
              class="w-full h-full border-0 block bg-transparent"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
