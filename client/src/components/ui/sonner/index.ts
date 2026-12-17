import {
  pushIslandToast,
  dismissIslandToast,
  type IslandToastType,
  type IslandToastAction,
} from '@/stores/island-toast';

type ToastOptions = {
  description?: string;
  duration?: number;
  id?: number | string;
  action?: IslandToastAction;
  persistent?: boolean;
};

type ToastCallable = ((message: string, opts?: ToastOptions) => number) & {
  success: (message: string, opts?: ToastOptions) => number;
  error: (message: string, opts?: ToastOptions) => number;
  warning: (message: string, opts?: ToastOptions) => number;
  info: (message: string, opts?: ToastOptions) => number;
  message: (message: string, opts?: ToastOptions) => number;
  loading: (message: string, opts?: ToastOptions) => number;
  dismiss: (id?: number | string) => void;
};

function emitToast(type: IslandToastType, message: string, opts?: ToastOptions): number {
  return pushIslandToast(type, message, opts);
}

export const toast: ToastCallable = Object.assign(
  (message: string, opts?: ToastOptions) => emitToast('info', message, opts),
  {
    success: (message: string, opts?: ToastOptions) => emitToast('success', message, opts),
    error: (message: string, opts?: ToastOptions) => emitToast('error', message, opts),
    warning: (message: string, opts?: ToastOptions) => emitToast('warning', message, opts),
    info: (message: string, opts?: ToastOptions) => emitToast('info', message, opts),
    message: (message: string, opts?: ToastOptions) => emitToast('info', message, opts),
    loading: (message: string, opts?: ToastOptions) => emitToast('loading', message, opts),
    dismiss: (id?: number | string) => dismissIslandToast(id),
  }
);
