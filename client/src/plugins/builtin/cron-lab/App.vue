<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Timer, Globe, Copy, Search } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'cron' | 'http'>('cron');
const mobileSidebarOpen = ref(false);

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

async function copyText(val: string) {
  try {
    await navigator.clipboard.writeText(val);
    toast.success(`已复制 ${val}`);
  } catch {
    toast.error('复制失败');
  }
}

// 1. Cron Parser & Next Runs
const cronExpr = ref('0 9 * * 1-5');
const CRON_PRESETS = [
  { label: '每 5 分钟', expr: '*/5 * * * *' },
  { label: '每小时整点', expr: '0 * * * *' },
  { label: '每天 08:30', expr: '30 8 * * *' },
  { label: '工作日 09:00', expr: '0 9 * * 1-5' },
  { label: '每周一 09:00', expr: '0 9 * * 1' },
  { label: '每月 1 号零点', expr: '0 0 1 * *' },
];

function parseField(field: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  const parts = field.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) return null;
    const [rangePart, stepPart] = trimmed.split('/');
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) return null;

    if (rangePart === '*') {
      for (let v = min; v <= max; v += step) out.add(v);
    } else if (rangePart.includes('-')) {
      const [sStr, eStr] = rangePart.split('-');
      const s = Number(sStr);
      const e = Number(eStr);
      if (!Number.isInteger(s) || !Number.isInteger(e) || s < min || e > max || s > e) return null;
      for (let v = s; v <= e; v += step) out.add(v);
    } else {
      const v = Number(rangePart);
      if (!Number.isInteger(v) || v < min || v > max) return null;
      out.add(v);
    }
  }
  return out.size > 0 ? out : null;
}

const cronAnalysis = computed(() => {
  const fields = cronExpr.value.trim().split(/\s+/);
  if (fields.length !== 5) {
    return { valid: false, error: '标准 5 位 Cron 格式：分 时 日 月 周', runs: [] as string[], summary: '' };
  }
  const mins = parseField(fields[0], 0, 59);
  const hours = parseField(fields[1], 0, 23);
  const doms = parseField(fields[2], 1, 31);
  const months = parseField(fields[3], 1, 12);
  const dows = parseField(fields[4], 0, 7);
  if (!mins || !hours || !doms || !months || !dows) {
    return { valid: false, error: '字段范围越界或格式不合法', runs: [] as string[], summary: '' };
  }
  if (dows.has(7)) dows.add(0);

  const runs: string[] = [];
  const cursor = new Date();
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  let guard = 0;
  while (runs.length < 8 && guard < 250000) {
    guard++;
    if (
      months.has(cursor.getMonth() + 1) &&
      doms.has(cursor.getDate()) &&
      dows.has(cursor.getDay()) &&
      hours.has(cursor.getHours()) &&
      mins.has(cursor.getMinutes())
    ) {
      runs.push(
        cursor.toLocaleString('zh-CN', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          weekday: 'short',
          hour12: false,
        })
      );
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }

  return {
    valid: true,
    error: '',
    runs,
    summary: `分[${fields[0]}] · 时[${fields[1]}] · 日[${fields[2]}] · 月[${fields[3]}] · 周[${fields[4]}]`,
  };
});

// 2. HTTP Status Reference
const httpQuery = ref('');
const HTTP_CODES = [
  { code: 200, text: 'OK', desc: '请求成功，返回预期数据', group: '2xx' },
  { code: 201, text: 'Created', desc: '资源创建成功（常见于 POST）', group: '2xx' },
  { code: 204, text: 'No Content', desc: '处理成功但无响应体（常见于 DELETE）', group: '2xx' },
  { code: 301, text: 'Moved Permanently', desc: '资源已永久重定向到新 URL', group: '3xx' },
  { code: 302, text: 'Found', desc: '临时重定向', group: '3xx' },
  { code: 304, text: 'Not Modified', desc: '协商缓存命中，客户端可直接使用缓存', group: '3xx' },
  { code: 400, text: 'Bad Request', desc: '请求参数格式错误或语法无效', group: '4xx' },
  { code: 401, text: 'Unauthorized', desc: '未登录或身份认证凭据无效/过期', group: '4xx' },
  { code: 403, text: 'Forbidden', desc: '已认证但无权限访问目标资源', group: '4xx' },
  { code: 404, text: 'Not Found', desc: '请求的资源或路由不存在', group: '4xx' },
  { code: 405, text: 'Method Not Allowed', desc: 'HTTP 方法不被当前接口允许', group: '4xx' },
  { code: 409, text: 'Conflict', desc: '资源状态冲突（如唯一键重复）', group: '4xx' },
  { code: 413, text: 'Payload Too Large', desc: '请求体超出服务端限制大小', group: '4xx' },
  { code: 429, text: 'Too Many Requests', desc: '触发频率限制，请稍后重试', group: '4xx' },
  { code: 500, text: 'Internal Server Error', desc: '服务端内部未捕获异常', group: '5xx' },
  { code: 502, text: 'Bad Gateway', desc: '网关或上游反向代理返回无效响应', group: '5xx' },
  { code: 503, text: 'Service Unavailable', desc: '服务过载或维护中暂时不可用', group: '5xx' },
  { code: 504, text: 'Gateway Timeout', desc: '上游服务响应超时', group: '5xx' },
];

const filteredHttp = computed(() => {
  const q = httpQuery.value.trim().toLowerCase();
  if (!q) return HTTP_CODES;
  return HTTP_CODES.filter(
    (item) =>
      String(item.code).includes(q) ||
      item.text.toLowerCase().includes(q) ||
      item.desc.toLowerCase().includes(q)
  );
});
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'cron' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'cron'; mobileSidebarOpen = false"
        >
          <Timer class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">Cron 表达式</div>
            <div class="text-[10.5px] opacity-70 truncate">解析与未来触发推算</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'http' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'http'; mobileSidebarOpen = false"
        >
          <Globe class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">HTTP 状态码</div>
            <div class="text-[10.5px] opacity-70 truncate">常用 2xx–5xx 速查</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- Cron -->
      <div v-if="activeTab === 'cron'" class="max-w-2xl mx-auto space-y-5">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-lg font-semibold">Cron 表达式解析器</h2>
            <p class="text-xs text-muted-foreground mt-0.5">输入标准 5 位表达式，即时预览未来 8 次触发时间</p>
          </div>
          <button
            type="button"
            class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            @click="copyText(cronExpr)"
          >
            <Copy class="size-3.5" />复制
          </button>
        </div>

        <input
          v-model="cronExpr"
          type="text"
          placeholder="* * * * *"
          class="w-full h-12 px-4 rounded-2xl bg-muted/40 border border-border/60 font-mono text-lg font-bold tracking-widest text-center outline-none"
        />

        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="p in CRON_PRESETS"
            :key="p.expr"
            type="button"
            class="h-7 px-3 rounded-full bg-muted/60 hover:bg-muted text-xs font-medium cursor-pointer transition-colors"
            @click="cronExpr = p.expr"
          >
            {{ p.label }}
          </button>
        </div>

        <div v-if="!cronAnalysis.valid" class="p-3.5 rounded-2xl bg-rose-500/10 text-rose-500 text-xs">
          {{ cronAnalysis.error }}
        </div>

        <div v-else class="rounded-2xl p-4 bg-muted/35 border border-border/50 space-y-3">
          <div class="text-xs font-mono text-muted-foreground">{{ cronAnalysis.summary }}</div>
          <div class="text-xs font-semibold">未来 8 次触发时间</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div
              v-for="(run, i) in cronAnalysis.runs"
              :key="i"
              class="px-3 py-2 rounded-xl bg-background/70 border border-border/40 font-mono text-xs tabular-nums"
            >
              {{ i + 1 }}. {{ run }}
            </div>
          </div>
        </div>
      </div>

      <!-- HTTP Status -->
      <div v-else class="max-w-3xl mx-auto space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-lg font-semibold">HTTP 状态码速查表</h2>
          <div class="relative w-56">
            <Search class="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              v-model="httpQuery"
              type="text"
              placeholder="搜索状态码或说明..."
              class="w-full h-8 pl-8 pr-3 rounded-full bg-muted/55 text-xs outline-none"
            />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div
            v-for="item in filteredHttp"
            :key="item.code"
            class="rounded-2xl p-3.5 bg-muted/30 border border-border/50 flex items-start gap-3"
          >
            <span
              class="px-2 py-1 rounded-lg font-mono text-xs font-bold shrink-0"
              :class="
                item.group === '2xx'
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : item.group === '3xx'
                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                    : item.group === '4xx'
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
              "
            >
              {{ item.code }}
            </span>
            <div class="min-w-0">
              <div class="text-xs font-semibold">{{ item.text }}</div>
              <div class="text-[11px] text-muted-foreground mt-0.5">{{ item.desc }}</div>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
