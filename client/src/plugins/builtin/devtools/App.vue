<script setup lang="ts">
import { ref, computed, watch, nextTick, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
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
  ChevronDown,
  LayoutGrid,
} from 'lucide-vue-next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

type GroupId = 'encode' | 'security' | 'network' | 'text';

interface DevToolDef {
  id: string;
  label: string;
  group: GroupId;
  keywords: string;
  icon: any;
  component: any;
}

const GROUP_META: Array<{ id: GroupId; label: string }> = [
  { id: 'encode', label: '编解码与格式' },
  { id: 'security', label: '安全与运算' },
  { id: 'network', label: '网络与运维' },
  { id: 'text', label: '文本与数据' },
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
const switcherOpen = ref(false);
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

watch(switcherOpen, (open) => {
  if (open) {
    nextTick(() => searchInputRef.value?.focus());
  } else {
    searchQuery.value = '';
  }
});

const activeTool = computed(() => TOOLS.find((t) => t.id === activeToolId.value) || TOOLS[0]);
const activeGroupLabel = computed(() => GROUP_META.find((g) => g.id === activeTool.value.group)?.label || '');
const isCurrentFav = computed(() => favIds.value.includes(activeToolId.value));

const quickFavTools = computed(() =>
  favIds.value
    .map((id) => TOOLS.find((t) => t.id === id))
    .filter((t): t is DevToolDef => Boolean(t))
    .slice(0, 5)
);

const filteredGroupedTools = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return GROUP_META.map((g) => ({
    ...g,
    items: TOOLS.filter((t) => {
      if (t.group !== g.id) return false;
      if (!q) return true;
      return (
        t.label.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.keywords.toLowerCase().includes(q)
      );
    }),
  })).filter((g) => g.items.length > 0);
});

function toggleFav(id: string) {
  if (favIds.value.includes(id)) {
    favIds.value = favIds.value.filter((x) => x !== id);
  } else {
    favIds.value = [id, ...favIds.value];
  }
}

function selectTool(id: string) {
  activeToolId.value = id;
  switcherOpen.value = false;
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
    switcherOpen.value = true;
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
    <!-- Single Ultra-Clean Frosted Top Bar (Zero Multi-Row Stacked Tabs!) -->
    <header
      class="px-4 sm:px-6 h-11 border-b flex items-center justify-between gap-2.5 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <!-- Left: All-in-One Categorized Tool Switcher Popover -->
      <div class="flex items-center gap-2 min-w-0">
        <Popover v-model:open="switcherOpen">
          <PopoverTrigger as-child>
            <button
              type="button"
              class="h-8 pl-2.5 pr-3 rounded-full bg-background/90 hover:bg-background border shadow-xs inline-flex items-center gap-2 text-xs font-semibold text-foreground cursor-pointer transition-all shrink-0 max-w-[230px]"
              :style="{ borderColor: 'var(--zen-glass-border)' }"
              aria-label="切换开发工具"
            >
              <component :is="activeTool.icon" class="size-3.5 text-primary shrink-0" />
              <span class="truncate">{{ activeTool.label }}</span>
              <span class="hidden sm:inline text-[10.5px] font-normal text-muted-foreground/80">
                · {{ activeGroupLabel }}
              </span>
              <ChevronDown class="size-3.5 text-muted-foreground shrink-0 ml-0.5" />
            </button>
          </PopoverTrigger>

          <PopoverContent
            align="start"
            :side-offset="8"
            class="w-[min(92vw,640px)] p-3.5 rounded-2xl shadow-xl border"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <!-- Search Input -->
            <div class="relative mb-3">
              <Search class="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref="searchInputRef"
                v-model="searchQuery"
                type="text"
                placeholder="输入关键词快速定位工具（如 json / jwt / cron / sql）..."
                class="w-full h-9 pl-9 pr-8 rounded-xl bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/30 select-text"
              />
              <button
                v-if="searchQuery"
                type="button"
                class="absolute right-2.5 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                @click="searchQuery = ''"
              >
                <X class="size-2.5" />
              </button>
            </div>

            <!-- Categorized Tool Directory Grid -->
            <div class="max-h-[60vh] overflow-y-auto scrollbar-none space-y-3.5 pr-0.5">
              <!-- Pinned Favorites Row (when not searching) -->
              <div v-if="!searchQuery && quickFavTools.length > 0" class="space-y-1.5">
                <div class="text-[10.5px] font-semibold text-muted-foreground flex items-center gap-1 px-1">
                  <Star class="size-3 text-amber-500 fill-amber-500" />
                  <span>常用收藏</span>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  <button
                    v-for="tool in quickFavTools"
                    :key="`fav-${tool.id}`"
                    type="button"
                    class="h-7.5 px-2.5 rounded-xl text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer"
                    :class="
                      activeToolId === tool.id
                        ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                        : 'bg-foreground/[0.05] hover:bg-foreground/[0.1] text-foreground'
                    "
                    @click="selectTool(tool.id)"
                  >
                    <component :is="tool.icon" class="size-3.5 shrink-0" />
                    <span>{{ tool.label }}</span>
                  </button>
                </div>
              </div>

              <!-- 4 Grouped Sections -->
              <div v-if="filteredGroupedTools.length === 0" class="py-8 text-center text-xs text-muted-foreground">
                未找到匹配的开发工具
              </div>
              <div v-else class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5">
                <div v-for="group in filteredGroupedTools" :key="group.id" class="space-y-1.5">
                  <div class="text-[10.5px] font-semibold text-muted-foreground px-1">
                    {{ group.label }}
                  </div>
                  <div class="space-y-1">
                    <div
                      v-for="tool in group.items"
                      :key="tool.id"
                      class="group flex items-center gap-1 rounded-xl transition-colors"
                      :class="
                        activeToolId === tool.id
                          ? 'bg-primary/12 text-primary font-semibold'
                          : 'hover:bg-foreground/[0.06] text-foreground/85'
                      "
                    >
                      <button
                        type="button"
                        class="flex-1 min-w-0 h-8 px-2.5 flex items-center gap-2 text-xs text-left cursor-pointer"
                        @click="selectTool(tool.id)"
                      >
                        <component :is="tool.icon" class="size-3.5 shrink-0 opacity-85" />
                        <span class="truncate">{{ tool.label }}</span>
                      </button>
                      <button
                        type="button"
                        class="size-7 rounded-lg flex items-center justify-center shrink-0 cursor-pointer opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        :class="favIds.includes(tool.id) ? '!opacity-100 text-amber-500' : 'text-muted-foreground hover:text-foreground'"
                        :title="favIds.includes(tool.id) ? '取消收藏' : '加入常用'"
                        @click.stop="toggleFav(tool.id)"
                      >
                        <Star class="size-3" :class="favIds.includes(tool.id) ? 'fill-amber-500' : ''" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </PopoverContent>
        </Popover>

        <!-- Wide-Screen Inline Pinned Quick-Switch (Same Single Row!) -->
        <div class="hidden xl:flex items-center gap-1 pl-2 border-l min-w-0 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <button
            v-for="tool in quickFavTools"
            :key="`bar-${tool.id}`"
            type="button"
            class="h-7 px-2.5 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer"
            :class="
              activeToolId === tool.id
                ? 'bg-foreground/[0.09] text-foreground font-semibold'
                : 'text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05]'
            "
            @click="selectTool(tool.id)"
          >
            <component :is="tool.icon" class="size-3 shrink-0" />
            <span>{{ tool.label }}</span>
          </button>
        </div>
      </div>

      <!-- Right: Quick Search Trigger + Star Favorite -->
      <div class="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          class="h-7.5 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-2 cursor-pointer transition-colors"
          title="打开全部 21 款工具目录 (/)"
          @click="switcherOpen = true"
        >
          <LayoutGrid class="size-3.5 shrink-0" />
          <span class="hidden sm:inline">全部工具</span>
          <kbd class="hidden md:inline-flex items-center justify-center min-w-4 px-1.5 h-4 rounded-full bg-foreground/[0.12] border border-foreground/[0.12] text-[10px] font-mono text-foreground/85">/</kbd>
        </button>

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
    </header>

    <main class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive :max="8">
        <component :is="activeTool.component" :key="activeTool.id" :active="props.active" />
      </KeepAlive>
    </main>
  </div>
</template>
