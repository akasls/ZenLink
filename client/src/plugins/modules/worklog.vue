<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Plus, Trash2, Copy, Check, CheckCircle2, Clock, CalendarArrowUp, Import } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';
import { useCopyFeedback } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();
const authStore = useAuthStore();

type SectionKey = 'done' | 'doing' | 'next';
type ReportFormat = 'markdown' | 'plain';

interface WorklogState {
  done: string[];
  doing: string[];
  next: string[];
  blockers: string;
}

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_worklog_v1' : 'zl_worklog_guest_v1';
}

function kanbanKey(): string {
  return authStore.isLoggedIn ? 'zl_kanban_v1' : 'zl_kanban_guest_v1';
}

function defaultState(): WorklogState {
  return {
    done: ['完成本周核心页面交互优化与响应式验收', '修复高分屏及移动端下的细节问题'],
    doing: ['全量回归测试与性能检查'],
    next: ['整理版本更新说明并发布新版本'],
    blockers: '',
  };
}

function loadState(): WorklogState {
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const p = JSON.parse(raw);
      if (p && Array.isArray(p.done) && Array.isArray(p.doing) && Array.isArray(p.next)) {
        return { done: p.done, doing: p.doing, next: p.next, blockers: String(p.blockers || '') };
      }
    }
  } catch {}
  return defaultState();
}

const state = ref<WorklogState>(loadState());
const drafts = ref<Record<SectionKey, string>>({ done: '', doing: '', next: '' });
const format = ref<ReportFormat>('markdown');
const { copiedKey, copy: copyWithFeedback } = useCopyFeedback();
const copied = computed(() => copiedKey.value === 'default');

let hydratingAuth = false;
watch(
  () => authStore.isLoggedIn,
  () => {
    hydratingAuth = true;
    state.value = loadState();
    queueMicrotask(() => {
      hydratingAuth = false;
    });
  },
  { flush: 'sync' }
);

watch(state, (val) => {
  if (hydratingAuth) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(val));
  } catch {}
}, { deep: true });

const SECTIONS: Array<{ key: SectionKey; title: string; icon: any; color: string }> = [
  { key: 'done', title: '今日已完成', icon: CheckCircle2, color: 'text-emerald-500' },
  { key: 'doing', title: '进行中', icon: Clock, color: 'text-amber-500' },
  { key: 'next', title: '明日计划', icon: CalendarArrowUp, color: 'text-blue-500' },
];

function addItem(sec: SectionKey) {
  const txt = drafts.value[sec].trim();
  if (!txt) return;
  state.value[sec].push(txt);
  drafts.value[sec] = '';
}

function removeItem(sec: SectionKey, idx: number) {
  state.value[sec].splice(idx, 1);
}

function importFromKanban() {
  try {
    const raw = localStorage.getItem(kanbanKey());
    const parsed = raw ? JSON.parse(raw) : [];
    const cards = Array.isArray(parsed) ? parsed : [];
    if (cards.length === 0) {
      toast.info('看板中暂无可导入的任务');
      return;
    }
    let added = 0;
    const pushUnique = (sec: SectionKey, title: string) => {
      const t = String(title || '').trim();
      if (!t || state.value[sec].includes(t)) return;
      state.value[sec].push(t);
      added++;
    };
    for (const c of cards) {
      if (c?.col === 'done') pushUnique('done', c.title);
      else if (c?.col === 'doing') pushUnique('doing', c.title);
      else if (c?.col === 'todo') pushUnique('next', c.title);
    }
    if (added > 0) toast.success(`已从看板导入 ${added} 条任务`);
    else toast.info('看板任务已全部在日报中');
  } catch {
    toast.error('导入失败');
  }
}

const todayLabel = computed(() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
});

const reportOutput = computed(() => {
  if (format.value === 'plain') {
    const lines: string[] = [`【工作日报 ${todayLabel.value}】`, ''];
    lines.push('一、今日已完成');
    if (state.value.done.length === 0) lines.push('  暂无');
    else state.value.done.forEach((item, i) => lines.push(`  ${i + 1}. ${item}`));

    lines.push('', '二、进行中');
    if (state.value.doing.length === 0) lines.push('  暂无');
    else state.value.doing.forEach((item, i) => lines.push(`  ${i + 1}. ${item}`));

    lines.push('', '三、明日计划');
    if (state.value.next.length === 0) lines.push('  暂无');
    else state.value.next.forEach((item, i) => lines.push(`  ${i + 1}. ${item}`));

    if (state.value.blockers.trim()) {
      lines.push('', '四、需要协调 / 风险', `  - ${state.value.blockers.trim()}`);
    }
    return lines.join('\n');
  }

  const lines: string[] = [`### 工作日报（${todayLabel.value}）`, ''];
  lines.push('**一、今日已完成**');
  if (state.value.done.length === 0) lines.push('- 暂无');
  else state.value.done.forEach((item, i) => lines.push(`${i + 1}. ${item}`));

  lines.push('', '**二、进行中**');
  if (state.value.doing.length === 0) lines.push('- 暂无');
  else state.value.doing.forEach((item, i) => lines.push(`${i + 1}. ${item}`));

  lines.push('', '**三、明日计划**');
  if (state.value.next.length === 0) lines.push('- 暂无');
  else state.value.next.forEach((item, i) => lines.push(`${i + 1}. ${item}`));

  if (state.value.blockers.trim()) {
    lines.push('', '**四、需要协调 / 风险**', `- ${state.value.blockers.trim()}`);
  }
  return lines.join('\n');
});

function copyReport() {
  void copyWithFeedback(reportOutput.value, {
    successMessage: format.value === 'markdown' ? '已复制 Markdown 日报' : '已复制纯文本日报',
  });
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col gap-4 select-none">
    <!-- Top Sync & Format Bar -->
    <div class="flex flex-wrap items-center justify-between gap-2 shrink-0 px-0.5">
      <div class="text-xs text-muted-foreground font-mono">
        {{ todayLabel }} · 共 {{ state.done.length + state.doing.length + state.next.length }} 条记录
      </div>
      <button
        type="button"
        class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        @click="importFromKanban"
      >
        <Import class="size-3.5 text-primary" />
        <span>从看板一键导入</span>
      </button>
    </div>

    <div class="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[1.15fr_1fr] gap-5">
      <!-- Left Column: Structured Inputs -->
      <div class="space-y-4">
        <section
          v-for="sec in SECTIONS"
          :key="sec.key"
          class="rounded-3xl border p-4 sm:p-5 space-y-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center justify-between text-xs font-semibold text-foreground">
            <span class="inline-flex items-center gap-1.5">
              <component :is="sec.icon" class="size-3.5" :class="sec.color" />
              <span>{{ sec.title }}</span>
            </span>
            <span class="text-[11px] font-mono text-muted-foreground">{{ state[sec.key].length }} 项</span>
          </div>

          <form class="flex items-center gap-1.5" @submit.prevent="addItem(sec.key)">
            <input
              v-model="drafts[sec.key]"
              type="text"
              :placeholder="`添加${sec.title}条目回车...`"
              class="flex-1 min-w-0 h-8 px-3.5 rounded-full bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/35 select-text"
            />
            <button
              type="submit"
              class="size-8 rounded-full bg-foreground/[0.08] hover:bg-primary hover:text-primary-foreground text-foreground flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              title="添加"
            >
              <Plus class="size-3.5" />
            </button>
          </form>

          <div class="space-y-1.5">
            <div
              v-for="(item, idx) in state[sec.key]"
              :key="idx"
              class="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-foreground/[0.035] text-xs text-foreground"
            >
              <span class="truncate">{{ idx + 1 }}. {{ item }}</span>
              <button
                type="button"
                class="opacity-75 md:opacity-0 md:group-hover:opacity-100 size-5 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center shrink-0 cursor-pointer transition-all"
                @click="removeItem(sec.key, idx)"
              >
                <Trash2 class="size-3" />
              </button>
            </div>
          </div>
        </section>

        <section
          class="rounded-3xl border p-4 sm:p-5 space-y-2"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <span class="text-xs font-semibold text-foreground block">风险 / 需要协助（可选）</span>
          <input
            v-model="state.blockers"
            type="text"
            placeholder="例如：等待测试环境域名解析生效..."
            class="w-full h-9 px-3.5 rounded-xl bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/35 select-text"
          />
        </section>
      </div>

      <!-- Right Column: Live Report Output -->
      <section
        class="flex flex-col rounded-3xl border overflow-hidden min-h-[320px]"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div
          class="px-5 py-3.5 border-b flex items-center justify-between gap-2 flex-wrap shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="inline-flex p-0.5 rounded-full bg-foreground/[0.06] text-[11px]">
            <button
              type="button"
              class="h-6 px-2.5 rounded-full cursor-pointer transition-all"
              :class="format === 'markdown' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="format = 'markdown'"
            >
              Markdown
            </button>
            <button
              type="button"
              class="h-6 px-2.5 rounded-full cursor-pointer transition-all"
              :class="format === 'plain' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="format = 'plain'"
            >
              纯文本群发
            </button>
          </div>
          <button
            type="button"
            class="h-8 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-92 active:scale-95 transition-all shadow-xs"
            @click="copyReport"
          >
            <Check v-if="copied" class="size-3.5" />
            <Copy v-else class="size-3.5" />
            <span>{{ copied ? '已复制' : '一键复制' }}</span>
          </button>
        </div>
        <pre class="flex-1 p-5 font-mono text-xs leading-relaxed text-foreground/90 overflow-auto m-0 whitespace-pre-wrap select-text">{{ reportOutput }}</pre>
      </section>
    </div>
  </div>
</template>
