<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { AlertTriangle, RotateCw, Loader2 } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import { pluginsApi } from '@/api';
import { useAuthStore } from '@/stores/auth';

const props = withDefaults(
  defineProps<{
    pluginId: string;
    mode: 'widget' | 'app';
    version?: string;
    size?: string;
    permissions?: Array<'storage' | 'toast' | 'network' | 'clipboard'>;
    config?: Record<string, any>;
  }>(),
  {
    version: '1.0.0',
    size: '2x2',
    permissions: () => [],
    config: () => ({}),
  }
);

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const authStore = useAuthStore();
const frameRef = ref<HTMLIFrameElement | null>(null);
const loading = ref(true);
const runtimeError = ref('');
const reloadKey = ref(0);

const MAX_PLUGIN_STORAGE_BYTES = 256 * 1024;
let lastToastAt = 0;
let lastCopyAt = 0;
let cloudBucketCache: Record<string, unknown> | null = null;
let cloudLoadPromise: Promise<Record<string, unknown>> | null = null;

watch(
  [() => props.pluginId, () => authStore.isLoggedIn],
  () => {
    cloudBucketCache = null;
    cloudLoadPromise = null;
  }
);

const frameUrl = computed(() => {
  const q = new URLSearchParams({
    mode: props.mode,
    v: `${props.version || '1'}-${reloadKey.value}`,
  });
  return `/api/plugins/${encodeURIComponent(props.pluginId)}/frame?${q.toString()}`;
});

function storageBucketKey(): string {
  return `zenlink_sandbox_plugin:${props.pluginId}`;
}

function readLocalBucket(): Record<string, unknown> {
  try {
    const raw = window.localStorage.getItem(storageBucketKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalBucket(bucket: Record<string, unknown>): boolean {
  const serialized = JSON.stringify(bucket);
  if (new Blob([serialized]).size > MAX_PLUGIN_STORAGE_BYTES) {
    return false;
  }
  window.localStorage.setItem(storageBucketKey(), serialized);
  return true;
}

async function ensureCloudBucket(): Promise<Record<string, unknown>> {
  if (cloudBucketCache) return cloudBucketCache;
  if (!cloudLoadPromise) {
    cloudLoadPromise = pluginsApi
      .getStorage(props.pluginId)
      .then(({ data }) => {
        cloudBucketCache = data?.data && typeof data.data === 'object' ? { ...data.data } : {};
        return cloudBucketCache;
      })
      .catch(() => {
        // 临时网络失败仅回退本地读，不永久钉死 cloudBucketCache
        cloudLoadPromise = null;
        return readLocalBucket();
      });
  }
  return cloudLoadPromise;
}

function postToSandbox(msg: Record<string, unknown>) {
  try {
    frameRef.value?.contentWindow?.postMessage({ __zenPluginHost: true, ...msg }, '*');
  } catch {}
}

function syncThemeToSandbox() {
  const root = document.documentElement;
  const isDark = root.classList.contains('dark');
  const primaryColor = getComputedStyle(root).getPropertyValue('--primary').trim() || '#3b82f6';
  postToSandbox({ type: 'theme', isDark, primaryColor });
}

function syncConfigToSandbox() {
  postToSandbox({ type: 'config', config: props.config || {} });
}

function syncSizeToSandbox() {
  postToSandbox({ type: 'size', size: props.size || '2x2' });
}

function hasPerm(perm: 'storage' | 'toast' | 'network' | 'clipboard'): boolean {
  return props.permissions.includes(perm);
}

function handleRetry() {
  runtimeError.value = '';
  loading.value = true;
  reloadKey.value += 1;
}

async function handleMessage(ev: MessageEvent) {
  const win = frameRef.value?.contentWindow;
  if (!win || ev.source !== win) return;
  const data = ev.data;
  if (!data || data.__zenPluginBridge !== true || data.pluginId !== props.pluginId) return;

  const { requestId, method, payload } = data as {
    requestId?: string;
    method?: string;
    payload?: Record<string, any>;
  };

  if (method === 'ready') {
    loading.value = false;
    syncThemeToSandbox();
    syncConfigToSandbox();
    syncSizeToSandbox();
    return;
  }

  if (method === 'error') {
    loading.value = false;
    runtimeError.value = String(payload?.message || '插件脚本运行异常').slice(0, 200);
    return;
  }

  const respond = (ok: boolean, result?: unknown, error?: string) => {
    if (!requestId) return;
    postToSandbox({ type: 'response', requestId, ok, result, error });
  };

  if (method === 'toast') {
    if (!hasPerm('toast')) {
      respond(false, undefined, 'Plugin does not have toast permission');
      return;
    }
    const now = Date.now();
    if (now - lastToastAt < 400) {
      respond(false, undefined, 'Toast rate limited');
      return;
    }
    lastToastAt = now;
    const text = String(payload?.message || '').trim().slice(0, 120);
    if (!text) {
      respond(true);
      return;
    }
    const kind = payload?.type;
    if (kind === 'success') toast.success(text);
    else if (kind === 'error') toast.error(text);
    else if (kind === 'warning') toast.warning(text);
    else toast.info(text);
    respond(true);
    return;
  }

  if (method === 'openApp') {
    emit('openApp', props.pluginId);
    respond(true);
    return;
  }

  if (method === 'clipboard.copy') {
    if (!hasPerm('clipboard')) {
      respond(false, undefined, 'Plugin does not have clipboard permission');
      return;
    }
    const now = Date.now();
    if (now - lastCopyAt < 400) {
      respond(false, undefined, 'Clipboard write rate limited');
      return;
    }
    lastCopyAt = now;
    const text = String(payload?.text || '').slice(0, 16_384);
    if (!text) {
      respond(true);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      respond(true);
    } catch {
      respond(false, undefined, 'Clipboard write failed');
    }
    return;
  }

  if (method === 'fetch') {
    if (!hasPerm('network')) {
      respond(false, undefined, 'Plugin does not have network permission');
      return;
    }
    try {
      const { data: res } = await pluginsApi.proxyFetch(props.pluginId, {
        url: String(payload?.url || ''),
        method: String(payload?.method || 'GET'),
        headers: payload?.headers,
        body: payload?.body,
      });
      respond(true, res);
    } catch (err: any) {
      respond(false, undefined, err?.response?.data?.error || 'Network request denied or failed');
    }
    return;
  }

  if (method === 'storage.get' || method === 'storage.set' || method === 'storage.remove') {
    if (!hasPerm('storage')) {
      respond(false, undefined, 'Plugin does not have storage permission');
      return;
    }
    const key = String(payload?.key || '').trim().slice(0, 64);
    if (!key) {
      respond(false, undefined, 'Invalid storage key');
      return;
    }

    if (authStore.isLoggedIn) {
      const bucket = await ensureCloudBucket();
      if (method === 'storage.get') {
        respond(true, Object.prototype.hasOwnProperty.call(bucket, key) ? bucket[key] : null);
        return;
      }
      if (method === 'storage.remove') {
        delete bucket[key];
        writeLocalBucket(bucket);
        try {
          await pluginsApi.deleteStorage(props.pluginId, key);
        } catch {}
        respond(true);
        return;
      }
      try {
        await pluginsApi.setStorage(props.pluginId, key, payload?.value ?? null);
        bucket[key] = payload?.value ?? null;
        writeLocalBucket(bucket);
        respond(true);
      } catch (err: any) {
        respond(false, undefined, err?.response?.data?.error || 'Storage write failed');
      }
      return;
    }

    const bucket = readLocalBucket();
    if (method === 'storage.get') {
      respond(true, Object.prototype.hasOwnProperty.call(bucket, key) ? bucket[key] : null);
      return;
    }
    if (method === 'storage.remove') {
      delete bucket[key];
      writeLocalBucket(bucket);
      respond(true);
      return;
    }
    bucket[key] = payload?.value ?? null;
    const ok = writeLocalBucket(bucket);
    if (!ok) {
      respond(false, undefined, 'Plugin storage quota (256KB) exceeded');
      return;
    }
    respond(true);
    return;
  }

  respond(false, undefined, 'Unknown bridge method');
}

watch(
  () => props.config,
  () => syncConfigToSandbox(),
  { deep: true }
);

watch(
  () => props.size,
  () => syncSizeToSandbox()
);

let themeObserver: MutationObserver | null = null;

onMounted(() => {
  window.addEventListener('message', handleMessage);
  themeObserver = new MutationObserver(() => syncThemeToSandbox());
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
});

onUnmounted(() => {
  window.removeEventListener('message', handleMessage);
  themeObserver?.disconnect();
  themeObserver = null;
});
</script>

<template>
  <div class="relative w-full h-full overflow-hidden">
    <iframe
      :key="reloadKey"
      ref="frameRef"
      :src="frameUrl"
      sandbox="allow-scripts"
      referrerpolicy="no-referrer"
      :title="`ZenLink 沙箱插件: ${pluginId}`"
      class="w-full h-full border-0 bg-transparent block"
      @load="loading = false"
    />

    <!-- 加载骨架态 -->
    <div
      v-if="loading && !runtimeError"
      class="absolute inset-0 flex items-center justify-center bg-background/40 backdrop-blur-[2px] pointer-events-none"
    >
      <Loader2 class="size-4 animate-spin text-muted-foreground" />
    </div>

    <!-- 沙箱异常错误边界 -->
    <div
      v-if="runtimeError"
      class="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center bg-background/92 backdrop-blur-sm"
    >
      <AlertTriangle class="size-5 text-amber-500 shrink-0" />
      <div class="text-xs font-medium text-foreground">插件运行异常</div>
      <p class="text-[11px] text-muted-foreground m-0 line-clamp-2 max-w-[260px]">
        {{ runtimeError }}
      </p>
      <button
        type="button"
        class="mt-1 h-7 px-3 rounded-full bg-primary text-primary-foreground text-[11px] font-medium inline-flex items-center gap-1 hover:opacity-90 active:scale-95 transition-all cursor-pointer"
        @click="handleRetry"
      >
        <RotateCw class="size-3" />
        <span>重试加载</span>
      </button>
    </div>
  </div>
</template>
