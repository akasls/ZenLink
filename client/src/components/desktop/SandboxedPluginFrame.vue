<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { toast } from '@/components/ui/sonner';

const props = withDefaults(
  defineProps<{
    pluginId: string;
    mode: 'widget' | 'app';
    version?: string;
    permissions?: Array<'storage' | 'toast'>;
  }>(),
  {
    version: '1.0.0',
    permissions: () => [],
  }
);

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const frameRef = ref<HTMLIFrameElement | null>(null);
const MAX_PLUGIN_STORAGE_BYTES = 256 * 1024;
let lastToastAt = 0;

const frameUrl = computed(() => {
  const q = new URLSearchParams({
    mode: props.mode,
    v: props.version || '1',
  });
  return `/api/plugins/${encodeURIComponent(props.pluginId)}/frame?${q.toString()}`;
});

function storageBucketKey(): string {
  return `zenlink_sandbox_plugin:${props.pluginId}`;
}

function readBucket(): Record<string, unknown> {
  try {
    const raw = window.localStorage.getItem(storageBucketKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeBucket(bucket: Record<string, unknown>): boolean {
  const serialized = JSON.stringify(bucket);
  if (new Blob([serialized]).size > MAX_PLUGIN_STORAGE_BYTES) {
    return false;
  }
  window.localStorage.setItem(storageBucketKey(), serialized);
  return true;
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

function hasPerm(perm: 'storage' | 'toast'): boolean {
  return props.permissions.includes(perm);
}

function handleMessage(ev: MessageEvent) {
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
    syncThemeToSandbox();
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
    // 严格锁定：只允许打开当前插件自身的应用窗口，禁止越权跳转其他应用
    emit('openApp', props.pluginId);
    respond(true);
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
    const bucket = readBucket();
    if (method === 'storage.get') {
      respond(true, Object.prototype.hasOwnProperty.call(bucket, key) ? bucket[key] : null);
      return;
    }
    if (method === 'storage.remove') {
      delete bucket[key];
      writeBucket(bucket);
      respond(true);
      return;
    }
    bucket[key] = payload?.value ?? null;
    const ok = writeBucket(bucket);
    if (!ok) {
      respond(false, undefined, 'Plugin storage quota (256KB) exceeded');
      return;
    }
    respond(true);
    return;
  }

  respond(false, undefined, 'Unknown bridge method');
}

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
  <iframe
    ref="frameRef"
    :src="frameUrl"
    sandbox="allow-scripts"
    referrerpolicy="no-referrer"
    :title="`ZenLink 沙箱插件: ${pluginId}`"
    class="w-full h-full border-0 bg-transparent block"
  />
</template>
