# ZenLink 插件开发指南

ZenLink 内置了零侵入的插件框架（`@/plugins/sdk`）。第三方或自定义插件只需在 `client/src/plugins/custom/<plugin-id>/` 下创建目录并导出插件清单，即可**自动注册**到插件中心、桌面小组件网格与统一应用窗口中，无需修改任何核心路由或布局文件。

---

## 1. 目录结构

在 `client/src/plugins/custom/` 下新建以插件 ID 命名的目录（例如 `habit-tracker`）：

```text
client/src/plugins/custom/habit-tracker/
├── index.ts      # 必选：插件清单（export default definePlugin(...)）
├── Widget.vue    # 可选：桌面小组件视图（支持 1x1 / 2x1 / 2x2 / 4x2）
└── App.vue       # 可选：展开后的全屏/窗口应用视图
```

---

## 2. 定义插件清单 (`index.ts`)

```ts
import { CheckCircle2 } from 'lucide-vue-next';
import { definePlugin } from '@/plugins/sdk';

export default definePlugin({
  id: 'habit-tracker',
  name: '习惯打卡',
  description: '轻量每日习惯追踪与统计',
  category: 'productivity', // 'workspace' | 'productivity' | 'utility' | 'media'
  version: '1.0.0',
  icon: CheckCircle2,
  accentColor: '#10b981',
  iconBg: 'linear-gradient(135deg, #34d399 0%, #059669 100%)',
  order: 200,
  capabilities: {
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2'],
      defaultSize: '2x1',
      defaultConfig: { title: '每日打卡' },
      configSchema: [
        { key: 'title', label: '卡片标题', type: 'text', placeholder: '每日打卡' },
      ],
    },
    app: {
      viewId: 'habit-tracker',
      requiresAuth: false, // 设为 true 时仅管理员登录后可打开
      component: () => import('./App.vue'),
    },
  },
});
```

---

## 3. 桌面小组件 (`Widget.vue`)

小组件会收到以下标准 Props 与 Events：

```vue
<script setup lang="ts">
import type { WidgetSize } from '@/plugins/sdk';

defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
}>();
</script>

<template>
  <div
    class="h-full w-full p-3 flex flex-col justify-between cursor-pointer"
    @click="emit('openApp', 'habit-tracker')"
  >
    <div class="text-xs font-semibold truncate">{{ config.title || '习惯打卡' }}</div>
    <div class="text-2xl font-bold tabular-nums">3 / 5</div>
  </div>
</template>
```

---

## 4. 应用窗口 (`App.vue`) 与标准 UI 组件

使用 `@/plugins/sdk` 提供的标准壳组件，即可自动获得与 ZenLink 原生插件完全一致的玻璃侧边栏、移动端抽屉、搜索框与内嵌子视图规范：

```vue
<script setup lang="ts">
import { ref, computed } from 'vue';
import { ListChecks, Recycle } from 'lucide-vue-next';
import {
  PluginAppShell,
  PluginSubViewHeader,
  PluginEmptyState,
  usePluginStorage,
  toast,
  type PluginSidebarNavItem,
} from '@/plugins/sdk';

const activeTab = ref('active');
const searchQuery = ref('');
const items = usePluginStorage<Array<{ id: string; title: string; deleted?: boolean }>>(
  'habit-tracker',
  'items',
  []
);

const navItems = computed<PluginSidebarNavItem[]>(() => [
  { id: 'active', label: '全部习惯', icon: ListChecks, count: items.value.filter((i) => !i.deleted).length },
]);

const bottomItems = computed<PluginSidebarNavItem[]>(() => [
  { id: 'trash', label: '回收站', icon: Recycle, count: items.value.filter((i) => i.deleted).length },
]);

function handleCreate() {
  items.value.unshift({ id: String(Date.now()), title: '新习惯' });
  activeTab.value = 'active';
  toast.success('已添加');
}
</script>

<template>
  <PluginAppShell
    v-model:active-id="activeTab"
    v-model:search-query="searchQuery"
    :nav-items="navItems"
    :bottom-items="bottomItems"
    search-placeholder="搜索习惯..."
    creatable
    create-title="新建习惯"
    @create="handleCreate"
  >
    <template v-if="activeTab === 'trash'">
      <PluginSubViewHeader title="回收站" :count="items.filter((i) => i.deleted).length" />
      <PluginEmptyState v-if="!items.some((i) => i.deleted)" title="回收站为空" />
    </template>

    <template v-else>
      <PluginEmptyState v-if="!items.some((i) => !i.deleted)" title="暂无习惯，点击左侧 + 新建" />
    </template>
  </PluginAppShell>
</template>
```

---

## 5. SDK 导出清单 (`@/plugins/sdk`)

| 导出项 | 说明 |
| --- | --- |
| `definePlugin(manifest)` | 声明并校验插件清单 |
| `registerPlugin(manifest)` | 运行时动态注册插件 |
| `usePluginStorage(pluginId, key, defaultValue)` | 命名空间隔离的响应式 `localStorage` 持久化 |
| `PluginAppShell` | 统一双栏应用外壳（含玻璃侧边栏、搜索、`+` 新建、底部子视图、移动端抽屉） |
| `PluginSubViewHeader` | 统一内嵌子视图页头（纯文字标题 + 可选计数徽章 + 右侧操作槽位） |
| `PluginEmptyState` | 统一加载态 / 空状态占位组件 |
| `toast` / `confirmBox` | 全局轻提示与确认框 |

---

## 6. 视觉与交互统一规范

1. **禁止二次弹窗**：左侧栏底部入口（如回收站、分享管理、设置子页等）一律在右侧主内容区直接内嵌渲染，不弹出嵌套 `Dialog`。
2. **禁止返回按钮**：内嵌子视图左上角不放置「返回」按钮或返回箭头，点击左侧栏任意其他项即可自由切换。
3. **纯文字子视图标题**：使用 `PluginSubViewHeader`，标题左侧统一不放图标，保持所有插件页面视觉高度一致。
4. **新建入口唯一**：桌面端新建按钮统一位于左侧栏顶部搜索框右侧（`PluginAppShell` 开启 `creatable` 即可），避免右侧主内容区出现重复的新建按钮或冗余快速输入条。
