<script setup lang="ts">
import { ref, onMounted } from 'vue';
import {
  Zap,
  Plus,
  Play,
  Copy,
  RefreshCw,
  Pencil,
  Trash2,
  Loader2,
  Clock,
  Webhook,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import {
  automationsApi,
  type AutomationItem,
  type AutomationTriggerType,
  type AutomationScheduleDays,
  type AutomationActionType,
  type AutomationActionConfig,
} from '@/api';

const loading = ref(false);
const items = ref<AutomationItem[]>([]);
const runningId = ref<string | null>(null);
const rotatingId = ref<string | null>(null);

const showDialog = ref(false);
const saving = ref(false);
const editingId = ref<string | null>(null);

const form = ref({
  name: '',
  enabled: true,
  trigger_type: 'schedule' as AutomationTriggerType,
  schedule_time: '08:30',
  schedule_days: 'daily' as AutomationScheduleDays,
  action_type: 'daily_briefing' as AutomationActionType,
  city: '',
  includeFx: true,
  includeReminders: true,
  url: '',
  method: 'POST' as 'GET' | 'POST',
  headersJson: '',
  bodyTemplate: '',
  title: '',
  message: '',
  channels: ['telegram', 'bark'] as Array<'telegram' | 'bark'>,
});

const ACTION_LABELS: Record<AutomationActionType, string> = {
  daily_briefing: '每日简报',
  auto_backup: '自动备份',
  webhook_call: 'Webhook 请求',
  notify_push: '通知推送',
};

const DAYS_LABELS: Record<AutomationScheduleDays, string> = {
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周一',
};

async function loadItems() {
  loading.value = true;
  try {
    const { data } = await automationsApi.list();
    items.value = Array.isArray(data?.automations) ? data.automations : [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载自动化规则失败');
  } finally {
    loading.value = false;
  }
}

function openCreateDialog() {
  editingId.value = null;
  form.value = {
    name: '',
    enabled: true,
    trigger_type: 'schedule',
    schedule_time: '08:30',
    schedule_days: 'daily',
    action_type: 'daily_briefing',
    city: '',
    includeFx: true,
    includeReminders: true,
    url: '',
    method: 'POST',
    headersJson: '',
    bodyTemplate: '',
    title: '',
    message: '',
    channels: ['telegram', 'bark'],
  };
  showDialog.value = true;
}

function openEditDialog(item: AutomationItem) {
  editingId.value = item.id;
  const cfg = item.action_config || {};
  form.value = {
    name: item.name,
    enabled: item.enabled,
    trigger_type: item.trigger_type,
    schedule_time: item.schedule_time || '08:30',
    schedule_days: item.schedule_days || 'daily',
    action_type: item.action_type,
    city: cfg.city || '',
    includeFx: cfg.includeFx !== false,
    includeReminders: cfg.includeReminders !== false,
    url: cfg.url || '',
    method: cfg.method || 'POST',
    headersJson: cfg.headers && Object.keys(cfg.headers).length > 0 ? JSON.stringify(cfg.headers, null, 2) : '',
    bodyTemplate: cfg.bodyTemplate || '',
    title: cfg.title || '',
    message: cfg.message || '',
    channels: Array.isArray(cfg.channels) && cfg.channels.length > 0 ? [...cfg.channels] : ['telegram', 'bark'],
  };
  showDialog.value = true;
}

function toggleChannel(ch: 'telegram' | 'bark', checked: boolean) {
  const next = new Set(form.value.channels);
  if (checked) next.add(ch);
  else next.delete(ch);
  form.value.channels = Array.from(next);
}

async function handleSave() {
  if (!form.value.name.trim()) {
    toast.warning('请输入任务名称');
    return;
  }
  const actionConfig: AutomationActionConfig = {};
  if (form.value.action_type === 'daily_briefing') {
    if (form.value.city.trim()) actionConfig.city = form.value.city.trim();
    actionConfig.includeFx = form.value.includeFx;
    actionConfig.includeReminders = form.value.includeReminders;
  } else if (form.value.action_type === 'webhook_call') {
    if (!form.value.url.trim()) {
      toast.warning('请填写目标 Webhook URL');
      return;
    }
    actionConfig.url = form.value.url.trim();
    actionConfig.method = form.value.method;
    if (form.value.headersJson.trim()) {
      try {
        const parsed = JSON.parse(form.value.headersJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('bad');
        }
        actionConfig.headers = parsed;
      } catch {
        toast.error('请求头 JSON 格式无效');
        return;
      }
    }
    if (form.value.bodyTemplate) actionConfig.bodyTemplate = form.value.bodyTemplate;
  } else if (form.value.action_type === 'notify_push') {
    actionConfig.title = form.value.title.trim();
    actionConfig.message = form.value.message.trim();
    actionConfig.channels = form.value.channels;
  }

  const payload = {
    name: form.value.name.trim(),
    enabled: form.value.enabled,
    trigger_type: form.value.trigger_type,
    schedule_time: form.value.schedule_time,
    schedule_days: form.value.schedule_days,
    action_type: form.value.action_type,
    action_config: actionConfig,
  };

  saving.value = true;
  try {
    if (editingId.value) {
      await automationsApi.update(editingId.value, payload);
      toast.success('自动化任务已更新');
    } else {
      await automationsApi.create(payload);
      toast.success('自动化任务已创建');
    }
    showDialog.value = false;
    await loadItems();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function handleToggleEnabled(item: AutomationItem, checked: boolean) {
  try {
    await automationsApi.update(item.id, { enabled: checked });
    item.enabled = checked;
    toast.success(checked ? `已启用「${item.name}」` : `已暂停「${item.name}」`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '切换状态失败');
  }
}

async function handleRun(item: AutomationItem) {
  runningId.value = item.id;
  try {
    const { data } = await automationsApi.run(item.id);
    if (data?.success) {
      toast.success(data.message || '执行成功');
    } else {
      toast.error(data?.message || '执行失败');
    }
    await loadItems();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '执行失败');
  } finally {
    runningId.value = null;
  }
}

async function handleCopyHook(item: AutomationItem) {
  if (!item.webhook_token) return;
  const hookUrl = `${window.location.origin}/api/automations/hook/${item.webhook_token}`;
  const snippet = `curl -X POST "${hookUrl}" -H "Content-Type: application/json" -d '{"title":"触发提醒","message":"来自外部 Webhook"}'`;
  try {
    await navigator.clipboard.writeText(snippet);
    toast.success('已复制 Webhook 触发命令');
  } catch {
    toast.error('复制失败，请手动复制');
  }
}

async function handleRotateToken(item: AutomationItem) {
  rotatingId.value = item.id;
  try {
    const { data } = await automationsApi.rotateToken(item.id);
    if (data?.webhook_token) {
      item.webhook_token = data.webhook_token;
    }
    toast.success('已轮换 Webhook Token，旧链接立即失效');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '轮换失败');
  } finally {
    rotatingId.value = null;
  }
}

async function handleDelete(item: AutomationItem) {
  try {
    await confirmBox(`确定删除自动化任务「${item.name}」吗？`, '删除自动化任务', {
      confirmText: '确认删除',
      destructive: true,
    });
  } catch {
    return;
  }
  try {
    await automationsApi.remove(item.id);
    toast.success('已删除');
    await loadItems();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

onMounted(loadItems);
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2">
        <Zap class="size-4 text-primary" />
        <div>
          <h3 class="text-sm font-semibold text-foreground">自动化规则中心</h3>
          <p class="text-xs text-muted-foreground mt-0.5">
            配置定时简报、自动备份、通知推送或入站/出站 Webhook 联动任务。
          </p>
        </div>
      </div>
      <Button size="sm" @click="openCreateDialog">
        <Plus class="size-3.5 mr-1" />
        <span>新建任务</span>
      </Button>
    </div>

    <div v-if="loading" class="py-12 flex items-center justify-center text-muted-foreground gap-2 text-xs">
      <Loader2 class="size-4 animate-spin" />
      <span>加载自动化任务...</span>
    </div>

    <div
      v-else-if="items.length === 0"
      class="rounded-2xl border p-10 text-center text-xs text-muted-foreground space-y-2"
      :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
    >
      <p>还没有自动化任务，点击右上角「新建任务」开始配置。</p>
    </div>

    <div v-else class="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
      <div
        v-for="item in items"
        :key="item.id"
        class="rounded-2xl border p-4 space-y-3 flex flex-col justify-between"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="text-sm font-semibold text-foreground truncate">{{ item.name }}</div>
              <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
                <Badge variant="outline" class="text-[10px] gap-1">
                  <Webhook v-if="item.trigger_type === 'webhook'" class="size-3" />
                  <Clock v-else class="size-3" />
                  <span>
                    {{
                      item.trigger_type === 'webhook'
                        ? '入站 Webhook'
                        : `${DAYS_LABELS[item.schedule_days] || item.schedule_days} ${item.schedule_time}`
                    }}
                  </span>
                </Badge>
                <Badge variant="secondary" class="text-[10px]">
                  {{ ACTION_LABELS[item.action_type] || item.action_type }}
                </Badge>
                <Badge
                  v-if="item.last_status"
                  variant="outline"
                  class="text-[10px]"
                  :class="item.last_status === 'success' ? 'text-emerald-600 border-emerald-500/30' : 'text-destructive border-destructive/30'"
                >
                  {{ item.last_status === 'success' ? '成功' : '失败' }} · {{ item.run_count }} 次
                </Badge>
              </div>
            </div>
            <Switch :checked="item.enabled" @update:checked="(v) => handleToggleEnabled(item, v)" />
          </div>

          <div v-if="item.last_run_at || item.last_message" class="text-[11px] text-muted-foreground space-y-0.5">
            <div v-if="item.last_run_at">上次执行：{{ item.last_run_at }}</div>
            <div v-if="item.last_message" class="truncate">{{ item.last_message }}</div>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center gap-1.5">
            <Button variant="outline" size="xs" :disabled="runningId === item.id" @click="handleRun(item)">
              <Loader2 v-if="runningId === item.id" class="size-3 animate-spin mr-1" />
              <Play v-else class="size-3 mr-1" />
              <span>立即执行</span>
            </Button>
            <Button v-if="item.trigger_type === 'webhook' && item.webhook_token" variant="outline" size="xs" @click="handleCopyHook(item)">
              <Copy class="size-3 mr-1" />
              <span>复制命令</span>
            </Button>
            <Button
              v-if="item.trigger_type === 'webhook'"
              variant="ghost"
              size="icon-xs"
              title="轮换 Webhook Token"
              :disabled="rotatingId === item.id"
              @click="handleRotateToken(item)"
            >
              <RefreshCw class="size-3.5" :class="rotatingId === item.id ? 'animate-spin' : ''" />
            </Button>
          </div>
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="icon-xs" title="编辑" @click="openEditDialog(item)">
              <Pencil class="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-xs" class="text-muted-foreground hover:text-destructive" title="删除" @click="handleDelete(item)">
              <Trash2 class="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>

    <!-- Create / Edit Dialog -->
    <Dialog :open="showDialog" @update:open="showDialog = $event">
      <DialogContent class="sm:max-w-[30rem] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{{ editingId ? '编辑自动化任务' : '新建自动化任务' }}</DialogTitle>
          <DialogDescription class="sr-only">配置触发方式与执行动作</DialogDescription>
        </DialogHeader>
        <div class="space-y-3.5 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium">任务名称</label>
            <Input v-model="form.name" placeholder="例如：每日晨间简报" class="h-8 text-xs" />
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label class="font-medium">触发方式</label>
              <Select v-model="form.trigger_type">
                <SelectTrigger class="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="schedule">定时触发</SelectItem>
                  <SelectItem value="webhook">入站 Webhook</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="space-y-1.5">
              <label class="font-medium">执行动作</label>
              <Select v-model="form.action_type">
                <SelectTrigger class="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily_briefing">每日简报</SelectItem>
                  <SelectItem value="auto_backup">自动备份</SelectItem>
                  <SelectItem value="webhook_call">Webhook 请求</SelectItem>
                  <SelectItem value="notify_push">通知推送</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div v-if="form.trigger_type === 'schedule'" class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label class="font-medium">执行周期</label>
              <Select v-model="form.schedule_days">
                <SelectTrigger class="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">每天</SelectItem>
                  <SelectItem value="weekdays">工作日</SelectItem>
                  <SelectItem value="weekly">每周一</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="space-y-1.5">
              <label class="font-medium">执行时间 (HH:mm)</label>
              <Input v-model="form.schedule_time" type="time" class="h-8 text-xs font-mono" />
            </div>
          </div>

          <!-- Action-specific config -->
          <div v-if="form.action_type === 'daily_briefing'" class="space-y-2.5 p-3 rounded-xl border border-border/70 bg-muted/20">
            <div class="space-y-1.5">
              <label class="font-medium">天气城市（可选）</label>
              <Input v-model="form.city" placeholder="留空则跳过天气" class="h-8 text-xs" />
            </div>
            <div class="flex items-center gap-4">
              <label class="flex items-center gap-2 cursor-pointer">
                <Checkbox :checked="form.includeReminders" @update:checked="form.includeReminders = Boolean($event)" />
                <span>包含待办/订阅提醒</span>
              </label>
              <label class="flex items-center gap-2 cursor-pointer">
                <Checkbox :checked="form.includeFx" @update:checked="form.includeFx = Boolean($event)" />
                <span>包含汇率摘要</span>
              </label>
            </div>
          </div>

          <div v-else-if="form.action_type === 'webhook_call'" class="space-y-2.5 p-3 rounded-xl border border-border/70 bg-muted/20">
            <div class="grid grid-cols-[1fr_6rem] gap-2">
              <div class="space-y-1.5">
                <label class="font-medium">目标 URL</label>
                <Input v-model="form.url" placeholder="https://example.com/hook" class="h-8 text-xs" />
              </div>
              <div class="space-y-1.5">
                <label class="font-medium">方法</label>
                <Select v-model="form.method">
                  <SelectTrigger class="w-full h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="POST">POST</SelectItem>
                    <SelectItem value="GET">GET</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div class="space-y-1.5">
              <label class="font-medium">自定义请求头 JSON（可选，敏感值将自动加密脱敏）</label>
              <Textarea v-model="form.headersJson" placeholder='{"Authorization":"Bearer xxx"}' class="text-xs font-mono h-16 resize-none" />
            </div>
            <div v-if="form.method === 'POST'" class="space-y-1.5">
              <label class="font-medium">请求体模板（可选）</label>
              <Textarea v-model="form.bodyTemplate" placeholder='{"text":"ZenLink triggered"}' class="text-xs font-mono h-16 resize-none" />
            </div>
          </div>

          <div v-else-if="form.action_type === 'notify_push'" class="space-y-2.5 p-3 rounded-xl border border-border/70 bg-muted/20">
            <div class="space-y-1.5">
              <label class="font-medium">推送标题</label>
              <Input v-model="form.title" placeholder="ZenLink 提醒" class="h-8 text-xs" />
            </div>
            <div class="space-y-1.5">
              <label class="font-medium">推送内容</label>
              <Textarea v-model="form.message" placeholder="提醒内容..." class="text-xs h-16 resize-none" />
            </div>
            <div class="flex items-center gap-4">
              <label class="flex items-center gap-2 cursor-pointer">
                <Checkbox :checked="form.channels.includes('telegram')" @update:checked="(v) => toggleChannel('telegram', Boolean(v))" />
                <span>Telegram</span>
              </label>
              <label class="flex items-center gap-2 cursor-pointer">
                <Checkbox :checked="form.channels.includes('bark')" @update:checked="(v) => toggleChannel('bark', Boolean(v))" />
                <span>Bark</span>
              </label>
            </div>
          </div>

          <div v-else class="p-3 rounded-xl border border-border/70 bg-muted/20 text-muted-foreground">
            触发后自动执行一次系统完整备份，无需额外参数。
          </div>

          <label class="flex items-center justify-between pt-1 cursor-pointer">
            <span class="font-medium">立即启用该规则</span>
            <Switch :checked="form.enabled" @update:checked="form.enabled = $event" />
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="showDialog = false">取消</Button>
          <Button size="sm" :disabled="saving" @click="handleSave">
            <Loader2 v-if="saving" class="size-3.5 animate-spin mr-1" />
            <span>保存</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
