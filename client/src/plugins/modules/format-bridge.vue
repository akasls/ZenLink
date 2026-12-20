<script setup lang="ts">
import { ref, computed } from 'vue';
import { ArrowLeftRight, Copy, Check, AlertCircle } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

type FormatId = 'json' | 'yaml' | 'env' | 'query';

const FORMATS: Array<{ id: FormatId; label: string }> = [
  { id: 'json', label: 'JSON' },
  { id: 'yaml', label: 'YAML' },
  { id: 'env', label: '.env' },
  { id: 'query', label: 'URL Query' },
];

const sourceFormat = ref<FormatId>('json');
const targetFormat = ref<FormatId>('yaml');
const inputText = ref(`{
  "app": "ZenLink OS",
  "port": 3000,
  "debug": false,
  "features": {
    "spotlight": true,
    "standby": "oled-red"
  }
}`);
const copied = ref(false);

function parseScalar(raw: string): unknown {
  const s = raw.trim();
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function parseSimpleYaml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const stack: Array<{ indent: number; obj: Record<string, unknown>; lastKey?: string }> = [{ indent: -1, obj: root }];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;

    // 支持 YAML 数组项（- item）
    if (trimmed.startsWith('- ')) {
      while (stack.length > 1 && stack[stack.length - 1].indent >= indent) {
        stack.pop();
      }
      const top = stack[stack.length - 1];
      if (top.lastKey) {
        const cur = top.obj[top.lastKey];
        if (!Array.isArray(cur)) {
          top.obj[top.lastKey] = [];
        }
        (top.obj[top.lastKey] as unknown[]).push(parseScalar(trimmed.slice(2)));
      }
      continue;
    }

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const rest = trimmed.slice(colonIdx + 1).trim();
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }
    const parentFrame = stack[stack.length - 1];
    parentFrame.lastKey = key;
    if (!rest) {
      const child: Record<string, unknown> = {};
      parentFrame.obj[key] = child;
      stack.push({ indent, obj: child });
    } else {
      parentFrame.obj[key] = parseScalar(rest);
    }
  }
  return root;
}

function parseEnv(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    out[key] = parseScalar(val);
  }
  return out;
}

function parseQuery(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^.*\?/, '');
  const params = new URLSearchParams(cleaned);
  const out: Record<string, unknown> = {};
  params.forEach((v, k) => {
    out[k] = parseScalar(v);
  });
  return out;
}

function flattenObject(obj: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const nextKey = prefix ? `${prefix}_${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        flattenObject(v, nextKey, out);
      } else {
        out[nextKey] = v === null || v === undefined ? '' : String(v);
      }
    }
  }
  return out;
}

function toYaml(obj: unknown, indent = 0): string {
  const pad = '  '.repeat(indent);
  if (obj === null || obj === undefined) return 'null';
  if (typeof obj !== 'object') {
    if (typeof obj === 'string') {
      return /[:#\n]|^\s|\s$/.test(obj) || obj === '' ? JSON.stringify(obj) : obj;
    }
    return String(obj);
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => `${pad}- ${typeof item === 'object' && item !== null ? `\n${toYaml(item, indent + 1)}` : toYaml(item, 0)}`).join('\n');
  }
  return Object.entries(obj as Record<string, unknown>)
    .map(([k, v]) => {
      if (v && typeof v === 'object') {
        return `${pad}${k}:\n${toYaml(v, indent + 1)}`;
      }
      return `${pad}${k}: ${toYaml(v, 0)}`;
    })
    .join('\n');
}

const conversion = computed<{ output: string; error: string }>(() => {
  const raw = inputText.value.trim();
  if (!raw) return { output: '', error: '' };
  try {
    let data: unknown;
    if (sourceFormat.value === 'json') data = JSON.parse(raw);
    else if (sourceFormat.value === 'yaml') data = parseSimpleYaml(raw);
    else if (sourceFormat.value === 'env') data = parseEnv(raw);
    else data = parseQuery(raw);

    if (targetFormat.value === 'json') {
      return { output: JSON.stringify(data, null, 2), error: '' };
    }
    if (targetFormat.value === 'yaml') {
      return { output: toYaml(data), error: '' };
    }
    const flat = flattenObject(data);
    if (targetFormat.value === 'env') {
      const lines = Object.entries(flat).map(([k, v]) => {
        const envKey = k.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
        const needsQuote = /\s|#/.test(v);
        return `${envKey}=${needsQuote ? JSON.stringify(v) : v}`;
      });
      return { output: lines.join('\n'), error: '' };
    }
    const usp = new URLSearchParams();
    for (const [k, v] of Object.entries(flat)) usp.set(k, v);
    return { output: usp.toString(), error: '' };
  } catch (err: any) {
    return { output: '', error: err?.message || '输入格式解析失败' };
  }
});

function swapFormats() {
  const prevOut = conversion.value.output;
  const prevErr = Boolean(conversion.value.error);
  const oldSrc = sourceFormat.value;
  sourceFormat.value = targetFormat.value;
  targetFormat.value = oldSrc;
  if (prevOut && !prevErr) {
    inputText.value = prevOut;
  }
}

async function copyOutput() {
  if (!conversion.value.output) return;
  try {
    await navigator.clipboard.writeText(conversion.value.output);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1400);
    toast.success('已复制转换结果');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-4 sm:p-5 gap-4 overflow-y-auto md:overflow-hidden">
    <!-- Top Format Switcher Bar -->
    <div class="flex flex-wrap items-center justify-between gap-3 shrink-0">
      <div class="flex items-center gap-2 flex-wrap">
        <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]">
          <button
            v-for="f in FORMATS"
            :key="f.id"
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="sourceFormat === f.id ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="sourceFormat = f.id"
          >
            {{ f.label }}
          </button>
        </div>

        <button
          type="button"
          class="size-8 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.15] flex items-center justify-center cursor-pointer transition-colors"
          title="互换源与目标格式"
          @click="swapFormats"
        >
          <ArrowLeftRight class="size-3.5" />
        </button>

        <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]">
          <button
            v-for="f in FORMATS"
            :key="f.id"
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="targetFormat === f.id ? 'bg-emerald-500 text-white shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="targetFormat = f.id"
          >
            {{ f.label }}
          </button>
        </div>
      </div>

      <button
        type="button"
        :disabled="!conversion.output"
        class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 disabled:opacity-40 transition-all"
        @click="copyOutput"
      >
        <Check v-if="copied" class="size-3.5" />
        <Copy v-else class="size-3.5" />
        <span>{{ copied ? '已复制' : '复制结果' }}</span>
      </button>
    </div>

    <!-- Dual Pane -->
    <div class="flex-1 md:min-h-0 grid grid-cols-1 md:grid-cols-2 gap-4">
      <div class="min-h-[200px] md:min-h-0 flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="px-4 py-2 border-b text-[11px] font-semibold text-muted-foreground" :style="{ borderColor: 'var(--zen-glass-border)' }">
          源输入 ({{ sourceFormat.toUpperCase() }})
        </div>
        <textarea
          v-model="inputText"
          class="flex-1 w-full p-4 bg-transparent font-mono text-xs leading-relaxed text-foreground outline-none resize-none"
          placeholder="在此粘贴配置或数据结构..."
        />
      </div>

      <div class="flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="px-4 py-2 border-b text-[11px] font-semibold text-muted-foreground" :style="{ borderColor: 'var(--zen-glass-border)' }">
          转换输出 ({{ targetFormat.toUpperCase() }})
        </div>
        <div v-if="conversion.error" class="p-4 text-xs text-destructive flex items-start gap-2">
          <AlertCircle class="size-4 shrink-0 mt-0.5" />
          <span>{{ conversion.error }}</span>
        </div>
        <pre v-else class="flex-1 p-4 font-mono text-xs leading-relaxed text-foreground/90 overflow-auto m-0 whitespace-pre-wrap break-all">{{ conversion.output }}</pre>
      </div>
    </div>
  </div>
</template>
