import { defineStore } from 'pinia';
import { ref } from 'vue';
import { useWallpaperStore } from './wallpaper';

export type ThemeMode = 'light' | 'dark' | 'system';

export const useThemeStore = defineStore('theme', () => {
  const mode = ref<ThemeMode>('system');
  const isDark = ref(false);

  function applyTheme() {
    // 始终根据当前壁纸明暗自动适配，确保桌面组件、弹窗与独立插件窗口浑然一体
    let dark = false;
    try {
      const wallpaperStore = useWallpaperStore();
      dark = !wallpaperStore.isLightWallpaper;
    } catch {
      dark = false;
    }
    isDark.value = dark;

    const html = document.documentElement;
    if (dark) {
      html.classList.add('dark');
    } else {
      html.classList.remove('dark');
    }

    try {
      const metas = document.querySelectorAll('meta[name="theme-color"]');
      metas.forEach((el) => el.setAttribute('content', dark ? '#0e1116' : '#f5f4f0'));
    } catch {}

    try {
      useWallpaperStore().syncAdaptiveCss();
    } catch {}
  }

  function setMode(_m: ThemeMode) {
    mode.value = 'system';
    applyTheme();
  }

  function toggle() {
    applyTheme();
  }

  function init() {
    applyTheme();
  }

  return { mode, isDark, setMode, toggle, applyTheme, init };
});
