<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { noteApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FilePlus, Plus, ArrowLeft, Trash2, Loader2 } from 'lucide-vue-next';

export interface NoteTemplateItem {
  id: string;
  name: string;
  desc: string;
  tags: string[];
  content: string;
  isCustom?: boolean;
}

const CUSTOM_TPL_KEY = 'zenlink_custom_note_templates_v1';

const todayStr = () => new Date().toISOString().slice(0, 10);

const BUILTIN_TEMPLATES: NoteTemplateItem[] = [
  {
    id: 'weekly-report',
    name: '工作周报',
    desc: '本周进展、下周计划与风险阻塞',
    tags: ['周报'],
    content: `# 工作周报（{{date}}）\n\n## 本周完成\n- [x] \n\n## 进行中\n- [ ] \n\n## 下周计划\n- [ ] \n\n## 问题与风险\n- 无\n`,
  },
  {
    id: 'meeting-notes',
    name: '会议纪要',
    desc: '议题背景、核心结论与 Action Items',
    tags: ['会议'],
    content: `# 会议纪要（{{date}}）\n\n- **时间**：{{date}}\n- **参与人**：\n- **主题**：\n\n## 讨论要点\n1. \n\n## 达成结论\n- \n\n## 待办跟进（Action Items）\n- [ ] @负责人：\n`,
  },
  {
    id: 'incident-postmortem',
    name: '排错与复盘记录',
    desc: '现象、根因定位、解决方案与预防项',
    tags: ['排错', '复盘'],
    content: `# 问题排错记录（{{date}}）\n\n## 问题现象\n\n## 环境与上下文\n- 版本 / 系统：\n- 复现步骤：\n\n## 根因分析\n\n## 解决方案\n\`\`\`bash\n\n\`\`\`\n\n## 后续预防\n- [ ] \n`,
  },
  {
    id: 'tech-design',
    name: '技术方案设计',
    desc: '背景目标、架构方案、接口与测试计划',
    tags: ['方案'],
    content: `# 技术方案设计\n\n## 1. 背景与目标\n\n## 2. 方案选型\n| 方案 | 优点 | 缺点 |\n| --- | --- | --- |\n| 方案 A | | |\n\n## 3. 核心改动与接口设计\n\n## 4. 风险与回滚策略\n\n## 5. 验证清单\n- [ ] \n`,
  },
  {
    id: 'reading-notes',
    name: '读书 / 文章摘录',
    desc: '核心观点、金句摘抄与个人思考',
    tags: ['阅读'],
    content: `# 阅读笔记（{{date}}）\n\n- **来源**：\n- **作者**：\n\n## 核心观点\n1. \n\n## 摘抄片段\n> \n\n## 我的思考与行动\n- \n`,
  },
];

const props = withDefaults(
  defineProps<{
    open: boolean;
    categoryId?: number | null;
    mode?: 'create' | 'apply';
  }>(),
  {
    mode: 'create',
  }
);

const emit = defineEmits<{
  'update:open': [val: boolean];
  created: [note: any];
  apply: [payload: { title: string; content: string; tags: string[] }];
}>();

const customTemplates = ref<NoteTemplateItem[]>([]);
const creatingId = ref<string | null>(null);
const showCreateCustom = ref(false);
const customName = ref('');
const customTags = ref('');
const customContent = ref('');

function loadCustomTemplates() {
  try {
    const raw = localStorage.getItem(CUSTOM_TPL_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    customTemplates.value = Array.isArray(parsed)
      ? parsed.filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string')
      : [];
  } catch {
    customTemplates.value = [];
  }
}

function saveCustomTemplates() {
  try {
    localStorage.setItem(CUSTOM_TPL_KEY, JSON.stringify(customTemplates.value));
  } catch {}
}

let templatesLoaded = false;

watch(
  () => props.open,
  (val) => {
    if (val) {
      if (!templatesLoaded) {
        loadCustomTemplates();
        templatesLoaded = true;
      }
      showCreateCustom.value = false;
    }
  },
  { immediate: true }
);

const allTemplates = computed(() => [...customTemplates.value, ...BUILTIN_TEMPLATES]);

function addCustomTemplate() {
  const name = customName.value.trim();
  const content = customContent.value.trim();
  if (!name || !content) {
    toast.warning('请填写模板名称和正文内容');
    return;
  }
  const tags = customTags.value
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  customTemplates.value.unshift({
    id: `custom-${Date.now()}`,
    name: name.slice(0, 40),
    desc: content.replace(/[#>*`\r\n]+/g, ' ').trim().slice(0, 36) || '自定义模板',
    tags,
    content,
    isCustom: true,
  });
  saveCustomTemplates();
  customName.value = '';
  customTags.value = '';
  customContent.value = '';
  showCreateCustom.value = false;
  toast.success('自定义模板已保存');
}

async function removeCustomTemplate(id: string) {
  try {
    await confirmBox('确定删除该自定义笔记模板吗？', '删除模板', {
      confirmText: '删除',
      destructive: true,
    });
  } catch {
    return;
  }
  customTemplates.value = customTemplates.value.filter((t) => t.id !== id);
  saveCustomTemplates();
  toast.success('已删除自定义模板');
}

async function applyTemplate(tpl: NoteTemplateItem) {
  if (creatingId.value) return;
  const date = todayStr();
  const content = tpl.content.replace(/\{\{date\}\}/g, date);
  const title = `${tpl.name} · ${date}`;

  if (props.mode === 'apply') {
    emit('apply', { title, content, tags: tpl.tags });
    emit('update:open', false);
    toast.success(`已套用模板「${tpl.name}」`);
    return;
  }

  creatingId.value = tpl.id;
  try {
    const { data } = await noteApi.create({
      title,
      content,
      categoryId: props.categoryId || undefined,
      tags: tpl.tags,
    });
    toast.success(`已通过模板「${tpl.name}」新建笔记`);
    emit('created', data.note);
    emit('update:open', false);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '创建笔记失败');
  } finally {
    creatingId.value = null;
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="zen-os-surface w-[calc(100%-2rem)] sm:max-w-[35rem] p-0 gap-0 rounded-2xl border shadow-2xl overflow-hidden max-h-[82vh] flex flex-col">
      <!-- 右上角纯图标按钮，与关闭图标 (right-4 top-4) 严格等高对齐 -->
      <button
        type="button"
        :aria-label="showCreateCustom ? '返回模板列表' : '新建自定义模板'"
        class="absolute right-10 top-4 inline-flex items-center justify-center rounded-md opacity-70 transition-all hover:opacity-100 active:scale-95 focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer text-muted-foreground hover:text-foreground"
        :title="showCreateCustom ? '返回模板列表' : '新建自定义模板'"
        @click="showCreateCustom = !showCreateCustom"
      >
        <ArrowLeft v-if="showCreateCustom" class="h-4 w-4" />
        <Plus v-else class="h-4 w-4" />
        <span class="sr-only">{{ showCreateCustom ? '返回模板列表' : '新建自定义模板' }}</span>
      </button>

      <DialogHeader class="px-5 py-3.5 border-b border-border shrink-0 pr-16">
        <DialogTitle class="text-sm font-semibold flex items-center gap-2">
          <span>{{ mode === 'apply' ? '套用笔记模板' : '从模板新建笔记' }}</span>
          <span class="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground">
            {{ allTemplates.length }}
          </span>
        </DialogTitle>
        <DialogDescription class="sr-only">选择模板填入或新建笔记</DialogDescription>
      </DialogHeader>

      <div class="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
        <!-- 新建自定义模板表单 -->
        <div
          v-if="showCreateCustom"
          class="space-y-3"
          @keydown.ctrl.enter.prevent="addCustomTemplate"
          @keydown.meta.enter.prevent="addCustomTemplate"
        >
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div class="space-y-1">
              <label class="text-[0.6875rem] font-medium text-muted-foreground">模板名称</label>
              <Input v-model="customName" placeholder="如：每日待办复盘" class="h-8 text-xs" />
            </div>
            <div class="space-y-1">
              <label class="text-[0.6875rem] font-medium text-muted-foreground">默认标签（逗号分隔）</label>
              <Input v-model="customTags" placeholder="如：复盘, 日常" class="h-8 text-xs" />
            </div>
          </div>
          <div class="space-y-1">
            <label class="text-[0.6875rem] font-medium text-muted-foreground">Markdown 模板内容（支持 <code class="font-mono">&#123;&#123;date&#125;&#125;</code> 日期占位）</label>
            <Textarea
              v-model="customContent"
              rows="7"
              placeholder="# 标题（{{date}}）&#10;&#10;## 要点&#10;- "
              class="text-xs font-mono"
            />
          </div>
          <div class="flex justify-end gap-2">
            <Button size="sm" variant="ghost" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="showCreateCustom = false">取消</Button>
            <Button size="sm" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="addCustomTemplate">保存模板</Button>
          </div>
        </div>

        <!-- 模板卡片网格 -->
        <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div
            v-for="tpl in allTemplates"
            :key="tpl.id"
            class="group relative rounded-xl border border-border/80 bg-card hover:border-primary/40 hover:bg-accent/30 hover:shadow-md active:scale-[0.985] p-3 transition-all cursor-pointer flex flex-col justify-between gap-2"
            @click="applyTemplate(tpl)"
          >
            <div class="space-y-1 min-w-0">
              <div class="flex items-center justify-between gap-1.5">
                <span class="text-xs font-semibold text-foreground truncate flex items-center gap-1.5">
                  <Loader2 v-if="creatingId === tpl.id" class="size-3.5 animate-spin text-primary shrink-0" />
                  <FilePlus v-else class="size-3.5 text-primary shrink-0" />
                  <span class="truncate">{{ tpl.name }}</span>
                </span>
                <button
                  v-if="tpl.isCustom"
                  type="button"
                  class="size-6 rounded flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 opacity-70 group-hover:opacity-100 cursor-pointer shrink-0"
                  title="删除自定义模板"
                  @click.stop="removeCustomTemplate(tpl.id)"
                >
                  <Trash2 class="size-3" />
                </button>
              </div>
              <p class="text-[0.6875rem] text-muted-foreground line-clamp-2 m-0">{{ tpl.desc }}</p>
            </div>
            <div class="flex items-center gap-1 flex-wrap">
              <span
                v-if="tpl.isCustom"
                class="text-[0.625rem] px-1.5 py-0.5 rounded bg-primary/10 text-primary"
              >
                自定义
              </span>
              <span
                v-for="tag in tpl.tags"
                :key="tag"
                class="text-[0.625rem] px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
              >
                #{{ tag }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <DialogFooter class="px-5 py-3 border-t border-border shrink-0">
        <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="emit('update:open', false)">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
