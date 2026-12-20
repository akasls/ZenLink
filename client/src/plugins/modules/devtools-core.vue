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
  } catch (e: any) {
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
  <div class="h-full flex flex-col overflow-hidden">
    <!-- 顶部 iOS 分段胶囊切换栏（消除双侧栏） -->
    <div
      class="px-4 sm:px-6 py-2.5 border-b flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0"
      :style="{ borderColor: 'var(--zen-glass-border)' }"
    >
      <button
        v-for="t in TOOLS"
        :key="t.id"
        type="button"
        class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
        :class="
          activeTool === t.id
            ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
            : 'bg-foreground/[0.05] text-foreground/80 hover:bg-foreground/[0.1]'
        "
        @click="activeTool = t.id"
      >
        <component :is="t.icon" class="size-3.5 shrink-0 opacity-85" />
        <span>{{ t.name }}</span>
      </button>
    </div>

    <!-- Workspace -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-6">
      <!-- 1. JSON -->
      <div v-if="activeTool === 'json'" class="max-w-4xl mx-auto space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold">JSON 格式化与校验</h2>
          <div class="flex items-center gap-2">
            <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer" @click="formatJson(2)">格式化</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-muted text-xs font-medium cursor-pointer" @click="formatJson(0)">压缩</button>
            <button type="button" class="h-8 px-3 rounded-full bg-muted text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="copyText(jsonOutput)">
              <Copy class="size-3.5" />复制结果
            </button>
          </div>
        </div>
        <p v-if="jsonError" class="text-xs text-rose-500 bg-rose-500/10 px-3 py-2 rounded-xl">{{ jsonError }}</p>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <textarea v-model="jsonInput" rows="14" placeholder="粘贴 JSON..." class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 font-mono text-xs outline-none resize-none" />
          <textarea :value="jsonOutput" readonly rows="14" class="w-full p-3.5 rounded-2xl bg-muted/25 border border-border/60 font-mono text-xs outline-none resize-none" />
        </div>
      </div>

      <!-- 2. Base64 -->
      <div v-else-if="activeTool === 'base64'" class="max-w-3xl mx-auto space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold">Base64 编解码 (UTF-8)</h2>
          <div class="flex items-center gap-2">
            <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer" @click="encodeBase64">编码</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-muted text-xs font-medium cursor-pointer" @click="decodeBase64">解码</button>
            <button type="button" class="h-8 px-3 rounded-full bg-muted text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="copyText(b64Output)">
              <Copy class="size-3.5" />复制
            </button>
          </div>
        </div>
        <p v-if="b64Error" class="text-xs text-rose-500 bg-rose-500/10 px-3 py-2 rounded-xl">{{ b64Error }}</p>
        <textarea v-model="b64Input" rows="6" placeholder="输入原文或 Base64..." class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 font-mono text-xs outline-none resize-none" />
        <textarea :value="b64Output" readonly rows="6" placeholder="输出结果" class="w-full p-3.5 rounded-2xl bg-muted/25 border border-border/60 font-mono text-xs outline-none resize-none" />
      </div>

      <!-- 3. URL -->
      <div v-else-if="activeTool === 'url'" class="max-w-3xl mx-auto space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold">URL 编解码</h2>
          <div class="flex items-center gap-2">
            <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer" @click="encodeUrl">编码</button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-muted text-xs font-medium cursor-pointer" @click="decodeUrl">解码</button>
            <button type="button" class="h-8 px-3 rounded-full bg-muted text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="copyText(urlOutput)">
              <Copy class="size-3.5" />复制
            </button>
          </div>
        </div>
        <textarea v-model="urlInput" rows="5" class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 font-mono text-xs outline-none resize-none" />
        <textarea :value="urlOutput" readonly rows="5" placeholder="输出结果" class="w-full p-3.5 rounded-2xl bg-muted/25 border border-border/60 font-mono text-xs outline-none resize-none" />
      </div>

      <!-- 4. Timestamp -->
      <div v-else-if="activeTool === 'timestamp'" class="max-w-2xl mx-auto space-y-5">
        <h2 class="text-base font-semibold">Unix 时间戳互转</h2>
        <div class="rounded-2xl p-4 bg-muted/35 border border-border/60 flex items-center justify-between gap-3">
          <div>
            <div class="text-[11px] text-muted-foreground">当前实时 Unix 时间戳（秒）</div>
            <div class="text-2xl font-bold font-mono tabular-nums mt-0.5">{{ Math.floor(now.getTime() / 1000) }}</div>
          </div>
          <button
            type="button"
            class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer"
            @click="tsInput = String(Math.floor(now.getTime() / 1000))"
          >
            填入当前
          </button>
        </div>
        <input
          v-model="tsInput"
          type="text"
          placeholder="输入秒/毫秒时间戳，或日期如 2026-12-13 20:00:00"
          class="w-full h-11 px-3.5 rounded-2xl bg-muted/40 border border-border/60 font-mono text-sm outline-none"
        />
        <div v-if="tsParsed" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button type="button" class="rounded-2xl p-3.5 bg-muted/30 hover:bg-muted/55 border border-border/50 text-left cursor-pointer" @click="copyText(tsParsed.local)">
            <div class="text-[11px] text-muted-foreground">本地时间</div>
            <div class="text-sm font-semibold font-mono mt-1">{{ tsParsed.local }}</div>
          </button>
          <button type="button" class="rounded-2xl p-3.5 bg-muted/30 hover:bg-muted/55 border border-border/50 text-left cursor-pointer" @click="copyText(tsParsed.iso)">
            <div class="text-[11px] text-muted-foreground">ISO 8601 (UTC)</div>
            <div class="text-xs font-semibold font-mono mt-1 truncate">{{ tsParsed.iso }}</div>
          </button>
          <button type="button" class="rounded-2xl p-3.5 bg-muted/30 hover:bg-muted/55 border border-border/50 text-left cursor-pointer" @click="copyText(String(tsParsed.sec))">
            <div class="text-[11px] text-muted-foreground">秒级时间戳</div>
            <div class="text-sm font-semibold font-mono mt-1">{{ tsParsed.sec }}</div>
          </button>
          <button type="button" class="rounded-2xl p-3.5 bg-muted/30 hover:bg-muted/55 border border-border/50 text-left cursor-pointer" @click="copyText(String(tsParsed.ms))">
            <div class="text-[11px] text-muted-foreground">毫秒级时间戳</div>
            <div class="text-sm font-semibold font-mono mt-1">{{ tsParsed.ms }}</div>
          </button>
        </div>
      </div>

      <!-- 5. UUID & Strong Password -->
      <div v-else-if="activeTool === 'generator'" class="max-w-2xl mx-auto space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold">UUID v4 与安全强密码</h2>
          <div class="flex items-center gap-2">
            <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="genUuids">
              <RefreshCw class="size-3.5" />生成 UUID
            </button>
            <button type="button" class="h-8 px-3.5 rounded-full bg-muted text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="genPasswords">
              <KeyRound class="size-3.5" />生成强密码
            </button>
          </div>
        </div>
        <div class="rounded-2xl p-4 bg-muted/35 border border-border/60 space-y-3">
          <div class="flex items-center justify-between text-xs">
            <span>密码长度：<strong>{{ pwLen[0] }}</strong> 位</span>
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input v-model="pwSymbols" type="checkbox" class="rounded" />
              <span>包含特殊符号</span>
            </label>
          </div>
          <Slider v-model="pwLen" :min="8" :max="40" :step="1" />
        </div>
        <div class="space-y-2">
          <button
            v-for="(item, idx) in generatedList"
            :key="idx"
            type="button"
            class="w-full rounded-2xl px-4 py-3 bg-muted/30 hover:bg-muted/60 border border-border/50 flex items-center justify-between gap-3 font-mono text-xs cursor-pointer text-left"
            @click="copyText(item)"
          >
            <span class="truncate">{{ item }}</span>
            <Copy class="size-3.5 text-muted-foreground shrink-0" />
          </button>
        </div>
      </div>

      <!-- 6. Regex -->
      <div v-else-if="activeTool === 'regex'" class="max-w-3xl mx-auto space-y-4">
        <h2 class="text-base font-semibold">正则表达式实时测试</h2>
        <div class="flex items-center gap-2">
          <input v-model="regexPattern" type="text" placeholder="正则表达式" class="flex-1 h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 font-mono text-xs outline-none" />
          <input v-model="regexFlags" type="text" placeholder="g" class="w-16 h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-xs text-center outline-none" />
        </div>
        <p v-if="regexMatches.error" class="text-xs text-rose-500">{{ regexMatches.error }}</p>
        <textarea v-model="regexSample" rows="5" placeholder="测试文本..." class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 text-xs outline-none resize-none" />
        <div class="rounded-2xl p-4 bg-muted/30 border border-border/50 space-y-2">
          <div class="text-xs font-medium text-muted-foreground">匹配结果（{{ regexMatches.list.length }} 项）</div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="(m, i) in regexMatches.list"
              :key="i"
              type="button"
              class="px-2.5 py-1 rounded-full bg-primary/15 text-primary font-mono text-xs cursor-pointer"
              @click="copyText(m)"
            >
              {{ m }}
            </button>
            <span v-if="regexMatches.list.length === 0" class="text-xs text-muted-foreground">暂无匹配</span>
          </div>
        </div>
      </div>

      <!-- 7. Color -->
      <div v-else class="max-w-xl mx-auto space-y-5">
        <h2 class="text-base font-semibold">颜色格式转换</h2>
        <div class="flex items-center gap-3">
          <input v-model="hexColor" type="color" class="size-12 rounded-2xl border-0 bg-transparent cursor-pointer shrink-0" />
          <input v-model="hexColor" type="text" class="flex-1 h-11 px-3.5 rounded-2xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
        </div>
        <div v-if="parsedColor" class="space-y-2.5">
          <div class="h-24 rounded-3xl shadow-inner border border-border/50" :style="{ backgroundColor: parsedColor.hex }" />
          <button
            v-for="row in [
              { label: 'HEX', val: parsedColor.hex },
              { label: 'RGB', val: parsedColor.rgb },
              { label: 'HSL', val: parsedColor.hsl },
            ]"
            :key="row.label"
            type="button"
            class="w-full rounded-2xl px-4 py-3 bg-muted/35 hover:bg-muted/60 border border-border/50 flex items-center justify-between cursor-pointer"
            @click="copyText(row.val)"
          >
            <span class="text-xs font-medium text-muted-foreground">{{ row.label }}</span>
            <span class="font-mono text-sm font-semibold">{{ row.val }}</span>
          </button>
        </div>
      </div>
    </main>
  </div>
</template>
