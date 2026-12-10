import { ref, onUnmounted, type Ref } from 'vue';

export interface ContextMenuSize {
  width: number;
  height: number;
}

export interface UseContextMenuOptions {
  width: number;
  height: number | (() => number);
  padding?: number;
  globalCloseEvent?: string;
}

/**
 * 桌面级右键上下文菜单 Composable：
 * - 视口边缘防溢出定位
 * - 跨组件互斥关闭（广播全局事件）
 * - 点击/滚动/缩放/ESC 自动关闭与卸载清理
 */
export function useContextMenu<T = null>(options: UseContextMenuOptions) {
  const isOpen = ref(false);
  const x = ref(0);
  const y = ref(0);
  const data = ref<T | null>(null) as Ref<T | null>;

  const padding = options.padding ?? 8;
  const globalEvent = options.globalCloseEvent ?? 'zenlink:close-desktop-menus';
  let bound = false;

  function onEsc(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  }

  function close() {
    isOpen.value = false;
    data.value = null;
    if (bound && typeof window !== 'undefined') {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onEsc);
      window.removeEventListener(globalEvent, close);
      bound = false;
    }
  }

  function openAt(clientX: number, clientY: number, payload?: T, overrideSize?: Partial<ContextMenuSize>) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(globalEvent));
    }
    const menuW = overrideSize?.width ?? options.width;
    const menuH =
      overrideSize?.height ?? (typeof options.height === 'function' ? options.height() : options.height);
    const maxW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const maxH = typeof window !== 'undefined' ? window.innerHeight : 800;

    x.value = Math.max(padding, Math.min(clientX, Math.max(padding, maxW - menuW - padding)));
    y.value = Math.max(padding, Math.min(clientY, Math.max(padding, maxH - menuH - padding)));
    data.value = payload === undefined ? null : payload;
    isOpen.value = true;

    if (!bound && typeof window !== 'undefined') {
      bound = true;
      window.addEventListener('click', close);
      window.addEventListener('scroll', close, { capture: true, passive: true });
      window.addEventListener('resize', close, { passive: true });
      window.addEventListener('keydown', onEsc);
      window.addEventListener(globalEvent, close);
    }
  }

  onUnmounted(close);

  return {
    isOpen,
    x,
    y,
    data,
    openAt,
    close,
  };
}
