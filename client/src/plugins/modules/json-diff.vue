<script setup lang="ts">
import { ref, computed } from 'vue';
import { AlertCircle, CheckCircle2, ArrowLeftRight } from 'lucide-vue-next';

defineProps<{ active?: boolean }>();

type DiffKind = 'added' | 'removed' | 'changed';
interface DiffEntry {
  path: string;
  kind: DiffKind;
  before?: string;
  after?: string;
}

const leftJson = ref(`{
  "version": "1.2.0",
  "server": {
    "port": 3000,
    "timeout": 5000,
    "debug": true
  },
  "features": ["bookmarks", "notes", "ai"]
}`);

const rightJson = ref(`{
  "version": "2.0.0",
  "server": {
    "port": 3000,
    "timeout": 15000,
    "tls": true
  },
  "features": ["bookmarks", "notes", "ai", "dynamic-island"]
}`);

const filterKind = ref<'all' | DiffKind>('all');

function isPlainObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function fmtVal(v: unknown): string {
  return JSON.stringify(v);
}

function diffValues(a: unknown, b: unknown, path: string, out: DiffEntry[]) {
  if (a === b) return;
  if (isPlainObj(a) && isPlainObj(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const nextPath = path ? `${path}.${k}` : k;
      if (!(k in a)) {
        out.push({ path: nextPath, kind: 'added', after: fmtVal(b[k]) });
      } else if (!(k in b)) {
        out.push({ path: nextPath, kind: 'removed', before: fmtVal(a[k]) });
      } else {
        diffValues(a[k], b[k], nextPath, out);
      }
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      const nextPath = `${path}[${i}]`;
      if (i >= a.length) {
        out.push({ path: nextPath, kind: 'added', after: fmtVal(b[i]) });
      } else if (i >= b.length) {
        out.push({ path: nextPath, kind: 'removed', before: fmtVal(a[i]) });
      } else {
        diffValues(a[i], b[i], nextPath, out);
      }
    }
    return;
  }
  out.push({ path: path || '(root)', kind: 'changed', before: fmtVal(a), after: fmtVal(b) });
}

const analysis = computed<{ entries: DiffEntry[]; error: string }>(() => {
  try {
    const a = JSON.parse(leftJson.value);
    const b = JSON.parse(rightJson.value);
    const out: DiffEntry[] = [];
    diffValues(a, b, '', out);
    return { entries: out, error: '' };
  } catch (err: any) {
    return { entries: [], error: err?.message || 'JSON 解析失败' };
  }
});

const counts = computed(() => {
  const res = { added: 0, removed: 0, changed: 0 };
  for (const e of analysis.value.entries) res[e.kind]++;
  return res;
});

const visibleEntries = computed(() => {
  if (filterKind.value === 'all') return analysis.value.entries;
  return analysis.value.entries.filter((e) => e.kind === filterKind.value);
});

function swapSides() {
  const tmp = leftJson.value;
  leftJson.value = rightJson.value;
  rightJson.value = tmp;
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-4 sm:p-5 gap-4 overflow-y-auto md:overflow-hidden">
    <!-- Top Inputs -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:h-[42%] md:min-h-[160px] shrink-0">
      <div class="min-h-[140px] md:min-h-0 flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="px-3.5 py-2 border-b text-[11px] font-semibold text-muted-foreground" :style="{ borderColor: 'var(--zen-glass-border)' }">
          基准 JSON (Before)
        </div>
        <textarea v-model="leftJson" class="flex-1 w-full p-3 bg-transparent font-mono text-xs leading-relaxed text-foreground outline-none resize-none" />
      </div>

      <div class="min-h-[140px] md:min-h-0 flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="px-3.5 py-2 border-b flex items-center justify-between text-[11px] font-semibold text-muted-foreground" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <span>目标 JSON (After)</span>
          <button type="button" class="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer" @click="swapSides">
            <ArrowLeftRight class="size-3" />
            <span>互换左右</span>
          </button>
        </div>
        <textarea v-model="rightJson" class="flex-1 w-full p-3 bg-transparent font-mono text-xs leading-relaxed text-foreground outline-none resize-none" />
      </div>
    </div>

    <!-- Diff Summary & Filter Pills -->
    <div class="flex flex-wrap items-center justify-between gap-2 shrink-0">
      <div class="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-2xl bg-foreground/[0.06] max-w-full">
        <button
          v-for="tab in [
            { id: 'all' as const, label: `全部差异 (${analysis.entries.length})` },
            { id: 'added' as const, label: `新增 (${counts.added})` },
            { id: 'removed' as const, label: `删除 (${counts.removed})` },
            { id: 'changed' as const, label: `变更 (${counts.changed})` },
          ]"
          :key="tab.id"
          type="button"
          class="px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
          :class="filterKind === tab.id ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
          @click="filterKind = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <!-- Diff Results List -->
    <div class="flex-1 min-h-0 rounded-2xl border bg-card/85 overflow-y-auto p-3.5 space-y-2" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div v-if="analysis.error" class="p-3 text-xs text-destructive flex items-center gap-2">
        <AlertCircle class="size-4 shrink-0" />
        <span>{{ analysis.error }}</span>
      </div>
      <div v-else-if="visibleEntries.length === 0" class="py-10 flex flex-col items-center justify-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 class="size-6" />
        <span>两份 JSON 在当前筛选条件下完全一致</span>
      </div>
      <div
        v-for="item in visibleEntries"
        :key="item.path + item.kind"
        class="rounded-xl px-3.5 py-2.5 border text-xs font-mono flex flex-wrap items-center justify-between gap-2"
        :class="
          item.kind === 'added'
            ? 'bg-emerald-500/[0.08] border-emerald-500/25'
            : item.kind === 'removed'
              ? 'bg-rose-500/[0.08] border-rose-500/25'
              : 'bg-amber-500/[0.08] border-amber-500/25'
        "
      >
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase shrink-0"
            :class="
              item.kind === 'added'
                ? 'bg-emerald-500 text-white'
                : item.kind === 'removed'
                  ? 'bg-rose-500 text-white'
                  : 'bg-amber-500 text-zinc-950'
            "
          >
            {{ item.kind === 'added' ? '+ 新增' : item.kind === 'removed' ? '- 删除' : '~ 变更' }}
          </span>
          <span class="font-semibold text-foreground break-all">{{ item.path }}</span>
        </div>

        <div class="flex items-center gap-2 break-all text-[11px]">
          <span v-if="item.before !== undefined" class="text-rose-500 line-through">{{ item.before }}</span>
          <span v-if="item.before !== undefined && item.after !== undefined" class="text-muted-foreground">→</span>
          <span v-if="item.after !== undefined" class="text-emerald-600 dark:text-emerald-400 font-semibold">{{ item.after }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
