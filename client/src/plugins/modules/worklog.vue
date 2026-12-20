<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Plus, Trash2, Copy, Check, CheckCircle2, Clock, CalendarArrowUp } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();
const authStore = useAuthStore();

type SectionKey = 'done' | 'doing' | 'next';

interface WorklogState {
  done: string[];
  doing: string[];
  next: string[];
  blockers: string;
}

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_worklog_v1' : 'zl_worklog_guest_v1';
}

function defaultState(): WorklogState {
  return {
    done: ['完成 ZenLink OS 控制中心与灵动岛实时活动联动', '修复暗色/浅色主题下的对比度细节'],
    doing: ['全量回归测试与移动端体验精修'],
    next: ['整理版本更新说明并发布新镜像'],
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
const copied = ref(false);

let hydratingAuth = false;
watch(() => authStore.isLoggedIn, () => {
  hydratingAuth = true;
  state.value = loadState();
  hydratingAuth = false;
});

watch(state, (val) => {
  if (hydratingAuth) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(val));
  } catch {}
}, { deep: true });

const SECTIONS: Array<{ key: SectionKey; title: string; icon: any; color: string }> = [
  { key: 'done', title: '今日已完成', icon: CheckCircle2, color: 'text-emerald-500' },
  { key: 'doing', title: '进行中', icon: Clock, color: 'text-amber-500' },
  { key: 'next', title: '明日计划', icon: CalendarArrowUp, color: 'text-sky-500' },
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

const todayLabel = computed(() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
});

const markdownReport = computed(() => {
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

async function copyReport() {
  try {
    await navigator.clipboard.writeText(markdownReport.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1400);
    toast.success('已复制 Markdown 工作日报');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-4 sm:p-5">
    <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] gap-4">
    <!-- Left Column: Structured Inputs -->
    <div class="space-y-3.5">
      <div
        v-for="sec in SECTIONS"
        :key="sec.key"
        class="rounded-2xl border bg-card/85 p-4 space-y-2.5"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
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
            class="flex-1 min-w-0 h-8 px-3 rounded-xl bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:bg-foreground/[0.09]"
          />
          <button
            type="submit"
            class="size-8 rounded-xl bg-primary hover:opacity-90 text-primary-foreground flex items-center justify-center shrink-0 cursor-pointer transition-all shadow-xs"
          >
            <Plus class="size-3.5" />
          </button>
        </form>

        <div class="space-y-1">
          <div
            v-for="(item, idx) in state[sec.key]"
            :key="idx"
            class="group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-foreground/[0.035] text-xs text-foreground"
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
      </div>

      <div class="rounded-2xl border bg-card/85 p-4 space-y-1.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <span class="text-xs font-semibold text-foreground">风险 / 需要协助（可选）</span>
        <input
          v-model="state.blockers"
          type="text"
          placeholder="例如：等待测试环境域名解析生效..."
          class="w-full h-8 px-3 rounded-xl bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:bg-foreground/[0.09]"
        />
      </div>
    </div>

    <!-- Right Column: Live Markdown Output -->
    <div class="flex flex-col rounded-2xl border bg-card/85 overflow-hidden min-h-[280px]" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="px-4 py-3 border-b flex items-center justify-between" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <span class="text-xs font-semibold text-foreground">实时 Markdown 日报预览</span>
        <button
          type="button"
          class="h-7 px-3 rounded-full bg-primary text-primary-foreground text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 active:scale-95 transition-all"
          @click="copyReport"
        >
          <Check v-if="copied" class="size-3" />
          <Copy v-else class="size-3" />
          <span>{{ copied ? '已复制' : '一键复制' }}</span>
        </button>
      </div>
      <pre class="flex-1 p-4 font-mono text-xs leading-relaxed text-foreground/90 overflow-auto m-0 whitespace-pre-wrap">{{ markdownReport }}</pre>
    </div>
    </div>
  </div>
</template>
