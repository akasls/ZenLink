import { ref, onUnmounted } from 'vue';
import { toast } from '@/components/ui/sonner';

/**
 * Clipboard copy helper with auto-resetting copied feedback and unmount cleanup.
 * Supports both boolean feedback (`copiedKey.value !== ''`) and keyed feedback
 * (for multi-button panels such as design/converter tools).
 */
export function useCopyFeedback(durationMs = 1400) {
  const copiedKey = ref('');
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  async function copy(text: string, options?: { key?: string; successMessage?: string; errorMessage?: string }) {
    const key = options?.key ?? 'default';
    try {
      await navigator.clipboard.writeText(text);
      copiedKey.value = key;
      clearTimer();
      timer = setTimeout(() => {
        if (copiedKey.value === key) copiedKey.value = '';
        timer = null;
      }, durationMs);
      if (options?.successMessage !== '') {
        toast.success(options?.successMessage ?? '已复制');
      }
      return true;
    } catch {
      toast.error(options?.errorMessage ?? '复制失败');
      return false;
    }
  }

  onUnmounted(clearTimer);

  return {
    copiedKey,
    copy,
    clearTimer,
  };
}
