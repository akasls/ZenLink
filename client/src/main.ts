import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { registerSW } from 'virtual:pwa-register';

import './style.css';

import App from './App.vue';
import router from './router';
import { useThemeStore } from './stores/theme';

registerSW({ immediate: true });

// 禁止触控板 Ctrl+滚轮缩放桌面布局，保留移动端原生顺滑滚动与辅助缩放能力
if (typeof window !== 'undefined') {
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

app.use(pinia);
app.use(router);

// 初始化主题
const themeStore = useThemeStore();
themeStore.init();

app.mount('#app');
