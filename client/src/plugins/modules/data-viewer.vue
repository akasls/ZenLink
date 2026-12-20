<script setup lang="ts">
import { ref, computed } from 'vue';
import { Search, Copy, ArrowUpDown, Table2 } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const rawInput = ref(
  `名称,分类,离线可用,评分\n习惯打卡,效率,是,9.8\n专注白噪,媒体,是,9.7\n极简记账,效率,是,9.6\n开发工具箱,工具,是,9.9\n正念呼吸,健康,是,9.8`
);
const filterQuery = ref('');
const sortCol = ref<string>('');
const sortAsc = ref(true);

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const parsedTable = computed(() => {
  const txt = rawInput.value.trim();
  if (!txt) return { headers: [] as string[], rows: [] as Record<string, string>[], kind: 'empty', error: '' };

  if (txt.startsWith('[') || txt.startsWith('{')) {
    try {
      const json = JSON.parse(txt);
      const arr = Array.isArray(json) ? json : [json];
      if (arr.length === 0) return { headers: [], rows: [], kind: 'json', error: '' };
      const headerSet = new Set<string>();
      for (const item of arr) {
        if (item && typeof item === 'object') {
          Object.keys(item).forEach((k) => headerSet.add(k));
        }
      }
      const headers = Array.from(headerSet);
      const rows = arr.map((item) => {
        const row: Record<string, string> = {};
        for (const h of headers) {
          const val = item?.[h];
          row[h] = val === undefined || val === null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
        }
        return row;
      });
      return { headers, rows, kind: 'json', error: '' };
    } catch (e: any) {
      return { headers: [], rows: [], kind: 'json', error: e?.message || 'JSON 解析失败' };
    }
  }

  // CSV fallback
  const lines = txt.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [], kind: 'csv', error: '' };
  const headers = parseCsvLine(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, i) => {
      row[h] = cols[i] ?? '';
    });
    return row;
  });
  return { headers, rows, kind: 'csv', error: '' };
});

const visibleRows = computed(() => {
  const q = filterQuery.value.trim().toLowerCase();
  let list = parsedTable.value.rows;
  if (q) {
    list = list.filter((r) => Object.values(r).some((v) => v.toLowerCase().includes(q)));
  }
  if (sortCol.value) {
    const col = sortCol.value;
    list = [...list].sort((a, b) => {
      const av = a[col] ?? '';
      const bv = b[col] ?? '';
      const an = Number(av);
      const bn = Number(bv);
      const cmp = Number.isFinite(an) && Number.isFinite(bn) && av !== '' && bv !== ''
        ? an - bn
        : av.localeCompare(bv, 'zh-CN');
      return sortAsc.value ? cmp : -cmp;
    });
  }
  return list;
});

function toggleSort(col: string) {
  if (sortCol.value === col) {
    sortAsc.value = !sortAsc.value;
  } else {
    sortCol.value = col;
    sortAsc.value = true;
  }
}

async function copyAs(format: 'json' | 'csv' | 'md') {
  const headers = parsedTable.value.headers;
  const rows = visibleRows.value;
  if (headers.length === 0) return;
  let out = '';
  if (format === 'json') {
    out = JSON.stringify(rows, null, 2);
  } else if (format === 'csv') {
    const esc = (s: string) => (s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s);
    out = [headers.map(esc).join(','), ...rows.map((r) => headers.map((h) => esc(r[h] ?? '')).join(','))].join('\n');
  } else {
    const sep = `| ${headers.map(() => '---').join(' | ')} |`;
    out = [
      `| ${headers.join(' | ')} |`,
      sep,
      ...rows.map((r) => `| ${headers.map((h) => (r[h] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`),
    ].join('\n');
  }
  try {
    await navigator.clipboard.writeText(out);
    toast.success(`已复制为 ${format.toUpperCase()} 格式`);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="h-full w-full flex flex-col overflow-hidden">
    <!-- Top Bar -->
    <div class="px-5 py-3 border-b border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
      <div class="flex items-center gap-2">
        <Table2 class="size-4 text-emerald-500" />
        <span class="text-xs font-semibold">
          共 {{ visibleRows.length }} 行 × {{ parsedTable.headers.length }} 列
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <div class="relative w-44 sm:w-56">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            v-model="filterQuery"
            type="text"
            placeholder="筛选表格内容..."
            class="w-full h-8 pl-8 pr-2.5 rounded-full bg-background/80 border border-border/60 text-xs outline-none"
          />
        </div>
        <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="copyAs('json')">
          <Copy class="size-3" />JSON
        </button>
        <button type="button" class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="copyAs('csv')">
          <Copy class="size-3" />CSV
        </button>
        <button type="button" class="h-8 px-3 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="copyAs('md')">
          <Copy class="size-3" />Markdown
        </button>
      </div>
    </div>

    <!-- Split Input + Table -->
    <div class="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
      <div class="h-44 lg:h-full lg:w-[34%] shrink-0 border-b lg:border-b-0 lg:border-r border-border/60 p-3 flex flex-col gap-1.5">
        <div class="text-[11px] font-medium text-muted-foreground px-1">粘贴 CSV 或 JSON 数组</div>
        <textarea
          v-model="rawInput"
          placeholder="粘贴 CSV 文本或 JSON 数组..."
          class="flex-1 w-full p-3 rounded-2xl bg-muted/35 border border-border/60 font-mono text-xs outline-none resize-none"
        />
      </div>

      <div class="flex-1 min-w-0 overflow-auto p-4">
        <div v-if="parsedTable.error" class="p-4 rounded-2xl bg-rose-500/10 text-rose-500 text-xs">
          {{ parsedTable.error }}
        </div>
        <div v-else-if="parsedTable.headers.length === 0" class="py-16 text-center text-xs text-muted-foreground">
          在左侧粘贴 CSV 或 JSON 数组即可自动生成表格
        </div>
        <div v-else class="rounded-2xl border border-border/60 overflow-x-auto">
          <table class="w-full text-xs border-collapse">
            <thead>
              <tr class="bg-muted/50 border-b border-border/60">
                <th
                  v-for="h in parsedTable.headers"
                  :key="h"
                  class="px-3.5 py-2.5 text-left font-semibold cursor-pointer hover:bg-muted/80 select-none whitespace-nowrap"
                  @click="toggleSort(h)"
                >
                  <span class="inline-flex items-center gap-1">
                    <span>{{ h }}</span>
                    <ArrowUpDown class="size-3 opacity-55" />
                  </span>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border/40">
              <tr v-for="(row, rIdx) in visibleRows" :key="rIdx" class="hover:bg-muted/30">
                <td v-for="h in parsedTable.headers" :key="h" class="px-3.5 py-2 whitespace-nowrap">
                  {{ row[h] }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>
