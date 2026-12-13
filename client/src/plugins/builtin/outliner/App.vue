<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import { Plus, Copy, Trash2, Check, Indent, Outdent } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

interface OutlineNode {
  id: string;
  text: string;
  level: number;
  done: boolean;
}

const authStore = useAuthStore();

function getKey() {
  return authStore.isLoggedIn ? 'zl_outliner_v1' : 'zl_outliner_guest_v1';
}

function defaultNodes(): OutlineNode[] {
  return [
    { id: 'n-1', text: 'ZenLink OS 个人知识大纲', level: 0, done: false },
    { id: 'n-2', text: '按 Enter 在下方新建同级节点', level: 1, done: false },
    { id: 'n-3', text: '按 Tab 向右缩进为子节点', level: 1, done: false },
    { id: 'n-4', text: '按 Shift + Tab 向左反缩进', level: 2, done: false },
    { id: 'n-5', text: '点击左侧圆点可快速勾选完成', level: 1, done: true },
  ];
}

function loadNodes(): OutlineNode[] {
  try {
    const raw = localStorage.getItem(getKey());
    if (!raw) return defaultNodes();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : defaultNodes();
  } catch {
    return defaultNodes();
  }
}

const nodes = ref<OutlineNode[]>(loadNodes());

function persist() {
  try {
    localStorage.setItem(getKey(), JSON.stringify(nodes.value));
    window.dispatchEvent(new CustomEvent('zenlink:outliner-updated'));
  } catch {}
}

watch(
  () => authStore.isLoggedIn,
  () => {
    nodes.value = loadNodes();
  }
);

function focusNode(id: string) {
  nextTick(() => {
    const el = document.querySelector<HTMLInputElement>(`input[data-outline-id="${id}"]`);
    el?.focus();
  });
}

function insertAfter(idx: number) {
  const cur = nodes.value[idx];
  const created: OutlineNode = {
    id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    text: '',
    level: cur ? cur.level : 0,
    done: false,
  };
  nodes.value.splice(idx + 1, 0, created);
  persist();
  focusNode(created.id);
}

function indentNode(idx: number, delta: 1 | -1) {
  const cur = nodes.value[idx];
  if (!cur) return;
  const maxLevel = idx === 0 ? 0 : Math.min(5, nodes.value[idx - 1].level + 1);
  cur.level = Math.max(0, Math.min(maxLevel, cur.level + delta));
  persist();
}

function removeNode(idx: number) {
  if (nodes.value.length <= 1) {
    nodes.value[0].text = '';
    persist();
    return;
  }
  const prevId = nodes.value[Math.max(0, idx - 1)]?.id;
  nodes.value.splice(idx, 1);
  persist();
  if (prevId) focusNode(prevId);
}

function onNodeKeydown(e: KeyboardEvent, idx: number) {
  if (e.key === 'Enter') {
    e.preventDefault();
    insertAfter(idx);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    indentNode(idx, e.shiftKey ? -1 : 1);
  } else if (e.key === 'Backspace' && nodes.value[idx].text === '' && nodes.value.length > 1) {
    e.preventDefault();
    removeNode(idx);
  }
}

async function copyMarkdown() {
  const md = nodes.value
    .map((n) => `${'  '.repeat(n.level)}- ${n.done ? '[x] ' : ''}${n.text}`)
    .join('\n');
  try {
    await navigator.clipboard.writeText(md);
    toast.success('已复制为嵌套 Markdown 大纲');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="h-full w-full flex flex-col overflow-hidden">
    <!-- Toolbar -->
    <div class="px-5 py-3 border-b border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-2 shrink-0">
      <div class="text-xs text-muted-foreground">
        <strong class="text-foreground">大纲树</strong> · Enter 新行 · Tab 缩进 · Shift+Tab 反缩进
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          @click="insertAfter(nodes.length - 1)"
        >
          <Plus class="size-3.5" />添加节点
        </button>
        <button
          type="button"
          class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          @click="copyMarkdown"
        >
          <Copy class="size-3.5" />导出 Markdown
        </button>
      </div>
    </div>

    <!-- Tree Canvas -->
    <div class="flex-1 overflow-y-auto p-5 sm:p-8">
      <div class="max-w-3xl mx-auto space-y-1.5">
        <div
          v-for="(node, idx) in nodes"
          :key="node.id"
          class="group flex items-center gap-2 py-1 rounded-xl hover:bg-muted/35 pr-2 transition-colors"
          :style="{ paddingLeft: `${node.level * 24 + 8}px` }"
        >
          <button
            type="button"
            class="size-4.5 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer border"
            :class="
              node.done
                ? 'bg-emerald-500 border-emerald-500 text-white'
                : 'border-indigo-400/70 hover:border-indigo-500'
            "
            title="切换完成态"
            @click="node.done = !node.done; persist()"
          >
            <Check v-if="node.done" class="size-2.5 stroke-[3]" />
            <span v-else class="size-1.5 rounded-full bg-indigo-500" />
          </button>

          <input
            v-model="node.text"
            :data-outline-id="node.id"
            type="text"
            placeholder="输入大纲条目..."
            class="flex-1 min-w-0 bg-transparent text-sm outline-none"
            :class="[
              node.level === 0 ? 'font-bold text-base' : 'font-normal',
              node.done ? 'line-through opacity-50' : '',
            ]"
            @input="persist"
            @keydown="onNodeKeydown($event, idx)"
          />

          <div class="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
            <button type="button" class="size-6 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer" title="反缩进 (Shift+Tab)" @click="indentNode(idx, -1)">
              <Outdent class="size-3" />
            </button>
            <button type="button" class="size-6 rounded-lg hover:bg-muted flex items-center justify-center cursor-pointer" title="缩进 (Tab)" @click="indentNode(idx, 1)">
              <Indent class="size-3" />
            </button>
            <button type="button" class="size-6 rounded-lg hover:bg-rose-500/15 hover:text-rose-500 flex items-center justify-center cursor-pointer" title="删除" @click="removeNode(idx)">
              <Trash2 class="size-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
