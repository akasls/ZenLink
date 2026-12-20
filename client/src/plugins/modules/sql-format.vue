<script setup lang="ts">
import { ref, computed } from 'vue';
import { Copy, Check, Minimize2, Sparkles } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const SAMPLE_SQL = `select u.id, u.username, count(b.id) as bookmark_count from users u left join bookmarks b on b.user_id = u.id where u.active = 1 and b.deleted_at is null group by u.id, u.username having count(b.id) > 0 order by bookmark_count desc limit 20;`;

const rawSql = ref(SAMPLE_SQL);
const uppercaseKw = ref(true);
const minified = ref(false);
const copied = ref(false);

const KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'JOIN',
  'ON', 'AND', 'OR', 'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT', 'OFFSET',
  'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'CREATE TABLE',
  'AS', 'DESC', 'ASC', 'IS NULL', 'IS NOT NULL', 'IN', 'NOT IN', 'DISTINCT', 'UNION ALL', 'UNION',
];

const NEWLINE_CLAUSES = [
  'SELECT', 'FROM', 'WHERE', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'JOIN',
  'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT', 'OFFSET', 'VALUES', 'SET', 'UNION ALL', 'UNION',
];

function formatSql(input: string, upper: boolean, compact: boolean): string {
  const collapsed = input.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';

  // Protect string literals
  const strings: string[] = [];
  let work = collapsed.replace(/'(?:''|[^'])*'/g, (m) => {
    const idx = strings.push(m) - 1;
    return `__SQLSTR_${idx}__`;
  });

  // Normalize keyword casing (longest first)
  const sortedKw = [...KEYWORDS].sort((a, b) => b.length - a.length);
  for (const kw of sortedKw) {
    const re = new RegExp(`\\b${kw.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    work = work.replace(re, upper ? kw : kw.toLowerCase());
  }

  if (!compact) {
    for (const clause of NEWLINE_CLAUSES) {
      const target = upper ? clause : clause.toLowerCase();
      const pattern = target.replace(/\s+/g, '\\s+');
      const re =
        clause === 'JOIN'
          ? new RegExp(`(?<!\\b(?:LEFT|RIGHT|INNER|FULL|CROSS|OUTER))\\s+(?=${pattern}\\b)`, 'gi')
          : new RegExp(`\\s+(?=${pattern}\\b)`, 'g');
      work = work.replace(re, '\n');
    }
    const andWord = upper ? 'AND' : 'and';
    const orWord = upper ? 'OR' : 'or';
    work = work.replace(new RegExp(`\\s+(${andWord}|${orWord})\\b`, 'g'), '\n  $1');
    work = work.replace(/,\s*/g, ',\n  ');
    work = work.replace(/^(SELECT|select)\s+/gm, '$1\n  ');
  }

  work = work.replace(/__SQLSTR_(\d+)__/g, (_, i) => strings[Number(i)] || '');
  return work;
}

const formattedSql = computed(() => formatSql(rawSql.value, uppercaseKw.value, minified.value));

async function copyResult() {
  if (!formattedSql.value) return;
  try {
    await navigator.clipboard.writeText(formattedSql.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1400);
    toast.success('已复制格式化 SQL');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-4 sm:p-5 gap-4 overflow-y-auto md:overflow-hidden">
    <!-- Top Controls -->
    <div class="flex flex-wrap items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          class="h-8 px-3 rounded-full text-xs font-medium cursor-pointer transition-all"
          :class="uppercaseKw ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
          @click="uppercaseKw = !uppercaseKw"
        >
          关键字：{{ uppercaseKw ? '大写 (SELECT)' : '小写 (select)' }}
        </button>
        <button
          type="button"
          class="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-all"
          :class="minified ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
          @click="minified = !minified"
        >
          <Minimize2 class="size-3.5" />
          <span>{{ minified ? '单行压缩模式' : '美化缩进模式' }}</span>
        </button>
        <button
          type="button"
          class="h-8 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs text-foreground inline-flex items-center gap-1 cursor-pointer"
          @click="rawSql = SAMPLE_SQL"
        >
          <Sparkles class="size-3.5 text-blue-500" />
          <span>示例 SQL</span>
        </button>
      </div>

      <button
        type="button"
        class="h-8 px-3.5 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
        @click="copyResult"
      >
        <Check v-if="copied" class="size-3.5" />
        <Copy v-else class="size-3.5" />
        <span>{{ copied ? '已复制' : '复制 SQL' }}</span>
      </button>
    </div>

    <!-- Dual Pane -->
    <div class="flex-1 md:min-h-0 grid grid-cols-1 md:grid-cols-2 gap-4">
      <div class="min-h-[200px] md:min-h-0 flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="px-4 py-2 border-b text-[11px] font-semibold text-muted-foreground" :style="{ borderColor: 'var(--zen-glass-border)' }">
          原始 SQL 输入
        </div>
        <textarea
          v-model="rawSql"
          class="flex-1 w-full p-4 bg-transparent font-mono text-xs leading-relaxed text-foreground outline-none resize-none"
          placeholder="在此粘贴 SQL 查询语句..."
        />
      </div>

      <div class="flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="px-4 py-2 border-b text-[11px] font-semibold text-muted-foreground" :style="{ borderColor: 'var(--zen-glass-border)' }">
          {{ minified ? '压缩结果' : '美化输出' }}
        </div>
        <pre class="flex-1 p-4 font-mono text-xs leading-relaxed text-foreground/90 overflow-auto m-0 whitespace-pre-wrap">{{ formattedSql }}</pre>
      </div>
    </div>
  </div>
</template>
