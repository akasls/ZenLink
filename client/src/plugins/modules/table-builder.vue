<script setup lang="ts">
import { ref, computed } from 'vue';
import { Plus, Trash2, Copy, Check, AlignLeft, AlignCenter, AlignRight } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

type Align = 'left' | 'center' | 'right';
type ExportFmt = 'markdown' | 'html' | 'json';

const headers = ref<string[]>(['功能模块', '支持离线', '状态']);
const aligns = ref<Align[]>(['left', 'center', 'center']);
const rows = ref<string[][]>([
  ['Spotlight 全局搜索', '是', '已上线'],
  ['灵动岛实时活动', '是', '已上线'],
  ['iOS 待机夜间红', '是', '已上线'],
]);
const exportFmt = ref<ExportFmt>('markdown');
const copied = ref(false);

function addCol() {
  headers.value.push(`列 ${headers.value.length + 1}`);
  aligns.value.push('left');
  for (const r of rows.value) r.push('');
}

function removeCol(idx: number) {
  if (headers.value.length <= 1) return;
  headers.value.splice(idx, 1);
  aligns.value.splice(idx, 1);
  for (const r of rows.value) r.splice(idx, 1);
}

function addRow() {
  rows.value.push(Array.from({ length: headers.value.length }, () => ''));
}

function removeRow(idx: number) {
  if (rows.value.length <= 1) return;
  rows.value.splice(idx, 1);
}

function cycleAlign(idx: number) {
  const order: Align[] = ['left', 'center', 'right'];
  const next = order[(order.indexOf(aligns.value[idx] || 'left') + 1) % order.length];
  aligns.value[idx] = next;
}

function escMd(s: string): string {
  return String(s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function escHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const outputCode = computed(() => {
  if (exportFmt.value === 'markdown') {
    const head = `| ${headers.value.map(escMd).join(' | ')} |`;
    const sep = `| ${aligns.value.map((a) => (a === 'center' ? ':---:' : a === 'right' ? '---:' : ':---')).join(' | ')} |`;
    const body = rows.value.map((r) => `| ${headers.value.map((_, i) => escMd(r[i] || '')).join(' | ')} |`);
    return [head, sep, ...body].join('\n');
  }
  if (exportFmt.value === 'html') {
    const ths = headers.value.map((h, i) => `      <th style="text-align:${aligns.value[i]}">${escHtml(h)}</th>`).join('\n');
    const trs = rows.value
      .map((r) => `    <tr>\n${headers.value.map((_, i) => `      <td style="text-align:${aligns.value[i]}">${escHtml(r[i] || '')}</td>`).join('\n')}\n    </tr>`)
      .join('\n');
    return `<table>\n  <thead>\n    <tr>\n${ths}\n    </tr>\n  </thead>\n  <tbody>\n${trs}\n  </tbody>\n</table>`;
  }
  const arr = rows.value.map((r) => {
    const obj: Record<string, string> = {};
    headers.value.forEach((h, i) => {
      obj[h || `col_${i + 1}`] = r[i] || '';
    });
    return obj;
  });
  return JSON.stringify(arr, null, 2);
});

async function copyOutput() {
  try {
    await navigator.clipboard.writeText(outputCode.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1400);
    toast.success(`已复制 ${exportFmt.value.toUpperCase()} 表格`);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-5 gap-4 overflow-hidden">
    <!-- Top Toolbar -->
    <div class="flex flex-wrap items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="h-8 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer"
          @click="addRow"
        >
          <Plus class="size-3.5" />
          <span>添加行</span>
        </button>
        <button
          type="button"
          class="h-8 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer"
          @click="addCol"
        >
          <Plus class="size-3.5" />
          <span>添加列</span>
        </button>
      </div>

      <div class="flex items-center gap-2">
        <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]">
          <button
            v-for="f in [
              { id: 'markdown' as ExportFmt, label: 'Markdown' },
              { id: 'html' as ExportFmt, label: 'HTML' },
              { id: 'json' as ExportFmt, label: 'JSON' },
            ]"
            :key="f.id"
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="exportFmt === f.id ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="exportFmt = f.id"
          >
            {{ f.label }}
          </button>
        </div>
        <button
          type="button"
          class="h-8 px-3.5 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
          @click="copyOutput"
        >
          <Check v-if="copied" class="size-3.5" />
          <Copy v-else class="size-3.5" />
          <span>{{ copied ? '已复制' : '复制' }}</span>
        </button>
      </div>
    </div>

    <!-- Interactive Grid Editor -->
    <div class="rounded-2xl border bg-card/85 overflow-auto max-h-[52%]" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <table class="w-full border-collapse text-xs">
        <thead>
          <tr class="border-b bg-foreground/[0.04]" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <th v-for="(_, cIdx) in headers" :key="cIdx" class="p-2 border-r min-w-[130px]" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <div class="flex items-center gap-1">
                <input
                  v-model="headers[cIdx]"
                  type="text"
                  class="flex-1 min-w-0 bg-transparent font-semibold text-foreground outline-none"
                  :class="aligns[cIdx] === 'center' ? 'text-center' : aligns[cIdx] === 'right' ? 'text-right' : 'text-left'"
                />
                <button
                  type="button"
                  class="size-6 rounded-md hover:bg-foreground/[0.08] text-muted-foreground flex items-center justify-center shrink-0 cursor-pointer"
                  title="切换列对齐"
                  @click="cycleAlign(cIdx)"
                >
                  <AlignCenter v-if="aligns[cIdx] === 'center'" class="size-3" />
                  <AlignRight v-else-if="aligns[cIdx] === 'right'" class="size-3" />
                  <AlignLeft v-else class="size-3" />
                </button>
                <button
                  v-if="headers.length > 1"
                  type="button"
                  class="size-6 rounded-md hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center shrink-0 cursor-pointer"
                  title="删除列"
                  @click="removeCol(cIdx)"
                >
                  <Trash2 class="size-3" />
                </button>
              </div>
            </th>
            <th class="w-10 p-2" />
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, rIdx) in rows" :key="rIdx" class="border-b last:border-b-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <td v-for="(_, cIdx) in headers" :key="cIdx" class="p-1.5 border-r" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <input
                v-model="row[cIdx]"
                type="text"
                class="w-full h-7 px-1.5 rounded-md bg-transparent focus:bg-foreground/[0.05] text-foreground outline-none"
                :class="aligns[cIdx] === 'center' ? 'text-center' : aligns[cIdx] === 'right' ? 'text-right' : 'text-left'"
              />
            </td>
            <td class="p-1.5 text-center">
              <button
                v-if="rows.length > 1"
                type="button"
                class="size-6 rounded-md hover:bg-destructive/15 text-muted-foreground hover:text-destructive inline-flex items-center justify-center cursor-pointer"
                title="删除行"
                @click="removeRow(rIdx)"
              >
                <Trash2 class="size-3" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Live Code Output -->
    <div class="flex-1 min-h-[120px] flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="px-4 py-2 border-b text-[11px] font-semibold text-muted-foreground" :style="{ borderColor: 'var(--zen-glass-border)' }">
        实时输出 ({{ exportFmt.toUpperCase() }})
      </div>
      <pre class="flex-1 p-4 font-mono text-xs leading-relaxed text-foreground/90 overflow-auto m-0 whitespace-pre">{{ outputCode }}</pre>
    </div>
  </div>
</template>
