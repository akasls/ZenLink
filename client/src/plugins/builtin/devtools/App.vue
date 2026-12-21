<script setup lang="ts">
import { ref, computed, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import {
  Wrench,
  GitCompare,
  ArrowLeftRight,
  Database,
  KeyRound,
  ShieldCheck,
  Lock,
  Binary,
  Radio,
  Globe,
  Clock,
  Network,
  Terminal,
  Gauge,
  Type,
  CaseSensitive,
  Table2,
  Grid2x2,
  FlaskConical,
  FileText,
  Smile,
  Search,
  Star,
  X,
} from 'lucide-vue-next';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

type GroupId = 'all' | 'fav' | 'encode' | 'security' | 'network' | 'text';

interface DevToolDef {
  id: string;
  label: string;
  group: Exclude<GroupId, 'all' | 'fav'>;
  keywords: string;
  icon: any;
  component: any;
}

const GROUPS: Array<{ id: GroupId; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'encode', label: '编解码' },
  { id: 'security', label: '安全运算' },
  { id: 'network', label: '网络运维' },
  { id: 'text', label: '文本数据' },
  { id: 'fav', label: '收藏' },
];

const TOOLS: DevToolDef[] = [
  { id: 'core', label: '常用编解码', group: 'encode', keywords: 'json base64 url timestamp uuid regex color 常用', icon: Wrench, component: defineAsyncComponent(() => import('@/plugins/modules/devtools-core.vue')) },
  { id: 'json-diff', label: 'JSON 对比', group: 'encode', keywords: 'json diff compare 结构对比', icon: GitCompare, component: defineAsyncComponent(() => import('@/plugins/modules/json-diff.vue')) },
  { id: 'format-bridge', label: '格式互转', group: 'encode', keywords: 'yaml xml toml json convert 格式互转桥', icon: ArrowLeftRight, component: defineAsyncComponent(() => import('@/plugins/modules/format-bridge.vue')) },
  { id: 'sql-format', label: 'SQL 美化', group: 'encode', keywords: 'sql format beautify 美化器', icon: Database, component: defineAsyncComponent(() => import('@/plugins/modules/sql-format.vue')) },
  { id: 'jwt-lab', label: 'JWT 解码', group: 'encode', keywords: 'jwt token decode 解码器', icon: KeyRound, component: defineAsyncComponent(() => import('@/plugins/modules/jwt-lab.vue')) },

  { id: 'crypto-vault', label: '加密哈希', group: 'security', keywords: 'md5 sha256 aes hmac hash 加密与哈希', icon: Lock, component: defineAsyncComponent(() => import('@/plugins/modules/crypto-vault.vue')) },
  { id: 'pass-audit', label: '密码检测', group: 'security', keywords: 'password strength entropy 密码安全检测', icon: ShieldCheck, component: defineAsyncComponent(() => import('@/plugins/modules/pass-audit.vue')) },
  { id: 'base-bitwise', label: '进制位运算', group: 'security', keywords: 'hex bin oct dec bitwise 进制与位运算', icon: Binary, component: defineAsyncComponent(() => import('@/plugins/modules/base-bitwise.vue')) },
  { id: 'morse-lab', label: '摩斯电码', group: 'security', keywords: 'morse code 摩斯电码', icon: Radio, component: defineAsyncComponent(() => import('@/plugins/modules/morse-lab.vue')) },

  { id: 'curl-lab', label: 'cURL 解析', group: 'network', keywords: 'curl http fetch axios 解析器', icon: Globe, component: defineAsyncComponent(() => import('@/plugins/modules/curl-lab.vue')) },
  { id: 'cron-lab', label: 'Cron 状态码', group: 'network', keywords: 'cron http status 状态码', icon: Clock, component: defineAsyncComponent(() => import('@/plugins/modules/cron-lab.vue')) },
  { id: 'ip-subnet', label: '子网掩码', group: 'network', keywords: 'ip cidr subnet ipv4 网络与子网', icon: Network, component: defineAsyncComponent(() => import('@/plugins/modules/ip-subnet.vue')) },
  { id: 'linux-kit', label: 'Linux 工具', group: 'network', keywords: 'chmod linux command 工具箱', icon: Terminal, component: defineAsyncComponent(() => import('@/plugins/modules/linux-kit.vue')) },
  { id: 'bandwidth-calc', label: '带宽估算', group: 'network', keywords: 'bandwidth speed mbps 传输速度估算', icon: Gauge, component: defineAsyncComponent(() => import('@/plugins/modules/bandwidth-calc.vue')) },

  { id: 'text-studio', label: '文本工坊', group: 'text', keywords: 'text diff dedup sort count 文本工坊', icon: Type, component: defineAsyncComponent(() => import('@/plugins/modules/text-studio.vue')) },
  { id: 'case-studio', label: '命名转换', group: 'text', keywords: 'camel snake pascal kebab 命名风格转换', icon: CaseSensitive, component: defineAsyncComponent(() => import('@/plugins/modules/case-studio.vue')) },
  { id: 'data-viewer', label: '数据表格', group: 'text', keywords: 'csv json table viewer 数据表格工坊', icon: Table2, component: defineAsyncComponent(() => import('@/plugins/modules/data-viewer.vue')) },
  { id: 'table-builder', label: 'MD 表格', group: 'text', keywords: 'markdown table builder 表格', icon: Grid2x2, component: defineAsyncComponent(() => import('@/plugins/modules/table-builder.vue')) },
  { id: 'mock-data', label: 'Mock 生成', group: 'text', keywords: 'mock faker 测试数据生成', icon: FlaskConical, component: defineAsyncComponent(() => import('@/plugins/modules/mock-data.vue')) },
  { id: 'lorem-studio', label: '占位文本', group: 'text', keywords: 'lorem ipsum 占位文本工坊', icon: FileText, component: defineAsyncComponent(() => import('@/plugins/modules/lorem-studio.vue')) },
  { id: 'symbol-picker', label: '符号表情', group: 'text', keywords: 'emoji symbol unicode 符号与表情', icon: Smile, component: defineAsyncComponent(() => import('@/plugins/modules/symbol-picker.vue')) },
];

const STORAGE_KEY = 'zl_suite_tool_devtools';
const FAVS_KEY = 'zl_devtools_favs_v1';

const activeToolId = ref<string>('core');
const activeGroup = ref<GroupId>('all');
const searchQuery = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);
const rootEl = ref<HTMLElement | null>(null);

function loadFavs(): string[] {
  try {
    const raw = localStorage.getItem(FAVS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
    }
  } catch {}
  return ['core', 'json-diff', 'jwt-lab', 'crypto-vault'];
}

const favIds = ref<string[]>(loadFavs());

function applyIncomingToolId(raw: string | null | undefined) {
  if (raw && TOOLS.some((t) => t.id === raw)) {
    activeToolId.value = raw;
  } else {
    activeToolId.value = 'core';
  }
}

try {
  applyIncomingToolId(localStorage.getItem(STORAGE_KEY));
} catch {}

watch(activeToolId, (id) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
});

watch(
  favIds,
  (list) => {
    try {
      localStorage.setItem(FAVS_KEY, JSON.stringify(list));
    } catch {}
  },
  { deep: true }
);

const activeTool = computed(() => TOOLS.find((t) => t.id === activeToolId.value) || TOOLS[0]);
const isCurrentFav = computed(() => favIds.value.includes(activeToolId.value));

function toggleFav(id: string) {
  if (favIds.value.includes(id)) {
    favIds.value = favIds.value.filter((x) => x !== id);
  } else {
    favIds.value = [id, ...favIds.value];
  }
}

const visibleTools = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (q) {
    return TOOLS.filter(
      (t) =>
        t.label.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.keywords.toLowerCase().includes(q)
    );
  }
  if (activeGroup.value === 'fav') {
    return TOOLS.filter((t) => favIds.value.includes(t.id));
  }
  if (activeGroup.value === 'all') {
    return TOOLS;
  }
  return TOOLS.filter((t) => t.group === activeGroup.value);
});

function selectTool(id: string) {
  activeToolId.value = id;
}

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'devtools' || !detail.toolId) return;
  applyIncomingToolId(detail.toolId);
}

function handleKeydown(e: KeyboardEvent) {
  if (props.active === false) return;
  if (!rootEl.value || rootEl.value.offsetParent === null) return;
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const target = e.target as HTMLElement | null;
    const tag = (target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
    e.preventDefault();
    searchInputRef.value?.focus();
  }
}

onMounted(() => {
  window.addEventListener('zenlink:suite-select', handleSuiteSelect);
  window.addEventListener('keydown', handleKeydown);
});
onUnmounted(() => {
  window.removeEventListener('zenlink:suite-select', handleSuiteSelect);
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <div ref="rootEl" class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Unified Frosted-Glass Top Navigation + Search + Tool Strip -->
    <header
      class="px-4 sm:px-6 py-2.5 border-b flex flex-col gap-2 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <!-- Row 1: Category Group Pills + Search Input + Favorite Star -->
      <div class="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
        <div
          class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] overflow-x-auto scrollbar-none max-w-full shrink-0"
          role="tablist"
          aria-label="开发工具分类"
        >
          <button
            v-for="g in GROUPS"
            :key="g.id"
            type="button"
            role="tab"
            :aria-selected="activeGroup === g.id && !searchQuery"
            class="h-7 px-2.5 sm:px-3 rounded-full text-[11.5px] sm:text-xs inline-flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap shrink-0"
            :class="
              activeGroup === g.id && !searchQuery
                ? 'bg-background text-foreground font-semibold shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            "
            @click="activeGroup = g.id; searchQuery = ''"
          >
            <Star v-if="g.id === 'fav'" class="size-3" :class="activeGroup === 'fav' && !searchQuery ? 'text-amber-500 fill-amber-500' : ''" />
            <span>{{ g.label }}</span>
            <span v-if="g.id === 'fav'" class="text-[10px] font-mono opacity-70">{{ favIds.length }}</span>
          </button>
        </div>

        <div class="flex items-center gap-1.5 w-full sm:w-auto sm:min-w-[220px] sm:max-w-[280px]">
          <div class="relative flex-1 min-w-0">
            <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="text"
              placeholder="搜索工具... (/)"
              class="w-full h-7.5 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/30 select-text"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
              @click="searchQuery = ''"
            >
              <X class="size-2.5" />
            </button>
          </div>

          <button
            type="button"
            class="size-7.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            :title="isCurrentFav ? '取消收藏当前工具' : '收藏当前工具'"
            @click="toggleFav(activeToolId)"
          >
            <Star
              class="size-3.5 transition-colors"
              :class="isCurrentFav ? 'text-amber-500 fill-amber-500' : 'text-muted-foreground'"
            />
          </button>
        </div>
      </div>

      <!-- Row 2: Horizontal Scrollable Tool Chips -->
      <div class="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-0.5">
        <span v-if="visibleTools.length === 0" class="text-xs text-muted-foreground py-1">
          {{ activeGroup === 'fav' ? '暂无收藏工具，点击右上角星标添加常用工具' : '未找到匹配的开发工具' }}
        </span>
        <button
          v-for="tool in visibleTools"
          :key="tool.id"
          type="button"
          class="h-7 px-2.5 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer border"
          :class="
            activeToolId === tool.id
              ? 'bg-primary text-primary-foreground border-primary font-semibold shadow-xs'
              : 'bg-foreground/[0.035] hover:bg-foreground/[0.085] text-foreground/85 border-transparent'
          "
          @click="selectTool(tool.id)"
        >
          <component :is="tool.icon" class="size-3.5 shrink-0" />
          <span>{{ tool.label }}</span>
        </button>
      </div>
    </header>

    <main class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive :max="8">
        <component :is="activeTool.component" :key="activeTool.id" :active="props.active" />
      </KeepAlive>
    </main>
  </div>
</template>
