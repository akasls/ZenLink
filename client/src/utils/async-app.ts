import { defineAsyncComponent, h, type AsyncComponentLoader, type Component } from 'vue';

export const AppLoadingFallback: Component = {
  name: 'AppLoadingFallback',
  render() {
    return h(
      'div',
      {
        class:
          'flex-1 h-full w-full min-h-[240px] flex flex-col items-center justify-center gap-3 p-8 text-xs text-muted-foreground select-none',
      },
      [
        h('span', {
          class:
            'size-6 rounded-full border-2 border-primary/25 border-t-primary animate-spin',
          'aria-hidden': 'true',
        }),
        h('span', { class: 'opacity-80' }, '正在加载应用...'),
      ]
    );
  },
};

export const AppErrorFallback: Component = {
  name: 'AppErrorFallback',
  render() {
    return h(
      'div',
      {
        class:
          'flex-1 h-full w-full min-h-[240px] flex flex-col items-center justify-center gap-3 p-8 text-center select-none',
      },
      [
        h('p', { class: 'text-sm font-medium text-foreground' }, '应用模块加载失败'),
        h(
          'p',
          { class: 'text-xs text-muted-foreground max-w-xs leading-relaxed' },
          '可能是网络连接波动，或站点已发布新版本导致资源缓存过期。'
        ),
        h(
          'button',
          {
            type: 'button',
            class:
              'mt-1 px-3.5 py-1.5 rounded-full bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 active:scale-95 transition-all cursor-pointer',
            onClick: () => {
              if (typeof window !== 'undefined') window.location.reload();
            },
          },
          '重新加载页面'
        ),
      ]
    );
  },
};

export function defineAsyncApp<T extends Component = Component>(loader: AsyncComponentLoader<T>): T {
  return defineAsyncComponent({
    loader,
    loadingComponent: AppLoadingFallback,
    errorComponent: AppErrorFallback,
    delay: 140,
    timeout: 25000,
    onError(_error, retry, fail, attempts) {
      if (attempts <= 1) {
        retry();
      } else {
        fail();
      }
    },
  });
}
