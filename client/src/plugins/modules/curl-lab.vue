<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Copy, Check, Sparkles, Code2, ListFilter } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

type TargetLang = 'fetch' | 'axios' | 'python';

const SAMPLE_CURL = `curl -X POST 'https://api.example.com/v1/notes?limit=20&sort=updated' \\
  -H 'Authorization: Bearer sk_demo_zenlink_12345' \\
  -H 'Content-Type: application/json' \\
  -d '{"title":"季度复盘","pinned":true}'`;

const rawCurl = ref(SAMPLE_CURL);
const targetLang = ref<TargetLang>('fetch');
const copied = ref(false);
const mobileSidebarOpen = ref(false);

function tokenizeShell(input: string): string[] {
  // Collapse backslash-newlines
  const cleaned = input.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let cur = '';
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < cleaned.length) {
        cur += cleaned[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

const parsed = computed(() => {
  const tokens = tokenizeShell(rawCurl.value);
  let method = '';
  let url = '';
  const headers: Array<{ key: string; value: string }> = [];
  let body = '';

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (i === 0 && t.toLowerCase() === 'curl') continue;
    if (t === '-X' || t === '--request') {
      method = (tokens[++i] || 'GET').toUpperCase();
    } else if (t === '-H' || t === '--header') {
      const h = tokens[++i] || '';
      const idx = h.indexOf(':');
      if (idx > 0) {
        headers.push({ key: h.slice(0, idx).trim(), value: h.slice(idx + 1).trim() });
      }
    } else if (t === '-d' || t === '--data' || t === '--data-raw' || t === '--data-binary') {
      body = tokens[++i] || '';
    } else if (t === '-u' || t === '--user') {
      const cred = tokens[++i] || '';
      try {
        headers.push({ key: 'Authorization', value: `Basic ${btoa(cred)}` });
      } catch {}
    } else if (t.startsWith('http://') || t.startsWith('https://')) {
      url = t;
    } else if (!t.startsWith('-') && !url && t.includes('.')) {
      url = `https://${t}`;
    }
  }

  if (!method) method = body ? 'POST' : 'GET';

  const queryParams: Array<{ key: string; value: string }> = [];
  let baseUrl = url;
  if (url) {
    try {
      const u = new URL(url);
      u.searchParams.forEach((v, k) => queryParams.push({ key: k, value: v }));
      baseUrl = `${u.origin}${u.pathname}`;
    } catch {}
  }

  let prettyBody = body;
  let isJsonBody = false;
  if (body) {
    try {
      prettyBody = JSON.stringify(JSON.parse(body), null, 2);
      isJsonBody = true;
    } catch {}
  }

  return { method, url, baseUrl, queryParams, headers, body, prettyBody, isJsonBody };
});

const generatedCode = computed(() => {
  const p = parsed.value;
  if (!p.url) return '// 请在上方粘贴有效的 cURL 命令（需包含 URL）';

  const headerObj: Record<string, string> = {};
  for (const h of p.headers) headerObj[h.key] = h.value;

  if (targetLang.value === 'fetch') {
    const opts: string[] = [`  method: '${p.method}',`];
    if (p.headers.length > 0) {
      opts.push(`  headers: ${JSON.stringify(headerObj, null, 4).replace(/\n/g, '\n  ')},`);
    }
    if (p.body) {
      opts.push(p.isJsonBody ? `  body: JSON.stringify(${p.prettyBody.replace(/\n/g, '\n  ')}),` : `  body: ${JSON.stringify(p.body)},`);
    }
    return `const response = await fetch(${JSON.stringify(p.url)}, {\n${opts.join('\n')}\n});\nconst data = await response.json();\nconsole.log(data);`;
  }

  if (targetLang.value === 'axios') {
    const lines: string[] = [
      `const { data } = await axios({`,
      `  method: '${p.method.toLowerCase()}',`,
      `  url: ${JSON.stringify(p.url)},`,
    ];
    if (p.headers.length > 0) {
      lines.push(`  headers: ${JSON.stringify(headerObj, null, 4).replace(/\n/g, '\n  ')},`);
    }
    if (p.body) {
      lines.push(p.isJsonBody ? `  data: ${p.prettyBody.replace(/\n/g, '\n  ')},` : `  data: ${JSON.stringify(p.body)},`);
    }
    lines.push(`});\nconsole.log(data);`);
    return lines.join('\n');
  }

  // Python requests
  const pyLines: string[] = ['import requests', ''];
  if (p.headers.length > 0) {
    pyLines.push(`headers = ${JSON.stringify(headerObj, null, 4)}`);
  }
  if (p.body) {
    pyLines.push(p.isJsonBody ? `payload = ${p.prettyBody.replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None')}` : `payload = ${JSON.stringify(p.body)}`);
  }
  const args = [JSON.stringify(p.url)];
  if (p.headers.length > 0) args.push('headers=headers');
  if (p.body) args.push(p.isJsonBody ? 'json=payload' : 'data=payload');
  pyLines.push(`resp = requests.${p.method.toLowerCase()}(${args.join(', ')})`);
  pyLines.push('print(resp.status_code, resp.text)');
  return pyLines.join('\n');
});

async function copyCode() {
  try {
    await navigator.clipboard.writeText(generatedCode.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1400);
    toast.success('已复制生成代码');
  } catch {
    toast.error('复制失败');
  }
}

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>('zenWindowMobileSidebar', null);
function syncMobileSidebar() {
  if (props.active === false) return;
  windowMobileSidebar?.register(() => {
    mobileSidebarOpen.value = !mobileSidebarOpen.value;
  });
}
watch(() => props.active, (val) => {
  if (val !== false) syncMobileSidebar();
});
onMounted(syncMobileSidebar);
onUnmounted(() => {
  if (props.active !== false) windowMobileSidebar?.register(null);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="mobileSidebarOpen = false"
    />

    <!-- Left Sidebar: Target Language & Structured Summary -->
    <aside
      class="w-60 border-r flex-col shrink-0 overflow-y-auto z-20 p-3 space-y-4"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="space-y-1">
        <div class="text-[11px] font-semibold text-muted-foreground px-2 mb-1.5 flex items-center gap-1.5">
          <Code2 class="size-3.5" />
          <span>目标语言</span>
        </div>
        <button
          v-for="opt in [
            { id: 'fetch' as TargetLang, label: 'JavaScript Fetch' },
            { id: 'axios' as TargetLang, label: 'Axios (JS/TS)' },
            { id: 'python' as TargetLang, label: 'Python Requests' },
          ]"
          :key="opt.id"
          type="button"
          class="w-full text-left px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer"
          :class="targetLang === opt.id ? 'bg-primary text-primary-foreground shadow-sm' : 'text-foreground/80 hover:bg-foreground/[0.06]'"
          @click="targetLang = opt.id; mobileSidebarOpen = false"
        >
          {{ opt.label }}
        </button>
      </div>

      <div class="border-t pt-3 space-y-2.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="text-[11px] font-semibold text-muted-foreground px-1 flex items-center gap-1.5">
          <ListFilter class="size-3.5" />
          <span>解析摘要</span>
        </div>
        <div class="rounded-xl bg-foreground/[0.05] p-2.5 space-y-1.5 text-[11px]">
          <div class="flex items-center justify-between">
            <span class="text-muted-foreground">方法</span>
            <span class="font-mono font-bold text-sky-500">{{ parsed.method }}</span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-muted-foreground">Headers</span>
            <span class="font-mono text-foreground">{{ parsed.headers.length }} 项</span>
          </div>
          <div class="flex items-center justify-between">
            <span class="text-muted-foreground">Query 参数</span>
            <span class="font-mono text-foreground">{{ parsed.queryParams.length }} 项</span>
          </div>
        </div>
        <button
          type="button"
          class="w-full h-8 rounded-xl bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          @click="rawCurl = SAMPLE_CURL"
        >
          <Sparkles class="size-3.5 text-sky-500" />
          <span>载入示例 cURL</span>
        </button>
      </div>
    </aside>

    <!-- Main Stage -->
    <section class="flex-1 min-w-0 flex flex-col p-5 gap-4 overflow-y-auto">
      <div class="space-y-1.5">
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold text-foreground">输入 cURL 命令</span>
          <span class="text-[11px] text-muted-foreground">纯本地离线解析，不发送任何网络请求</span>
        </div>
        <textarea
          v-model="rawCurl"
          rows="4"
          placeholder="粘贴 curl -X POST https://... 命令"
          class="w-full rounded-2xl border bg-card/85 p-3.5 font-mono text-xs leading-relaxed text-foreground outline-none resize-y"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        />
      </div>

      <!-- Structured Headers & Query Pills -->
      <div v-if="parsed.headers.length > 0 || parsed.queryParams.length > 0" class="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div v-if="parsed.headers.length > 0" class="rounded-2xl border bg-card/75 p-3.5 space-y-1.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="text-[11px] font-semibold text-muted-foreground">请求头 Headers</div>
          <div v-for="(h, i) in parsed.headers" :key="i" class="text-xs font-mono flex gap-2 break-all">
            <span class="text-sky-500 shrink-0">{{ h.key }}:</span>
            <span class="text-foreground/85">{{ h.value }}</span>
          </div>
        </div>
        <div v-if="parsed.queryParams.length > 0" class="rounded-2xl border bg-card/75 p-3.5 space-y-1.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="text-[11px] font-semibold text-muted-foreground">查询参数 Query</div>
          <div v-for="(q, i) in parsed.queryParams" :key="i" class="text-xs font-mono flex gap-2 break-all">
            <span class="text-emerald-500 shrink-0">{{ q.key }} =</span>
            <span class="text-foreground/85">{{ q.value }}</span>
          </div>
        </div>
      </div>

      <!-- Generated Code Output -->
      <div class="flex-1 min-h-[180px] flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="px-4 py-2.5 border-b flex items-center justify-between" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <span class="text-xs font-semibold text-foreground">生成代码 ({{ targetLang }})</span>
          <button
            type="button"
            class="h-7 px-2.5 rounded-full bg-primary text-primary-foreground text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:opacity-90 active:scale-95 transition-all"
            @click="copyCode"
          >
            <Check v-if="copied" class="size-3" />
            <Copy v-else class="size-3" />
            <span>{{ copied ? '已复制' : '复制代码' }}</span>
          </button>
        </div>
        <pre class="flex-1 p-4 font-mono text-xs leading-relaxed text-foreground/90 overflow-auto m-0 whitespace-pre-wrap break-all">{{ generatedCode }}</pre>
      </div>
    </section>
  </div>
</template>
