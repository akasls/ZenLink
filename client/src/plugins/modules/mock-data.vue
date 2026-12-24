<script setup lang="ts">
import { ref, computed } from 'vue';
import { RefreshCw, Copy, Check, Download } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import { useCopyFeedback } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

type FieldKey = 'id' | 'name' | 'email' | 'phone' | 'city' | 'ip' | 'role' | 'createdAt';
type OutputFmt = 'json' | 'csv' | 'sql';

const ALL_FIELDS: Array<{ key: FieldKey; label: string }> = [
  { key: 'id', label: 'UUID' },
  { key: 'name', label: '中文姓名' },
  { key: 'email', label: '电子邮箱' },
  { key: 'phone', label: '手机号' },
  { key: 'city', label: '城市' },
  { key: 'ip', label: 'IPv4 地址' },
  { key: 'role', label: '角色' },
  { key: 'createdAt', label: 'ISO 时间' },
];

const SURNAMES = ['陈', '林', '周', '吴', '徐', '孙', '胡', '朱', '高', '梁', '陆', '宋', '许', '韩'];
const NAMES = ['子轩', '语桐', '浩然', '思琪', '明哲', '清欢', '星辰', '若汐', '景行', '安然', '知行', '沐阳'];
const CITIES = ['上海', '北京', '深圳', '杭州', '成都', '南京', '苏州', '广州', '厦门', '武汉'];
const ROLES = ['admin', 'editor', 'developer', 'designer', 'viewer'];
const DOMAINS = ['zenlink.dev', 'example.com', 'cloud.io', 'studio.app'];

const selectedFields = ref<FieldKey[]>(['id', 'name', 'email', 'city', 'role']);
const rowCount = ref(8);
const outputFmt = ref<OutputFmt>('json');
const seed = ref(1);
const { copiedKey, copy: copyWithFeedback } = useCopyFeedback();
const copied = computed(() => copiedKey.value === 'default');

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function makeRow(idx: number): Record<string, string> {
  const row: Record<string, string> = {};
  for (const key of selectedFields.value) {
    if (key === 'id') row.id = makeUuid();
    else if (key === 'name') row.name = `${pick(SURNAMES)}${pick(NAMES)}`;
    else if (key === 'email') row.email = `user${100 + idx}_${Math.floor(Math.random() * 900 + 100)}@${pick(DOMAINS)}`;
    else if (key === 'phone') row.phone = `1${pick(['38', '39', '58', '86', '88'])}${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    else if (key === 'city') row.city = pick(CITIES);
    else if (key === 'ip') row.ip = `${Math.floor(Math.random() * 200 + 11)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 250 + 2)}`;
    else if (key === 'role') row.role = pick(ROLES);
    else if (key === 'createdAt') row.createdAt = new Date(Date.now() - Math.floor(Math.random() * 30 * 86400000)).toISOString();
  }
  return row;
}

const rows = computed(() => {
  void seed.value;
  const count = Math.max(1, Math.min(100, Number(rowCount.value) || 8));
  return Array.from({ length: count }, (_, i) => makeRow(i));
});

const outputText = computed(() => {
  const cols = selectedFields.value;
  if (cols.length === 0) return '// 请至少选择一个字段';
  if (outputFmt.value === 'json') {
    return JSON.stringify(rows.value, null, 2);
  }
  if (outputFmt.value === 'csv') {
    const head = cols.join(',');
    const body = rows.value.map((r) => cols.map((c) => `"${String(r[c] || '').replace(/"/g, '""')}"`).join(','));
    return [head, ...body].join('\n');
  }
  // SQL INSERT
  const colList = cols.join(', ');
  return rows.value
    .map((r) => `INSERT INTO mock_users (${colList}) VALUES (${cols.map((c) => `'${String(r[c] || '').replace(/'/g, "''")}'`).join(', ')});`)
    .join('\n');
});

function toggleField(k: FieldKey) {
  const idx = selectedFields.value.indexOf(k);
  if (idx >= 0) {
    if (selectedFields.value.length > 1) selectedFields.value.splice(idx, 1);
  } else {
    selectedFields.value.push(k);
  }
}

function copyOutput() {
  void copyWithFeedback(outputText.value, {
    successMessage: `已复制 ${rows.value.length} 条 ${outputFmt.value.toUpperCase()} 测试数据`,
  });
}

function downloadOutput() {
  const ext = outputFmt.value;
  const blob = new Blob([outputText.value], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mock-data.${ext}`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success(`已下载 mock-data.${ext}`);
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-5 gap-4 overflow-hidden">
    <!-- Field Picker & Controls -->
    <div class="rounded-2xl border bg-card/85 p-4 space-y-3 shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          v-for="f in ALL_FIELDS"
          :key="f.key"
          type="button"
          class="px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
          :class="selectedFields.includes(f.key) ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
          @click="toggleField(f.key)"
        >
          {{ f.label }}
        </button>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex items-center gap-2 flex-wrap">
          <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]">
            <button
              v-for="n in [5, 8, 20, 50]"
              :key="n"
              type="button"
              class="px-2.5 py-1 rounded-full text-xs font-mono cursor-pointer transition-all"
              :class="rowCount === n ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'"
              @click="rowCount = n"
            >
              {{ n }} 条
            </button>
          </div>

          <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]">
            <button
              v-for="fmt in (['json', 'csv', 'sql'] as OutputFmt[])"
              :key="fmt"
              type="button"
              class="px-2.5 py-1 rounded-full text-xs font-mono uppercase cursor-pointer transition-all"
              :class="outputFmt === fmt ? 'bg-orange-500 text-white font-semibold' : 'text-muted-foreground hover:text-foreground'"
              @click="outputFmt = fmt"
            >
              {{ fmt }}
            </button>
          </div>
        </div>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="h-8 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer"
            @click="seed++"
          >
            <RefreshCw class="size-3.5" />
            <span>重新生成</span>
          </button>
          <button
            type="button"
            class="h-8 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer"
            @click="downloadOutput"
          >
            <Download class="size-3.5" />
            <span>下载</span>
          </button>
          <button
            type="button"
            class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 active:scale-95 transition-all"
            @click="copyOutput"
          >
            <Check v-if="copied" class="size-3.5" />
            <Copy v-else class="size-3.5" />
            <span>{{ copied ? '已复制' : '复制' }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Output Area -->
    <div class="flex-1 min-h-0 flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <pre class="flex-1 p-4 font-mono text-xs leading-relaxed text-foreground/90 overflow-auto m-0 whitespace-pre">{{ outputText }}</pre>
    </div>
  </div>
</template>
