import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { registerSW } from 'virtual:pwa-register';

import './style.css';

import App from './App.vue';
import router from './router';
import { useThemeStore } from './stores/theme';
import { initSystemStatusListeners, setPwaUpdateAvailable } from './stores/island-toast';

initSystemStatusListeners();

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    setPwaUpdateAvailable(updateSW);
  },
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    // 每小时静默检查一次新版本，发版后由灵动岛温柔提示刷新
    setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        registration.update().catch(() => {});
      }
    }, 60 * 60 * 1000);
  },
});

const CHUNK_RELOAD_KEY = 'zl_chunk_reload_at';

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('ChunkLoadError')
  );
}

function triggerSafeChunkReload(): void {
  if (typeof window === 'undefined') return;
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    const now = Date.now();
    if (Number.isFinite(last) && now - last < 30_000) return;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {}
  window.location.reload();
}

// 禁止触控板 Ctrl+滚轮缩放桌面布局，保留移动端原生顺滑滚动与辅助缩放能力
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    triggerSafeChunkReload();
  });
  window.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    },
    { passive: false }
  );
}

const app = createApp(App);
const pinia = createPinia();

app.config.errorHandler = (err, _instance, info) => {
  if (isChunkLoadError(err)) {
    triggerSafeChunkReload();
    return;
  }
  console.error(`[ZenLink UI Error] (${info})`, err);
};

app.use(pinia);
app.use(router);

// 初始化主题
const themeStore = useThemeStore();
themeStore.init();

app.mount('#app');
