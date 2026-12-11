import { ref, nextTick, onUnmounted, type Ref } from 'vue';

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
 * - 首次按估算尺寸防溢出，渲染后下一帧按真实 DOM 尺寸精准贴近鼠标并自动向上/向左翻转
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

  function computePosition(clientX: number, clientY: number, menuW: number, menuH: number) {
    const maxW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const maxH = typeof window !== 'undefined' ? window.innerHeight : 800;

    let nextX = clientX;
    if (nextX + menuW + padding > maxW) {
      nextX = clientX - menuW;
    }
    nextX = Math.max(padding, Math.min(nextX, Math.max(padding, maxW - menuW - padding)));

    let nextY = clientY;
    if (nextY + menuH + padding > maxH) {
      nextY = clientY - menuH;
    }
    nextY = Math.max(padding, Math.min(nextY, Math.max(padding, maxH - menuH - padding)));

    return { nextX, nextY };
  }

  function openAt(clientX: number, clientY: number, payload?: T, overrideSize?: Partial<ContextMenuSize>) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(globalEvent));
    }
    const estW = overrideSize?.width ?? options.width;
    const estH =
      overrideSize?.height ?? (typeof options.height === 'function' ? options.height() : options.height);

    const initial = computePosition(clientX, clientY, estW, estH);
    x.value = initial.nextX;
    y.value = initial.nextY;
    data.value = payload === undefined ? null : payload;
    isOpen.value = true;

    // Re-clamp using actual rendered menu dimensions so menus near the bottom edge sit right at cursor
    nextTick(() => {
      if (!isOpen.value || typeof document === 'undefined') return;
      const menus = document.querySelectorAll<HTMLElement>('.zen-os-menu');
      const menuEl = menus[menus.length - 1];
      if (!menuEl) return;
      const rect = menuEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const refined = computePosition(clientX, clientY, rect.width, rect.height);
        x.value = refined.nextX;
        y.value = refined.nextY;
      }
    });

    if (!bound && typeof window !== 'undefined') {
      bound = true;
      window.addEventListener('click', close);
      window.addEventListener('scroll', close, { capture: true, passive: true });
      window.addEventListener('resize', close);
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
