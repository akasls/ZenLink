<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import {
  systemLogsApi,
  type SystemLogCategory,
  type SystemLogLevel,
  type SystemLogEntry,
} from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Bell,
  Activity,
  ShieldCheck,
  RefreshCw,
  Trash2,
  Search,
  Copy,
  Loader2,
  ScrollText,
  X,
} from 'lucide-vue-next';

const category = ref<SystemLogCategory>('push');
const level = ref<'all' | SystemLogLevel>('all');
const searchQuery = ref('');
const loading = ref(false);
const clearing = ref(false);
const logs = ref<SystemLogEntry[]>([]);
const counts = ref({ push: 0, runtime: 0, security: 0 });

const CATEGORY_TABS: Array<{ key: SystemLogCategory; label: string; desc: string; icon: any }> = [
  { key: 'push', label: '推送日志', desc: 'Telegram / Bark 通知、待办提醒、登录审批与告警推送结果', icon: Bell },
  { key: 'runtime', label: '运行日志', desc: '服务启动、定时提醒巡检、后台磁盘清理与 AI 分析异常记录', icon: Activity },
  { key: 'security', label: '安全日志', desc: '登录验证、2FA/Passkey/TG 审批、设备会话与敏感配置审计', icon: ShieldCheck },
];

const LEVEL_OPTIONS: Array<{ key: 'all' | SystemLogLevel; label: string }> = [
  { key: 'all', label: '全部级别' },
  { key: 'info', label: '正常' },
  { key: 'warn', label: '警告' },
  { key: 'error', label: '错误' },
];

function formatTime(raw: string): string {
  if (!raw) return '-';
  // SQLite datetime('now') 为 UTC "YYYY-MM-DD HH:MM:SS"，转为本地时间显示
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function getLevelMeta(lv: SystemLogLevel) {
  if (lv === 'error') {
    return { label: '错误', cls: 'border-destructive/40 text-destructive bg-destructive/10' };
  }
  if (lv === 'warn') {
    return { label: '警告', cls: 'border-amber-500/40 text-amber-600 dark:text-amber-400 bg-amber-500/10' };
  }
  return { label: '正常', cls: 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10' };
}

async function loadLogs(silent = false) {
  loading.value = true;
  try {
    const { data } = await systemLogsApi.list({
      category: category.value,
      level: level.value,
      q: searchQuery.value.trim(),
      limit: 150,
    });
    logs.value = data.logs || [];
    if (data.counts) counts.value = data.counts;
  } catch (err: any) {
    if (!silent) toast.error(err?.response?.data?.error || '加载系统日志失败');
  } finally {
    loading.value = false;
  }
}

async function handleClearCurrent() {
  const curTab = CATEGORY_TABS.find((t) => t.key === category.value);
  try {
    await confirmBox(`确定清空全部「${curTab?.label || '当前'}」记录吗？此操作不可恢复。`, '清空日志', {
      confirmText: '确认清空',
      danger: true,
    });
  } catch {
    return;
  }
  clearing.value = true;
  try {
    await systemLogsApi.clear(category.value);
    toast.success(`已清空${curTab?.label || '当前日志'}`);
    await loadLogs(true);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '清空日志失败');
  } finally {
    clearing.value = false;
  }
}

async function copyLogDetail(item: SystemLogEntry) {
  const lines = [
    `[${formatTime(item.created_at)}] [${item.category.toUpperCase()}/${item.level.toUpperCase()}] ${item.title}`,
    item.action ? `Action: ${item.action}` : '',
    item.actor ? `Actor: ${item.actor}` : '',
    item.ip_address ? `IP: ${item.ip_address}` : '',
    item.device_name ? `Device: ${item.device_name}` : '',
    item.detail ? `Detail: ${item.detail}` : '',
  ].filter(Boolean);
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    toast.success('已复制日志详情');
  } catch {
    toast.error('复制失败');
  }
}

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(searchQuery, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadLogs(true), 220);
});

watch([category, level], () => {
  loadLogs(true);
});

onMounted(() => loadLogs());
</script>

<template>
  <div class="space-y-4">
    <!-- 三大日志类别切换 -->
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
      <button
        v-for="tab in CATEGORY_TABS"
        :key="tab.key"
        type="button"
        class="rounded-xl border p-3 text-left transition-all active:scale-[0.99] cursor-pointer flex items-start justify-between gap-2"
        :class="
          category === tab.key
            ? 'border-primary ring-1 ring-primary/20 bg-primary/[0.06] shadow-sm'
            : 'border-border bg-card hover:border-foreground/30'
        "
        @click="category = tab.key"
      >
        <div class="min-w-0 space-y-1">
          <div class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <component :is="tab.icon" class="size-3.5 shrink-0" />
            <span>{{ tab.label }}</span>
          </div>
          <p class="text-[0.6875rem] text-muted-foreground leading-snug m-0 line-clamp-2">{{ tab.desc }}</p>
        </div>
        <span class="text-[0.6875rem] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground shrink-0">
          {{ counts[tab.key] }}
        </span>
      </button>
    </div>

    <!-- 过滤工具条 -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div class="flex items-center gap-1.5 flex-wrap">
        <button
          v-for="opt in LEVEL_OPTIONS"
          :key="opt.key"
          type="button"
          class="h-7 px-3 rounded-full text-xs font-medium border transition-all active:scale-95 cursor-pointer"
          :class="
            level === opt.key
              ? 'bg-primary text-primary-foreground border-primary shadow-xs'
              : 'bg-background text-muted-foreground border-border hover:text-foreground'
          "
          @click="level = opt.key"
        >
          {{ opt.label }}
        </button>
      </div>

      <div class="flex items-center gap-2">
        <div class="relative flex-1 sm:w-56">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            v-model="searchQuery"
            aria-label="搜索日志"
            placeholder="搜索日志关键词 / IP / 错误..."
            class="h-8 pl-8 pr-7 text-xs"
            @keydown.esc.stop="searchQuery ? (searchQuery = '') : ($event.target as HTMLInputElement).blur()"
          />
          <button
            v-if="searchQuery"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <Button
          variant="outline"
          size="icon"
          aria-label="刷新日志"
          class="size-8 shrink-0 active:scale-95 transition-all cursor-pointer"
          title="刷新日志"
          :disabled="loading"
          @click="loadLogs()"
        >
          <Loader2 v-if="loading" class="size-3.5 animate-spin" />
          <RefreshCw v-else class="size-3.5" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label="清空当前分类日志"
          class="size-8 shrink-0 text-muted-foreground hover:text-destructive active:scale-95 transition-all cursor-pointer"
          title="清空当前分类日志"
          :disabled="clearing || logs.length === 0"
          @click="handleClearCurrent"
        >
          <Trash2 class="size-3.5" />
        </Button>
      </div>
    </div>

    <!-- 日志列表 -->
    <div class="rounded-xl border border-border bg-card overflow-hidden">
      <div v-if="loading && logs.length === 0" class="py-16 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="size-5 animate-spin mb-2" />
        <span class="text-xs">正在加载日志...</span>
      </div>

      <div v-else-if="logs.length === 0" class="py-16 flex flex-col items-center justify-center text-center text-muted-foreground px-4 gap-2.5">
        <ScrollText class="size-8 stroke-[1.5] text-muted-foreground/50" />
        <div>
          <p class="text-xs font-medium text-foreground/80 m-0 mb-1">暂无匹配的日志记录</p>
          <p class="text-[0.6875rem] text-muted-foreground m-0">
            系统会自动保留每类最近 300 条推送/运行日志及最近 200 条安全审计日志
          </p>
        </div>
        <Button
          v-if="searchQuery.trim() || level !== 'all'"
          size="sm"
          variant="outline"
          class="h-7 px-3 text-xs cursor-pointer"
          @click="searchQuery = ''; level = 'all'"
        >
          清空筛选
        </Button>
      </div>

      <div v-else class="divide-y divide-border/70">
        <div
          v-for="item in logs"
          :key="`${item.category}-${item.id}`"
          class="px-3.5 py-3 hover:bg-muted/25 transition-colors space-y-1.5"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2 flex-wrap min-w-0">
              <Badge
                variant="outline"
                class="text-[0.625rem] px-1.5 py-0 font-medium shrink-0"
                :class="getLevelMeta(item.level).cls"
              >
                {{ getLevelMeta(item.level).label }}
              </Badge>
              <span class="text-xs font-medium text-foreground break-all">{{ item.title || item.action }}</span>
              <span
                v-if="item.action"
                class="text-[0.625rem] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
              >
                {{ item.action }}
              </span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-[0.6875rem] font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                {{ formatTime(item.created_at) }}
              </span>
              <Button
                variant="ghost"
                size="icon"
                class="size-6 text-muted-foreground hover:text-foreground cursor-pointer"
                title="复制日志详情"
                @click="copyLogDetail(item)"
              >
                <Copy class="size-3" />
              </Button>
            </div>
          </div>

          <div
            v-if="item.detail"
            class="text-[0.71875rem] text-muted-foreground leading-relaxed break-all whitespace-pre-wrap rounded-md bg-muted/35 px-2.5 py-1.5 font-mono"
          >
            {{ item.detail }}
          </div>

          <div
            v-if="item.category === 'security' && (item.ip_address || item.device_name || item.actor)"
            class="flex items-center gap-3 flex-wrap text-[0.6875rem] text-muted-foreground/80"
          >
            <span v-if="item.actor">账号: {{ item.actor }}</span>
            <span v-if="item.ip_address" class="font-mono">IP: {{ item.ip_address }}</span>
            <span v-if="item.device_name">设备: {{ item.device_name }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
