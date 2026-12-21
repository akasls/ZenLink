<script setup lang="ts">
import { ref, computed, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import {
  Braces,
  Binary,
  Link2,
  Clock,
  KeyRound,
  Regex,
  Palette,
  Copy,
  RefreshCw,
} from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

type ToolId = 'json' | 'base64' | 'url' | 'timestamp' | 'generator' | 'regex' | 'color';

const TOOLS: Array<{ id: ToolId; name: string; desc: string; icon: any }> = [
  { id: 'json', name: 'JSON 格式化', desc: '格式化、压缩、校验', icon: Braces },
  { id: 'base64', name: 'Base64 编解码', desc: '完整 UTF-8 互转', icon: Binary },
  { id: 'url', name: 'URL 编解码', desc: 'URI 组件编码与还原', icon: Link2 },
  { id: 'timestamp', name: '时间戳转换', desc: 'Unix 秒/毫秒 ↔ 日期', icon: Clock },
  { id: 'generator', name: 'UUID 与强密码', desc: '安全随机凭据生成', icon: KeyRound },
  { id: 'regex', name: '正则测试', desc: '实时匹配与分组提取', icon: Regex },
  { id: 'color', name: '色值转换', desc: 'HEX / RGB / HSL 互转', icon: Palette },
];

const props = defineProps<{ active?: boolean }>();

function consumeInitialTab(): ToolId {
  try {
    const pending = sessionStorage.getItem('zl_devtools_core_tab') as ToolId | null;
    if (pending && TOOLS.some((t) => t.id === pending)) {
      sessionStorage.removeItem('zl_devtools_core_tab');
      return pending;
    }
  } catch {}
  return 'json';
}

const isKeptActive = ref(true);
onActivated(() => { isKeptActive.value = true; });
onDeactivated(() => { isKeptActive.value = false; });
const activeTool = ref<ToolId>(consumeInitialTab());
const { now } = useClockTick(
  computed(() => props.active !== false && isKeptActive.value && activeTool.value === 'timestamp')
);

function handleCoreTabEvent(e: Event) {
  const tab = (e as CustomEvent<{ tab?: ToolId }>).detail?.tab;
  if (tab && TOOLS.some((t) => t.id === tab)) {
    activeTool.value = tab;
    try {
      sessionStorage.removeItem('zl_devtools_core_tab');
    } catch {}
  }
}

onMounted(() => {
  const pending = consumeInitialTab();
  if (pending !== 'json') activeTool.value = pending;
  window.addEventListener('zenlink:devtools-core-tab', handleCoreTabEvent);
});
onUnmounted(() => window.removeEventListener('zenlink:devtools-core-tab', handleCoreTabEvent));

async function copyText(val: string) {
  if (!val) return;
  try {
    await navigator.clipboard.writeText(val);
    toast.success('已复制到剪贴板');
  } catch {
    toast.error('复制失败');
  }
}

// 1. JSON
const jsonInput = ref('{"name":"ZenLink","version":2,"features":["iOS","Plugins","Offline"]}');
const jsonOutput = ref('');
const jsonError = ref('');

function formatJson(indent = 2) {
  jsonError.value = '';
  try {
    const parsed = JSON.parse(jsonInput.value);
    jsonOutput.value = JSON.stringify(parsed, null, indent);
  } catch (e: any) {
    jsonError.value = e?.message || 'JSON 格式错误';
  }
}

// 2. Base64 (UTF-8 safe)
const b64Input = ref('你好，ZenLink OS!');
const b64Output = ref('');
const b64Error = ref('');

function encodeBase64() {
  b64Error.value = '';
  try {
    const bytes = new TextEncoder().encode(b64Input.value);
    let binary = '';
    bytes.forEach((b) => (binary += String.fromCharCode(b)));
    b64Output.value = btoa(binary);
  } catch (e: any) {
    b64Error.value = e?.message || '编码失败';
  }
}

function decodeBase64() {
  b64Error.value = '';
  try {
    const binary = atob(b64Input.value.trim());
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    b64Output.value = new TextDecoder().decode(bytes);
  } catch {
    b64Error.value = '无效的 Base64 字符串';
  }
}

// 3. URL
const urlInput = ref('https://example.com/search?q=个人云桌面&lang=zh-CN');
const urlOutput = ref('');

function encodeUrl() {
  urlOutput.value = encodeURIComponent(urlInput.value);
}

function decodeUrl() {
  try {
    urlOutput.value = decodeURIComponent(urlInput.value);
  } catch {
    toast.error('URL 解码失败，格式不合法');
  }
}

// 4. Timestamp
const tsInput = ref(String(Math.floor(Date.now() / 1000)));
const tsParsed = computed(() => {
  const raw = tsInput.value.trim();
  if (!raw) return null;
  const num = Number(raw);
  const d = Number.isFinite(num)
    ? new Date(Math.abs(num) < 1e11 ? num * 1000 : num)
    : new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return {
    local: d.toLocaleString('zh-CN', { hour12: false }),
    iso: d.toISOString(),
    sec: Math.floor(d.getTime() / 1000),
    ms: d.getTime(),
  };
});

// 5. UUID & Password
const pwLen = ref([16]);
const pwSymbols = ref(true);
const generatedList = ref<string[]>([]);

function genUuids() {
  const arr: string[] = [];
  for (let i = 0; i < 5; i++) {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      arr.push(crypto.randomUUID());
    } else {
      arr.push(Math.random().toString(36).slice(2) + Date.now().toString(36));
    }
  }
  generatedList.value = arr;
}

function genPasswords() {
  const len = pwLen.value[0] || 16;
  const chars =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789' +
    (pwSymbols.value ? '!@#$%^&*_-+=' : '');
  const out: string[] = [];
  for (let k = 0; k < 5; k++) {
    const buf = new Uint32Array(len);
    crypto.getRandomValues(buf);
    out.push(Array.from(buf, (n) => chars[n % chars.length]).join(''));
  }
  generatedList.value = out;
}

// 6. Regex
const regexPattern = ref('\\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}\\b');
const regexFlags = ref('g');
const regexSample = ref('联系邮箱：dev@zenlink.app 或 support@example.org');
const regexMatches = computed(() => {
  if (!regexPattern.value) return { error: '', list: [] as string[] };
  try {
    const re = new RegExp(regexPattern.value, regexFlags.value);
    const list: string[] = [];
    if (regexFlags.value.includes('g')) {
      for (const m of regexSample.value.matchAll(re)) {
        list.push(m[0]);
        if (list.length >= 50) break;
      }
    } else {
      const m = regexSample.value.match(re);
      if (m) list.push(m[0]);
    }
    return { error: '', list };
  } catch (e: any) {
    return { error: e?.message || '正则表达式语法错误', list: [] as string[] };
  }
});

// 7. Color
const hexColor = ref('#007aff');
const parsedColor = computed(() => {
  const clean = hexColor.value.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return {
    hex: `#${full.toUpperCase()}`,
    rgb: `rgb(${r}, ${g}, ${b})`,
    hsl: `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`,
  };
});

formatJson(2);
genUuids();
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col gap-5 select-none">
    <!-- Inline Segmented Sub-Tool Pill Bar (Zero Extra Stacked Header Bar) -->
    <div class="flex items-center justify-between gap-3 shrink-0">
      <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] overflow-x-auto scrollbar-none max-w-full">
        <button
          v-for="t in TOOLS"
          :key="t.id"
          type="button"
          class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeTool === t.id
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="activeTool = t.id"
        >
          <component :is="t.icon" class="size-3.5 shrink-0 opacity-85" />
          <span>{{ t.name }}</span>
        </button>
      </div>
    </div>

    <!-- Full-Viewport Workspace -->
    <div class="flex-1 min-h-0 flex flex-col">
      <!-- 1. JSON -->
      <section
        v-if="activeTool === 'json'"
        class="flex-1 rounded-3xl border p-5 sm:p-6 flex flex-col gap-4"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <h2 class="text-sm font-semibold text-foreground m-0">JSON 格式化与校验</h2>
          <div class="flex items-center gap-2">
            <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer hover:opacity-92 transition-all" @click="formatJson(2)">格式化</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground cursor-pointer transition-colors" @click="formatJson(0)">压缩</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors" @click="copyText(jsonOutput)">
              <Copy class="size-3.5" />复制结果
            </button>
          </div>
        </div>
        <p v-if="jsonError" class="text-xs text-rose-500 bg-rose-500/10 px-3 py-2 rounded-xl m-0 shrink-0">{{ jsonError }}</p>
        <div class="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-[320px]">
          <textarea v-model="jsonInput" placeholder="粘贴 JSON..." class="w-full h-full min-h-[260px] p-4 rounded-2xl bg-foreground/[0.04] border font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/30 resize-none select-text" :style="{ borderColor: 'var(--zen-glass-border)' }" />
          <textarea :value="jsonOutput" readonly class="w-full h-full min-h-[260px] p-4 rounded-2xl bg-foreground/[0.025] border font-mono text-xs text-foreground outline-none resize-none select-text" :style="{ borderColor: 'var(--zen-glass-border)' }" />
        </div>
      </section>

      <!-- 2. Base64 -->
      <section
        v-else-if="activeTool === 'base64'"
        class="flex-1 rounded-3xl border p-5 sm:p-6 flex flex-col gap-4"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <h2 class="text-sm font-semibold text-foreground m-0">Base64 编解码 (UTF-8)</h2>
          <div class="flex items-center gap-2">
            <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer" @click="encodeBase64">编码</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground cursor-pointer" @click="decodeBase64">解码</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer" @click="copyText(b64Output)">
              <Copy class="size-3.5" />复制
            </button>
          </div>
        </div>
        <p v-if="b64Error" class="text-xs text-rose-500 bg-rose-500/10 px-3 py-2 rounded-xl m-0 shrink-0">{{ b64Error }}</p>
        <div class="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-[280px]">
          <textarea v-model="b64Input" placeholder="输入原文或 Base64..." class="w-full h-full min-h-[220px] p-4 rounded-2xl bg-foreground/[0.04] border font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/30 resize-none select-text" :style="{ borderColor: 'var(--zen-glass-border)' }" />
          <textarea :value="b64Output" readonly placeholder="输出结果" class="w-full h-full min-h-[220px] p-4 rounded-2xl bg-foreground/[0.025] border font-mono text-xs text-foreground outline-none resize-none select-text" :style="{ borderColor: 'var(--zen-glass-border)' }" />
        </div>
      </section>

      <!-- 3. URL -->
      <section
        v-else-if="activeTool === 'url'"
        class="flex-1 rounded-3xl border p-5 sm:p-6 flex flex-col gap-4"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <h2 class="text-sm font-semibold text-foreground m-0">URL 编解码</h2>
          <div class="flex items-center gap-2">
            <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer" @click="encodeUrl">编码</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground cursor-pointer" @click="decodeUrl">解码</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer" @click="copyText(urlOutput)">
              <Copy class="size-3.5" />复制
            </button>
          </div>
        </div>
        <div class="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-[280px]">
          <textarea v-model="urlInput" class="w-full h-full min-h-[220px] p-4 rounded-2xl bg-foreground/[0.04] border font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/30 resize-none select-text" :style="{ borderColor: 'var(--zen-glass-border)' }" />
          <textarea :value="urlOutput" readonly placeholder="输出结果" class="w-full h-full min-h-[220px] p-4 rounded-2xl bg-foreground/[0.025] border font-mono text-xs text-foreground outline-none resize-none select-text" :style="{ borderColor: 'var(--zen-glass-border)' }" />
        </div>
      </section>

      <!-- 4. Timestamp -->
      <div v-else-if="activeTool === 'timestamp'" class="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_1.2fr] gap-5">
        <section
          class="rounded-3xl border p-6 flex flex-col gap-5"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <h2 class="text-sm font-semibold text-foreground m-0">Unix 时间戳互转</h2>
          <div class="rounded-2xl p-4 bg-foreground/[0.04] flex items-center justify-between gap-3">
            <div>
              <div class="text-[11px] text-muted-foreground">当前实时 Unix 时间戳（秒）</div>
              <div class="text-2xl font-bold font-mono tabular-nums mt-0.5 text-foreground">{{ Math.floor(now.getTime() / 1000) }}</div>
            </div>
            <button
              type="button"
              class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer shrink-0"
              @click="tsInput = String(Math.floor(now.getTime() / 1000))"
            >
              填入当前
            </button>
          </div>
          <label class="block space-y-1.5">
            <span class="text-xs text-muted-foreground">输入时间戳或日期字符串</span>
            <input
              v-model="tsInput"
              type="text"
              placeholder="输入秒/毫秒时间戳，或日期如 2026-12-13 20:00:00"
              class="w-full h-11 px-4 rounded-2xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/30 select-text"
            />
          </label>
        </section>

        <section
          class="rounded-3xl border p-6 flex flex-col justify-center"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div v-if="tsParsed" class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <button type="button" class="rounded-2xl p-4 bg-foreground/[0.04] hover:bg-foreground/[0.08] text-left cursor-pointer transition-colors" @click="copyText(tsParsed.local)">
              <div class="text-[11px] text-muted-foreground">本地时间</div>
              <div class="text-sm font-semibold font-mono mt-1.5 text-foreground">{{ tsParsed.local }}</div>
            </button>
            <button type="button" class="rounded-2xl p-4 bg-foreground/[0.04] hover:bg-foreground/[0.08] text-left cursor-pointer transition-colors" @click="copyText(tsParsed.iso)">
              <div class="text-[11px] text-muted-foreground">ISO 8601 (UTC)</div>
              <div class="text-xs font-semibold font-mono mt-1.5 text-foreground truncate">{{ tsParsed.iso }}</div>
            </button>
            <button type="button" class="rounded-2xl p-4 bg-foreground/[0.04] hover:bg-foreground/[0.08] text-left cursor-pointer transition-colors" @click="copyText(String(tsParsed.sec))">
              <div class="text-[11px] text-muted-foreground">秒级时间戳</div>
              <div class="text-sm font-semibold font-mono mt-1.5 text-foreground">{{ tsParsed.sec }}</div>
            </button>
            <button type="button" class="rounded-2xl p-4 bg-foreground/[0.04] hover:bg-foreground/[0.08] text-left cursor-pointer transition-colors" @click="copyText(String(tsParsed.ms))">
              <div class="text-[11px] text-muted-foreground">毫秒级时间戳</div>
              <div class="text-sm font-semibold font-mono mt-1.5 text-foreground">{{ tsParsed.ms }}</div>
            </button>
          </div>
          <div v-else class="text-center text-xs text-muted-foreground py-12">请输入合法的时间戳或日期</div>
        </section>
      </div>

      <!-- 5. UUID & Strong Password -->
      <div v-else-if="activeTool === 'generator'" class="flex-1 grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-5">
        <section
          class="rounded-3xl border p-6 flex flex-col gap-5"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <h2 class="text-sm font-semibold text-foreground m-0">UUID v4 与安全强密码</h2>
          <div class="rounded-2xl p-4 bg-foreground/[0.04] space-y-3">
            <div class="flex items-center justify-between text-xs">
              <span>密码长度：<strong class="font-mono">{{ pwLen[0] }}</strong> 位</span>
              <label class="inline-flex items-center gap-1.5 cursor-pointer">
                <input v-model="pwSymbols" type="checkbox" class="rounded" />
                <span>包含特殊符号</span>
              </label>
            </div>
            <Slider v-model="pwLen" :min="8" :max="40" :step="1" />
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <button type="button" class="h-10 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-92 transition-all" @click="genUuids">
              <RefreshCw class="size-3.5" />生成 UUID
            </button>
            <button type="button" class="h-10 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors" @click="genPasswords">
              <KeyRound class="size-3.5" />生成强密码
            </button>
          </div>
        </section>

        <section
          class="rounded-3xl border p-6 flex flex-col gap-2.5"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="text-xs font-semibold text-foreground mb-1">生成结果（点击任意行即可复制）</div>
          <button
            v-for="(item, idx) in generatedList"
            :key="idx"
            type="button"
            class="w-full rounded-2xl px-4 py-3.5 bg-foreground/[0.04] hover:bg-foreground/[0.085] flex items-center justify-between gap-3 font-mono text-xs text-foreground cursor-pointer text-left transition-colors"
            @click="copyText(item)"
          >
            <span class="truncate">{{ item }}</span>
            <Copy class="size-3.5 text-muted-foreground shrink-0" />
          </button>
        </section>
      </div>

      <!-- 6. Regex -->
      <section
        v-else-if="activeTool === 'regex'"
        class="flex-1 rounded-3xl border p-5 sm:p-6 flex flex-col gap-4"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <h2 class="text-sm font-semibold text-foreground m-0 shrink-0">正则表达式实时测试</h2>
        <div class="flex items-center gap-2 shrink-0">
          <input v-model="regexPattern" type="text" placeholder="正则表达式" class="flex-1 h-10 px-4 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/30 select-text" />
          <input v-model="regexFlags" type="text" placeholder="g" class="w-16 h-10 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-center text-foreground outline-none focus:ring-2 focus:ring-primary/30 select-text" />
        </div>
        <p v-if="regexMatches.error" class="text-xs text-rose-500 m-0 shrink-0">{{ regexMatches.error }}</p>
        <div class="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-[260px]">
          <textarea v-model="regexSample" placeholder="测试文本..." class="w-full h-full min-h-[220px] p-4 rounded-2xl bg-foreground/[0.04] border text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/30 resize-none select-text" :style="{ borderColor: 'var(--zen-glass-border)' }" />
          <div class="rounded-2xl p-4 bg-foreground/[0.03] border space-y-2.5 overflow-y-auto" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="text-xs font-semibold text-muted-foreground">匹配结果（{{ regexMatches.list.length }} 项，点击复制）</div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="(m, i) in regexMatches.list"
                :key="i"
                type="button"
                class="px-3 py-1 rounded-full bg-primary/14 text-primary font-mono text-xs cursor-pointer hover:bg-primary/22 transition-colors"
                @click="copyText(m)"
              >
                {{ m }}
              </button>
              <span v-if="regexMatches.list.length === 0" class="text-xs text-muted-foreground">暂无匹配</span>
            </div>
          </div>
        </div>
      </section>

      <!-- 7. Color -->
      <div v-else class="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_1.1fr] gap-5">
        <section
          class="rounded-3xl border p-6 flex flex-col gap-5"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <h2 class="text-sm font-semibold text-foreground m-0">颜色格式转换</h2>
          <div class="flex items-center gap-3">
            <label
              class="size-12 rounded-2xl border overflow-hidden cursor-pointer shrink-0 block shadow-xs"
              :style="{ backgroundColor: parsedColor?.hex || hexColor, borderColor: 'var(--zen-glass-border)' }"
            >
              <input v-model="hexColor" type="color" class="opacity-0 size-full cursor-pointer" />
            </label>
            <input v-model="hexColor" type="text" class="flex-1 h-12 px-4 rounded-2xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/30 select-text" />
          </div>
          <div
            v-if="parsedColor"
            class="flex-1 min-h-[160px] rounded-3xl shadow-inner border"
            :style="{ backgroundColor: parsedColor.hex, borderColor: 'var(--zen-glass-border)' }"
          />
        </section>

        <section
          class="rounded-3xl border p-6 flex flex-col justify-center gap-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <template v-if="parsedColor">
            <button
              v-for="row in [
                { label: 'HEX', val: parsedColor.hex },
                { label: 'RGB', val: parsedColor.rgb },
                { label: 'HSL', val: parsedColor.hsl },
              ]"
              :key="row.label"
              type="button"
              class="w-full rounded-2xl px-5 py-4 bg-foreground/[0.04] hover:bg-foreground/[0.085] flex items-center justify-between cursor-pointer transition-colors"
              @click="copyText(row.val)"
            >
              <span class="text-xs font-medium text-muted-foreground">{{ row.label }}</span>
              <span class="font-mono text-sm font-semibold text-foreground">{{ row.val }}</span>
            </button>
          </template>
        </section>
      </div>
    </div>
  </div>
</template>
